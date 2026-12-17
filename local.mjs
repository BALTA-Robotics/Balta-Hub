// Yalnızca bu bilgisayarda deneme için: Cloudflare'i taklit eder. Yayında kullanılmaz.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import worker from './src/worker.js';

export function localD1(path = ':memory:') {
  const db = new DatabaseSync(path);
  db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  return {
    prepare: (sql) => ({
      bind: (...args) => ({
        async all() {
          const stmt = db.prepare(sql);
          const before = db.prepare('SELECT total_changes() AS n').get().n;
          const results = stmt.all(...args);
          const written = db.prepare('SELECT total_changes() AS n').get().n - before;
          return { results, meta: { rows_read: results.length, rows_written: written } };
        },
        async run() {
          const r = db.prepare(sql).run(...args);
          return { meta: { rows_read: 0, rows_written: Number(r.changes) } };
        },
      }),
    }),
  };
}

const types = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', png: 'image/png',
  svg: 'image/svg+xml', woff2: 'font/woff2', webmanifest: 'application/manifest+json' };
// Uygulamaların kullandığı güvenlik kuralı burada da geçerli ki farklar denemede görülsün.
const headers = { 'content-security-policy': readFileSync(new URL('./app/csp.txt', import.meta.url), 'utf8').trim() };

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = {
    DB: localD1(process.env.DB_FILE || 'local.db'),
    TEAM_CODE: process.env.TEAM_CODE || 'takim-deneme',
    ADMIN_CODE: process.env.ADMIN_CODE || 'admin-deneme',
    ALLOW_LOCAL_SERVER: '1',
  };
  const port = Number(process.env.PORT || 8787);
  createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname.startsWith('/api/')) {
      const chunks = [];
      let size = 0;
      for await (const c of req) { size += c.length; if (size > 1e6) return res.writeHead(413).end(); chunks.push(c); }
      const response = await worker.fetch(new Request(url, {
        method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined,
      }), env);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      return res.end(await response.text());
    }
    const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (!/^[\w.-]+$/.test(name) || name.startsWith('_')) return res.writeHead(404).end();
    if (name === 'platform.js') {
      return res.writeHead(200, { ...headers, 'content-type': types.js }).end(`window.BALTA={platform:'${process.env.PLATFORM || 'windows'}',version:9}`);
    }
    try {
      const data = await readFile(new URL(`./app/${name}`, import.meta.url));
      res.writeHead(200, { ...headers, 'content-type': types[name.split('.').pop()] || 'application/octet-stream' }).end(data);
    } catch { res.writeHead(404).end(); }
  }).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}`));
}
