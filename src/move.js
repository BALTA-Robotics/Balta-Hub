// Veriyi Cloudflare ile takım sunucusu arasında sayfa sayfa taşır. İki taraf da aynı kodu kullanır.
export const TABLES = ['users', 'sessions', 'fails', 'assignments', 'submissions', 'projects', 'versions', 'meta'];
// Ücretsiz planda istek başına sorgu ve işlemci sınırı var: her seferde az satır.
export const PAGE = 10;

const known = (table) => { if (!TABLES.includes(table)) throw new Error('Bilinmeyen tablo.'); return table; };

export async function readPage(DB, table, after) {
  const { results } = await DB.prepare(`SELECT rowid AS _r, * FROM ${known(table)} WHERE rowid > ? ORDER BY rowid LIMIT ?`).bind(after, PAGE).all();
  return { next: results.length === PAGE ? results.at(-1)._r : null, rows: results.map(({ _r, ...row }) => row) };
}

// reset: tablonun ilk sayfasında eski satırlar silinir; yarım kalan taşıma baştan yapılabilir.
export async function writePage(DB, table, rows, reset) {
  known(table);
  if (!Array.isArray(rows) || rows.length > PAGE) throw new Error('Sayfa okunamadı.');
  if (reset) await DB.prepare(`DELETE FROM ${table}`).bind().run();
  for (const row of rows) {
    const names = Object.keys(row);
    if (!names.length || !names.every((n) => /^[a-z_]+$/.test(n))) throw new Error('Sütun okunamadı.');
    await DB.prepare(`INSERT OR REPLACE INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`)
      .bind(...names.map((n) => row[n])).run();
  }
}
