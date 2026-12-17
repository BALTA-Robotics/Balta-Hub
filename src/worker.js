import { APP_VERSION, LIMITS } from './limits.js';
import { grade, sketchFiles, validateChecks } from './grade.js';
import { relay } from './relay.js';

const TYPES = ['robot', 'java'];
const SESSION_DAYS = 14;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new HttpError(status, message); };

// Her sorgunun okuduğu/yazdığı satırı sayar; günlük kota bununla tutulur.
function meter(db) {
  const used = { read: 0, written: 0 };
  const count = (r) => { used.read += r.meta?.rows_read ?? 0; used.written += r.meta?.rows_written ?? 0; return r; };
  return {
    used,
    async all(sql, ...args) { return count(await db.prepare(sql).bind(...args).all()).results; },
    async get(sql, ...args) { return (await this.all(sql, ...args))[0] ?? null; },
    async run(sql, ...args) { return count(await db.prepare(sql).bind(...args).run()); },
  };
}

const today = () => new Date().toISOString().slice(0, 10);
const now = () => Date.now();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const random = (n = 32) => hex(crypto.getRandomValues(new Uint8Array(n)));
const sha256 = async (s) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));

// Şifrenin ağır hesabı (PBKDF2) tarayıcıda yapılır, çünkü ücretsiz planda istek başına
// 10 ms işlemci sınırı var. Sunucuya şifre değil bu anahtar gelir; burada tuzlanıp tekrar özetlenir.
const hashKey = (key, salt) => sha256(salt + key);
const needKey = (key) => (typeof key === 'string' && /^[a-f0-9]{64}$/.test(key) ? key : fail(400, 'Şifre okunamadı.'));

// Sayaç sınırdaysa hiçbir şey yazmaz ve satır döndürmez: istek reddedilir.
async function takeRequest(db) {
  const row = await db.get(
    `INSERT INTO usage (day, requests, reads, writes) VALUES (?, 1, 0, 0)
     ON CONFLICT(day) DO UPDATE SET requests = requests + 1
     WHERE requests < ? AND reads < ? AND writes < ?
     RETURNING requests`,
    today(), LIMITS.requestsPerDay, LIMITS.rowsReadPerDay, LIMITS.rowsWrittenPerDay);
  if (!row) fail(429, 'Sitenin günlük kullanım sınırı doldu. Yarın tekrar dene.');
}

async function reserveStorage(db, bytes) {
  const row = await db.get(
    `UPDATE meta SET v = v + ? WHERE k = 'bytes' AND v + ? <= ? RETURNING v`,
    bytes, bytes, LIMITS.storageBytes);
  if (!row) fail(507, 'Depolama sınırı doldu. Admin eski proje veya ödevleri silmeli.');
}
const releaseStorage = (db, bytes) => db.run(`UPDATE meta SET v = MAX(0, v - ?) WHERE k = 'bytes'`, bytes);

function text(value, name, max, { optional = false } = {}) {
  if (value === undefined || value === '') { if (optional) return ''; fail(400, `${name} boş olamaz.`); }
  if (typeof value !== 'string' || value.length > max) fail(400, `${name} en fazla ${max} karakter olabilir.`);
  return value.trim();
}

function cleanFiles(files, maxBytes = LIMITS.uploadBytes) {
  if (!Array.isArray(files) || !files.length) fail(400, 'En az bir dosya seç.');
  if (files.length > LIMITS.filesPerUpload) fail(413, `Tek seferde en fazla ${LIMITS.filesPerUpload} dosya.`);
  const enc = new TextEncoder();
  let bytes = 0;
  const seen = new Set();
  const out = files.map((f) => {
    if (typeof f?.name !== 'string' || typeof f?.content !== 'string') fail(400, 'Dosya okunamadı.');
    const name = f.name.replaceAll('\\', '/').replace(/^\/+/, '');
    if (!name || name.length > 200 || name.split('/').includes('..') || seen.has(name)) fail(400, `Geçersiz dosya adı: ${f.name}`);
    seen.add(name);
    if (f.content.includes('\0')) fail(400, `Yalnızca kod/metin dosyası yüklenebilir: ${name}`);
    const size = enc.encode(f.content).length;
    if (size > LIMITS.fileBytes) fail(413, `${name} çok büyük (en fazla ${LIMITS.fileBytes / 1024} KB).`);
    bytes += size + enc.encode(name).length;
    return { name, content: f.content };
  });
  if (bytes > maxBytes) fail(413, `Yükleme çok büyük (toplam en fazla ${maxBytes / 1024} KB).`);
  return { files: out, bytes };
}

