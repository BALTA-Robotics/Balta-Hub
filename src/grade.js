// Kodu çalıştırmadan notlama: yorumlar atılır, kod parçalara (token) ayrılır.
// Her parça bir sayıya (hash) çevrilir; Cloudflare'in istek başına 10 ms işlemci
// sınırına sığmak için metin yerine sayılar karşılaştırılır.
import { syntaxErrors } from '../app/syntax.js';

const SKETCH = 1024;
const isWord = (c) => (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 95 || c === 36 || c > 127;
const isDigit = (c) => c >= 48 && c <= 57;

function hash(code, from, to) {
  let h = 2166136261;
  for (let i = from; i < to; i++) h = Math.imul(h ^ code.charCodeAt(i), 16777619);
  return h;
}

export function tokenize(code) {
  const out = [];
  const n = code.length;
  let i = 0;
  while (i < n) {
    const c = code.charCodeAt(i);
    if (c <= 32 || c === 160 || c === 0xfeff) { i++; continue; }
    const start = i;
    if (c === 47 && code.charCodeAt(i + 1) === 47) {
      i = code.indexOf('\n', i); if (i < 0) break; continue;
    }
    if (c === 47 && code.charCodeAt(i + 1) === 42) {
      i = code.indexOf('*/', i + 2); if (i < 0) break; i += 2; continue;
    }
    if (c === 34 && code.startsWith('"""', i)) {
      i = code.indexOf('"""', i + 3); i = i < 0 ? n : i + 3;
    } else if (c === 34 || c === 39) {
      i++;
      while (i < n) {
        const q = code.charCodeAt(i);
        if (q === 10) break;
        i += q === 92 ? 2 : 1;
        if (q === c) break;
      }
      if (i > n) i = n;
    } else if (isDigit(c)) {
      i++;
      while (i < n && (isWord(code.charCodeAt(i)) || (code.charCodeAt(i) === 46 && isDigit(code.charCodeAt(i + 1))))) i++;
    } else if (isWord(c)) {
      i++;
      while (i < n && isWord(code.charCodeAt(i))) i++;
    } else i++;
    out.push(hash(code, start, i));
  }
  return out;
}

function containsSequence(tokens, needle) {
  const first = needle[0], last = tokens.length - needle.length;
  outer: for (let i = 0; i <= last; i++) {
    if (tokens[i] !== first) continue;
    for (let j = 1; j < needle.length; j++) if (tokens[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}

// Üçlü parça gruplarının en küçük 1024 farklı hash'i: kısa kodda tam, uzun kodda yaklaşık benzerlik verir.
export function sketch(tokens) {
  const grams = new Uint32Array(Math.max(0, tokens.length - 2));
  for (let i = 0; i < grams.length; i++) {
    let h = Math.imul(tokens[i] ^ 0x9e3779b9, 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13) ^ tokens[i + 1], 0xc2b2ae35);
    h = Math.imul(h ^ (h >>> 16) ^ tokens[i + 2], 0x27d4eb2f);
    grams[i] = h ^ (h >>> 15);
  }
  grams.sort();
  const out = [];
  for (let i = 0; i < grams.length && out.length < SKETCH; i++) if (i === 0 || grams[i] !== grams[i - 1]) out.push(grams[i]);
  return out;
}

export const sketchFiles = (files) => sketch(files.flatMap((f) => tokenize(f.content)));

export function similarity(a, b) {
  if (!a.length || !b.length) return 0;
  let i = 0, j = 0, seen = 0, common = 0;
  while (seen < SKETCH && (i < a.length || j < b.length)) {
    const x = a[i] ?? Infinity, y = b[j] ?? Infinity;
    if (x === y) { common++; i++; j++; } else if (x < y) i++; else j++;
    seen++;
  }
  return common / seen;
}

export const KINDS = ['contains', 'notContains', 'file', 'similarity', 'syntax'];
const SYNTAX = ['semicolon', 'braces', 'quotes'];

export function validateChecks(checks) {
  if (!Array.isArray(checks) || !checks.length || checks.length > 30) return 'En az 1, en fazla 30 kontrol maddesi olmalı.';
  let total = 0;
  for (const c of checks) {
    if (!c || !KINDS.includes(c.kind)) return 'Bilinmeyen madde türü.';
    if (typeof c.label !== 'string' || !c.label.trim() || c.label.length > 120) return 'Her maddenin kısa bir açıklaması olmalı.';
    if (!Number.isInteger(c.points) || c.points < 1 || c.points > 100) return 'Puanlar 1 ile 100 arasında tam sayı olmalı.';
    if (c.kind === 'syntax') {
      if (!SYNTAX.includes(c.value)) return 'Bilinmeyen yazım kontrolü.';
    } else if (c.kind !== 'similarity') {
      if (typeof c.value !== 'string' || !c.value.trim() || c.value.length > 300) return `"${c.label}" maddesinde aranacak metin boş.`;
      if (c.kind !== 'file' && !tokenize(c.value).length) return `"${c.label}" maddesinde aranacak kod yok (yorumlar sayılmaz).`;
    }
    total += c.points;
  }
  if (total !== 100) return `Puanların toplamı 100 olmalı (şu an ${total}).`;
  return null;
}

export function grade(checks, answerSketch, files) {
  const tokens = files.map((f) => tokenize(f.content));
  const empty = tokens.every((t) => !t.length);
  const hasJava = files.some((f, i) => /\.java$/i.test(f.name) && tokens[i].length);
  let errors;
  const results = checks.map((c) => {
    let ratio = 0, label = c.label;
    if (c.kind === 'syntax') {
      const found = (errors ??= syntaxErrors(files))[c.value];
      ratio = hasJava && !found.length ? 1 : 0;
      // Öğrenci nereye bakacağını bilsin.
      if (found.length) label += `: ${found.slice(0, 3).map((e) => `${e.file} ${e.line}. satır`).join(', ')}`;
    } else if (c.kind === 'file') {
      const want = c.value.trim().toLowerCase();
      ratio = files.some((f) => ('/' + f.name.toLowerCase()).endsWith('/' + want)) ? 1 : 0;
    } else if (c.kind === 'similarity') {
      const s = similarity(answerSketch, sketch(tokens.flat()));
      ratio = s >= 0.9 ? 1 : s;
    } else {
      const needle = tokenize(c.value);
      const found = tokens.some((t) => containsSequence(t, needle));
      ratio = (c.kind === 'contains' ? found : !found && !empty) ? 1 : 0;
    }
    return { label, points: c.points, earned: Math.round(c.points * ratio) };
  });
  return { score: results.reduce((n, r) => n + r.earned, 0), results };
}
