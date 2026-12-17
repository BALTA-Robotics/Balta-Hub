import { suggestChecks, share, fixedRules } from './suggest.js';

const app = document.getElementById('app');
const TYPE = { robot: 'Robot kodu', java: 'Kod (IntelliJ)' };
const KIND = { contains: 'Kodda şu geçsin', notContains: 'Kodda şu geçmesin', file: 'Şu dosya olsun', similarity: 'Cevabıma benzerlik', syntax: 'Yazım hatası olmasın' };
const CODE_FILE = /\.(java|json|gradle|xml|properties|txt|md|kt|py|c|cpp|h|yml|yaml|toml)$/i;
const SKIP_DIR = /(^|\/)(build|bin|out|\.[^/]+|node_modules)\//;
const desktop = window.BALTA?.platform !== 'android';
let me = null, limits = null, outdated = false;

// ---------- Yardımcılar ----------
// Kullanıcı metni hiçbir zaman HTML olarak yorumlanmaz.
function fill(el, attrs, children) {
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(3).filter((c) => c != null && c !== false));
  return el;
}
const h = (tag, attrs = {}, ...children) => fill(document.createElement(tag), attrs, children);

// Bazı ağlar workers.dev bağlantısını ara ara düşürüyor: okuma istekleri kısa sürede vazgeçip yeniden denenir.
let lastOk = 0;
// Eski Android sürümlerinde yoksa süre sınırı olmadan devam edilir.
const timeout = (ms) => AbortSignal.timeout?.(ms);
async function get(path) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch('/api' + path, { signal: timeout(5000) });
      lastOk = Date.now();
      return res;
    } catch (err) { if (attempt === 5) throw err; }
  }
}
async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    if (method === 'GET') res = await get(path);
    else {
      // Gönderim iki kez işlenmesin diye yeniden denenmez; onun yerine bağlantı önce hazırlanır.
      if (Date.now() - lastOk > 20_000) await get('/me');
      res = await fetch('/api' + path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}), signal: timeout(60_000) });
      lastOk = Date.now();
    }
  } catch { throw new Error('Sunucuya ulaşılamadı. İnternetini kontrol et ya da başka bir ağdan dene.'); }
  const data = await res.json().catch(() => ({ error: 'Sunucudan yanıt alınamadı. Biraz sonra tekrar dene.' }));
  if (res.status === 401 && me) { me = null; render(); }
  if (!res.ok) throw new Error(data.error || 'Bir hata oldu.');
  return data;
}

// Şifre bu bilgisayardan çıkmaz: sunucuya ondan üretilen anahtar gider.
async function passwordKey(username, password) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('balta-hub:' + username), iterations: 300_000 }, key, 256);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

let toastTimer;
function toast(message) {
  const el = document.getElementById('toast');
  el.textContent = message; el.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('on'), 3000);
}
function showError(err, near = document.querySelector('main') ?? app) {
  near.querySelector(':scope > .error')?.remove();
  const box = h('div', { class: 'error', role: 'alert' }, err.message);
  near.prepend(box); box.scrollIntoView({ block: 'nearest' });
}
// Tıklanan düğmeyi iş bitene kadar kapatır, hatayı gösterir.
const act = (fn, near) => async (e) => {
  const b = e.currentTarget; b.disabled = true;
  try { await fn(); } catch (err) { showError(err, near); }
  b.disabled = false;
};
const button = (label, fn, cls = '') => h('button', { type: 'button', class: `btn ${cls}`, onclick: act(fn) }, label);
const remove = (label, question, path, back, done) => button(label, async () => {
  if (!confirm(question)) return;
  await api(path, { method: 'DELETE' }); toast(done); location.hash = back;
});

const when = (t) => new Date(t).toLocaleString('tr-TR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const day = (t) => new Date(t).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' });
const isLate = (a) => a.due && a.first > a.due;
const kind = (type) => h('span', { class: 'kind' }, TYPE[type]);
const size = (bytes) => (bytes < 1024 ? `${bytes} bayt` : `${Math.round(bytes / 1024)} KB`);

const tone = (n) => (n == null ? 'none' : n >= 85 ? 'good' : n >= 50 ? 'mid' : 'low');
const pill = (n, extra = '') => h('span', { class: `pill num ${tone(n)}` }, n ?? '–', extra);
const stat = (label, value, cls = '') => h('div', { class: `stat ${cls}` }, h('span', {}, label), h('strong', { class: 'num' }, value));
// Satırları tıklanabilir liste: solda ad, sağda kısa bilgiler ve not.
const row = (href, title, info, score) => h('li', {}, h('a', { href }, h('b', {}, title), h('span', { class: 'info' }, info), score !== undefined && pill(score)));
const rows = (...items) => h('ul', { class: 'rows' }, items);
const section = (title, ...children) => h('section', {}, title && h('h2', {}, title), ...children);

// ---------- Kod görüntüleme ----------
const SYNTAX = /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|("""[\s\S]*?(?:"""|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?)|\b(abstract|boolean|break|byte|case|catch|char|class|continue|default|do|double|else|enum|extends|final|finally|float|for|if|implements|import|instanceof|int|interface|long|new|null|package|private|protected|public|record|return|short|static|super|switch|this|throw|throws|true|false|try|var|void|while)\b|\b(\d[\w.]*)/g;
function codeBlock(text, name = 'x.java') {
  const pre = h('pre', { tabindex: 0 });
  let line = h('span', { class: 'l' });
  const put = (chunk, cls) => chunk.split('\n').forEach((part, i) => {
    if (i) { pre.append(line); line = h('span', { class: 'l' }); }
    if (part) line.append(cls ? h('span', { class: cls }, part) : part);
  });
  text = text.replaceAll('\r\n', '\n').replace(/\n$/, '');
  let at = 0;
  if (/\.(java|kt|gradle|c|cpp|h)$/i.test(name)) {
    for (const m of text.matchAll(SYNTAX)) {
      put(text.slice(at, m.index));
      put(m[0], m[1] ? 'c' : m[2] ? 's' : m[3] ? 'k' : 'n');
      at = m.index + m[0].length;
    }
  }
  put(text.slice(at)); pre.append(line);
  return pre;
}
function codeViewer(files) {
  const pane = h('figure', {});
  const short = files.length > 1 ? files[0].name.split('/').slice(0, -1).join('/') : '';
  const prefix = short && files.every((f) => f.name.startsWith(short + '/')) ? short.length + 1 : 0;
  const tabs = files.map((f) => h('button', { type: 'button', onclick: () => open(f) }, f.name.slice(prefix)));
  const open = (f) => {
    tabs.forEach((t, i) => t.setAttribute('aria-pressed', files[i] === f));
    pane.replaceChildren(h('figcaption', {}, f.name), codeBlock(f.content, f.name));
  };
  open(files.find((f) => /(Main|Robot)\.java$/.test(f.name)) ?? files[0]);
  return h('div', { class: `code ${files.length === 1 ? 'one' : ''}` }, files.length > 1 && h('div', { class: 'tree' }, tabs), pane);
}