// Yeni şifre bütün açık oturumları kapatır.
async function setPassword(db, user, key) {
  const salt = random(16);
  await db.run('UPDATE users SET salt = ?, hash = ? WHERE id = ?', salt, await hashKey(key, salt), user.id);
  await db.run('DELETE FROM sessions WHERE user_id = ?', user.id);
  await db.run('DELETE FROM fails WHERE username = ?', user.username);
}

const publicUser = (u) => ({ id: u.id, username: u.username, name: u.name, role: u.role });
const needUser = (ctx) => ctx.user ?? fail(401, 'Önce giriş yap.');
const needAdmin = (ctx) => (needUser(ctx).role === 'admin' ? ctx.user : fail(403, 'Bu işlem yalnızca adminler için.'));

async function startSession(ctx, user) {
  const token = random();
  await ctx.db.run('DELETE FROM sessions WHERE user_id = ? AND expires < ?', user.id, now());
  await ctx.db.run('INSERT INTO sessions (token_hash, user_id, expires) VALUES (?, ?, ?)',
    await sha256(token), user.id, now() + SESSION_DAYS * 864e5);
  ctx.cookie = sessionCookie(ctx, token, SESSION_DAYS * 86400);
  return publicUser(user);
}
const sessionCookie = (ctx, value, age) =>
  `session=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${ctx.url.protocol === 'https:' ? '; Secure' : ''}`;

async function portfolio(db, userId) {
  const user = await db.get('SELECT * FROM users WHERE id = ?', userId) ?? fail(404, 'Öğrenci bulunamadı.');
  const rows = await db.all(
    `SELECT a.id, a.title, a.type, a.due, MAX(s.score) AS best, COUNT(s.id) AS attempts, MIN(s.created) AS first
     FROM assignments a LEFT JOIN submissions s ON s.assignment_id = a.id AND s.user_id = ?
     GROUP BY a.id ORDER BY a.id DESC`, userId);
  const projects = await db.all(
    `SELECT p.id, p.name, COUNT(v.id) AS versions FROM versions v JOIN projects p ON p.id = v.project_id
     WHERE v.user_id = ? GROUP BY p.id ORDER BY p.id DESC`, userId);
  const done = rows.filter((r) => r.attempts > 0);
  return {
    user: publicUser(user),
    average: done.length ? Math.round(done.reduce((n, r) => n + r.best, 0) / done.length) : null,
    completed: done.length, total: rows.length, assignments: rows, projects,
  };
}

const routes = [];
const route = (method, pattern, fn) => routes.push({ method, re: new RegExp(`^${pattern.replace(/:\w+/g, '(\\d+)')}$`), fn });

route('GET', '/api/me', (ctx) => ({ user: ctx.user ? publicUser(ctx.user) : null, limits: LIMITS, version: APP_VERSION }));

route('POST', '/api/register', async (ctx) => {
  const { db, env, body } = ctx;
  if (!env.TEAM_CODE || !env.ADMIN_CODE) fail(500, 'TEAM_CODE ve ADMIN_CODE ayarlanmamış.');
  const role = body.code === env.ADMIN_CODE ? 'admin' : body.code === env.TEAM_CODE ? 'student' : fail(403, 'Takım kodu yanlış.');
  const username = text(body.username, 'Kullanıcı adı', 30).toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(username)) fail(400, 'Kullanıcı adı 3-30 karakter: a-z, 0-9, nokta, tire.');
  const name = text(body.name, 'Ad', 60);
  const key = needKey(body.key);
  if ((await db.get('SELECT COUNT(*) AS n FROM users')).n >= LIMITS.users) fail(409, 'Üye sınırı doldu.');
  if (await db.get('SELECT id FROM users WHERE username = ?', username)) fail(409, 'Bu kullanıcı adı alınmış.');
  const salt = random(16);
  const user = await db.get(
    'INSERT INTO users (username, name, role, salt, hash, created) VALUES (?, ?, ?, ?, ?, ?) RETURNING *',
    username, name, role, salt, await hashKey(key, salt), now());
  return startSession(ctx, user);
});

