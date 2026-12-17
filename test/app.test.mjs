import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import { localD1 } from '../local.mjs';
import { grade, sketchFiles, validateChecks } from '../src/grade.js';
import { LIMITS } from '../src/limits.js';

const env = () => ({ DB: localD1(), TEAM_CODE: 'takim', ADMIN_CODE: 'patron' });

function client(e) {
  let cookie = '';
  return async (path, method = 'GET', body, headers = {}) => {
    const res = await worker.fetch(new Request('https://x.test/api' + path, {
      method, headers: { cookie, 'content-type': 'application/json', ...headers },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    }), e);
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json() };
  };
}
const register = (c, username, code) => c('/register', 'POST', { username, name: username, key: 'ab'.repeat(32), code });

const answer = [{ name: 'Main.java', content: 'public class Main { void f(){ for (int i=0;i<3;i++) System.out.println(i); } }' }];
const checks = [
  { kind: 'contains', label: 'for döngüsü', value: 'for (', points: 60 },
  { kind: 'file', label: 'Main.java', value: 'Main.java', points: 40 },
];
const assignment = { title: 'Döngü', description: '', type: 'java', maxAttempts: 2, checks, files: answer };

test('notlama yorumları saymaz ve kelimenin parçasını eşlemez', () => {
  const c = [{ kind: 'contains', label: 'for', value: 'for', points: 100 }];
  assert.equal(grade(c, [], [{ name: 'A.java', content: '// for\n/* for */ String s = "for"; format();' }]).score, 0);
  assert.equal(grade(c, [], [{ name: 'A.java', content: 'for(;;){}' }]).score, 100);
});

test('benzerlik maddesi aynı koda tam puan, alakasıza sıfır verir', () => {
  const c = [{ kind: 'similarity', label: 'benzerlik', value: '', points: 100 }];
  assert.equal(grade(c, sketchFiles(answer), answer).score, 100);
  assert.equal(grade(c, sketchFiles(answer), [{ name: 'A.java', content: 'import x.y.z;' }]).score, 0);
});

test('puanlar 100 etmezse reddedilir', () => {
  assert.match(validateChecks([{ kind: 'file', label: 'a', value: 'a', points: 50 }]), /100/);
  assert.equal(validateChecks(checks), null);
});

test('uçtan uca: admin ödev açar, öğrenci yükler, portfolyo oluşur, cevap gizli kalır', async () => {
  const e = env();
  const admin = client(e), student = client(e);
  assert.equal((await register(admin, 'hoca', 'patron')).data.role, 'admin');
  assert.equal((await register(student, 'ali', 'takim')).data.role, 'student');
  assert.equal((await register(client(e), 'yabanci', 'yanlis')).status, 403);
  assert.equal((await student('/assignments', 'POST', assignment)).status, 403);
  const { data: { id } } = await admin('/assignments', 'POST', assignment);

  const seen = (await student(`/assignments/${id}`)).data;
  assert.equal(seen.answer, undefined);
  assert.equal(seen.checks, undefined);
  assert.equal((await student('/students')).status, 403);

  const files = [{ name: 'Main.java', content: 'class Main {}' }];
  assert.equal((await student(`/assignments/${id}/submit`, 'POST', { type: 'robot', files })).status, 400);
  assert.equal((await student(`/assignments/${id}/submit`, 'POST', { type: 'java', files })).data.score, 40);
  assert.equal((await student(`/assignments/${id}/submit`, 'POST', { type: 'java', files: answer })).data.score, 100);
  assert.equal((await student(`/assignments/${id}/submit`, 'POST', { type: 'java', files: answer })).status, 409);

  assert.equal((await student('/portfolio')).data.average, 100);
  const list = (await admin('/students')).data.students;
  assert.deepEqual([list[0].completed, list[0].average, list[0].scores[id]], [1, 100, 100]);

  // Admin öğrencinin kodunu görür, öğrenci başkasınınkini göremez.
  const other = (await admin(`/assignments/${id}?student=${list[0].id}`)).data;
  assert.equal(other.student.name, 'ali');
  assert.equal(other.submissions[1].files[0].content, 'class Main {}');
  assert.equal((await student(`/assignments/${id}?student=1`)).status, 403);

  // Giriş: yanlış anahtar reddedilir, doğrusu kabul edilir.
  const again = client(e);
  assert.equal((await again('/login', 'POST', { username: 'ali', key: 'cd'.repeat(32) })).status, 401);
  assert.equal((await again('/login', 'POST', { username: 'ali', key: 'ab'.repeat(32) })).data.name, 'ali');
});

test('geç teslim işaretlenir, puan kırılmaz; admin geçici şifre verir, öğrenci değiştirir', async () => {
  const e = env();
  const admin = client(e), student = client(e);
  const [k1, k2, k3] = ['ab', 'cd', 'ef'].map((x) => x.repeat(32));
  await register(admin, 'hoca', 'patron');
  await register(student, 'ali', 'takim');
  assert.equal((await admin('/assignments', 'POST', { ...assignment, due: 5 })).status, 400);
  const { data: { id } } = await admin('/assignments', 'POST', { ...assignment, due: Date.now() - 1000 });
  assert.equal((await student(`/assignments/${id}/submit`, 'POST', { type: 'java', files: answer })).data.score, 100);
  assert.deepEqual((await admin('/students')).data.students[0].late, [id]);

  assert.equal((await student('/students/2/password', 'POST', { key: k2 })).status, 403);
  assert.equal((await admin('/students/1/password', 'POST', { key: k2 })).status, 403);
  assert.equal((await admin('/students/2/password', 'POST', { key: k2 })).status, 200);
  assert.equal((await student('/portfolio')).status, 401);
  assert.equal((await student('/login', 'POST', { username: 'ali', key: k1 })).status, 401);
  assert.equal((await student('/login', 'POST', { username: 'ali', key: k2 })).status, 200);
  assert.equal((await student('/password', 'POST', { oldKey: k1, key: k3 })).status, 403);
  assert.equal((await student('/password', 'POST', { oldKey: k2, key: k3 })).status, 200);
  assert.equal((await student('/portfolio')).data.average, 100);
});

