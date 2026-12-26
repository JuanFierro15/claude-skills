import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { elegirProcesosACerrar, resolverPollProcesosMs } from '../ciclo.mjs';
import { fijarPidPropio } from '../pruebas/pid-fijo.mjs';

fijarPidPropio();

const P = (pid, ppid, nombre, comando, inicioMs, vistoMs = null) => ({
  pid,
  ppid,
  nombre,
  comando,
  inicioMs,
  vistoMs,
});

describe('Verificador de procesos: ataques a elegirProcesosACerrar', () => {
  test('eslabon con inicioMs === desdeMs si cuenta para la cadena (limite exacto)', () => {
    const raizPid = 10;
    const desdeMs = 1000;
    const vistos = [P(30, raizPid, 'node', 'eslabon en el limite', 1000, 2000)];
    const finales = [P(40, 30, 'node', 'nieto', 2000)];
    assert.deepEqual(
      elegirProcesosACerrar({ vistos, finales, raizPid, desdeMs, hastaMs: 3000, repo: 'C:/repo' }).map((p) => [p.pid, p.regla]),
      [[40, 'descendiente']],
    );
  });

  test('no se cierra un final cuyo padre nunca se vio y no nombra el repo ni es navegador', () => {
    const finales = [P(40, 77, 'node', 'node x.mjs', 2000)];
    assert.deepEqual(
      elegirProcesosACerrar({ vistos: [], finales, raizPid: 10, desdeMs: 1000, repo: 'C:/repo' }),
      [],
    );
  });

  test('un final cuyo padre murio sin ser visto y nombra el repo si es huerfano', () => {
    const finales = [P(40, 77, 'node', 'node C:/repo/x.mjs', 2000)];
    assert.deepEqual(
      elegirProcesosACerrar({ vistos: [], finales, raizPid: 10, desdeMs: 1000, repo: 'C:/repo' }).map(
        (p) => [p.pid, p.regla],
      ),
      [[40, 'huerfano']],
    );
  });

  test('navegador headless con ruta completa y .exe: sin --headless no se cierra, con --headless si', () => {
    const sinModo = [P(61, 999, 'C:\\Program Files\\Google\\Chrome\\chrome.exe', 'chrome --version', 2000)];
    assert.deepEqual(
      elegirProcesosACerrar({ vistos: [], finales: sinModo, raizPid: 10, desdeMs: 1000, repo: 'C:/repo' }),
      [],
    );
    const conModo = [P(62, 999, 'chrome.EXE', 'CHROME --HEADLESS=new --dump-dom', 2000)];
    assert.deepEqual(
      elegirProcesosACerrar({ vistos: [], finales: conModo, raizPid: 10, desdeMs: 1000, repo: 'C:/repo' }).map(
        (p) => p.regla,
      ),
      ['huerfano'],
    );
  });

  test('con raizPid null sigue cerrando huerfanos y sin inventar descendientes', () => {
    const finales = [
      P(60, 999, 'node', 'node C:/repo/x.mjs', 2000),
      P(90, 30, 'node', 'node C:/repo/y.mjs', 2000),
    ];
    assert.deepEqual(
      elegirProcesosACerrar({ vistos: [], finales, raizPid: null, desdeMs: 1000, repo: 'C:/repo' }).map(
        (p) => [p.pid, p.regla],
      ),
      [[60, 'huerfano'], [90, 'huerfano']],
    );
  });

  test('es pura: dos llamadas con las mismas entradas dan lo mismo y no mutan nada', () => {
    const vistos = [P(30, 10, 'node', 'padre', 1500, 2100), P(40, 30, 'node', 'hijo', 2000, 2600)];
    let finales = [P(50, 40, 'node', 'bisnieto', 2500)];
    const vistosCopia = structuredClone(vistos);
    const finalesCopia = structuredClone(finales);
    const uno = elegirProcesosACerrar({ vistos, finales, raizPid: 10, desdeMs: 1000, hastaMs: 3000, repo: 'C:/repo' });
    const dos = elegirProcesosACerrar({ vistos, finales, raizPid: 10, desdeMs: 1000, hastaMs: 3000, repo: 'C:/repo' });
    const tres = elegirProcesosACerrar({ vistos, finales, raizPid: 10, desdeMs: 1000, hastaMs: 3000, repo: 'C:/repo' });
    assert.deepEqual(uno, dos);
    assert.deepEqual(dos, tres);
    assert.deepEqual(vistos, vistosCopia);
    assert.deepEqual(finales, finalesCopia);
    finales = [...finales];
    assert.deepEqual(uno.map((p) => p.pid), [50]);
  });
});

describe('Verificador de procesos: ataques a resolverPollProcesosMs', () => {
  test('valores invalidos extremos caen en 3000', () => {
    for (const valor of ['0', '-100000', 'abc', '1e-30', 'null', '[]', '3000ms']) {
      assert.equal(resolverPollProcesosMs(valor), 3000, String(valor));
    }
    assert.equal(resolverPollProcesosMs('2147483648'), 2147483648);
    assert.equal(resolverPollProcesosMs('1'), 1);
  });
});
