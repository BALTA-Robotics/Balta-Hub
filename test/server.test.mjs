import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import worker from '../src/worker.js';
import { LIMITS } from '../src/limits.js';
import { localD1 } from '../local.mjs';
import { startServer } from '../server/server.mjs';

const KEY = 'ab'.repeat(32), PUBLIC = 'https://x.test';
const answer = [{ name: 'Main.java', content: 'public class Main { void f(){ for(int i=0;i<3;i++){} } }' }];
const assignment = { title: 'Döngü', description: '', type: 'java', maxAttempts: 5, files: answer, checks: [{ kind: 'contains', label: 'for', value: 'for (', points: 100 }] };

test('sunucuya geçiş: veri kopyalanır, oturum sürer, istekler iletilir, geri dönünce yeni işler gelir', async () => {
  const saved = { ...LIMITS };
  const env = { DB: localD1(), TEAM_CODE: 'takim-kodu', ADMIN_CODE: 'admin-kodu', ALLOW_LOCAL_SERVER: '1' };
  // Cloudflare yerine geçen küçük HTTP sunucusu
  const front = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const r = await worker.fetch(new Request(PUBLIC + req.url, { method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined }), env);
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(await r.text());
  });
  await new Promise((ok) => front.listen(0, '127.0.0.1', ok));
  const client = () => {
    let cookie = '';
    return async (path, method = 'GET', body) => {
      const r = await worker.fetch(new Request(PUBLIC + '/api' + path, { method, headers: { cookie, 'content-type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) }), env);
      cookie = r.headers.get('set-cookie')?.split(';')[0] ?? cookie;
      return { status: r.status, data: await r.json() };
    };
  };
  const register = (c, username, code) => c('/register', 'POST', { username, name: username, key: 'cd'.repeat(32), code });
  const admin = client(), ali = client();
  await register(admin, 'hoca', 'admin-kodu');
  await register(ali, 'ali', 'takim-kodu');
  const { data: { id } } = await admin('/assignments', 'POST', assignment);
  // Sayfa boyundan (10) fazla satır olsun
  for (let i = 0; i < 12; i++) await register(client(), `uye${i}`, 'takim-kodu');
  await ali(`/assignments/${id}/submit`, 'POST', { type: 'java', files: answer });

  const data = mkdtempSync(join(tmpdir(), 'balta-'));
  const probe = createServer(); await new Promise((ok) => probe.listen(0, '127.0.0.1', ok));
  const port = probe.address().port; await new Promise((ok) => probe.close(ok));
  const home = await startServer({ teamCode: 'takim-kodu', adminCode: 'admin-kodu', key: KEY, cloud: `http://127.0.0.1:${front.address().port}`, data, port, tunnelUrl: `http://127.0.0.1:${port}`, interval: 3_600_000, log: () => {} });
  try {
    await home.tick();
    const anyone = client();
    assert.equal((await anyone('/server/start', 'POST', { code: home.pairing, adminCode: 'yanlis' })).status, 403);
    assert.equal((await anyone('/server/start', 'POST', { code: 'ffffff', adminCode: 'admin-kodu' })).status, 404);
    assert.equal((await anyone('/server/start', 'POST', { code: home.pairing, adminCode: 'admin-kodu' })).data.mode, 'moving');
    assert.equal((await ali(`/assignments/${id}/submit`, 'POST', { type: 'java', files: answer })).status, 503);
    await home.tick();
    assert.equal((await anyone('/server/status')).data.mode, 'server');
    // Tünel adresini bilen, Cloudflare'den geçmeden giremez.
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/me`)).status, 403);
    // Eski oturum sunucuda da geçerli, yeni teslim sunucuya yazılıyor.
    assert.equal((await ali('/me')).data.user.username, 'ali');
    assert.equal((await ali(`/assignments/${id}/submit`, 'POST', { type: 'java', files: answer })).data.score, 100);
    assert.equal((await admin('/students')).data.students.length, 13);
    assert.ok((await ali('/me')).data.limits.storageBytes > saved.storageBytes);
    assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM submissions').bind().all()).results[0].n, 1);

    assert.equal((await anyone('/server/stop', 'POST', { adminCode: 'admin-kodu' })).data.mode, 'returning');
    await home.tick();
    assert.equal((await anyone('/server/status')).data.mode, 'cloud');
    Object.assign(LIMITS, saved);
    assert.equal((await ali(`/assignments/${id}`)).data.submissions.length, 2);
  } finally {
    Object.assign(LIMITS, saved);
    home.close(); front.close();
  }
});

test('kodlar ya da anahtar yoksa sunucu açılmaz', async () => {
  await assert.rejects(startServer({ key: KEY }), /TEAM_CODE/);
  await assert.rejects(startServer({ teamCode: 'a', adminCode: 'b' }), /BALTA_KEY/);
});
