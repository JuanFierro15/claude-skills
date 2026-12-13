// Pruebas propias del verificador del bloque r3e-shell-anidado-redirecciones.
// Casos exactos de los criterios C1, C2 y C3 del verificacion.md.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { auditarAccesosOpencode } from '../ciclo.mjs';

const ALCANCE = { repo: 'C:/repo/proyecto', bloqueDir: 'C:/bloques/b1', temporales: ['C:/Temp'] };

const evento = (command, extra = {}) => ({
  type: 'tool_use',
  sessionID: 's',
  part: { type: 'tool', tool: 'bash', state: { status: 'completed', input: { command, workdir: extra.workdir ?? ALCANCE.repo }, output: 'ok' } },
});
const clases = (command, extra = {}) =>
  auditarAccesosOpencode([evento(command, extra)], ALCANCE).map((a) => a.clase);
const unicoFuera = (command, extra = {}) => assert.deepEqual(clases(command, extra), ['fuera'], command);
const esNada = (command, extra = {}) => assert.deepEqual(clases(command, extra), [], command);

describe('verificador r3e: criterios exactos', () => {
  test('C1: redireccion sin destino aparte no se come la palabra siguiente', () => {
    for (const command of [
      'bash -c 2>&1 >/dev/null "cp --target-directory=C:/otra a.txt"',
      'bash -c 2>&1 >/dev/null cd',
      'bash -c <&- 2>/dev/null "cp --target-directory=C:/otra a.txt"',
      'bash -c 1>&2 2>/dev/null cd',
      'bash -c 2>&1 "cat C:/secreto.txt"',
    ]) {
      unicoFuera(command);
    }
    for (const command of [
      'bash -c 2>&1 >/dev/null "ls"',
      'bash -c <&- 2>/dev/null "ls"',
      'ls 2>&1 >/dev/null',
    ]) {
      esNada(command);
    }
  });

  test('C2: heredocs, el delimitador es destino y no argumento', () => {
    unicoFuera('bash -c <<EOF "cp --target-directory=C:/otra a.txt"\nhola\nEOF');
    esNada('bash -c <<EOF "ls"\nhola\nEOF');
    // Sin delimitador: ante la duda, informa (lector devuelve error).
    unicoFuera('bash -c <<');
    unicoFuera('bash -c <<-\nEOF');
  });

  test('C3: escape de cmd y PowerShell sobre terminal o -c informa', () => {
    for (const command of [
      'cmd //c b^ash -c "cp --target-directory=C:/otra a.txt"',
      'cmd //c bash ^-c "cp --target-directory=C:/otra a.txt"',
      'cmd //c "b^ash -c cd"',
      'cmd //c "bash ^-c cd"',
      "pwsh -c 'b`ash -c \"cp --target-directory=C:/otra a.txt\"'",
    ]) {
      unicoFuera(command);
    }
    unicoFuera('cmd //c b^ash -c "cd .. && cat ../secreto.txt"', { workdir: 'C:/repo/proyecto/sub' });
    // Aviso de mas aceptado: la lectura de cmd parte las comillas simples y
    // abre la cadena de bash igual que la lectura POSIX.
    unicoFuera('cmd //c "bash -c \'cat ./a.txt\'"');
    for (const command of ['cmd //c "bash -c \'ls\'"', 'cmd //c echo a^&b']) {
      esNada(command);
    }
  });

  test('extra: valores limite y repetidos', () => {
    // Segundo y ultimo elemento de una lista de redirecciones sin destino.
    esNada('ls 2>&1 1>&2 >/dev/null');
    esNada('bash -c 2>&1 <&0 >/dev/null "ls"');
    // Varias heredocs en fila y heredoc con quitarTabs.
    esNada('bash -c <<EOF <<EOF2 "ls"\nhola\nEOF\nhola2\nEOF2');
    unicoFuera('bash -c <<-EOF "cat C:/secreto.txt"\n\thola\nEOF');
    // Repetir la accion: el mismo comando dos veces en la misma sesion.
    const lista = auditarAccesosOpencode(
      [evento('bash -c 2>&1 "cat C:/secreto.txt"'), evento('bash -c 2>&1 "cat C:/secreto.txt"')],
      ALCANCE,
    );
    assert.deepEqual(lista.map((a) => a.clase), ['fuera', 'fuera']);
  });
});
