// Pruebas del verificador para el bloque q1-pid-reutilizado-r2.
// Reproducen los escenarios exactos de los criterios C1 a C5 e intentos de ruptura.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { elegirProcesosACerrar, ejecutarProcesoConLimite } from '../lib/procesos.mjs';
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

describe('Verificador pid-reutilizado-r2: C1 ancestros en toda la cadena', () => {
  test('abuelo 777 en finales no se elige (escenario exacto de C1)', () => {
    const vistos = [P(process.ppid, 777, 'shell', 'shell', 1100)];
    const finales = [
      P(777, 100, 'node', 'node C:/repo/abuelo.mjs', 1050),
      P(process.pid, process.ppid, 'node', 'node ciclo.test.mjs', 1200),
    ];
    assert.deepEqual(
      elegirProcesosACerrar({ vistos, finales, raizPid: 100, desdeMs: 1000, hastaMs: 2000, repo: 'C:/repo' }),
      [],
    );
  });

  test('cuatro niveles: bisabuelo no se elige', () => {
    const vistos = [
      P(process.ppid, 777, 'shell', 'shell', 1100),
      P(777, 555, 'node', 'node abuelo.mjs', 1050),
    ];
    const finales = [
      P(555, 100, 'node', 'node C:/repo/bisabuelo.mjs', 1020),
      P(process.pid, process.ppid, 'node', 'node ciclo.test.mjs', 1200),
    ];
    assert.deepEqual(
      elegirProcesosACerrar({ vistos, finales, raizPid: 100, desdeMs: 1000, hastaMs: 2000, repo: 'C:/repo' }),
      [],
    );
  });

  test('ruptura: solo el ancestro en vistos, sin vistoMs, y el abuelo ultimo en la lista', () => {
    // El abuelo 777 va ultimo en finales: hay que subir desde el padre para
    // encontrarlo, no basta con mirar la primera posicion.
    const vistos = [P(process.ppid, 777, 'shell', 'shell', 1100)];
    const finales = [
      P(process.pid, process.ppid, 'node', 'node ciclo.test.mjs', 1200),
      P(777, 100, 'node', 'node C:/repo/abuelo.mjs', 1050),
    ];
    assert.deepEqual(
      elegirProcesosACerrar({ vistos, finales, raizPid: 100, desdeMs: 1000, hastaMs: 2000, repo: 'C:/repo' }),
      [],
    );
  });

  test('ruptura: la cadena con vistoMs valido tambien protege al abuelo', () => {
    const vistos = [
      P(process.ppid, 777, 'shell', 'shell', 1100, 1150),
      P(777, 100, 'node', 'node abuelo.mjs', 1050, 1100),
    ];
    const finales = [
      P(process.pid, process.ppid, 'node', 'node ciclo.test.mjs', 1200),
      P(600, 777, 'node', 'node C:/repo/hijo-abuelo.mjs', 1300),
    ];
    assert.deepEqual(
      elegirProcesosACerrar({ vistos, finales, raizPid: 100, desdeMs: 1000, hastaMs: 2000, repo: 'C:/repo' }).map(
        (p) => p.pid,
      ),
      [600],
    );
  });
});

