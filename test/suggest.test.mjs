import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestChecks } from '../app/suggest.js';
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