test('cevap anahtarı kendi listesinden 100 alamazsa ödev açılmaz', async () => {
  const admin = client(env());
  await register(admin, 'hoca', 'patron');
  const r = await admin('/assignments', 'POST', { ...assignment, checks: [{ kind: 'contains', label: 'while', value: 'while (', points: 100 }] });
  assert.equal(r.status, 400);
});

test('projeler: sürüm yükleme, açma, silince depolama geri gelir', async () => {
  const e = env();
  const admin = client(e), student = client(e);
  await register(admin, 'hoca', 'patron');
  await register(student, 'ali', 'takim');
  const { data: { id } } = await student('/projects', 'POST', { name: 'Drive', type: 'robot' });
  const v = await student(`/projects/${id}/versions`, 'POST', { message: 'ilk', files: answer });
  assert.equal((await admin(`/versions/${v.data.id}`)).data.files[0].name, 'Main.java');
  assert.ok((await admin('/usage')).data[3].used > 0);
  assert.equal((await student(`/projects/${id}`, 'DELETE')).status, 200);
  assert.equal((await admin('/usage')).data[3].used, 0);
});

test('sınırlar aşılamaz: büyük dosya, depolama, günlük istek, yabancı kaynak', async () => {
  const e = env();
  const c = client(e);
  await register(c, 'ali', 'takim');
  const { data: { id } } = await c('/projects', 'POST', { name: 'P', type: 'java' });
  const upload = (content) => c(`/projects/${id}/versions`, 'POST', { message: 'm', files: [{ name: 'A.java', content }] });
  assert.equal((await upload('a'.repeat(LIMITS.fileBytes + 1))).status, 413);
  const db = e.DB.prepare(`UPDATE meta SET v = ? WHERE k = 'bytes'`);
  await db.bind(LIMITS.storageBytes - 3).run();
  assert.equal((await upload('class A {}')).status, 507);
  assert.equal((await c('/projects', 'POST', { name: 'Q', type: 'java' }, { origin: 'https://kotu.example' })).status, 403);
  await e.DB.prepare('UPDATE usage SET requests = ?').bind(LIMITS.requestsPerDay).run();
  assert.equal((await c('/projects')).status, 429);
  assert.equal((await c('/projects')).status, 429);
  const row = (await e.DB.prepare('SELECT requests FROM usage').bind().all()).results[0];
  assert.equal(row.requests, LIMITS.requestsPerDay);
});

test('yenilikler: admin teslimi ve notu görür, öğrenci başkasının notunu göremez, imleç yalnız yenileri getirir', async () => {
  const e = env();
  const admin = client(e), ali = client(e), can = client(e);
  await register(admin, 'hoca', 'patron');
  await register(ali, 'ali', 'takim');
  await register(can, 'can', 'takim');
  const { data: { id } } = await admin('/assignments', 'POST', assignment);
  await ali(`/assignments/${id}/submit`, 'POST', { type: 'java', files: answer });

  const first = (await admin('/activity?since=0')).data;
  const sub = first.items.find((x) => x.type === 'submission');
  assert.deepEqual([sub.who, sub.title, sub.score, sub.late], ['ali', 'Döngü', 100, false]);
  assert.equal(first.items.filter((x) => x.type === 'member').length, 2);
  assert.equal((await admin(`/activity?since=${first.cursor}`)).data.items.length, 0);

  const student = (await can('/activity?since=0')).data.items;
  assert.deepEqual(student.map((x) => x.type), ['assignment']);
  assert.ok(!JSON.stringify(student).includes('score'));
  assert.equal((await client(e)('/activity?since=0')).status, 401);
});

test('kontrol edilen teslimin kodu silinir, not kalır, depolama geri gelir; öğrenci silemez', async () => {
  const e = env();
  const admin = client(e), ali = client(e);
  await register(admin, 'hoca', 'patron');
  const { data: me } = await register(ali, 'ali', 'takim');
  const { data: { id } } = await admin('/assignments', 'POST', assignment);
  const used = async () => (await admin('/usage')).data.find((u) => u.mb).used;
  const before = await used();
  await ali(`/assignments/${id}/submit`, 'POST', { type: 'java', files: answer });
  assert.ok(await used() > before);
  assert.equal((await ali(`/assignments/${id}/review`, 'POST', { student: me.id })).status, 403);
  assert.ok((await admin(`/assignments/${id}/review`, 'POST', { student: me.id })).data.freed > 0);
  assert.equal(await used(), before);
  const [s] = (await ali(`/assignments/${id}`)).data.submissions;
  assert.deepEqual([s.files.length, s.score, s.results.length], [0, 100, 2]);
  assert.equal((await admin(`/assignments/${id}/review`, 'POST', { student: me.id })).data.freed, 0);
  assert.equal(await used(), before);
});
