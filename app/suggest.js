import { syntaxErrors } from './syntax.js';

// Mentorun cevap dosyalarına bakıp puan listesi önerir. Yalnızca cevapta bulunan şeyler istenir,
// böylece cevap her zaman 100 alır. Sıra önemlidir: önce gelen, listeye önce girer.
const RULES = [
  [/\bextends\s+TimedRobot\b/, 'TimedRobot sınıfını genişlet', 'extends TimedRobot'],
  [/\bextends\s+SubsystemBase\b/, 'Alt sistemi SubsystemBase ile yaz', 'extends SubsystemBase'],
  [/\bextends\s+Command\b/, 'Komutu Command sınıfından yaz', 'extends Command'],
  [/\bnew\s+PIDController\b/, 'PIDController kullan', 'new PIDController'],
  [/\bnew\s+XboxController\b/, 'Xbox kumandasını tanımla', 'new XboxController'],
  [/\bnew\s+Joystick\b/, 'Joystick tanımla', 'new Joystick'],
  [/\bfor\s*\(/, 'for döngüsü kullan', 'for ('],
  [/\bwhile\s*\(/, 'while döngüsü kullan', 'while ('],
  [/\bswitch\s*\(/, 'switch kullan', 'switch ('],
  [/\bif\s*\(/, 'if ile karar ver', 'if ('],
  [/\breturn\b/, 'Metottan değer döndür (return)', 'return'],
  [/\bSystem\.out\.print(ln|f)?\b/, 'Ekrana yazdır', null],
];
const COMMENTS_AND_STRINGS = /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"""[\s\S]*?(?:"""|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?/g;

export function suggestChecks(files) {
  const main = files.find((f) => /(^|\/)(Main|Robot)\.java$/.test(f.name)) ?? files.find((f) => f.name.endsWith('.java')) ?? files[0];
  const code = files.map((f) => f.content.replace(COMMENTS_AND_STRINGS, ' ')).join('\n');
  const found = [];
  for (const [pattern, label, value] of RULES) {
    const match = code.match(pattern);
    if (match) found.push({ kind: 'contains', label, value: value ?? match[0] });
    if (found.length === 4) break;
  }
  const filePoints = found.length ? 10 : 30, similarPoints = found.length ? 30 : 70;
  const share = found.length ? Math.floor(60 / found.length) : 0;
  const name = main.name.split('/').pop();
  return [
    ...found.map((c, i) => ({ ...c, points: share + (i === 0 ? 60 - share * found.length : 0) })),
    { kind: 'file', label: `${name} dosyası olsun`, value: name, points: filePoints },
    { kind: 'similarity', label: 'Çözüme yakınlık', value: '', points: similarPoints },
  ];
}

// Yönerge puanlarını, ek maddelerden geriye kalan toplama oranlarını koruyarak dağıtır.
// Her maddeye en az 1 puan düşer; yer kalmadıysa null döner.
export function share(weights, total) {
  if (!weights.length) return [];
  const spare = total - weights.length;
  if (spare < 0) return null;
  const sum = weights.reduce((a, b) => a + b, 0);
  const exact = weights.map((w) => (spare * w) / sum);
  // Oranlar tam bölünüyorsa 1 puanlık taban sonucu kaydırmasın.
  const whole = weights.map((w) => (total * w) / sum);
  if (whole.every((x) => Number.isInteger(x) && x >= 1)) return whole;
  const out = exact.map(Math.floor);
  let left = spare - out.reduce((a, b) => a + b, 0);
  const order = exact.map((x, i) => [x - out[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) if (left-- > 0) out[i]++;
  return out.map((x) => x + 1);
}

// Her ödevde geçerli sabit yönerge: yazım hataları. Java cevabı yoksa ya da cevabın kendisi takılıyorsa kural konmaz.
const FIXED = [
  ['semicolon', 'Noktalı virgül (;) unutulmamış'],
  ['braces', 'Parantezler doğru kapatılmış'],
  ['quotes', 'Tırnak ve yorumlar kapatılmış'],
];
export function fixedRules(files) {
  if (!files.some((f) => /\.java$/i.test(f.name))) return [];
  const errors = syntaxErrors(files);
  return FIXED.filter(([value]) => !errors[value].length).map(([value, label]) => ({ kind: 'syntax', label, value, points: 10 }));
}