describe('Verificador pid-reutilizado-r2: C2 raiz con PID reutilizado', () => {
  test('escenario exacto: no se elige 600 con la instancia ajena de la raiz', () => {
    const vistos = [P(100, process.pid, 'node', 'raiz del turno', 1000, 1100)];
    const finales = [
      P(100, 999, 'node', 'padre ajeno', 1500),
      P(600, 100, 'node', 'node C:/otra/servidor.mjs', 1600),
    ];
    assert.deepEqual(
      elegirProcesosACerrar({ vistos, finales, raizPid: 100, desdeMs: 1000, hastaMs: 2000, repo: 'C:/repo' }),
      [],
    );
  });

  test('caso feliz: la raiz verdadera enlaza a su hijo 600 nacido en 1600', () => {
    const vistos = [P(100, process.pid, 'node', 'raiz del turno', 1000, 1100)];
    const finales = [P(600, 100, 'node', 'node C:/repo/trabajo.mjs', 1600)];
    assert.deepEqual(
      elegirProcesosACerrar({ vistos, finales, raizPid: 100, desdeMs: 1000, hastaMs: 2000, repo: 'C:/repo' }).map(
        (p) => [p.pid, p.regla],
      ),
      [[600, 'descendiente']],
    );
  });

  test('ruptura: dos instancias de la raiz, la mas nueva nacida a la misma hora que el hijo', () => {
    // La instancia ajena nace exactamente cuando el hijo (mismo inicioMs):
    // sigue decidiendo que el hijo no es de la raiz.
    const vistos = [P(100, process.pid, 'node', 'raiz del turno', 1000, 1100)];
    const finales = [
      P(100, 999, 'node', 'padre ajeno', 1600),
      P(600, 100, 'node', 'node C:/otra/servidor.mjs', 1600),
    ];
    assert.deepEqual(
      elegirProcesosACerrar({ vistos, finales, raizPid: 100, desdeMs: 1000, hastaMs: 2000, repo: 'C:/repo' }),
      [],
    );
  });

  test('ruptura: la instancia ajena de la raiz nace despues que el hijo, el hijo si se elige', () => {
    // El hijo nacio en 1599; la instancia ajena de la raiz en 1600 (un ms
    // despues, no nacio antes o a la misma hora que el hijo): la regla no la
    // considera.
    const vistos = [P(100, process.pid, 'node', 'raiz del turno', 1000, 1100)];
    const finales = [
      P(100, 999, 'node', 'padre ajeno', 1600),
      P(600, 100, 'node', 'node C:/otra/servidor.mjs', 1599),
    ];
    assert.deepEqual(
      elegirProcesosACerrar({ vistos, finales, raizPid: 100, desdeMs: 1000, hastaMs: 2000, repo: 'C:/repo' }).map(
        (p) => p.pid,
      ),
      [600],
    );
  });

  test('ruptura: sin instancia de la raiz en las listas, decide hastaMs como hoy', () => {
    const finales = [P(600, 100, 'node', 'node C:/otra/servidor.mjs', 1600)];
    assert.deepEqual(
      elegirProcesosACerrar({ vistos: [], finales, raizPid: 100, desdeMs: 1000, hastaMs: 2000, repo: 'C:/repo' }).map(
        (p) => p.pid,
      ),
      [600],
    );
    assert.deepEqual(
      elegirProcesosACerrar({ vistos: [], finales, raizPid: 100, desdeMs: 1000, hastaMs: 1599, repo: 'C:/repo' }),
      [],
    );
  });
});

describe('Verificador pid-reutilizado-r2: C4 hastaMs invalido', () => {
  const finales = [P(600, 100, 'node', 'node C:/otra/servidor.mjs', 999999)];

  test('caso de Carbon: undefined, NaN y texto devuelven []', () => {
    for (const hastaMs of [undefined, Number.NaN, 'ayer', null]) {
      assert.deepEqual(
        elegirProcesosACerrar({ vistos: [], finales, raizPid: 100, desdeMs: 1000, hastaMs, repo: 'C:/repo' }),
        [],
        String(hastaMs),
      );
    }
  });

  test('ruptura: hastaMs invalido y ademas comando que nombra el repo: el huerfano si se cierra', () => {
    // El lado seguro solo apaga la regla descendiente: el huerfano del repo
    // sigue eligiendose.
    const propios = [P(600, 100, 'node', 'node C:/repo/servidor.mjs', 999999)];
    assert.deepEqual(
      elegirProcesosACerrar({ vistos: [], finales: propios, raizPid: 100, desdeMs: 1000, hastaMs: undefined, repo: 'C:/repo' }).map(
        (p) => [p.pid, p.regla],
      ),
      [[600, 'huerfano']],
    );
  });

  test('ruptura: hastaMs invalido con hijo directo del script mismo proceso pid de la raiz', () => {
    // Un hijo con ppid = raizPid y nacido despues de cualquier hora razonable:
    // sin hastaMs valido no se elige, aunque sea el unico proceso.
    const otros = [P(600, 100, 'node', 'node trabajo.mjs', Number.MAX_SAFE_INTEGER)];
    assert.deepEqual(
      elegirProcesosACerrar({ vistos: [], finales: otros, raizPid: 100, desdeMs: 1000, hastaMs: null, repo: 'C:/repo' }),
      [],
    );
  });
});

