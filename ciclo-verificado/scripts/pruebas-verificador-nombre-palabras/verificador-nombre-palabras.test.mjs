// Pruebas propias del verificador del bloque B5.2-nombre-por-palabras.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { auditarAccesosOpencode } from '../ciclo.mjs';
import { auditarAccesosOpencode as auditarHead } from './auditoria-head.mjs';

const ALCANCE = { repo: 'C:/repo/proyecto', bloqueDir: 'C:/bloques/b1', temporales: ['C:/Temp'] };
const evento = (command) => ({
  type: 'tool_use',
  sessionID: 's',
  part: { type: 'tool', tool: 'bash', state: { status: 'completed', input: { command, workdir: ALCANCE.repo }, output: 'ok' } },
});
const clases = (command) => auditarAccesosOpencode([evento(command)], ALCANCE).map((a) => a.clase);
const clasesHead = (command) => auditarHead([evento(command)], ALCANCE).map((a) => a.clase);
const fuera = (c) => assert.deepEqual(clases(c), ['fuera'], c);
const nada = (c) => assert.deepEqual(clases(c), [], c);

const CONT = ' -c \\\n  "cp --target-directory=C:/otra a.txt"';

describe('B5.2 verificador', () => {
  test('C1 positivos', () => {
    for (const n of ['.\\tools\\bas"h"', 'bin\\bas"h"', "bas$''h", 'bas$""h', "'ba''sh'", '"/usr/bin/ba"sh', 'C:\\tools\\BASH.EXE', 'b\\a\\s\\h', 'p"w"sh', 'ba"S"H', 'ba"s"h.EXE',
      'ZSH"" ', 'd"a"sh', 'power"shell".exe', 'c"m"d', "'/bin/s'h", 'bin/ba"sh"', '"C:\\Program Files\\x\\ba"sh.exe']) {
      fuera(n + CONT);
    }
  });
  test('C1 negativos', () => {
    for (const n of ['bas"h"x', '.\\tools\\bashx', 'push', "ba$'s'x", 'bash2', 'xbas"h"', 'ba"s".exeh', 'ba"s"h.exe.exe', 'ba"s"h.ex']) {
      nada(n + CONT);
    }
    // script.sh sigue igual que HEAD
    assert.deepEqual(clases('script.sh' + CONT), clasesHead('script.sh' + CONT));
    assert.deepEqual(clases('script.sh' + CONT), ['fuera']);
  });
  test('C2', () => {
    fuera('echo "abc');
    fuera("ls; echo 'abc");
    nada('echo abc \\\n  def');
    for (const c of ['git log', 'ls -la', 'echo hola', 'git status && ls', 'echo "a b"', "echo 'a b'"]) {
      assert.deepEqual(clases(c), clasesHead(c), c);
      nada(c);
    }
    assert.deepEqual(clasesHead('echo "abc'), []);
  });
  test('C3', () => {
    fuera('bash -c {fd[0]}>/dev/null "cp --target-directory=C:/otra a.txt"');
    fuera('bash -c {a_1[i+1]}>/dev/null "cp --target-directory=C:/otra a.txt"');
    nada('bash -c {fd[0]}>/dev/null "ls"');
    fuera('bash -c {fd[0}>/dev/null "ls"');
    for (const c of ['bash -c {1x}>/dev/null "ls"', 'bash -c {}>/dev/null "ls"', 'bash -c {fd} >/dev/null "ls"', 'bash -c a{fd}>/dev/null "ls"', 'bash -c {fd}>/dev/null "ls"',
      'bash -c {1x}>/dev/null "cp --target-directory=C:/otra a.txt"', 'bash -c {}>/dev/null "cp --target-directory=C:/otra a.txt"', 'bash -c {fd} >/dev/null "cp --target-directory=C:/otra a.txt"',
      'bash -c a{fd}>/dev/null "cp --target-directory=C:/otra a.txt"', 'bash -c {fd}>/dev/null "cp --target-directory=C:/otra a.txt"', 'bash -c {fd}<x "cp --target-directory=C:/otra a.txt"']) {
      assert.deepEqual(clases(c), clasesHead(c), c);
    }
    fuera('bash -c {fd[0]}<x "cp --target-directory=C:/otra a.txt"');
    fuera('bash -c {fd[a b]}>/dev/null "cp --target-directory=C:/otra a.txt"');
    fuera('echo hi; bash -c {fd[0]}>/dev/null "cp --target-directory=C:/otra a.txt"');
  });
  test('C4', () => {
    fuera('bash -c >&1"x" "cp --target-directory=C:/otra a.txt"');
    fuera('bash -c >&2-x "cp --target-directory=C:/otra a.txt"');
  });
  test('C5 cmd y powershell igual que HEAD', () => {
    for (const c of ['cmd /c "cp --target-directory=C:/otra {fd[0]}>x a.txt"', 'cmd //c "echo \' {fd[0}>x \'"', 'powershell -c "Get-ChildItem {fd[0]}>x"', 'powershell -c "cp --target-directory=C:/otra {fd[0}>x a.txt"',
      'cmd /c "type C:/x {fd[0}>y"', 'powershell -c "Get-Content C:/otra/a.txt {fd[0]}>x"']) {
      assert.deepEqual(clases(c), clasesHead(c), c);
    }
  });
  test('diferencial contra HEAD: entradas sin corchetes, comillas ni barra invertida no cambian', () => {
    const piezas = ['{fd}', '{', '}', '>', '<', '>&', '<&', '1', '-', ' ', ' ', ';', '&', '|', '(', ')', 'a', 'x', '{1x}', '{}', '2>', '&>', 'ls', 'cp --target-directory=C:/otra', ' -c ', '"ls"', '"cat C:/x"'];
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    let n = 0;
    for (let k = 0; k < 20000; k += 1) {
      let c = 'bash -c ';
      const len = 1 + Math.floor(rnd() * 8);
      for (let j = 0; j < len; j += 1) c += piezas[Math.floor(rnd() * piezas.length)];
      if (c.includes('"') && (c.split('"').length - 1) % 2 === 1) continue;
      n += 1;
      assert.deepEqual(clases(c), clasesHead(c), c);
    }
    assert.ok(n > 5000);
  });
  test('casos de borde que las pruebas del repositorio no fijan (comportamiento correcto)', () => {
    fuera('bin/ba"s"h' + CONT);
    fuera('bash -c {FD[0]}>/dev/null "cp --target-directory=C:/otra a.txt"');
    nada('bashxexe' + CONT);
    nada('ba"s"hxexe' + CONT);
    nada('"ba\\xsh"' + CONT);
    nada('bash -c {fd[0\r1]}>/dev/null "cp --target-directory=C:/otra a.txt"');
  });
  test('C6', () => {
    for (const c of ['.\\tools\\bas"h"' + CONT, 'bash -c {fd[0]}>/dev/null "cp --target-directory=C:/otra a.txt"']) {
      assert.deepEqual(auditarAccesosOpencode([evento(c), evento(c)], ALCANCE).map((a) => a.clase), ['fuera', 'fuera'], c);
    }
  });
});
