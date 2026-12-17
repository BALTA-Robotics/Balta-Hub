// İsteğe bağlı takım sunucusu. Uygulamalar hep Cloudflare'e bağlanır; mod "server" ise istek sunucuya iletilir.
// Modlar: cloud (varsayılan), moving (sunucuya kopyalanıyor), server, returning (geri kopyalanıyor).
import { APP_VERSION } from './limits.js';
import { readPage, writePage } from './move.js';

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
export const sha256 = async (s) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const error = (status, message) => json({ error: message }, status);
const DOWN = 'Takım sunucusuna ulaşılamıyor. Sunucu bilgisayarı açık ve internete bağlı mı?';

async function settings(DB) {
  try {
    const { results } = await DB.prepare('SELECT k, v FROM settings').bind().all();
    return Object.fromEntries(results.map((r) => [r.k, r.v]));
  } catch { return {}; } // tablo henüz yoksa her şey Cloudflare'de
}
const set = (DB, k, v) => DB.prepare('INSERT INTO settings (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').bind(k, String(v)).run();
const unset = (DB, like) => DB.prepare('DELETE FROM settings WHERE k LIKE ?').bind(like).run();

// Yalnızca ücretsiz Cloudflare tüneli adresi kabul edilir (denemede yerel adres de).
const validUrl = (env, url) => typeof url === 'string' && (/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(url)
  || (!!env.ALLOW_LOCAL_SERVER && /^http:\/\/127\.0\.0\.1:\d+$/.test(url)));

// Uygulamadan gelen yönetim istekleri admin koduyla yetkilenir: sunucu kapalıyken de çalışmalı.
async function checkAdminCode(env, code) {
  const day = new Date().toISOString().slice(0, 10);
  const { results } = await env.DB.prepare(`SELECT n FROM fails WHERE day = ? AND username = '#sunucu'`).bind(day).all();
  if (results[0]?.n >= 20) return error(429, 'Çok fazla hatalı deneme. Yarın tekrar dene.');
  if (env.ADMIN_CODE && code === env.ADMIN_CODE) return null;
  await env.DB.prepare(`INSERT INTO fails (day, username, n) VALUES (?, '#sunucu', 1) ON CONFLICT(day, username) DO UPDATE SET n = n + 1`).bind(day).run();
  return error(403, 'Admin kodu yanlış.');
}