// ---------- Form parçaları ----------
function form(onSubmit, ...children) {
  const f = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    const b = f.querySelector('button[type=submit]'), label = b.textContent;
    b.disabled = true; b.textContent = 'Bekle…';
    try { await onSubmit(f); } catch (err) { showError(err, f); }
    b.disabled = false; b.textContent = label;
  } }, ...children);
  return f;
}
const field = (label, name, { hint, ...attrs } = {}) => h('label', { class: 'field' }, label, hint && h('small', {}, hint), h(attrs.rows ? 'textarea' : 'input', { name, ...attrs }));
const submit = (label) => h('button', { type: 'submit', class: 'btn main' }, label);
const typePicker = () => h('fieldset', { class: 'pick' }, h('legend', {}, 'Kod türü'),
  Object.entries(TYPE).map(([v, name]) => h('label', {}, h('input', { type: 'radio', name: 'type', value: v, required: true }), name)));

async function droppedFiles(transfer) {
  const out = [];
  const walk = async (entry, path) => {
    if (entry.isFile) out.push({ name: path + entry.name, file: await new Promise((ok, no) => entry.file(ok, no)) });
    else if (!SKIP_DIR.test(`${path}${entry.name}/`)) {
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((ok, no) => reader.readEntries(ok, no));
        if (!batch.length) break;
        for (const e of batch) await walk(e, `${path}${entry.name}/`);
      }
    }
  };
  // Girişler, ilk bekleme öncesinde alınmalı; sonra tarayıcı listeyi boşaltır.
  for (const entry of [...transfer.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean)) await walk(entry, '');
  return out;
}
function filePicker(maxBytes, onChange) {
  const picked = new Map();
  const list = h('ul', { class: 'files' }), note = h('p', {});
  const draw = () => {
    const total = [...picked.values()].reduce((n, f) => n + f.size, 0);
    list.replaceChildren(...[...picked].map(([name, f]) => h('li', {}, h('span', {}, name), h('span', {}, size(f.size)))));
    note.textContent = picked.size ? `${picked.size} dosya, ${size(total)} / ${size(maxBytes)}` : `Toplam en fazla ${size(maxBytes)}`;
    clear.hidden = !picked.size;
  };
  const add = (items) => {
    const good = items.filter((i) => CODE_FILE.test(i.name) && !SKIP_DIR.test(i.name));
    good.forEach((i) => picked.set(i.name, i.file));
    if (items.length && !good.length) toast('Kod dosyası bulunamadı');
    draw();
    if (good.length) onChange?.();
  };
  const input = (attrs) => h('input', { type: 'file', multiple: true, ...attrs, onchange: (e) => {
    add([...e.target.files].map((file) => ({ name: file.webkitRelativePath || file.name, file }))); e.target.value = '';
  } });
  const files = input({}), folder = input({ webkitdirectory: true });
  const clear = h('button', { type: 'button', class: 'link', onclick: () => { picked.clear(); draw(); } }, 'Seçimi temizle');
  const el = h('div', { class: 'drop',
    ondragover: (e) => { e.preventDefault(); el.classList.add('over'); },
    ondragleave: () => el.classList.remove('over'),
    ondrop: async (e) => { e.preventDefault(); el.classList.remove('over'); try { add(await droppedFiles(e.dataTransfer)); } catch { toast('Dosyalar okunamadı'); } },
  }, h('p', {}, 'Dosyaları veya src klasörünü buraya sürükle ya da seç.'),
  h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: () => files.click() }, 'Dosya seç'),
    h('button', { type: 'button', class: 'btn', onclick: () => folder.click() }, 'Klasör seç')), files, folder, list, note, clear);
  el.read = () => {
    const all = [...picked];
    if (!all.length) throw new Error('Önce kod dosyalarını seç.');
    if (all.length > limits.filesPerUpload) throw new Error(`En fazla ${limits.filesPerUpload} dosya yüklenebilir. Yalnızca src klasörünü seçmeyi dene.`);
    if (all.reduce((n, [, f]) => n + f.size, 0) > maxBytes) throw new Error(`Dosyaların toplamı ${size(maxBytes)} sınırını aşıyor. Yalnızca gereken dosyaları seç.`);
    return Promise.all(all.map(async ([name, f]) => ({ name, content: await f.text() })));
  };
  draw();
  return el;
}

// Bağımlılıksız, sıkıştırmasız zip.
function zip(files) {
  const enc = new TextEncoder();
  const crcTable = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc = (b) => { let c = ~0; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return ~c >>> 0; };
  const rec = (parts) => {
    const bytes = [];
    for (const [value, n] of parts) for (let i = 0; i < n; i++) bytes.push((value >>> (8 * i)) & 255);
    return new Uint8Array(bytes);
  };
  const out = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name), data = enc.encode(f.content), sum = crc(data);
    const common = [[20, 2], [0x800, 2], [0, 2], [0, 2], [33, 2], [sum, 4], [data.length, 4], [data.length, 4], [name.length, 2], [0, 2]];
    out.push(rec([[0x04034b50, 4], ...common]), name, data);
    central.push(rec([[0x02014b50, 4], [20, 2], ...common, [0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]]), name);
    offset += 30 + name.length + data.length;
  }
  const length = central.reduce((n, p) => n + p.length, 0);
  return new Blob([...out, ...central, rec([[0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [length, 4], [offset, 4], [0, 2]])], { type: 'application/zip' });
}

