import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  elegirProcesosACerrar,
  iniciarObservadorProcesos,
  parsearListaProcesos,
} from '../ciclo.mjs';
import { ejecutarProcesoConLimite } from '../lib/procesos.mjs';
import { fijarPidPropio } from '../pruebas/pid-fijo.mjs';

fijarPidPropio();

// Proceso de prueba. `vistoMs` por defecto null (formato viejo del observador).
const P = (pid, ppid, nombre, comando, inicioMs, vistoMs = null) => ({
  pid,
  ppid,
  nombre,
  comando,
  inicioMs,
  vistoMs,
});

describe('Verificador de pid reutilizado: elegirProcesosACerrar', () => {
  const R = 100;
  const D = 1000;
  const REPO = 'C:/repo';

  // C1: escenario exacto de la issue #11.
  test('C1: PID reutilizado por un padre ajeno nunca visto no cierra el servidor de otra tarea', () => {
    const vistos = [P(500, R, 'node', 'agente del turno', D + 10, D + 20)];
    const finales = [P(600, 500, 'node', 'node C:/otra/servidor.mjs 47873', D + 100)];
    assert.deepEqual(elegirProcesosACerrar({ vistos, finales, raizPid: R, desdeMs: D, repo: REPO }), []);
    // El ultimo elemento de la lista de finales: sin el padre en el mapa (formato viejo), tampoco.
    assert.deepEqual(
      elegirProcesosACerrar({ vistos: [], finales, raizPid: R, desdeMs: D, hastaMs: D + 400, repo: REPO }),
      [],
    );
  });

  // C2: limite exacto del vistoMs del padre contra el inicio del hijo.
  test('C2: el padre enlaza con vistoMs >= inicio del hijo (D+100 y D+150) y no con D+99', () => {
    const vistos = [P(500, R, 'node', 'padre', D + 10)];
    const finales = [P(600, 500, 'node', 'node trabajo.mjs', D + 100)];
    const elegir = (vistoMsPadre) =>
      elegirProcesosACerrar({
        vistos: [P(500, R, 'node', 'padre', D + 10, vistoMsPadre)],
        finales,
        raizPid: R,
        desdeMs: D,
        hastaMs: D + 400,
        repo: REPO,
      }).map((p) => [p.pid, p.regla]);
    assert.deepEqual(elegir(D + 100), [[600, 'descendiente']]);
    assert.deepEqual(elegir(D + 150), [[600, 'descendiente']]);
    assert.deepEqual(elegir(D + 99), []);
  });

  // C3: un padre de finales cuenta como visto en +Infinity.
  test('C3: cadena R -> A (en finales, sin vistoMs) -> B (en finales) elige a A y a B', () => {
    const finales = [
      P(500, R, 'node', 'A', D + 10),
      P(600, 500, 'node', 'B', D + 100),
    ];
    const elegidos = elegirProcesosACerrar({ vistos: [], finales, raizPid: R, desdeMs: D, hastaMs: D + 400, repo: REPO });
    assert.deepEqual(
      elegidos.map((p) => [p.pid, p.regla]),
      [
        [500, 'descendiente'],
        [600, 'descendiente'],
      ],
    );
  });

  // C4: padre solo en vistos sin vistoMs valido no enlaza. Valores invalidos exactos.
  test('C4: padre solo en vistos con vistoMs invalido no enlaza a su hijo', () => {
    const finales = [P(600, 500, 'node', 'node trabajo.mjs', D + 100)];
    for (const vistoMs of [null, -1, Number.NaN, Number.POSITIVE_INFINITY, 'ayer', {}]) {
      const vistos = [P(500, R, 'node', 'padre', D + 10, vistoMs)];
      const entrada = { vistos, finales, raizPid: R, desdeMs: D, hastaMs: D + 400, repo: REPO };
      assert.deepEqual(elegirProcesosACerrar(entrada), [], `vistoMs=${String(vistoMs)}`);
      // Repetir la llamada no cambia nada (pureza).
      assert.deepEqual(elegirProcesosACerrar(entrada), [], `repetido vistoMs=${String(vistoMs)}`);
    }
  });

  // C5: cadena de tres niveles con A y B solo en vistos.
  test('C5: si el eslabon A->B incumple la regla, ni B ni C salen por descendiente', () => {
    const finales = [P(700, 600, 'node', 'C', D + 200)];
    const elegir = (vistoMsA, vistoMsB) =>
      elegirProcesosACerrar({
        vistos: [
          P(500, R, 'node', 'A', D + 10, vistoMsA),
          P(600, 500, 'node', 'B', D + 100, vistoMsB),
        ],
        finales,
        raizPid: R,
        desdeMs: D,
        hastaMs: D + 400,
        repo: REPO,
      }).map((p) => [p.pid, p.regla]);

    // Eslabon A->B roto (A se vio antes de nacer B), aunque B->C valga: nada sale.
    assert.deepEqual(elegir(D + 99, D + 200), []);
    // Ambos eslabones validos: C sale (A y B solo estan en vistos, B no puede salir).
    assert.deepEqual(elegir(D + 100, D + 200), [[700, 'descendiente']]);
  });

  // C6: hijo directo de la raiz contra hastaMs, con limites exactos.
  test('C6: hijo directo de la raiz no se elige con inicioMs H+1; con H y H-1 si; sin hastaMs valido no se elige', () => {
    const H = 1200;
    const elegir = (hastaMs, inicioMs) =>
      elegirProcesosACerrar({
        vistos: [],
        finales: [P(600, R, 'node', 'node trabajo.mjs', inicioMs)],
        raizPid: R,
        desdeMs: D,
        hastaMs,
        repo: REPO,
      }).map((p) => [p.pid, p.regla]);
    assert.deepEqual(elegir(H, H + 1), []);
    assert.deepEqual(elegir(H, H), [[600, 'descendiente']]);
    assert.deepEqual(elegir(H, H - 1), [[600, 'descendiente']]);
    // hastaMs ausente o invalido: lado seguro, ningun hijo directo se elige.
    assert.deepEqual(elegir(undefined, H + 1), []);
    assert.deepEqual(elegir('ayer', H + 1), []);
    assert.deepEqual(elegir(Number.NaN, H + 1), []);
    assert.deepEqual(elegir(null, H + 1), []);
    // El segundo y el ultimo elemento de la lista: uno elegido y otro no.
    const mezcla = elegirProcesosACerrar({
      vistos: [],
      finales: [
        P(601, R, 'node', 'node a.mjs', H - 1),
        P(602, R, 'node', 'node b.mjs', H + 1),
        P(603, R, 'node', 'node c.mjs', H),
      ],
      raizPid: R,
      desdeMs: D,
      hastaMs: H,
      repo: REPO,
    }).map((p) => p.pid);
    assert.deepEqual(mezcla, [601, 603]);
  });

  // C8: el script y sus ancestros nunca se eligen aunque no tengan vistoMs.
  test('C8: el padre y el abuelo del script, solo en vistos sin vistoMs, siguen protegidos', () => {
    const abuelo = 909;
    // Relacion real: el padre de process.pid es process.ppid y el de este, 909.
    const vistos = [P(process.ppid, abuelo, 'shell', 'shell', D + 10)];
    const finales = [
      P(process.pid, process.ppid, 'node', 'node ciclo.test.mjs', D + 50),
      P(abuelo, R, 'node', `node ${REPO}/abuelo.mjs`, D + 5),
    ];
    const elegidos = elegirProcesosACerrar({
      vistos,
      finales,
      raizPid: R,
      desdeMs: D,
      hastaMs: D + 400,
      repo: REPO,
    });
    assert.deepEqual(elegidos.map((p) => p.pid), []);
    // Aunque el ancestro solo en vistos tenga vistoMs valido, sigue excluido.
    const elegidos2 = elegirProcesosACerrar({
      vistos: [{ ...vistos[0], vistoMs: D + 10 }],
      finales,
      raizPid: R,
      desdeMs: D,
      hastaMs: D + 400,
      repo: REPO,
    });
    assert.deepEqual(elegidos2.map((p) => p.pid), []);
  });

  // C9: parsearListaProcesos conserva vistoMs valido; invalido deja null sin rechazar.
  test('C9: parsearListaProcesos conserva vistoMs valido y deja null con lo invalido, sin rechazar la lista', () => {
    assert.deepEqual(
      parsearListaProcesos(JSON.stringify({ pid: 1, ppid: 0, nombre: 'n', comando: 'c', inicioMs: 10, vistoMs: 0 })),
      [{ pid: 1, ppid: 0, nombre: 'n', comando: 'c', inicioMs: 10, vistoMs: 0 }],
    );
    const base = { pid: 1, ppid: 0, nombre: 'n', comando: 'c', inicioMs: 10 };
    for (const visto of [undefined, null, -1, 'x', Number.NaN, Number.POSITIVE_INFINITY]) {
      const entrada = visto === undefined ? base : { ...base, vistoMs: visto };
      assert.deepEqual(
        parsearListaProcesos(JSON.stringify(entrada)),
        [{ ...base, vistoMs: null }],
        `vistoMs=${String(visto)}`,
      );
    }
    // Formato viejo: ningun vistoMs en la lista, se acepta igual.
    assert.deepEqual(
      parsearListaProcesos(JSON.stringify([base, { ...base, pid: 2 }])).length,
      2,
    );
  });
});

