import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestChecks, share, fixedRules } from '../app/suggest.js';
import { grade, sketchFiles, validateChecks } from '../src/grade.js';

const samples = {
  döngü: [{ name: 'src/Main.java', content: 'public class Main { public static void main(String[] a){ for(int i=0;i<3;i++){ if(i>0) System.out.printf("%d", i); } } }' }],
  robot: [{ name: 'src/main/java/frc/robot/Robot.java', content: 'public class Robot extends TimedRobot { XboxController pad = new XboxController(0);\n public void teleopPeriodic(){ if (pad.getAButton()) {} } }' }],
  sade: [{ name: 'Not.java', content: '// for (\nclass Not { String s = "while ("; }' }],
};

test('önerilen puanlama geçerli ve cevap 100 alıyor', () => {
  for (const [name, files] of Object.entries(samples)) {
    const checks = suggestChecks(files);
    assert.equal(validateChecks(checks), null, name);
    assert.equal(grade(checks, sketchFiles(files), files).score, 100, name);
  }
});

test('yorum ve yazı içindekiler sayılmaz, eksik kod puan kaybettirir', () => {
  assert.deepEqual(suggestChecks(samples.sade).map((c) => c.kind), ['file', 'similarity']);
  const checks = suggestChecks(samples.döngü);
  assert.ok(grade(checks, sketchFiles(samples.döngü), [{ name: 'Main.java', content: 'class Main {}' }]).score < 40);
});

test('yönerge, ek maddelerden kalan puanı oranını koruyarak paylaşır', () => {
  assert.deepEqual(share([60, 10, 30], 100), [60, 10, 30]);
  assert.deepEqual(share([60, 10, 30], 70), [42, 7, 21]);
  assert.deepEqual(share([1, 1, 1], 100), [34, 33, 33]);
  assert.deepEqual(share([90, 5, 5], 3), [1, 1, 1]);
  assert.equal(share([90, 5, 5], 2), null);
  assert.deepEqual(share([], 100), []);
});

test('ek madde eklenince liste yine 100 eder ve cevap 100 alır', () => {
  const files = samples.döngü, base = suggestChecks(files);
  const points = share(base.map((c) => c.points), 75);
  const checks = [...base.map((c, i) => ({ ...c, points: points[i] })), { kind: 'contains', label: 'printf kullan', value: 'printf', points: 25 }];
  assert.equal(validateChecks(checks), null);
  assert.equal(grade(checks, sketchFiles(files), files).score, 100);
});

test('sabit yönerge: yazım hatası puan kaybettirir ve satırı söyler', () => {
  const files = samples.döngü, fixed = fixedRules(files), base = suggestChecks(files);
  assert.equal(fixed.length, 3);
  const points = share(base.map((c) => c.points), 70);
  const checks = [...base.map((c, i) => ({ ...c, points: points[i] })), ...fixed];
  assert.equal(validateChecks(checks), null);
  assert.equal(grade(checks, sketchFiles(files), files).score, 100);
  const bad = [{ name: 'Main.java', content: 'class Main {\n  void a() {\n    int x = 1\n  }\n}' }];
  const results = grade(checks, sketchFiles(files), bad).results.slice(-3);
  assert.deepEqual(results.map((r) => r.earned), [0, 10, 10]);
  assert.match(results[0].label, /Main\.java 3\. satır/);
  assert.equal(fixedRules(bad).length, 2);
  assert.deepEqual(fixedRules([{ name: 'a.json', content: '{}' }]), []);
});