// ---------- Windows uygulamasıyla konuşma ----------
const calls = new Map();
let callId = 0;
window.chrome?.webview?.addEventListener('message', ({ data: m }) => {
  const c = calls.get(m.id);
  if (!c) return;
  if (m.type === 'data') {
    try { c.onData?.(m.data); } catch (err) { calls.delete(m.id); c.no(err); }
    return;
  }
  calls.delete(m.id);
  if (m.type === 'done') c.ok(m.data); else c.no(new Error(m.data));
});
const bridge = (op, arg = '', onData) => new Promise((ok, no) => {
  if (!window.chrome?.webview) return no(new Error('AI yalnızca Windows uygulamasında çalışır.'));
  calls.set(++callId, { ok, no, onData });
  window.chrome.webview.postMessage({ id: callId, op, arg });
});

// ---------- AI: öğrencinin kendi bilgisayarındaki Ollama. Cevap anahtarı hiç gönderilmez. ----------
const MODELS = [['qwen2.5:3b', 'Hızlı', 'Yaklaşık 1,9 GB indirir.'], ['qwen2.5:7b', 'Daha iyi', 'Yaklaşık 4,7 GB indirir, güçlü bilgisayar ister.']];
const savedModel = () => { try { return localStorage.getItem('model'); } catch { return null; } };
const aiStatus = async () => JSON.parse(await bridge('status'));

function aiPanel(assignment, submission) {
  const out = h('div', { class: 'reply', 'aria-live': 'polite' });
  const ask = async () => {
    out.replaceChildren('AI kodunu okuyor. Yavaş bilgisayarlarda birkaç dakika sürebilir.');
    try {
      const { models } = await aiStatus();
      const model = models.includes(savedModel()) ? savedModel() : MODELS.map((m) => m[0]).findLast((m) => models.includes(m));
      if (!model) return out.replaceChildren(h('p', {}, 'AI bu bilgisayarda henüz kurulu değil.'), h('a', { class: 'btn', href: '#/ai' }, 'AI’ı kur'));
      const missed = submission.results.filter((r) => r.earned < r.points).map((r) => '- ' + r.label).join('\n');
      const code = submission.files.map((f) => `// ${f.name}\n${f.content}`).join('\n\n');
      let answer = '';
      await bridge('chat', JSON.stringify({
        model, stream: true, options: { num_ctx: Math.min(32768, Math.ceil(code.length / 2.5) + 3072) },
        messages: [
          { role: 'system', content: 'Sen bir FRC takımında Java ve WPILib öğreten bir mentorsun. Türkçe, kısa ve net yaz. Önce hataları maddeler halinde açıkla, sonra düzeltilmiş kodu ver.' },
          { role: 'user', content: `Ödev: ${assignment.title}\n${assignment.description}\n\nEksik kalan maddeler:\n${missed || '- yok'}\n\nÖğrencinin kodu:\n${code}` },
        ],
      }), (line) => { const m = JSON.parse(line); if (m.error) throw new Error(m.error); answer += m.message?.content ?? ''; out.textContent = answer; });
      out.replaceChildren(...answer.split(/```\w*\n?/).map((part, i) => (i % 2
        ? h('div', { class: 'code one' }, codeBlock(part)) : part.trim() && h('p', {}, part.trim().replace(/^#+\s*/gm, '').replace(/\*\*|`/g, '')))).filter(Boolean));
    } catch (err) { out.replaceChildren(h('p', {}, `AI yanıt veremedi: ${err.message}`)); }
  };
  return section('AI ile düzelt', h('p', {}, 'AI yanılabilir. Notun değişmez, düzelttiğin kodu yeniden yüklersin.'), button('Yanlışlarımı açıkla ve düzelt', ask), out);
}

// ---------- Sayfalar ----------
const marks = (results) => h('table', { class: 'marks' }, h('tbody', {}, results.map((r) => h('tr', { class: r.earned < r.points ? (r.earned ? 'miss part' : 'miss') : 'full' }, h('td', {}, r.label), h('td', { class: 'num' }, `${r.earned} / ${r.points}`)))));

const assignmentRow = (a) => row(`#/odev/${a.id}`, a.title, [
  kind(a.type), a.due && h('span', { class: !a.attempts && a.due < Date.now() ? 'overdue' : '' }, `Son gün ${day(a.due)}`),
  me.role !== 'admin' && h('span', {}, `${a.attempts} / ${a.max_attempts} deneme`),
], me.role === 'admin' ? undefined : a.attempts ? a.best : null);