route('POST', '/api/login', async (ctx) => {
  const { db, body } = ctx;
  const username = text(body.username, 'Kullanıcı adı', 30).toLowerCase();
  const key = needKey(body.key);
  const fails = await db.get('SELECT n FROM fails WHERE day = ? AND username = ?', today(), username);
  if (fails && fails.n >= LIMITS.loginFailsPerDay) fail(429, 'Çok fazla hatalı deneme. Yarın tekrar dene.');
  const user = await db.get('SELECT * FROM users WHERE username = ?', username);
  if (!user || (await hashKey(key, user.salt)) !== user.hash) {
    if (user) await db.run('INSERT INTO fails (day, username, n) VALUES (?, ?, 1) ON CONFLICT(day, username) DO UPDATE SET n = n + 1', today(), username);
    fail(401, 'Kullanıcı adı veya şifre yanlış.');
  }
  return startSession(ctx, user);
});

route('POST', '/api/logout', async (ctx) => {
  if (ctx.token) await ctx.db.run('DELETE FROM sessions WHERE token_hash = ?', await sha256(ctx.token));
  ctx.cookie = sessionCookie(ctx, '', 0);
  return {};
});

route('POST', '/api/password', async (ctx) => {
  const user = needUser(ctx);
  if ((await hashKey(needKey(ctx.body.oldKey), user.salt)) !== user.hash) fail(403, 'Şu anki şifren yanlış.');
  await setPassword(ctx.db, user, needKey(ctx.body.key));
  return startSession(ctx, user);
});

// --- Ödevler ---
route('GET', '/api/assignments', async (ctx) => {
  const user = needUser(ctx);
  return ctx.db.all(
    `SELECT a.id, a.title, a.type, a.due, a.max_attempts, MAX(s.score) AS best, COUNT(s.id) AS attempts
     FROM assignments a LEFT JOIN submissions s ON s.assignment_id = a.id AND s.user_id = ?
     GROUP BY a.id ORDER BY a.id DESC`, user.id);
});

