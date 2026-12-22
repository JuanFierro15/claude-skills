// Pruebas del verificador del bloque B7.1 (issue #77): el lector POSIX lee
// `$'...'`, `\r` y las llaves como bash. Los esperados van escritos a mano.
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
const palabras = (texto) => leerSegmentos(texto, 'posix').segmentos.flatMap((segmento) => segmento.palabras);
const valores = (texto) => palabras(texto).map((palabra) => palabra.valor);

describe('verificador B7.1: lector POSIX', () => {
  test('C1 y C5: la forma va en el segundo o en el ultimo comando', () => {
    for (const command of [
      'ls; ls; bash -{l,c} "cp --target-directory=C:/otra a.txt"',
      'bash -c "ls"; bash -c >a{b} "cp --target-directory=C:/otra a.txt"',
      'ls && bash $\'-\\x63\' "cp --target-directory=C:/otra a.txt"',
      'bash {-l,-c} "cp --target-directory=C:/otra a.txt"',
      'bash -{l,c} >o{1,2} "cp --target-directory=C:/otra a.txt"',
      'echo {} ; {bash,} -c "cp --target-directory=C:/otra a.txt"',
      'bash -c "bash -{l,c} \'cp --target-directory=C:/otra a.txt\'"',
    ]) {
      assert.deepEqual(clases(command), ['fuera'], command);
    }
  });

  test('C2: limites de cada escape numerico', () => {
    assert.deepEqual(valores("$'\\1' $'\\1014' $'\\x414' $'\\u00414' $'\\U000000414'"), ['\u0001', 'A4', 'A4', 'A4', 'A4']);
    assert.deepEqual(valores("$'\\u004A' $'\\u004a' $'\\U0000004A' $'\\U0000004a'"), ['J', 'J', 'J', 'J']);
    assert.deepEqual(valores("$'\\u41g' $'\\U41g' $'\\x4g'"), ['Ag', 'Ag', '\u0004g']);
    assert.deepEqual(valores("$'\\q1' $'\\d{2}'"), ['\\q1', '\\d{2}']);
    assert.equal(leerSegmentos("$'\\U00110000'", 'posix').error, true);
    assert.equal(leerSegmentos("$'\\U0010FFFF'", 'posix').error, undefined);
  });

  test('C3: el \\r deja ilegible el texto en cualquier posicion', () => {
    for (const texto of ['\r', '\rls', 'ls\r', "'\r'", '"\r"', '# \r', 'ls\r\nls', 'cat <<X\r\na\r\nX\r\n']) {
      assert.deepEqual(leerSegmentos(texto, 'posix'), { error: true }, JSON.stringify(texto));
    }
    assert.equal(leerSegmentos('dir\r', 'cmd').error, undefined);
    assert.equal(leerSegmentos('dir\r', 'powershell').error, undefined);
  });

  test('C4: ( y ) pegados a texto siguen cortando el segmento', () => {
    const segmentos = leerSegmentos('a(b)c', 'posix').segmentos;
    assert.deepEqual(segmentos.map((segmento) => segmento.palabras.map((palabra) => palabra.valor)), [['a'], ['b'], ['c']]);
  });

  test('C5: la marca de llaves es de cada palabra, no de la anterior', () => {
    assert.deepEqual(palabras('{a,b} {a} x{1..2} "{a,b}" {').map((palabra) => palabra.llaves), [true, false, true, false]);
  });

  test('C9: un aviso de HEAD con la terminal pegada a una llave no se pierde', () => {
    for (const command of ['&{bash -c "cat C:/secreto.txt"}', 'if (1) {bash -c "cat C:/secreto.txt"}']) {
      assert.deepEqual(clases(command), ['fuera'], command);
    }
  });

  test('C9: el bloque de PowerShell que sigue con else, catch o finally no esconde el aviso', () => {
    for (const command of [
      'if (1) {bash -c "cp a.txt .."}else{ls}',
      'try{bash -c "cp a.txt .."}catch{ls}',
      'try{bash -c "cp a.txt .."}finally{ls}',
    ]) {
      assert.deepEqual(clases(command), ['fuera'], command);
    }
  });

  test('C9: una terminal pegada solo a la llave que cierra se informa', () => {
    assert.deepEqual(clases('if(1){ ls }bash -c "cat C:/secreto.txt"'), ['fuera']);
  });
});