const views = {
  async odevler() {
    const list = await api('/assignments');
    const todo = list.filter((a) => !a.attempts), done = list.filter((a) => a.attempts);
    const admin = me.role === 'admin';
    return [
      h('div', { class: 'head' }, h('h1', {}, 'Ödevler'), admin && desktop && h('a', { class: 'btn', href: '#/yeni-odev' }, 'Yeni ödev')),
      !list.length && h('p', {}, admin ? 'Henüz ödev yok.' : 'Henüz ödev yok. Mentorun ekleyince burada görünür.'),
      admin ? list.length > 0 && rows(list.map(assignmentRow)) : [
        todo.length > 0 && section('Yapılacak', rows(todo.map(assignmentRow))),
        done.length > 0 && section('Notlanan', rows(done.map(assignmentRow))),
      ],
    ];
  },

  async odev(id, studentId) {
    const a = await api(`/assignments/${id}${studentId ? `?student=${studentId}` : ''}`);
    const own = !a.student, left = a.maxAttempts - a.submissions.length, last = a.submissions[0];
    const best = a.submissions.length ? Math.max(...a.submissions.map((x) => x.score)) : null;
    const picker = filePicker(limits.homeworkBytes);
    const upload = own && (!desktop ? section('Teslim', h('p', {}, `Kod, Windows uygulamasından yüklenir. ${Math.max(0, left)} deneme hakkın var.`))
      : left > 0 ? section(last ? 'Yeniden yükle' : 'Kodunu yükle', form(async (f) => {
        const r = await api(`/assignments/${id}/submit`, { method: 'POST', body: { type: f.elements.type.value, files: await picker.read() } });
        toast(`Notun ${r.score}`); await render(); scrollTo(0, 0);
      }, typePicker(), picker, submit('Yükle ve notla')), h('p', {}, `${left} deneme hakkın kaldı. En yüksek notun sayılır.`))
        : section('Teslim', h('p', {}, 'Deneme hakkın bitti. En yüksek notun sayılır.')));
    const results = last && section(`Son deneme: ${last.score} / 100`, marks(last.results));
    // Admin "Kontrol ettim" deyince kod dosyaları silinir; boş liste "silindi" demektir.
    const shown = (x) => (x.files.length ? codeViewer(x.files) : h('p', {}, 'Kod kontrol edildi ve silindi.'));
    const review = me.role === 'admin' && a.submissions.some((x) => x.files.length) && button('Kontrol ettim, kodu sil', async () => {
      if (!confirm('Bu teslimin kod dosyaları kalıcı olarak silinsin mi? Not ve puan dökümü kalır, kod geri getirilemez.')) return;
      await api(`/assignments/${id}/review`, { method: 'POST', body: { student: a.student?.id ?? me.id } });
      toast('Kod silindi'); await render();
    });
    const attempts = last && section(own ? 'Yüklediğin kod' : 'Yüklediği kod', shown(last), review,
      a.submissions.slice(1).map((x) => { const d = h('details', { ontoggle: () => { if (d.open && d.children.length === 1) d.append(shown(x)); } }, h('summary', {}, `${when(x.created)}, ${x.score} puan`)); return d; }));
    return [
      h('div', { class: 'head' }, h('h1', {}, a.title), best != null && h('strong', { class: `score num ${tone(best)}` }, `${best} / 100`)),
      h('p', { class: 'meta' }, a.student && h('span', {}, h('a', { href: `#/ogrenci/${a.student.id}` }, a.student.name)), kind(a.type),
        a.due && h('span', { class: own && !last && a.due < Date.now() ? 'overdue' : '' }, `Son gün ${day(a.due)}`), a.due && own && h('span', {}, 'Geç teslim kabul edilir')),
      a.description && h('p', { class: 'lines' }, a.description),
      !own && !last && h('p', {}, 'Henüz teslim yok.'),
      results, own && last?.files.length && desktop && aiPanel(a, last), upload,
      attempts,
      me.role === 'admin' && own && [
        section('Teslim edenler', a.class.length ? rows(a.class.map((x) => row(`#/odev/${id}/${x.id}`, x.name, [isLate({ due: a.due, first: x.first }) && h('span', { class: 'overdue' }, 'Geç'), h('span', {}, `${x.attempts} deneme`)], x.best))) : h('p', {}, 'Henüz teslim eden yok.')),
        section('Cevap anahtarı', h('p', {}, 'Yalnızca adminler görür.'),
          h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, ['Madde', 'Kural', 'Puan'].map((t) => h('th', {}, t)))),
            h('tbody', {}, a.checks.map((c) => h('tr', {}, h('td', {}, c.label), h('td', {}, KIND[c.kind], c.value && c.kind !== 'syntax' && h('code', {}, `: ${c.value}`)), h('td', { class: 'num' }, c.points)))))), codeViewer(a.answer),
          remove('Ödevi sil', 'Ödev ve tüm teslimleri kalıcı olarak silinsin mi?', `/assignments/${id}`, '#/odevler', 'Ödev silindi')),
      ],
    ];
  },

  async 'yeni-odev'() {
    if (me.role !== 'admin' || !desktop) return views.odevler();
    // Yönerge cevap dosyasından çıkar; mentorun ek maddeleri kendi puanını alır, kalan puan yönergeye paylaşılır.
    const picker = filePicker(limits.homeworkBytes, () => { suggest().catch(() => {}); });
    const base = h('div', {}, h('p', {}, 'Cevap dosyanı ekleyince yönerge burada çıkar.'));
    const fixed = h('div', {}, h('p', {}, 'Cevap dosyanı ekleyince kurallar burada çıkar.'));
    const extra = h('div', {}), total = h('p', { class: 'total num' });
    const sum = () => {
      const given = (list) => [...list.querySelectorAll('[name=points]')].reduce((t, i) => t + Number(i.value), 0);
      const kept = given(fixed), own = kept + given(extra);
      const lines = [...base.querySelectorAll('.rule')];
      const points = share(lines.map((l) => Number(l.dataset.weight)), 100 - own);
      lines.forEach((l, i) => { l.querySelector('[name=points]').value = points?.[i] ?? 0; });
      const n = own + (points ?? []).reduce((t, x) => t + x, 0);
      total.textContent = points ? `Toplam ${n} / 100` : `Ek maddeler en fazla ${100 - lines.length - kept} puan olabilir`;
      total.classList.toggle('ok', !!points && n === 100);
    };
    const rule = (list, { kind = 'contains', label = '', value = '', points }, hint = 'ör. for (') => {
      const auto = list === base, locked = list !== extra;
      const input = h('input', { name: 'value', placeholder: hint, 'aria-label': 'Aranacak metin' });
      const select = h('select', { name: 'kind', 'aria-label': 'Kural', onchange: () => { input.disabled = select.value === 'similarity'; } },
        Object.entries(KIND).filter(([v]) => v !== 'syntax' || kind === v).map(([v, t]) => h('option', { value: v, selected: v === kind }, t)));
      input.disabled = kind === 'similarity' || kind === 'syntax';
      // Yazım kontrolünün türü gizli değerde durur; elle madde eklerken seçenek olarak çıkmaz.
      if (kind === 'syntax') input.style.visibility = 'hidden';
      select.disabled = kind === 'syntax';
      input.value = value;
      const line = h('div', { class: 'rule', 'data-weight': auto && points },
        h('input', { name: 'label', placeholder: 'Öğrencinin göreceği açıklama', required: true, maxlength: 120, 'aria-label': 'Açıklama' }), select, input,
        h('input', { name: 'points', type: 'number', min: 1, max: 100, value: points, required: true, 'aria-label': 'Puan', readonly: locked, title: auto && 'Kendiliğinden hesaplanır', oninput: sum }),
        h('button', { type: 'button', class: 'btn', onclick: () => { line.remove(); sum(); } }, 'Sil'));
      line.querySelector('[name=label]').value = label;
      list.append(line); sum();
    };
    const suggest = async () => {
      const files = await picker.read();
      fixed.replaceChildren();
      fixedRules(files).forEach((c) => rule(fixed, c));
      base.replaceChildren();
      suggestChecks(files).forEach((c) => rule(base, c));
    };
    sum();
    return [h('h1', {}, 'Yeni ödev'), form(async (f) => {
      const val = (r, n) => r.querySelector(`[name=${n}]`).value;
      const { id } = await api('/assignments', { method: 'POST', body: {
        title: f.elements.title.value, description: f.elements.description.value, type: f.elements.type.value, maxAttempts: Number(f.elements.maxAttempts.value),
        due: f.elements.due.value ? new Date(`${f.elements.due.value}T23:59:59`).getTime() : null,
        checks: [...base.querySelectorAll('.rule'), ...fixed.querySelectorAll('.rule'), ...extra.children].map((r) => ({ label: val(r, 'label'), kind: val(r, 'kind'), value: val(r, 'value'), points: Number(val(r, 'points')) })),
        files: await picker.read(),
      } });
      toast('Ödev yayınlandı'); location.hash = `#/odev/${id}`;
    },
    section('', field('Başlık', 'title', { required: true, maxlength: 100 }),
      field('Açıklama', 'description', { rows: 4, maxlength: 4000 }), typePicker(), field('Deneme hakkı', 'maxAttempts', { type: 'number', min: 1, max: 20, value: 3, required: true }),
      field('Son gün', 'due', { type: 'date', hint: 'İsteğe bağlı' })),
    section('Cevap', h('p', {}, 'Öğrenciler göremez.'), picker),
    section('Yönerge', h('p', {}, 'Cevabından kendiliğinden çıkar ve her teslim buna göre 100 üzerinden notlanır. Kod çalıştırılmaz.'), base,
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: act(suggest) }, 'Yönergeyi yeniden çıkar'))),
    section('Sabit yönerge', h('p', {}, 'Her Java ödevinde yazım hataları denetlenir, her biri 10 puan. Derleyici değildir: yanlış yazılan isimleri yakalamaz.'), fixed),
    section('Ek maddeler', h('p', {}, 'İstediğin maddeyi ekle. Verdiğin puan ayrılır, yönerge kalan puana göre küçülür.'), extra,
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: () => rule(extra, { points: 10 }) }, 'Madde ekle'), total)),
    submit('Ödevi yayınla'))];
  },

  async projects() {
    const list = await api('/projects');
    const box = h('section', { hidden: true }, h('h2', {}, 'Yeni proje'), form(async (f) => {
      const { id } = await api('/projects', { method: 'POST', body: { name: f.elements.name.value, description: f.elements.description.value, type: f.elements.type.value } });
      toast('Proje oluşturuldu'); location.hash = `#/proje/${id}`;
    }, field('Proje adı', 'name', { required: true, maxlength: 60 }), field('Kısa açıklama', 'description', { maxlength: 500 }), typePicker(), submit('Projeyi oluştur')));
    return [
      h('div', { class: 'head' }, h('h1', {}, 'Projects'), desktop && h('button', { type: 'button', class: 'btn', onclick: () => { box.hidden = !box.hidden; if (!box.hidden) box.querySelector('input').focus(); } }, 'Yeni proje')), box,
      list.length ? rows(list.map((p) => row(`#/proje/${p.id}`, p.name, [kind(p.type), h('span', {}, p.owner), h('span', {}, p.updated ? `${p.versions} sürüm, ${when(p.updated)}` : 'boş')])))
        : h('p', {}, 'Henüz proje yok.'),
    ];
  },

  async proje(id) {
    const p = await api(`/projects/${id}`);
    const picker = filePicker(limits.uploadBytes), view = h('section');
    let url;
    const open = async (v) => {
      const { files } = await api(`/versions/${v.id}`);
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(zip(files));
      view.replaceChildren(h('div', { class: 'head' }, h('h2', {}, v.message), h('span', {}, `${v.author}, ${when(v.created)}`),
        desktop && h('a', { class: 'btn', href: url, download: `${p.name.replace(/[^\p{L}\p{N} _-]/gu, '')}-${v.id}.zip` }, 'Zip indir')), codeViewer(files));
      history.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.id === String(v.id)));
    };
    const history = h('div', { class: 'history' }, p.versions.map((v) => h('button', { type: 'button', 'data-id': v.id, onclick: act(() => open(v)) }, h('strong', {}, v.message), h('span', {}, `${v.author}, ${when(v.created)}`))));
    if (p.versions[0]) await open(p.versions[0]);
    return [
      h('h1', {}, p.name), h('p', { class: 'meta' }, kind(p.type)), p.description && h('p', { class: 'lines' }, p.description),
      p.versions.length > 0 && view,
      p.versions.length > 0 && section('Sürümler', history),
      desktop && section(p.versions.length ? 'Yeni sürüm yükle' : 'İlk sürümü yükle', form(async (f) => {
        await api(`/projects/${id}/versions`, { method: 'POST', body: { message: f.elements.message.value, files: await picker.read() } });
        toast('Sürüm yüklendi'); await render(); scrollTo(0, 0);
      }, field('Ne değişti?', 'message', { required: true, maxlength: 200 }), picker, h('p', {}, 'Her sürüm tam kopyadır, projenin tüm dosyalarını seç.'), submit('Sürümü yükle'))),
      p.canDelete && remove('Projeyi sil', 'Proje ve tüm sürümleri kalıcı olarak silinsin mi?', `/projects/${id}`, '#/projects', 'Proje silindi'),
    ];
  },

  portfolyo: async () => portfolioView(await api('/portfolio'), (a) => `#/odev/${a.id}`),
  async ogrenci(id) {
    const p = await api(`/students/${id}`);
    const box = h('div');
    return [portfolioView(p, (a) => `#/odev/${a.id}/${id}`), section('Şifre', button('Geçici şifre ver', async () => {
      if (!confirm(`${p.user.name} için yeni bir geçici şifre oluşturulsun mu? Eski şifresi çalışmaz olur.`)) return;
      const letters = 'abcdefghjkmnpqrstuvwxyz23456789';
      const temp = [...crypto.getRandomValues(new Uint32Array(10))].map((n) => letters[n % letters.length]).join('');
      await api(`/students/${id}/password`, { method: 'POST', body: { key: await passwordKey(p.user.username, temp) } });
      box.replaceChildren(h('p', {}, `${p.user.username} kullanıcısının geçici şifresi:`), h('div', { class: 'cmd' }, temp), h('p', {}, 'Bir daha gösterilmez. Girince Hesabım sayfasından değiştirsin.'));
    }), box)];
  },

  async ogrenciler() {
    const [{ students, assignments }, usage] = await Promise.all([api('/students'), api('/usage')]);
    return [
      h('h1', {}, 'Öğrenciler'),
      students.length ? h('div', { class: 'scroll' }, h('table', { class: 'matrix' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Öğrenci'), h('th', {}, 'Ortalama'), assignments.map((a) => h('th', {}, a.title)))),
        h('tbody', {}, students.map((x) => h('tr', {}, h('th', { scope: 'row' }, h('a', { href: `#/ogrenci/${x.id}` }, x.name)), h('td', {}, pill(x.average)),
          assignments.map((a) => h('td', {}, x.scores[a.id] == null ? pill(null) : h('a', { href: `#/odev/${a.id}/${x.id}` }, pill(x.scores[a.id], x.late.includes(a.id) && ' geç')))))))))
        : h('p', {}, 'Henüz öğrenci yok. Takım koduyla kayıt olanlar burada görünür.'),
      section('Sunucu', h('p', {}, 'Takımı boşta duran bir Linux bilgisayarına geçirebilirsin.'), h('a', { class: 'btn', href: '#/sunucu' }, 'Sunucu ayarı')),
      section('Kullanım', h('p', {}, 'Sınır dolarsa uygulama durur, ücret çıkmaz. Günlük sayaçlar gece 03:00’te sıfırlanır.'),
        h('table', { class: 'marks' }, h('tbody', {}, usage.map((u) => h('tr', {}, h('td', {}, u.label), h('td', { class: 'num' }, u.mb ? `${(u.used / 1048576).toFixed(1)} / ${u.limit / 1048576} MB` : `${u.used.toLocaleString('tr-TR')} / ${u.limit.toLocaleString('tr-TR')}`)))))),
    ];
  },

  async ai() {
    const { installed, models } = await aiStatus();
    const bar = h('progress', { max: 100, value: 0, hidden: true, 'aria-label': 'İndirme' }), note = h('p', { 'aria-live': 'polite' });
    const show = (text, percent) => { note.textContent = text; bar.hidden = percent == null; if (percent != null) bar.value = percent; };
    const get = async (model) => {
      try {
        if (!installed) {
          await bridge('install', '', (p) => show(p === '100' ? 'Ollama kuruluyor. Windows izin isterse onayla.' : `Ollama indiriliyor, %${p}`, Number(p)));
        }
        await bridge('pull', model, (line) => {
          const m = JSON.parse(line);
          if (m.error) throw new Error(m.error);
          const percent = m.total ? Math.round(100 * (m.completed ?? 0) / m.total) : null;
          show(percent == null ? 'Model hazırlanıyor' : `Model indiriliyor, %${percent}`, percent);
        });
        try { localStorage.setItem('model', model); } catch { /* önemli değil */ }
        toast('AI hazır'); render();
      } catch (err) { show(err.message); }
    };
    return [
      h('h1', {}, 'AI yardımı'),
      h('p', { class: 'lines' }, 'İsteğe bağlı ve ücretsiz. AI bu bilgisayarda çalışır, kodun dışarı gitmez.'
        + (installed ? '' : ' Kurunca önce Ollama programı (yaklaşık 2 GB), sonra seçtiğin model iner.')),
      h('ul', { class: 'rows' }, MODELS.map(([id, name, hint]) => h('li', { class: 'pad' }, h('b', {}, name), h('span', { class: 'info' }, models.includes(id) ? 'Kurulu' : hint),
        models.includes(id)
          ? (savedModel() === id ? h('strong', {}, 'Kullanılıyor') : button('Bunu kullan', async () => { localStorage.setItem('model', id); render(); }))
          : button(installed ? 'Modeli indir' : 'AI’ı kur', () => get(id))))),
      note, bar,
    ];
  },

  async yenilikler() {
    const { items, cursor } = await api(`/activity?since=${Date.now() - 14 * DAY}`);
    const before = stored('seen', 0);
    store('seen', Math.max(cursor, before)); store('told', Math.max(cursor, stored('told', 0)));
    unread = 0;
    const line = (x) => {
      const fresh = x.at > before && h('span', { class: 'pill new' }, 'Yeni');
      if (x.type === 'submission') return row(`#/odev/${x.id}/${x.student}`, `${x.who}: ${x.title}`, [fresh, x.late && h('span', { class: 'overdue' }, 'Geç'), h('span', {}, when(x.at))], x.score);
      if (x.type === 'version') return row(`#/proje/${x.id}`, `${x.title}: ${x.message}`, [fresh, h('span', {}, x.who), h('span', {}, when(x.at))]);
      if (x.type === 'member') return row(`#/ogrenci/${x.id}`, `${x.who} kayıt oldu`, [fresh, h('span', {}, when(x.at))]);
      return row(`#/odev/${x.id}`, `Yeni ödev: ${x.title}`, [fresh, h('span', {}, when(x.at))]);
    };
    return [h('h1', {}, 'Yenilikler'), h('p', {}, 'Son 14 günde olanlar.'), items.length ? rows(items.map(line)) : h('p', {}, 'Henüz bir şey olmadı.')];
  },

  // Takımın kendi Linux sunucusuna geçiş. Giriş istemez, admin koduyla çalışır: sunucu kapalıyken de açılabilmeli.
  async sunucu() {
    const s = await api('/server/status');
    const admin = () => field('Admin kodu', 'adminCode', { type: 'password', required: true, autocomplete: 'off' });
    const send = async (path, body, message) => { await api(`/server/${path}`, { method: 'POST', body }); toast(message); await render(); };
    const stop = (label, question, force) => section(label, form(async (f) => {
      if (!confirm(question)) return;
      await send('stop', { adminCode: f.elements.adminCode.value.trim(), force }, 'İstek alındı');
    }, admin(), submit(label)));
    const seen = s.seen ? `Sunucu en son ${when(s.seen)} tarihinde görüldü.` : '';
    const refresh = h('button', { type: 'button', class: 'btn', onclick: () => render() }, 'Durumu yenile');
    return [
      h('h1', {}, 'Sunucu'),
      s.problem && h('div', { class: 'error' }, s.problem),
      s.mode === 'cloud' && [
        h('p', { class: 'lines' }, 'Takım şu an Cloudflare’de. Boşta bir Linux bilgisayarın varsa GitHub’daki anlatıma göre sunucuyu kur; ekranda yazan eşleştirme kodunu buraya gir. Veriler oraya kopyalanır, Cloudflare’deki hali silinmez.'),
        section('Kendi sunucuna geç', form(async (f) => {
          if (!confirm('Bütün takım bu sunucuya geçsin mi? Sunucu kapalıyken kimse giriş yapamaz.')) return;
          await send('start', { code: f.elements.code.value.trim(), adminCode: f.elements.adminCode.value.trim() }, 'Taşıma başladı');
        }, field('Eşleştirme kodu', 'code', { required: true, maxlength: 6, autocomplete: 'off', hint: 'Sunucu bilgisayarında kurulum bitince yazar.' }), admin(), submit('Takımı bu sunucuya geçir'))),
      ],
      (s.mode === 'moving' || s.mode === 'returning') && [
        h('p', {}, `Veriler ${s.mode === 'moving' ? 'sunucuna' : 'Cloudflare’e'} kopyalanıyor. Bu sırada kimse yükleme yapamaz. Bir iki dakika sonra yenile.`), refresh,
        s.mode === 'moving' && stop('Taşımayı iptal et', 'Taşıma iptal edilsin mi? Takım Cloudflare’de kalır.', false),
        s.mode === 'returning' && stop('Beklemeden Cloudflare’e dön', 'Sunucuda taşımadan sonra yapılan her şey kaybolur. Emin misin?', true),
      ],
      s.mode === 'server' && [
        h('p', {}, `Takım kendi sunucunda. ${seen}`), refresh,
        stop('Cloudflare’e dön', 'Veriler Cloudflare’e geri kopyalansın mı? Sunucu açık olmalı.', false),
        stop('Sunucu bozuldu, eski veriyle dön', 'Sunucuya geçtikten sonra yapılan BÜTÜN teslimler ve projeler kaybolur. Emin misin?', true),
      ],
      !me && h('a', { class: 'btn', href: '#/odevler' }, 'Geri dön'),
    ];
  },

  async hesap() {
    const auto = desktop && window.chrome?.webview ? (await bridge('autostart')) === '1' : null;
    return [
      h('h1', {}, me.name),
      h('p', {}, `Kullanıcı adın: ${me.username}`),
      section('Şifreni değiştir', form(async (f) => {
        const { old, next } = f.elements;
        me = await api('/password', { method: 'POST', body: { oldKey: await passwordKey(me.username, old.value), key: await passwordKey(me.username, next.value) } });
        f.reset(); toast('Şifre değişti');
      }, field('Şu anki şifre', 'old', { type: 'password', required: true, autocomplete: 'current-password' }),
      field('Yeni şifre', 'next', { type: 'password', required: true, minlength: 8, autocomplete: 'new-password', hint: 'En az 8 karakter. Diğer cihazlardaki oturumların kapanır.' }), submit('Şifreyi değiştir'))),
      auto !== null && section('Açılışta başlat', h('p', {}, 'Uygulama Windows açılınca saatin yanında sessizce bekler ve yeni bir şey olunca bildirim gösterir. Pencereyi kapatınca da orada kalır; tamamen kapatmak için simgesine sağ tıkla, Çıkış de.'),
        h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: auto, onchange: async (e) => {
          try { await bridge('autostart', e.target.checked ? '1' : '0'); toast(e.target.checked ? 'Açılışta başlayacak' : 'Açılışta başlamayacak'); } catch (err) { e.target.checked = !e.target.checked; showError(err); }
        } }), 'Windows açılınca başlat')),
      h('button', { type: 'button', class: 'btn', onclick: logout }, 'Çıkış yap'),
    ];
  },
};

