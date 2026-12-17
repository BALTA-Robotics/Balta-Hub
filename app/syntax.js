// Java için derlemeden yapılan yazım denetimi. Her hata { file, line } olarak döner.
// Derleyici değildir: yanlış yazılmış isimleri ve tür hatalarını yakalayamaz.
const LITERALS = /\/\/[^\n]*|\/\*[\s\S]*?(\*\/|$)|"""[\s\S]*?("""|$)|"(?:\\.|[^"\\\n])*("?)|'(?:\\.|[^'\\\n])*('?)/g;
const PAIR = { ')': '(', ']': '[', '}': '{' };
const HEADER = /^(\}\s*)?(else\s+)?(if|for|while|switch|synchronized|catch)\s*\(/;
const BARE = /^(\}\s*)?(else|do|try|finally)$|^@[\w.]+\s*(\(.*\))?$/s;

// Yorumlar silinir, yazılar tek bir 0'a iner; satır sayısı korunur. Kapanmayanlar quotes listesine yazılır.
function strip(code) {
  const quotes = [];
  let line = 1, at = 0;
  const out = code.replace(LITERALS, (m, comment, block, dq, sq, offset) => {
    line += code.slice(at, offset).split('\n').length - 1; at = offset;
    const newlines = m.replace(/[^\n]/g, '');
    if (m.startsWith('//')) return '';
    if (m.startsWith('/*')) { if (!comment) quotes.push(line); return ' ' + newlines; }
    if (m.startsWith('"""')) { if (!block) quotes.push(line); return '0' + newlines; }
    if ((m[0] === '"' && !dq) || (m[0] === "'" && !sq)) quotes.push(line);
    return '0';
  });
  return { out, quotes };
}

// Parantez hataları ve eksik noktalı virgüller tek geçişte bulunur.
function scan(text) {
  const braces = [], semicolon = [];
  const stack = []; // { c, line, list }: list = dizi ya da enum gövdesi, içinde ; aranmaz
  const lines = text.split('\n');
  let statement = '';
  const following = (i) => { for (let j = i + 1; j < lines.length; j++) if (lines[j].trim()) return lines[j].trim(); return ''; };
  lines.forEach((raw, i) => {
    for (const c of raw) {
      if (c === '(' || c === '[' || c === '{') {
        const top = stack.at(-1);
        const isEnum = c === '{' && /\benum\s+\w+[^{}()=;]*$/.test(statement);
        const list = c === '{' && (isEnum || /(=|\])\s*$/.test(statement) || (!!top?.list && /[{,]\s*$/.test(statement)));
        stack.push({ c, line: i + 1, list, isEnum });
        if (c === '{') { statement = list ? statement + c : ''; continue; }
      } else if (PAIR[c]) {
        if (stack.at(-1)?.c !== PAIR[c]) braces.push(i + 1);
        else {
          const open = stack.pop();
          // Dizi gövdesinden sonra ; gerekir; blok ve enum gövdesinden sonra gerekmez.
          if (c === '}') { statement = open.list && !open.isEnum ? statement + c : ''; continue; }
        }
      } else if (c === ';' && !stack.some((x) => x.c !== '{')) { statement = ''; continue; }
      statement += c;
    }
    statement += ' ';
    const line = raw.trim(), top = stack.at(-1);
    if (!line || (top && (top.c !== '{' || top.list))) return;
    if (!/([\w$)\]]|\+\+|--)$/.test(line)) return;
    if (/^([.+\-*/&|?:=<>^%,){]|(throws|extends|implements|instanceof)\b)/.test(following(i))) return;
    const s = statement.trim();
    if (BARE.test(s)) { statement = ''; return; }
    if (HEADER.test(s) && closesAtEnd(s)) { statement = ''; return; }
    semicolon.push(i + 1);
    statement = '';
  });
  braces.push(...stack.map((x) => x.line));
  return { braces, semicolon };
}

// "if (a) foo()" içinde koşuldan sonra bir şey varsa başlık sayılmaz, ; gerekir.
function closesAtEnd(s) {
  let depth = 0;
  for (let i = s.indexOf('('); i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')' && --depth === 0) return i === s.length - 1;
  }
  return false;
}

export function syntaxErrors(files) {
  const found = { braces: [], semicolon: [], quotes: [] };
  for (const f of files.filter((x) => /\.java$/i.test(x.name))) {
    const { out, quotes } = strip(f.content.replaceAll('\r', ''));
    const add = (kind, list) => found[kind].push(...list.map((line) => ({ file: f.name.split('/').pop(), line })));
    const { braces, semicolon } = scan(out);
    add('quotes', quotes); add('braces', braces); add('semicolon', semicolon);
  }
  return found;
}