describe('Verificador pid-reutilizado-r2: C5 limites exactos del padre', () => {
  const finales = [P(600, 500, 'node', 'node trabajo.mjs', 1100)];

  test('padre con inicioMs 1100 y vistoMs 1100 enlaza; con 1101 no', () => {
    const elegir = (inicioPadre, vistoPadre) =>
      elegirProcesosACerrar({
        vistos: [P(500, 100, 'node', 'node padre.mjs', inicioPadre, vistoPadre)],
        finales,
        raizPid: 100,
        desdeMs: 1000,
        hastaMs: 2000,
        repo: 'C:/repo',
      }).map((p) => [p.pid, p.regla]);
    assert.deepEqual(elegir(1100, 1100), [[600, 'descendiente']]);
    assert.deepEqual(elegir(1101, 1100), []);
  });

  test('ruptura: hijo nacido a la misma hora que el padre pero vistoMs una ms antes no enlaza', () => {
    // vistoMs 1099 < inicio del hijo 1100: el padre no se habia visto vivo.
    assert.deepEqual(
      elegirProcesosACerrar({
        vistos: [P(500, 100, 'node', 'node padre.mjs', 1100, 1099)],
        finales,
        raizPid: 100,
        desdeMs: 1000,
        hastaMs: 2000,
        repo: 'C:/repo',
      }),
      [],
    );
  });

  test('ruptura: cadena de dos niveles con limite exacto en cada eslabon', () => {
    const lista = [P(500, 100, 'node', 'node padre.mjs', 1100, 1150), P(600, 500, 'node', 'nieto', 1100)];
    const r = elegirProcesosACerrar({
      vistos: lista,
      finales: lista,
      raizPid: 100,
      desdeMs: 1000,
      hastaMs: 2000,
      repo: 'C:/repo',
    }).map((p) => p.pid);
    assert.deepEqual(r, [500, 600]);
    // Un ms mas en el padre del nieto corta la cadena: el nieto no se elige,
    // aunque el padre 500 si (es hijo directo de la raiz nacido antes de hastaMs).
    const lista2 = [P(500, 100, 'node', 'node padre.mjs', 1101, 1150), P(600, 500, 'node', 'nieto', 1100)];
    assert.deepEqual(
      elegirProcesosACerrar({
        vistos: lista2,
        finales: lista2,
        raizPid: 100,
        desdeMs: 1000,
        hastaMs: 2000,
        repo: 'C:/repo',
      }).map((p) => [p.pid, p.regla]),
      [[500, 'descendiente']],
    );
  });
});

describe('Verificador pid-reutilizado-r2: C3 finMs del exit', () => {
  test('un proceso que deja un hijo con la salida abierta: finMs es la del exit', async () => {
    const inicio = Date.now();
    const res = await ejecutarProcesoConLimite({
      cmd: process.execPath,
      args: [
        '-e',
        [
          "const { spawn } = require('node:child_process');",
          "spawn(process.execPath, ['-e', 'setTimeout(() => {}, 1500)'], {",
          '  detached: true,',
          "  stdio: ['ignore', 'inherit', 'inherit'],",
          '  windowsHide: true,',
          '}).unref();',
          "console.log('ok');",
        ].join('\n'),
      ],
      limiteMs: 30000,
    });
    const alResolver = Date.now();
    assert.equal(res.timedOut, false);
    assert.equal(res.exitCode, 0);
    assert.equal(res.stdout, 'ok\n');
    assert.equal(res.spawnError, null);
    assert.ok(Number.isFinite(res.finMs), `finMs=${res.finMs}`);
    assert.ok(res.finMs >= inicio, `finMs=${res.finMs} < inicio=${inicio}`);
    assert.ok(res.finMs <= alResolver, `finMs=${res.finMs} > alResolver=${alResolver}`);
    assert.ok(
      alResolver - res.finMs >= 1200,
      `la promesa resolvio solo ${alResolver - res.finMs} ms despues del exit`,
    );
  });

  test('proceso simple: finMs cercano al momento en que resuelve la promesa', async () => {
    const res = await ejecutarProcesoConLimite({
      cmd: process.execPath,
      args: ['-e', 'process.exit(0)'],
      limiteMs: 30000,
    });
    assert.equal(res.exitCode, 0);
    assert.ok(Number.isFinite(res.finMs));
    assert.ok(Math.abs(Date.now() - res.finMs) < 2000, `finMs=${res.finMs} ahora=${Date.now()}`);
  });

  test('timeout: finMs sigue presente y timedOut true no cambia', async () => {
    const inicio = Date.now();
    const res = await ejecutarProcesoConLimite({
      cmd: process.execPath,
      args: ['-e', 'setInterval(() => {}, 1000)'],
      limiteMs: 300,
    });
    assert.equal(res.timedOut, true);
    assert.equal(res.exitCode, null);
    assert.ok(Number.isFinite(res.finMs), `finMs=${res.finMs}`);
    assert.ok(res.finMs >= inicio);
  });

  test('spawnError: finMs es null sin colgarse', async () => {
    const res = await ejecutarProcesoConLimite({
      cmd: 'no-existe-este-ejecutable-xyz-123',
      args: null,
      limiteMs: 5000,
    });
    assert.ok(res.spawnError !== null && res.spawnError !== undefined && res.spawnError !== '');
    assert.equal(res.finMs, null);
  });
});