function portfolioView(p, href) {
  return [
    h('h1', {}, p.user.name),
    h('div', { class: 'stats' }, stat('Ortalama', p.average ?? '–', tone(p.average)), stat('Yapılan ödev', `${p.completed} / ${p.total}`), stat('Geç teslim', p.assignments.filter(isLate).length)),
    section('Ödevler', p.assignments.length ? [rows(p.assignments.map((a) => row(href(a), a.title,
      [kind(a.type), isLate(a) && h('span', { class: 'overdue' }, 'Geç'), h('span', {}, a.attempts ? `${a.attempts} deneme` : 'Yapılmadı')], a.attempts ? a.best : null)))] : h('p', {}, 'Henüz ödev yok.')),
    section('Projeler', p.projects.length ? rows(p.projects.map((x) => row(`#/proje/${x.id}`, x.name, h('span', {}, `${x.versions} sürüm`)))) : h('p', {}, 'Henüz bir projeye sürüm yüklenmedi.')),
  ];
}

// ---------- Yenilikleri yoklama ----------
const DAY = 864e5;
let unread = 0;
const stored = (key, fallback) => { try { return Number(localStorage.getItem(`${key}:${me.id}`)) || fallback; } catch { return fallback; } };
const store = (key, value) => { try { localStorage.setItem(`${key}:${me.id}`, value); } catch { /* önemli değil */ } };
const notify = (text) => { if (desktop && window.chrome?.webview) bridge('notify', text).catch(() => {}); };
const WORDS = { submission: 'yeni teslim', assignment: 'yeni ödev', version: 'yeni proje sürümü', member: 'yeni üye' };