describe('Verificador de pid reutilizado: observador y ciclo', () => {
  const escribeObservador = (ruta, lineas) => {
    fs.writeFileSync(
      ruta,
      [
        "import fs from 'node:fs';",
        'const trigger = process.argv[2];',
        "const padre = { pid: 500, ppid: 100, nombre: 'node', comando: 'agente.mjs', inicioMs: 1000 };",
        ...lineas,
        'while (!fs.existsSync(trigger)) {',
        '  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);',
        '}',
        "process.stdout.write('FINAL ' + JSON.stringify([{ pid: 600, ppid: 500, nombre: 'node', comando: 'trabajo.mjs', inicioMs: 3000 }]) + '\\n');",
      ].join('\n'),
      'utf8',
    );
  };

  // C10: el observador acumula el vistoMs mas alto de la misma instancia.
  test('C10: acumula el vistoMs mas alto (1000 y 5000) y elige al hijo nacido en 3000; con solo 1000 no lo elige', async (t) => {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verificador-pid-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    const padre = { pid: 500, ppid: 100, nombre: 'node', comando: 'agente.mjs', inicioMs: 1000 };

    const correr = async (lineas) => {
      const rutaObservador = path.join(raiz, `obs-${Math.random().toString(36).slice(2)}.mjs`);
      escribeObservador(rutaObservador, lineas);
      const previo = process.env.CICLO_PROCESOS_CMD;
      process.env.CICLO_PROCESOS_CMD = rutaObservador;
      t.after(() => {
        if (previo === undefined) delete process.env.CICLO_PROCESOS_CMD;
        else process.env.CICLO_PROCESOS_CMD = previo;
      });
      const observador = iniciarObservadorProcesos(50);
      try {
        const finales = await observador.finalizar();
        return { vistos: observador.vistos, finales };
      } finally {
        await observador.detener();
      }
    };

    const { vistos, finales } = await correr([
      "process.stdout.write(JSON.stringify([{ ...padre, vistoMs: 1000 }]) + '\\n');",
      "process.stdout.write(JSON.stringify([{ ...padre, vistoMs: 5000 }]) + '\\n');",
    ]);
    assert.ok(Array.isArray(finales));
    const instancia = vistos.find((p) => p.pid === 500);
    assert.ok(instancia, JSON.stringify(vistos));
    assert.equal(instancia.vistoMs, 5000);
    assert.deepEqual(
      elegirProcesosACerrar({
        vistos,
        finales,
        raizPid: 100,
        desdeMs: 1000,
        hastaMs: 5000,
        repo: 'C:/repo',
      }).map((p) => [p.pid, p.regla]),
      [[600, 'descendiente']],
    );

    const soloBajo = await correr([
      "process.stdout.write(JSON.stringify([{ ...padre, vistoMs: 1000 }]) + '\\n');",
    ]);
    assert.deepEqual(
      elegirProcesosACerrar({
        vistos: soloBajo.vistos,
        finales: soloBajo.finales,
        raizPid: 100,
        desdeMs: 1000,
        hastaMs: 5000,
        repo: 'C:/repo',
      }),
      [],
    );
  });

  // C11: el observador real de Windows agrega vistoMs dentro de la ventana de la pasada.
  test('C11: el observador real da procesos con vistoMs finito entre el Date.now() de antes y el de despues', async (t) => {
    const previo = process.env.CICLO_PROCESOS_CMD;
    delete process.env.CICLO_PROCESOS_CMD;
    t.after(() => {
      if (previo === undefined) delete process.env.CICLO_PROCESOS_CMD;
      else process.env.CICLO_PROCESOS_CMD = previo;
    });
    const antes = Date.now();
    const observador = iniciarObservadorProcesos(100);
    try {
      const limite = Date.now() + 30000;
      while (!observador.vistos.some((p) => Number.isFinite(p.vistoMs)) && Date.now() < limite) {
        await new Promise((r) => setTimeout(r, 100));
      }
      const muestra = observador.vistos.filter((p) => Number.isFinite(p.vistoMs)).map((p) => p.vistoMs);
      const despues = Date.now();
      assert.ok(muestra.length > 0, 'el observador real no entrego procesos con vistoMs');
      for (const visto of muestra) {
        assert.ok(visto >= antes && visto <= despues, `${visto} fuera de [${antes}, ${despues}]`);
      }
    } finally {
      await observador.detener();
    }
  });

  // C7: comportamiento del cierre por turno. La hora del cierre es la del
  // evento `exit`, no la de `close`: un proceso con ppid = raizPid que nace
  // despues del exit no se cierra aunque la promesa resuelva mas tarde.
  test('C7: un hijo con ppid = raizPid nacido despues del exit no se cierra aunque close llegue tarde', async () => {
    const antes = Date.now();
    const res = await ejecutarProcesoConLimite({
      cmd: process.execPath,
      args: [
        '-e',
        [
          "const { spawn } = require('node:child_process');",
          "spawn(process.execPath, ['-e', 'setTimeout(() => {}, 1200)'], {",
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
    assert.ok(Number.isFinite(res.finMs), 'la promesa no trajo finMs');
    assert.ok(alResolver - res.finMs >= 1000, `finMs=${res.finMs} al resolver=${alResolver}`);

    // El hijo fabricado nace entre el exit y el close (PID reutilizado).
    const nacido = res.finMs + 100;
    const finales = [P(600, res.pid, 'node', 'node C:/otra/servidor.mjs', nacido)];
    const conExit = elegirProcesosACerrar({
      vistos: [],
      finales,
      raizPid: res.pid,
      desdeMs: antes,
      hastaMs: res.finMs,
      repo: 'C:/repo',
    });
    assert.deepEqual(conExit, []);
    // Con la hora de `close` el mismo hijo si se cerraria: por eso importa la
    // hora del exit.
    const conClose = elegirProcesosACerrar({
      vistos: [],
      finales,
      raizPid: res.pid,
      desdeMs: antes,
      hastaMs: alResolver,
      repo: 'C:/repo',
    });
    assert.deepEqual(conClose.map((p) => p.pid), [600]);
  });
});