route('POST', '/api/assignments', async (ctx) => {
  needAdmin(ctx);
  const { db, body } = ctx;
  const title = text(body.title, 'Başlık', 100);
  const description = text(body.description, 'Açıklama', 4000, { optional: true });
  if (!TYPES.includes(body.type)) fail(400, 'Robot kodu mu, kod (IntelliJ) mi seç.');
  const max = body.maxAttempts;
  if (!Number.isInteger(max) || max < 1 || max > 20) fail(400, 'Deneme hakkı 1-20 arasında olmalı.');
  const due = body.due ?? null;
  if (due !== null && (!Number.isInteger(due) || due < now() - 864e5 || due > now() + 2 * 365 * 864e5)) fail(400, 'Teslim tarihi geçerli değil.');
  const problem = validateChecks(body.checks);
  if (problem) fail(400, problem);
  const checks = body.checks.map((c) => ({ kind: c.kind, label: c.label.trim(), value: c.kind === 'similarity' ? '' : c.value, points: c.points }));
  const { files, bytes } = cleanFiles(body.files, LIMITS.homeworkBytes);
  const answerSketch = sketchFiles(files);
  // Cevap anahtarı kendi listesinden 100 alamıyorsa listede yazım hatası vardır.
  const own = grade(checks, answerSketch, files);
  if (own.score !== 100) {
    const missed = own.results.filter((r) => r.earned < r.points).map((r) => r.label).join(', ');
    fail(400, `Cevap dosyan kendi listesinden ${own.score} aldı. Kontrol et: ${missed}`);
  }
  if ((await db.get('SELECT COUNT(*) AS n FROM assignments')).n >= LIMITS.assignments) fail(409, 'Ödev sınırı doldu.');
  await reserveStorage(db, bytes);
  return db.get(
    `INSERT INTO assignments (title, description, type, checks, answer, sketch, max_attempts, bytes, created, due)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    title, description, body.type, JSON.stringify(checks), JSON.stringify(files), JSON.stringify(answerSketch), max, bytes, now(), due);
});

route('GET', '/api/assignments/:id', async (ctx, id) => {
  const user = needUser(ctx);
  const a = await ctx.db.get('SELECT * FROM assignments WHERE id = ?', id) ?? fail(404, 'Ödev bulunamadı.');
  // Admin, ?student=ID ile bir öğrencinin teslimlerini açar.
  const asked = Number(ctx.url.searchParams.get('student')) || user.id;
  if (asked !== user.id) needAdmin(ctx);
  const student = asked === user.id ? null
    : await ctx.db.get('SELECT id, name FROM users WHERE id = ?', asked) ?? fail(404, 'Öğrenci bulunamadı.');
  const submissions = await ctx.db.all(
    'SELECT id, score, results, files, created FROM submissions WHERE assignment_id = ? AND user_id = ? ORDER BY id DESC', id, asked);
  const out = { student,
    id: a.id, title: a.title, description: a.description, type: a.type, maxAttempts: a.max_attempts, due: a.due,
    submissions: submissions.map((s) => ({ ...s, results: JSON.parse(s.results), files: JSON.parse(s.files) })),
  };
  // Cevap anahtarı ve aranan metinler yalnızca adminlere gider.
  if (user.role === 'admin') {
    out.checks = JSON.parse(a.checks);
    out.answer = JSON.parse(a.answer);
    out.class = await ctx.db.all(
      `SELECT u.id, u.name, MAX(s.score) AS best, COUNT(s.id) AS attempts, MIN(s.created) AS first
       FROM submissions s JOIN users u ON u.id = s.user_id WHERE s.assignment_id = ? GROUP BY u.id ORDER BY best DESC`, id);
  }
  return out;
});

route('POST', '/api/assignments/:id/submit', async (ctx, id) => {
  const user = needUser(ctx);
  const { db, body } = ctx;
  const a = await db.get('SELECT type, checks, sketch, max_attempts FROM assignments WHERE id = ?', id) ?? fail(404, 'Ödev bulunamadı.');
  if (body.type !== a.type) fail(400, `Bu ödev "${a.type === 'robot' ? 'Robot kodu' : 'Kod (IntelliJ)'}" ödevi. Yüklerken onu seç.`);
  const used = (await db.get('SELECT COUNT(*) AS n FROM submissions WHERE assignment_id = ? AND user_id = ?', id, user.id)).n;
  if (used >= a.max_attempts) fail(409, 'Bu ödev için deneme hakkın bitti.');
  const daily = (await db.get('SELECT COUNT(*) AS n FROM submissions WHERE user_id = ? AND created > ?', user.id, now() - 864e5)).n;
  if (daily >= LIMITS.submissionsPerUserPerDay) fail(429, 'Günlük yükleme sınırına ulaştın.');
  const { files, bytes } = cleanFiles(body.files, LIMITS.homeworkBytes);
  if (!files.some((f) => f.name.toLowerCase().endsWith('.java'))) fail(400, 'En az bir .java dosyası olmalı.');
  const { score, results } = grade(JSON.parse(a.checks), JSON.parse(a.sketch), files);
  await reserveStorage(db, bytes);
  await db.run(
    'INSERT INTO submissions (assignment_id, user_id, score, results, files, bytes, created) VALUES (?, ?, ?, ?, ?, ?, ?)',
    id, user.id, score, JSON.stringify(results), JSON.stringify(files), bytes, now());
  return { score, results };
});

// Admin teslimi inceledikten sonra kod dosyaları silinir; not, puan dökümü ve portfolyo kalır. Geri alınamaz.
route('POST', '/api/assignments/:id/review', async (ctx, id) => {
  needAdmin(ctx);
  const student = Number.isInteger(ctx.body.student) ? ctx.body.student : fail(400, 'Öğrenci seçilmedi.');
  const s = await ctx.db.get('SELECT COALESCE(SUM(bytes), 0) AS n FROM submissions WHERE assignment_id = ? AND user_id = ?', id, student);
  await ctx.db.run(`UPDATE submissions SET files = '[]', bytes = 0 WHERE assignment_id = ? AND user_id = ? AND bytes > 0`, id, student);
  await releaseStorage(ctx.db, s.n);
  return { freed: s.n };
});

route('DELETE', '/api/assignments/:id', async (ctx, id) => {
  needAdmin(ctx);
  const a = await ctx.db.get('SELECT bytes FROM assignments WHERE id = ?', id) ?? fail(404, 'Ödev bulunamadı.');
  const s = await ctx.db.get('SELECT COALESCE(SUM(bytes), 0) AS n FROM submissions WHERE assignment_id = ?', id);
  await ctx.db.run('DELETE FROM submissions WHERE assignment_id = ?', id);
  await ctx.db.run('DELETE FROM assignments WHERE id = ?', id);
  await releaseStorage(ctx.db, a.bytes + s.n);
  return {};
});

// --- Projects ---
route('GET', '/api/projects', async (ctx) => {
  needUser(ctx);
  return ctx.db.all(
    `SELECT p.id, p.name, p.description, p.type, u.name AS owner, COUNT(v.id) AS versions, MAX(v.created) AS updated
     FROM projects p JOIN users u ON u.id = p.owner_id LEFT JOIN versions v ON v.project_id = p.id
     GROUP BY p.id ORDER BY COALESCE(MAX(v.created), p.created) DESC`);
});

route('POST', '/api/projects', async (ctx) => {
  const user = needUser(ctx);
  const name = text(ctx.body.name, 'Proje adı', 60);
  const description = text(ctx.body.description, 'Açıklama', 500, { optional: true });
  if (!TYPES.includes(ctx.body.type)) fail(400, 'Robot kodu mu, kod (IntelliJ) mi seç.');
  if ((await ctx.db.get('SELECT COUNT(*) AS n FROM projects')).n >= LIMITS.projects) fail(409, 'Proje sınırı doldu.');
  return ctx.db.get('INSERT INTO projects (name, description, type, owner_id, created) VALUES (?, ?, ?, ?, ?) RETURNING id',
    name, description, ctx.body.type, user.id, now());
});

route('GET', '/api/projects/:id', async (ctx, id) => {
  const user = needUser(ctx);
  const p = await ctx.db.get('SELECT p.*, u.name AS owner FROM projects p JOIN users u ON u.id = p.owner_id WHERE p.id = ?', id)
    ?? fail(404, 'Proje bulunamadı.');
  const versions = await ctx.db.all(
    'SELECT v.id, v.message, v.created, u.name AS author FROM versions v JOIN users u ON u.id = v.user_id WHERE v.project_id = ? ORDER BY v.id DESC', id);
  return { ...p, canDelete: user.role === 'admin' || user.id === p.owner_id, versions };
});

route('GET', '/api/versions/:id', async (ctx, id) => {
  needUser(ctx);
  const v = await ctx.db.get('SELECT id, files FROM versions WHERE id = ?', id) ?? fail(404, 'Sürüm bulunamadı.');
  return { id: v.id, files: JSON.parse(v.files) };
});

route('POST', '/api/projects/:id/versions', async (ctx, id) => {
  const user = needUser(ctx);
  const { db, body } = ctx;
  if (!(await db.get('SELECT id FROM projects WHERE id = ?', id))) fail(404, 'Proje bulunamadı.');
  const message = text(body.message, 'Ne değişti', 200);
  const daily = (await db.get('SELECT COUNT(*) AS n FROM versions WHERE user_id = ? AND created > ?', user.id, now() - 864e5)).n;
  if (daily >= LIMITS.versionsPerUserPerDay) fail(429, 'Günlük yükleme sınırına ulaştın.');
  const { files, bytes } = cleanFiles(body.files);
  await reserveStorage(db, bytes);
  return db.get('INSERT INTO versions (project_id, user_id, message, files, bytes, created) VALUES (?, ?, ?, ?, ?, ?) RETURNING id',
    id, user.id, message, JSON.stringify(files), bytes, now());
});

route('DELETE', '/api/projects/:id', async (ctx, id) => {
  const user = needUser(ctx);
  const p = await ctx.db.get('SELECT owner_id FROM projects WHERE id = ?', id) ?? fail(404, 'Proje bulunamadı.');
  if (user.role !== 'admin' && user.id !== p.owner_id) fail(403, 'Yalnızca proje sahibi veya admin silebilir.');
  const v = await ctx.db.get('SELECT COALESCE(SUM(bytes), 0) AS n FROM versions WHERE project_id = ?', id);
  await ctx.db.run('DELETE FROM versions WHERE project_id = ?', id);
  await ctx.db.run('DELETE FROM projects WHERE id = ?', id);
  await releaseStorage(ctx.db, v.n);
  return {};
});

// --- Portfolyo ve admin ---
route('GET', '/api/portfolio', (ctx) => portfolio(ctx.db, needUser(ctx).id));
route('GET', '/api/students/:id', (ctx, id) => { needAdmin(ctx); return portfolio(ctx.db, id); });

route('POST', '/api/students/:id/password', async (ctx, id) => {
  needAdmin(ctx);
  const user = await ctx.db.get('SELECT * FROM users WHERE id = ?', id) ?? fail(404, 'Öğrenci bulunamadı.');
  if (user.role !== 'student') fail(403, 'Yalnızca öğrencilere geçici şifre verilebilir.');
  await setPassword(ctx.db, user, needKey(ctx.body.key));
  return {};
});

route('GET', '/api/students', async (ctx) => {
  needAdmin(ctx);
  const students = await ctx.db.all(`SELECT id, name, username FROM users WHERE role = 'student' ORDER BY name`);
  const assignments = await ctx.db.all('SELECT id, title, due FROM assignments ORDER BY id');
  const best = await ctx.db.all('SELECT user_id, assignment_id, MAX(score) AS best, MIN(created) AS first FROM submissions GROUP BY user_id, assignment_id');
  const byUser = new Map(students.map((s) => [s.id, {}]));
  const due = new Map(assignments.map((a) => [a.id, a.due])), late = new Map(students.map((s) => [s.id, []]));
  for (const b of best) { const row = byUser.get(b.user_id); if (!row) continue; row[b.assignment_id] = b.best; if (due.get(b.assignment_id) && b.first > due.get(b.assignment_id)) late.get(b.user_id).push(b.assignment_id); }
  return {
    assignments,
    students: students.map((s) => {
      const scores = byUser.get(s.id), list = Object.values(scores);
      return { ...s, scores, late: late.get(s.id), completed: list.length, average: list.length ? Math.round(list.reduce((n, x) => n + x, 0) / list.length) : null };
    }),
  };
});

// "Ne olup bitti": verilen andan sonraki olaylar. Kod ve sonuç sütunları okunmaz.
// Öğrenci yalnızca yeni ödevleri ve proje sürümlerini görür, başkasının notunu asla.
route('GET', '/api/activity', async (ctx) => {
  const user = needUser(ctx);
  const since = Math.max(0, Number(ctx.url.searchParams.get('since')) || 0);
  const versions = await ctx.db.all(
    `SELECT v.created AS at, u.name AS who, p.name AS title, v.message, p.id FROM versions v
     JOIN users u ON u.id = v.user_id JOIN projects p ON p.id = v.project_id
     WHERE v.created > ? AND v.user_id != ? ORDER BY v.created DESC LIMIT 50`, since, user.id);
  const items = versions.map((v) => ({ ...v, type: 'version' }));
  if (user.role === 'admin') {
    const submissions = await ctx.db.all(
      `SELECT s.created AS at, u.name AS who, a.title, s.score, a.id, s.user_id AS student, a.due FROM submissions s
       JOIN users u ON u.id = s.user_id JOIN assignments a ON a.id = s.assignment_id
       WHERE s.created > ? AND s.user_id != ? ORDER BY s.created DESC LIMIT 50`, since, user.id);
    const members = await ctx.db.all(`SELECT created AS at, name AS who, id FROM users WHERE created > ? AND role = 'student'`, since);
    items.push(...submissions.map(({ due, ...s }) => ({ ...s, type: 'submission', late: !!due && s.at > due })),
      ...members.map((m) => ({ ...m, type: 'member' })));
  } else {
    const assignments = await ctx.db.all('SELECT created AS at, title, id FROM assignments WHERE created > ?', since);
    items.push(...assignments.map((a) => ({ ...a, type: 'assignment' })));
  }
  items.sort((a, b) => b.at - a.at);
  return { items: items.slice(0, 60), cursor: items[0]?.at ?? since };
});

route('GET', '/api/usage', async (ctx) => {
  needAdmin(ctx);
  const day = await ctx.db.get('SELECT requests, reads, writes FROM usage WHERE day = ?', today());
  const bytes = (await ctx.db.get(`SELECT v FROM meta WHERE k = 'bytes'`)).v;
  return [
    { label: 'Bugünkü istek', used: day.requests, limit: LIMITS.requestsPerDay },
    { label: 'Bugün okunan satır', used: day.reads, limit: LIMITS.rowsReadPerDay },
    { label: 'Bugün yazılan satır', used: day.writes, limit: LIMITS.rowsWrittenPerDay },
    { label: 'Depolama', used: bytes, limit: LIMITS.storageBytes, mb: true },
  ];
});

async function readBody(request, url) {
  if (request.method === 'GET') return {};
  // Başka sitelerden sahte istek gönderilmesini engeller.
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) fail(403, 'İzin verilmeyen kaynak.');
  if (!request.headers.get('content-type')?.startsWith('application/json')) fail(415, 'JSON bekleniyor.');
  const max = LIMITS.uploadBytes * 3;
  if (Number(request.headers.get('content-length') ?? 0) > max) fail(413, 'Yükleme çok büyük.');
  const raw = await request.text();
  if (raw.length > max) fail(413, 'Yükleme çok büyük.');
  let body;
  try { body = JSON.parse(raw || '{}'); } catch { fail(400, 'İstek okunamadı.'); }
  return body && typeof body === 'object' ? body : fail(400, 'İstek okunamadı.');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const relayed = await relay(request, env, url);
    if (relayed) return relayed;
    const db = meter(env.DB);
    const ctx = { env, url, db, user: null, cookie: null };
    let status = 200, data, counted = false;
    try {
      const match = routes.map((r) => ({ r, m: r.method === request.method && url.pathname.match(r.re) })).find((x) => x.m);
      if (!match) fail(404, 'Bulunamadı.');
      await takeRequest(db);
      counted = true;
      ctx.body = await readBody(request, url);
      ctx.token = request.headers.get('cookie')?.match(/(?:^|;\s*)session=([a-f0-9]{64})/)?.[1];
      if (ctx.token) {
        ctx.user = await db.get(
          'SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires > ?',
          await sha256(ctx.token), now());
      }
      data = await match.r.fn(ctx, ...match.m.slice(1).map(Number));
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      status = e instanceof HttpError ? e.status : 500;
      data = { error: e instanceof HttpError ? e.message : 'Beklenmeyen bir hata oldu.' };
    }
    if (counted) {
      // +1: bu güncellemenin kendisi
      await db.run('UPDATE usage SET reads = reads + ?, writes = writes + ? WHERE day = ?', db.used.read + 1, db.used.written + 1, today());
    }
    const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
    if (ctx.cookie) headers['set-cookie'] = ctx.cookie;
    return new Response(JSON.stringify(data), { status, headers });
  },
};
