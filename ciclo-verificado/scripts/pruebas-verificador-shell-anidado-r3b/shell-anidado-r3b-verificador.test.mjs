// Pruebas del verificador independiente del bloque r3b-shell-anidado-posix.
// Comprueban C1 (lectura POSIX de cadenas de cmd y PowerShell), C3 (tope de
// cadenas y de profundidad) y C7 (no repetir trabajo), con casos propios.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { auditarAccesosOpencode } from '../ciclo.mjs';
import { analizarTerminalesAnidadas } from '../lib/auditoria.mjs';

const REPO = 'C:/repo/proyecto';
const BLOQUE = 'C:/bloques/b1';
const TEMPORAL = 'C:/Temp';
const ALCANCE = { repo: REPO, bloqueDir: BLOQUE, temporales: [TEMPORAL] };

function eventoHerramienta(sessionID, tool, input, estado = {}) {
  return {
    type: 'tool_use',
    sessionID,
    part: { type: 'tool', tool, state: { status: 'completed', input, output: 'ok', ...estado } },
  };
}

const clases = (command, extra = {}) =>
  auditarAccesosOpencode([eventoHerramienta('s', 'bash', { command, ...extra })], ALCANCE).map(
    (a) => a.clase,
  );

describe('verificador r3b: C1, las cadenas de cmd y PowerShell tambien se leen como POSIX', () => {
  test('dan fuera los casos del criterio', () => {
    for (const command of [
      'cmd /c "bash -c \'cat ../../x\'"',
      'cmd /c "bash -c \'cat C:/secreto.txt\'"',
      'cmd /c "sh -lc \'cat C:/secreto.txt\'"',
      'cmd //c "bash -c \'cat C:/secreto.txt\'"',
      'cmd /c "bash -c \'cat ../../profundo.txt\'"',
      'powershell -c "bash -c \'cat C:/secreto.txt\'"',
    ]) {
      assert.deepEqual(clases(command), ['fuera'], command);
    }
  });

  test('dan fuera los casos del criterio que no salen, por el /c de cmd', () => {
    // El `/c` de `cmd` se lee como la raiz de `C:` igual que en `main` (issue
    // #42), asi que el comando de afuera ya da fuera aunque la cadena quede
    // dentro. La forma `//c` deja ver que la cadena interna no sale.
    for (const command of ['cmd /c "bash -c \'ls\'"', 'cmd /c "bash -c \'cat ./a.txt\'"']) {
      assert.deepEqual(clases(command), ['fuera'], command);
    }
    assert.deepEqual(clases('cmd //c "bash -c \'ls\'"'), []);
    // Aviso de mas aceptado: la lectura `cmd` parte las comillas simples y
    // abre la cadena de `bash -c` igual que la lectura POSIX.
    assert.deepEqual(clases('cmd //c "bash -c \'cat ./a.txt\'"'), ['fuera']);
  });

  test('la ultima cadena y una segunda cadena distinta tambien se ven', () => {
    // Ultima posicion: dos comandos en la misma linea de cmd.
    assert.deepEqual(clases('cmd /c "bash -c \'ls\' && bash -c \'cat ../../x\'"'), ['fuera']);
    // El dialecto hijo es sh, tambien POSIX.
    assert.deepEqual(clases('pwsh -c "sh -c \'cat C:/secreto.txt\'"'), ['fuera']);
  });
});

describe('verificador r3b: C3, el tope de cadenas y de profundidad sigue valiendo', () => {
  test('termina rapido y con el resultado fijado por las pruebas', () => {
    for (const [command, esperado] of [
      ['cmd /c '.repeat(30) + 'dir', ['fuera']],
      ['cmd /c '.repeat(500) + 'dir', ['fuera']],
      ['pwsh -c '.repeat(200) + 'ls', ['fuera']],
    ]) {
      const inicio = Date.now();
      const salida = clases(command);
      const duracion = Date.now() - inicio;
      assert.deepEqual(salida, esperado, command);
      assert.ok(duracion < 1000, `${command.slice(0, 20)}: ${duracion} ms`);
    }
  });
});

describe('verificador r3b: C7, el analisis no repite el trabajo', () => {
  test('bash -c repetido termina rapido y abre pocas candidatas por cadena', () => {
    for (const repeticiones of [300, 2000]) {
      const command = `${'bash -c '.repeat(repeticiones)}ls`;
      // Cuenta la más rápida de tres: una pausa de la máquina alarga una medida, y
      // una lentitud del código, las tres.
      const duraciones = [1, 2, 3].map(() => {
        const inicio = performance.now();
        assert.deepEqual(clases(command), [], command);
        return performance.now() - inicio;
      });
      assert.ok(Math.min(...duraciones) < 200, `${repeticiones}: ${duraciones.join(', ')} ms`);
    }
    const command = `${'bash -c '.repeat(300)}ls`;
    const { fuera, candidatas, revisiones } = analizarTerminalesAnidadas(command, ALCANCE, REPO);
    assert.equal(fuera, false);
    // 300 opciones de cadena (una por terminal) y pocas revisiones de verdad:
    // las cadenas distintas son pocas. Las cuentas son de esta llamada.
    assert.ok(candidatas > 0 && candidatas <= 310, `candidatas: ${candidatas}`);
    assert.ok(revisiones > 0 && revisiones <= 6, `revisiones: ${revisiones}`);
  });
});