async function check() {
  if (!me) return;
  try {
    const { items, cursor } = await api(`/activity?since=${stored('seen', Date.now() - 7 * DAY)}`);
    if (!me) return;
    const told = stored('told', 0), news = items.filter((x) => x.at > told);
    store('told', Math.max(cursor, told));
    unread = items.length;
    badge();
    if (news.length) notify(Object.entries(WORDS).map(([type, word]) => [news.filter((x) => x.type === type).length, word])
      .filter(([n]) => n).map(([n, word]) => `${n} ${word}`).join(', '));
  } catch {
    // Oturum süresi dolduysa api() giriş ekranına döner; arka planda fark edilsin.
    if (!me) notify('Oturumun bitti. Bildirim alabilmek için tekrar giriş yap.');
  }
}
function badge() {
  const link = document.querySelector('a[href="#/yenilikler"]');
  if (link) link.textContent = unread ? `Yenilikler (${unread})` : 'Yenilikler';
}
// Sürekli yoklayan yalnızca admindir: öğrenciler hepsi birden yoklasa günlük istek sınırı dolardı.
setInterval(() => { if (me?.role === 'admin') check(); }, 15 * 60_000);

// ---------- Kabuk ----------
function gate() {
  let register = false;
  const side = h('div', { class: 'enter' });
  const draw = () => side.replaceChildren(
    h('h1', {}, register ? 'Kayıt ol' : 'Giriş yap'),
    form(async (f) => {
      const username = f.elements.username.value.trim().toLowerCase();
      const body = { username, key: await passwordKey(username, f.elements.password.value) };
      if (register) { body.name = f.elements.name.value; body.code = f.elements.code.value.trim(); }
      me = await api(register ? '/register' : '/login', { method: 'POST', body });
      await render();
      check();
    },
    register && field('Ad soyad', 'name', { required: true, maxlength: 60, autocomplete: 'name' }),
    field('Kullanıcı adı', 'username', { required: true, maxlength: 30, autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', hint: register && 'Türkçe karakter ve boşluk kullanma.' }),
    field('Şifre', 'password', { type: 'password', required: true, minlength: register ? 8 : 1, autocomplete: register ? 'new-password' : 'current-password', hint: register && 'En az 8 karakter.' }),
    register && field('Takım kodu', 'code', { required: true, autocomplete: 'off', hint: 'Mentorundan al.' }),
    submit(register ? 'Kayıt ol' : 'Giriş yap')),
    h('button', { type: 'button', class: 'link', onclick: () => { register = !register; draw(); } }, register ? 'Hesabım var, giriş yap' : 'Hesabım yok, kayıt ol'),
    h('a', { class: 'link', href: '#/sunucu' }, 'Sunucu ayarı'));
  draw();
  app.replaceChildren(h('div', { class: 'gate' }, h('div', { class: 'logo' }, h('img', { src: 'mark.svg', alt: '' }), h('img', { src: 'wordmark.png', alt: 'Balta Robotics' })), side));
}

const logout = act(async () => { await api('/logout', { method: 'POST' }); me = null; location.hash = ''; render(); });

function shell(page) {
  const link = (to, label, also = []) => h('a', { href: `#/${to}`, 'aria-current': [to, ...also].includes(page) ? 'page' : null }, label);
  return h('header', { class: 'top' },
    h('a', { class: 'logo', href: '#/odevler', 'aria-label': 'Balta Hub' }, h('img', { src: 'mark.svg', alt: '' }), h('img', { src: 'wordmark.png', alt: 'Balta' })),
    h('nav', { 'aria-label': 'Ana menü' }, link('odevler', 'Ödevler', ['odev', 'yeni-odev']), link('yenilikler', unread ? `Yenilikler (${unread})` : 'Yenilikler'), link('projects', 'Projects', ['proje']), link('portfolyo', 'Portfolyom'),
      me.role === 'admin' && link('ogrenciler', 'Öğrenciler', ['ogrenci']), desktop && link('ai', 'AI')),
    outdated && h('a', { class: 'update', href: `${location.origin}/`, target: '_blank', rel: 'noopener' }, 'Yeni sürümü indir'),
    h('a', { class: 'who', href: '#/hesap', 'aria-current': page === 'hesap' ? 'page' : null }, me.name));
}

let latest = 0;
async function render() {
  const ticket = ++latest;
  const [, page = 'odevler', id, sub] = location.hash.split('/');
  if (!me && page !== 'sunucu') return gate();
  const view = Object.hasOwn(views, page) ? views[page] : views.odevler;
  let nodes, error;
  try { nodes = await view(id, sub); } catch (err) { error = err; }
  if (ticket !== latest || (!me && page !== 'sunucu')) return;
  const main = h('main', {}, nodes ?? []);
  app.replaceChildren(...[me && shell(page), main].filter(Boolean));
  if (error) showError(error, main);
}

addEventListener('hashchange', async () => { await render(); scrollTo(0, 0); });
// Dosya yanlış yere bırakılırsa tarayıcı sayfadan çıkmasın.
for (const type of ['dragover', 'drop']) addEventListener(type, (e) => e.preventDefault());

// Bilgisayar yeni açıldığında ağ henüz hazır olmayabilir: ilk bağlantı olmazsa dakikada bir yeniden denenir.
async function start() {
  try {
    let version;
    ({ user: me, limits, version } = await api('/me'));
    outdated = version > (window.BALTA?.version ?? version);
    await render();
    check();
  } catch (err) {
    if (location.hash !== '#/sunucu') {
      if (!document.querySelector('.gate')) gate();
      showError(err, document.querySelector('.enter'));
    } else render();
    setTimeout(() => { if (!me) start(); }, 60_000);
  }
}
start();
