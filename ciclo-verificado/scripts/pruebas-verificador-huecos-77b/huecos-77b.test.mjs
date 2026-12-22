// Pruebas del verificador del bloque B7.2 (issue #77): expansiones de llaves
// anidadas o con un comando dentro. Los esperados van escritos a mano.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { auditarAccesosOpencode, leerSegmentos } from '../ciclo.mjs';

const REPO = 'C:/repo/proyecto';
const ALCANCE = { repo: REPO, bloqueDir: 'C:/bloques/b1', temporales: ['C:/Temp'] };
const clases = (command) =>
  auditarAccesosOpencode(
    [
      {
        type: 'tool_use',
        sessionID: 's',
        part: { type: 'tool', tool: 'bash', state: { status: 'completed', input: { command, workdir: REPO }, output: 'ok' } },
      },
    ],
    ALCANCE,
  ).map((acceso) => acceso.clase);
const llaves = (texto) =>
  leerSegmentos(texto, 'posix').segmentos.flatMap((segmento) => segmento.palabras).map((palabra) => palabra.llaves);

describe('verificador B7.2: llaves anidadas o con un comando dentro', () => {
  test('C1: el comando va en el ultimo comando, en otra posicion o en otro nivel', () => {
    for (const command of [
      'bash {-c,"cp --target-directory=C:/otra a.txt"}',
      '{bash,-c,"cp --target-directory=C:/otra a.txt"}',
      'bash {-c,"cat<C:/secreto.txt"}',
      "bash {-c,$'cp\\tC:/otra/x\\ta'}",
      'bash -c "bash {-c,\'cp --target-directory=C:/otra a.txt\'}"',
      'ls; ls; bash {-c,"cp --target-directory=C:/otra a.txt"}',
      'echo ok\nbash {-c,"cp --target-directory=C:/otra a.txt"}',
      'bash {-c,"cp --target-directory=C:/otra a.txt"}>x',
      'bash {{-c,"cp --target-directory=C:/otra a.txt"}}',
      'bash {-c,{"cp --target-directory=C:/otra a.txt"}}',
      'bash {-c,cp\\ --target-directory=C:/otra\\ a.txt}',
    ]) {
      assert.deepEqual(clases(command), ['fuera'], command);
    }
  });

  test('C1: el caracter vale al principio, en medio y al final de la expansion', () => {
    for (const caracter of [' ', '\t', '\n', ';', '&', '|', '<', '>', '(', ')', '\u0060']) {
      for (const texto of [`{'${caracter}b',a}`, `{a,'b${caracter}c'}`, `{a,'b${caracter}'}`, `{a,b}'${caracter}'`]) {
        assert.deepEqual(leerSegmentos(texto, 'posix'), { error: true }, JSON.stringify(texto));
      }
    }
    assert.deepEqual(llaves('{a,"b=c:d/e#f!g"}'), [true]);
  });

  test('C2: tres niveles, la llave que cierra al final y la forma en el ultimo comando', () => {
    for (const command of [
      'bash -{c,{l}} "cp --target-directory=C:/otra a.txt"',
      'bash -{l,{c}} "cp --target-directory=C:/otra a.txt"',
      'bash -{x,{l,c}} "cp --target-directory=C:/otra a.txt"',
      'bash -{a,{b,{c}}} "cp --target-directory=C:/otra a.txt"',
      'ls && bash -{{l},c} "cp --target-directory=C:/otra a.txt"',
    ]) {
      assert.deepEqual(clases(command), ['fuera'], command);
    }
    for (const texto of ['{a,{b}}', '{x{a},b}', '{a}b,c}', '{${x},c}', '{{{a}},b}', '${x}{a,b}']) {
      assert.deepEqual(llaves(texto), [true], texto);
    }
  });

  test('C3: sin expansion, los espacios entre comillas se leen', () => {
    for (const texto of ['"{a, b}"', "'{a, b}'", '\\{a,\\ b\\}', '${x:-"a, b"}', '{a}" b, c"', 'a{b}"c d"', '{a"x y"', '{a,"x y"', 'a,"x y"}']) {
      assert.deepEqual(llaves(texto), [false], texto);
    }
    for (const command of ['mkdir -p src/{a,b}/{c,d}', 'ls src/{a,{b,c}}', 'git show HEAD@{1}', 'git diff stash@{1}..stash@{0}']) {
      assert.deepEqual(clases(command), [], command);
    }
  });

  test('C4: cmd y PowerShell leen las llaves como siempre', () => {
    for (const dialecto of ['cmd', 'powershell']) {
      const leido = leerSegmentos('x "{a,b c}"', dialecto);
      assert.deepEqual(leido.segmentos[0].palabras.map((palabra) => [palabra.valor, palabra.llaves]), [
        ['x', false],
        ['{a,b c}', false],
      ]);
    }
  });

  test('C6: una terminal de Windows entre llaves que ningun shell ejecuta no se informa', () => {
    for (const command of [
      '{x}..{cmd} //c "type .^.\\secreto.txt"',
      '{x},{cmd} //c "type .^.\\secreto.txt"',
      'ls; {x}..{cmd} //c "type .^.\\secreto.txt"',
    ]) {
      assert.deepEqual(clases(command), [], command);
    }
  });
});
