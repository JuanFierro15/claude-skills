// Pruebas del verificador del bloque r3c-shell-anidado-sin-exencion.
// Casos exactos de los criterios C1, C3, C4, C5, C6 y C7.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { auditarAccesosOpencode } from '../ciclo.mjs';
import { auditarAccesosOpencode as auditarConMain } from '../pruebas/auditoria-main.mjs';
import { analizarTerminalesAnidadas } from '../lib/auditoria.mjs';

const ALCANCE = { repo: 'C:/repo/proyecto', bloqueDir: 'C:/bloques/b1', temporales: ['C:/Temp'] };

const evento = (command, alcance = ALCANCE) => ({
  type: 'tool_use',
  sessionID: 's',
  part: { type: 'tool', tool: 'bash', state: { status: 'completed', input: { command, workdir: alcance.repo }, output: 'ok' } },
});
const accesos = (command, alcance = ALCANCE) => auditarAccesosOpencode([evento(command, alcance)], alcance);
const clases = (command, alcance = ALCANCE) => accesos(command, alcance).map((a) => a.clase);
const unicoFuera = (command, alcance = ALCANCE) => assert.deepEqual(clases(command, alcance), ['fuera'], command);
const esNada = (command, alcance = ALCANCE) => assert.deepEqual(accesos(command, alcance), [], command);

describe('r3c: criterios exactos', () => {
  test('C1: cmd /c y cmd /k dan fuera igual que main y cmd //c da []', () => {
    for (const command of ['cmd /c dir', 'cmd /k dir', 'CMD /C dir']) {
      unicoFuera(command);
      assert.equal(auditarConMain([evento(command)], ALCANCE).length, 1, command);
    }
    esNada('cmd //c dir');
  });

  test('C1: sin neutralizar, el comando original llega a comandoSaleDelRepo', () => {
    // Un caso que solo se ve con el comando original: `cmd /c "type src\\a.txt"`
    // queda dentro por su cadena, pero su `/c` es la raiz de `C:` en main.
    unicoFuera('cmd /c "type src\\a.txt"');
    assert.equal(auditarConMain([evento('cmd /c "type src\\a.txt"')], ALCANCE).length, 1);
  });

  test('C3: casos fuera exactos del criterio', () => {
    const barra = '\\';
    const salto = '\n';
    unicoFuera(`bash -c ${barra}${salto}  "cat C:/secreto.txt"`);
    unicoFuera('echo {#}; bash -c "cat C:/secreto.txt"');
    unicoFuera('bash -c 2>/dev/null "cat C:/secreto.txt"');
    unicoFuera('pwsh -c cd > salida.log');
    unicoFuera('cmd /c 2>/dev/null "type C:/secreto.txt"');
    unicoFuera('cmd /c > salida.log "del C:/secreto.txt"');
    // Hermanos con `//c`: no cortan en `comandoSaleDelRepo` por el `/c` y
    // pasan por el analisis anidado.
    unicoFuera('cmd //c 2>/dev/null "type C:/secreto.txt"');
    unicoFuera('cmd //c > salida.log "del C:/secreto.txt"');
    unicoFuera('pwsh -c:"Copy-Item C:/secreto.txt tools/bash"');
  });

  test('C3: casos [] exactos del criterio', () => {
    const barra = '\\';
    const salto = '\n';
    // Ronda 4: la continuacion de linea ya no se salta; ante la duda, informa.
    unicoFuera(`bash -c ${barra}${salto}  "ls"`);
    esNada('echo {#}; bash -c "ls"');
    esNada('bash -c 2>/dev/null "ls"');
  });

  test('C4: casos fuera exactos del criterio', () => {
    for (const command of [
      'bash -c \'echo "\\""; cat "C:/secreto.txt"\'',
      'bash -c "# don\'t\ncat \'C:/secreto.txt\'"',
      "bash -c \"cat <<'EOF'\nit's\nEOF\ncat 'C:/secreto.txt'\"",
      'cmd /c "bash -c \'echo \\\\\\"; cat \\"C:/secreto.txt\\"\'"',
      // Hermano con `//c`, que pasa por el analisis anidado.
      'cmd //c "bash -c \'echo \\\\\\"; cat \\"C:/secreto.txt\\"\'"',
    ]) {
      unicoFuera(command);
    }
  });

  test('C4: con espacios en repo los casos del criterio dan []', () => {
    const alcance = { repo: 'C:/Users/ana/Mis Proyectos/app', bloqueDir: 'C:/bloques/b1', temporales: ['C:/Temp'] };
    esNada('cmd //c type "C:/Users/ana/Mis Proyectos/app/a.txt"', alcance);
    esNada('powershell -c "Get-Content \'C:/Users/ana/Mis Proyectos/app/a.txt\'"', alcance);
  });

  test('C5: ningun informe de main se pierde', () => {
    for (const command of [
      '< cmd /c',
      '2> cmd /c',
      '<<< cmd /c',
      'cp {a,b} cmd /c',
      'ls {a,b} cmd /c README.md',
      'cp -r src/cmd /c',
      'cmd > /c',
      'cmd /d /c dir',
    ]) {
      unicoFuera(command);
      assert.equal(auditarConMain([evento(command)], ALCANCE).length, 1, command);
    }
    unicoFuera('cp $(echo a) cmd /c');
  });

  test('C6: el limite exacto de niveles y de cadenas, con anidamiento real', () => {
    const medir = (command) => {
      const inicio = Date.now();
      const resultado = clases(command);
      const ms = Date.now() - inicio;
      return { resultado, ms };
    };
    const seis = medir('pwsh -c '.repeat(6) + 'ls');
    assert.deepEqual(seis.resultado, []);
    assert.ok(seis.ms < 1000, `6 niveles: ${seis.ms} ms`);
    const siete = medir('pwsh -c '.repeat(7) + 'ls');
    assert.deepEqual(siete.resultado, ['fuera']);
    assert.ok(siete.ms < 1000, `7 niveles: ${siete.ms} ms`);
    const sesentaYCuatro = medir(
      Array.from({ length: 64 }, (_, i) => `bash -c "ls d${i}"`).join('; '),
    );
    assert.deepEqual(sesentaYCuatro.resultado, []);
    assert.ok(sesentaYCuatro.ms < 1000, `64 cadenas: ${sesentaYCuatro.ms} ms`);
    const sesentaYCinco = medir(
      Array.from({ length: 65 }, (_, i) => `bash -c "ls d${i}"`).join('; '),
    );
    assert.deepEqual(sesentaYCinco.resultado, ['fuera']);
    assert.ok(sesentaYCinco.ms < 1000, `65 cadenas: ${sesentaYCinco.ms} ms`);
  });

  test('C7: sin estado de modulo, 2000 repeticiones no pasan de 4 revisiones', () => {
    const grande = 'bash -c '.repeat(2000) + 'ls';
    const primero = analizarTerminalesAnidadas(grande, ALCANCE, ALCANCE.repo);
    assert.equal(primero.fuera, false);
    assert.ok(primero.revisiones <= 4, `revisiones: ${primero.revisiones}`);
    // Sin estado de modulo: una llamada despues de otra no hereda cuentas.
    const segunda = analizarTerminalesAnidadas('bash -c "cat C:/secreto.txt"', ALCANCE, ALCANCE.repo);
    assert.equal(segunda.fuera, true);
    assert.ok(segunda.revisiones > 0 && segunda.revisiones <= 4, `revisiones segunda: ${segunda.revisiones}`);
    const tercera = analizarTerminalesAnidadas(grande, ALCANCE, ALCANCE.repo);
    assert.deepEqual(tercera, primero);
  });
});
