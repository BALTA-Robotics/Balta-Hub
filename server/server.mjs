// Takımın kendi sunucusu: Cloudflare'deki kodun aynısını bu bilgisayarda, SQLite üzerinde çalıştırır.
// Kurulum: sudo bash server/kur.sh
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync, unlinkSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import worker from '../src/worker.js';
import { LIMITS } from '../src/limits.js';
import { TABLES, readPage, writePage } from '../src/move.js';
import { sha256 } from '../src/relay.js';
import { localD1 } from '../local.mjs';

// Kendi diskimizde Cloudflare'in ücretsiz plan sınırları yok.
export const OWN_LIMITS = { requestsPerDay: 1e9, rowsReadPerDay: 1e12, rowsWrittenPerDay: 1e12, storageBytes: 20 * 1024 ** 3, users: 1000, assignments: 5000, projects: 5000 };

export async function startServer({ teamCode, adminCode, key, cloud, data, port = 8787, tunnelUrl, cloudflared = 'cloudflared', interval = 30_000, log = console.log }) {
  if (!teamCode || !adminCode) throw new Error('TEAM_CODE ve ADMIN_CODE ayarlanmalı.');
  if (!/^[a-f0-9]{64}$/.test(key ?? '')) throw new Error('BALTA_KEY ayarlanmalı (kur.sh üretir).');
  Object.assign(LIMITS, OWN_LIMITS);
  mkdirSync(join(data, 'yedek'), { recursive: true });
  const file = join(data, 'balta.db');
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA journal_mode = WAL');
  const DB = localD1(file);
  const env = { DB, TEAM_CODE: teamCode, ADMIN_CODE: adminCode };
  const proxy = await sha256(key);

  const http = createServer(async (req, res) => {
    try {
      // Yalnızca Cloudflare'in ilettiği istekler.
      if (req.headers['x-balta-proxy'] !== proxy || !req.url.startsWith('/api/')) return res.writeHead(403).end();
      const chunks = [];
      let size = 0;
      for await (const c of req) { size += c.length; if (size > 1e6) return res.writeHead(413).end(); chunks.push(c); }
      const response = await worker.fetch(new Request(new URL(req.url, 'https://sunucu.invalid'), {
        method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined,
      }), env);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(await response.text());
    } catch (e) { log(e); if (!res.headersSent) res.writeHead(500); res.end(); }
  });
  await new Promise((ok, no) => http.once('error', no).listen(port, '127.0.0.1', ok));

  // Günde bir yedek, son 7 tanesi tutulur.
  const backup = () => {
    const dir = join(data, 'yedek'), target = join(dir, `balta-${new Date().toISOString().slice(0, 10)}.db`);
    if (!existsSync(target)) raw.exec(`VACUUM INTO '${target.replaceAll("'", "''")}'`);
    for (const old of readdirSync(dir).filter((n) => /^balta-[\d-]+\.db$/.test(n)).sort().slice(0, -7)) unlinkSync(join(dir, old));
  };

  const call = async (path, body) => {
    const res = await fetch(`${cloud}/api/server/${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, key }), signal: AbortSignal.timeout(30_000),
    });
    const out = await res.json();
    if (!res.ok) throw new Error(out.error ?? `Cloudflare ${res.status}`);
    return out;
  };

  // Cloudflare -> bu sunucu
  async function pull() {
    log('Veriler Cloudflare’den kopyalanıyor...');
    raw.exec(`VACUUM INTO '${join(data, 'yedek', `tasima-oncesi-${Date.now()}.db`).replaceAll("'", "''")}'`);
    for (const table of TABLES) {
      let after = 0, reset = true;
      do {
        const page = await call('export', { table, after });
        await writePage(DB, table, page.rows, reset);
        reset = false;
        after = page.next;
      } while (after !== null);
    }
    await call('ready', {});
    log('Taşıma bitti: takım artık bu sunucuda.');
  }
  // Bu sunucu -> Cloudflare
  async function push() {
    log('Veriler Cloudflare’e geri kopyalanıyor...');
    const bytes = raw.prepare(`SELECT v FROM meta WHERE k = 'bytes'`).get().v;
    if (bytes > 300 * 1024 * 1024) return call('returned', { problem: 'Veri 300 MB’ı aştığı için Cloudflare’e sığmıyor. Önce eski ödev ya da projeleri sil.' });
    for (const table of TABLES) {
      let after = 0, reset = true;
      do {
        const page = await readPage(DB, table, after);
        await call('import', { table, rows: page.rows, reset });
        reset = false;
        after = page.next;
      } while (after !== null);
    }
    await call('returned', {});
    log('Geri taşıma bitti: takım artık Cloudflare’de.');
  }

  let address = tunnelUrl ?? null, state = null, busy = false;
  async function tick() {
    if (busy || !address) return;
    busy = true;
    try {
      backup();
      // Cloudflare'e adres bildirmeden önce adres gerçekten çalışıyor mu bakılır: çalışmayan adrese geçiş takımı kilitlerdi.
      const probe = await fetch(`${address}/api/me`, { headers: { 'x-balta-proxy': proxy }, signal: AbortSignal.timeout(10_000) }).catch(() => null);
      if (!probe?.ok) { if (state !== 'ulasilamiyor') log('Tünel adresi henüz internetten görünmüyor, eşleştirme beklemede. Yenisi denenecek.'); state = 'ulasilamiyor'; busy = false; return; }
      const next = (await call('hello', { url: address })).state;
      if (next !== state) log(next === 'pending' ? `Eşleştirme bekleniyor. Uygulamadaki Sunucu sayfasına bu kodu yaz: ${proxy.slice(0, 6)}` : `Durum: ${next}`);
      state = next;
      if (state === 'moving') await pull();
      else if (state === 'returning') await push();
    } catch (e) { log('Cloudflare ile konuşulamadı, tekrar denenecek:', e.message); }
    busy = false;
  }

  // Ücretsiz tünel: modem ayarı gerekmez. Adres her açılışta değişir, Cloudflare'e bildirilir.
  let tunnel, stopped = false;
  function openTunnel() {
    tunnel = spawn(cloudflared, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${http.address().port}`], { stdio: ['ignore', 'ignore', 'pipe'] });
    tunnel.stderr.on('data', (chunk) => {
      const found = String(chunk).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
      if (found && found[0] !== address && !found[0].startsWith('https://api.')) { address = found[0]; log('Tünel açıldı:', address); setTimeout(tick, 5000); }
    });
    tunnel.on('error', (e) => log('cloudflared çalıştırılamadı:', e.message));
    tunnel.on('close', () => { address = null; if (!stopped) setTimeout(openTunnel, 10_000); });
  }
  if (!tunnelUrl) openTunnel();

  const timer = setInterval(tick, interval);
  backup();
  return { port: http.address().port, tick, pairing: proxy.slice(0, 6), close: () => { stopped = true; clearInterval(timer); tunnel?.kill(); http.close(); } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const e = process.env;
  const server = await startServer({
    teamCode: e.TEAM_CODE, adminCode: e.ADMIN_CODE, key: e.BALTA_KEY, cloud: e.BALTA_CLOUD || 'https://balta-hub.balta-hub.workers.dev',
    data: e.BALTA_DATA || './veri', port: Number(e.PORT || 8787), cloudflared: e.CLOUDFLARED || 'cloudflared',
  });
  console.log(`Balta Hub sunucusu çalışıyor (yalnızca bu bilgisayarda, kapı ${server.port}). Eşleştirme kodu: ${server.pairing}`);
}
