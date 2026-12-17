import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syntaxErrors } from '../app/syntax.js';

const java = (content) => syntaxErrors([{ name: 'src/Main.java', content }]);
const lines = (r) => ({ braces: r.braces.map((x) => x.line), semicolon: r.semicolon.map((x) => x.line), quotes: r.quotes.map((x) => x.line) });
const clean = { braces: [], semicolon: [], quotes: [] };

test('doğru Java kodunda hata bulunmaz', () => {
  const code = `package frc.robot;
import java.util.List;

// yorum { ( "
/* blok
   yorum */
@SuppressWarnings("x")
public class Robot extends TimedRobot
{
  private final int[] ports = {
    1,
    2
  };
  enum Mode {
    AUTO,
    TELEOP
  }
  @Override
  public void teleopPeriodic() {
    String s = "a } ; (" + '"'
        + "b";
    if (ports.length > 0)
      drive(1,
            2);
    else
      stop();
    for (int i = 0; i < 3; i++) { i++; }
    while (s.isEmpty() &&
           s != null)
    {
      break;
    }
    var list = List.of(1, 2)
        .stream()
        .map(x -> {
          return x * 2;
        })
        .toList();
    switch (Mode.AUTO) {
      case AUTO:
        break;
      default:
        stop();
    }
    do {
      stop();
    } while (false);
    try { stop(); }
    catch (Exception e) { }
    finally { }
  }
  void a()
      throws Exception {
  }
}
`;
  assert.deepEqual(lines(java(code)), clean);
});

test('unutulan noktalı virgül, parantez ve tırnak bulunur', () => {
  assert.deepEqual(lines(java('class A {\n  void a() {\n    int x = 1\n    x++;\n  }\n}')).semicolon, [3]);
  assert.deepEqual(lines(java('class A {\n  void a() {\n    System.out.println(1)\n  }\n}')).semicolon, [3]);
  assert.deepEqual(lines(java('class A {\n  void a() {\n    return\n  }\n}')).semicolon, [3]);
  assert.deepEqual(lines(java('class A {\n  void a() {\n    if (true) go()\n  }\n}')).semicolon, [3]);
  assert.deepEqual(lines(java('class A {\n  void a() { int x = 1; }\n')).braces, [1]);
  assert.deepEqual(lines(java('class A {\n  void a() { b(1)); }\n}')).braces, [2]);
  assert.deepEqual(lines(java('class A {\n  String s = "abc;\n}')).quotes, [2]);
  assert.deepEqual(lines(java('class A {\n}\n/* bitmedi')).quotes, [3]);
});

test('java olmayan dosyalara bakılmaz', () => {
  assert.deepEqual(syntaxErrors([{ name: 'a.json', content: '{' }]), clean);
});