async function control(request, env, url, s) {
  const { DB } = env;
  const mode = s.mode ?? 'cloud';
  const path = url.pathname.slice('/api/server/'.length);
  if (request.method === 'GET' && path === 'status') return json({ mode, seen: Number(s.seen) || null, problem: s.problem || null });
  if (request.method !== 'POST') return error(404, 'Bulunamadı.');
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) return error(403, 'İzin verilmeyen kaynak.');
  let body;
  try { body = JSON.parse((await request.text()) || '{}'); } catch { return error(400, 'İstek okunamadı.'); }

  if (path === 'start') {
    const refused = await checkAdminCode(env, body.adminCode);
    if (refused) return refused;
    if (mode !== 'cloud') return error(409, 'Takım zaten sunucuda ya da taşınıyor.');
    const found = s[`pending:${String(body.code).trim().toLowerCase()}`];
    if (!found) return error(404, 'Bu eşleştirme koduyla bekleyen sunucu yok. Sunucu açık mı?');
    const { hash, url: address } = JSON.parse(found);
    await set(DB, 'token', hash);
    await set(DB, 'url', address);
    await set(DB, 'problem', '');
    await set(DB, 'mode', 'moving');
    await unset(DB, 'pending:%');
    return json({ mode: 'moving' });
  }
  if (path === 'stop') {
    const refused = await checkAdminCode(env, body.adminCode);
    if (refused) return refused;
    // moving iptal edilirse Cloudflare verisine hiç dokunulmamıştır. force: sunucudaki yeni işler bırakılır.
    const next = body.force || mode === 'moving' || mode === 'cloud' ? 'cloud' : 'returning';
    await set(DB, 'problem', '');
    await set(DB, 'mode', next);
    return json({ mode: next });
  }

  // Buradan sonrası sunucunun kendisi içindir.
  if (typeof body.key !== 'string' || !/^[a-f0-9]{64}$/.test(body.key)) return error(403, 'Anahtar okunamadı.');
  const hash = await sha256(body.key);
  const paired = hash === s.token;
  if (path === 'hello') {
    if (!validUrl(env, body.url)) return error(400, 'Sunucu adresi geçerli değil.');
    if (paired) {
      if (body.url !== s.url) await set(DB, 'url', body.url);
      if (Date.now() - (Number(s.seen) || 0) > 5 * 60_000 || body.url !== s.url) await set(DB, 'seen', Date.now());
      return json({ state: mode });
    }
    if (Object.keys(s).filter((k) => k.startsWith('pending:')).length >= 10) await unset(DB, 'pending:%');
    await set(DB, `pending:${hash.slice(0, 6)}`, JSON.stringify({ hash, url: body.url }));
    return json({ state: 'pending' });
  }
  if (!paired) return error(403, 'Bu sunucu eşleştirilmemiş.');
  try {
    if (path === 'export' && mode === 'moving') return json(await readPage(DB, body.table, Number(body.after) || 0));
    if (path === 'import' && mode === 'returning') { await writePage(DB, body.table, body.rows, !!body.reset); return json({}); }
  } catch (e) { return error(400, e.message); }
  if (path === 'ready' && mode === 'moving') { await set(DB, 'mode', 'server'); await set(DB, 'seen', Date.now()); return json({}); }
  if (path === 'returned' && mode === 'returning') {
    // Geri kopyalama olmadıysa takım sunucuda kalır, neden gösterilir.
    await set(DB, 'problem', String(body.problem ?? '').slice(0, 200));
    await set(DB, 'mode', body.problem ? 'server' : 'cloud');
    return json({});
  }
  return error(409, 'Şu an bu işlem yapılamaz.');
}

async function forward(request, url, s) {
  if (request.method !== 'GET') {
    const origin = request.headers.get('origin');
    if (origin && origin !== url.origin) return error(403, 'İzin verilmeyen kaynak.');
  }
  // Sunucu yalnızca bu başlığı taşıyan istekleri kabul eder: tünel adresini bilen doğrudan giremez.
  const headers = { 'x-balta-proxy': s.token };
  for (const name of ['content-type', 'cookie']) if (request.headers.has(name)) headers[name] = request.headers.get(name);
  let res;
  try {
    res = await fetch(s.url + url.pathname + url.search, {
      method: request.method, headers, redirect: 'manual', signal: AbortSignal.timeout(25_000),
      body: request.method === 'GET' ? undefined : await request.arrayBuffer(),
    });
  } catch { return error(503, DOWN); }
  if (!res.headers.get('content-type')?.startsWith('application/json')) return error(503, DOWN);
  const out = new Headers({ 'content-type': res.headers.get('content-type'), 'cache-control': 'no-store' });
  if (res.headers.has('set-cookie')) out.set('set-cookie', res.headers.get('set-cookie'));
  // Uygulama güncellemesi sunucudaki koddan bağımsız olsun.
  if (url.pathname === '/api/me' && res.ok) return new Response(JSON.stringify({ ...await res.json(), version: APP_VERSION }), { status: res.status, headers: out });
  return new Response(res.body, { status: res.status, headers: out });
}

// null dönerse isteği Cloudflare'deki kod kendisi yanıtlar.
export async function relay(request, env, url) {
  if (!url.pathname.startsWith('/api/')) return null;
  const s = await settings(env.DB);
  if (url.pathname.startsWith('/api/server/')) return control(request, env, url, s);
  const mode = s.mode ?? 'cloud';
  if ((mode === 'moving' || mode === 'returning') && request.method !== 'GET') return error(503, 'Veriler taşınıyor. Birkaç dakika sonra tekrar dene.');
  return mode === 'server' || mode === 'returning' ? forward(request, url, s) : null;
}
