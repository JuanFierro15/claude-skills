// Pruebas del cierre del arbol de procesos en Linux y macOS (issue 86): con un
// sistema simulado en todos los equipos y con procesos reales fuera de Windows.
import assert from 'node:assert/strict';
import childProcess, { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';

import {
  listarProcesosUnix,
  matarArbolPid,
  matarArbolUnix,
  procesoDeStat,
  procesosDePs,
} from './lib/procesos.mjs';

const PROPIO = 50;
const RAIZ = 100;
const TOPE_MS = 2000;

function errorDeSenal(codigo) {
  return Object.assign(new Error(`kill ${codigo}`), { code: codigo });
}

/**
 * Equipo simulado. `procesos` es una lista de `[pid, ppid]`; cada uno arranca en
 * estado S con un `inicio` propio. SIGSTOP lo detiene, SIGCONT lo suelta y
 * SIGKILL lo quita. `alListar(n, equipo)` corre antes de la lista numero n y, si
 * devuelve algo distinto de undefined, esa es la lista.
 */
function crearEquipo(procesos, { alListar = () => undefined, alSenal = () => {}, msPorLista = 1 } = {}) {
  const equipo = {
    vivos: new Map(),
    senales: [],
    // Los que recibieron un SIGSTOP; a uno que ya no existe no le llega.
    detenidos: new Set(),
    listas: 0,
    reloj: 5000,
    pausas: [],
    limites: [],
    poner(pid, ppid, cambios = {}) {
      equipo.vivos.set(pid, { pid, ppid, estado: 'S', inicio: `inicio-${pid}`, ...cambios });
    },
    // Sus hijos pasan al PID 1.
    terminar(pid) {
      equipo.vivos.delete(pid);
      for (const proceso of equipo.vivos.values()) if (proceso.ppid === pid) proceso.ppid = 1;
    },
    de: (pid) => equipo.senales.filter(([otro]) => otro === pid).map(([, nombre]) => nombre),
  };
  for (const [pid, ppid] of procesos) equipo.poner(pid, ppid);
  equipo.sistema = {
    pidPropio: PROPIO,
    listar: (limiteMs) => {
      equipo.listas += 1;
      equipo.limites.push(limiteMs);
      equipo.reloj += msPorLista;
      const forzada = alListar(equipo.listas, equipo);
      if (forzada !== undefined) return forzada;
      return [...equipo.vivos.values()].map((proceso) => ({ ...proceso }));
    },
    senal: (pid, nombre) => {
      equipo.senales.push([pid, nombre]);
      alSenal(pid, nombre, equipo);
      const proceso = equipo.vivos.get(pid);
      if (!proceso) throw errorDeSenal('ESRCH');
      if (nombre === 'SIGSTOP') equipo.detenidos.add(pid);
      if (nombre === 'SIGSTOP' && !proceso.noSeDetiene) proceso.estado = 'T';
      if (nombre === 'SIGCONT') proceso.estado = 'S';
      if (nombre === 'SIGKILL') equipo.vivos.delete(pid);
    },
    ahora: () => equipo.reloj,
    pausa: (ms) => {
      equipo.pausas.push(ms);
      equipo.reloj += ms;
    },
  };
  return equipo;
}

// Nada congelado, la raiz siempre con SIGKILL y el propio script sin senales.
function comprobarCierre(equipo, detalle = '') {
  for (const pid of equipo.detenidos) {
    assert.notEqual(equipo.de(pid).at(-1), 'SIGSTOP', `${detalle}: el pid ${pid} queda congelado`);
  }
  assert.equal(equipo.de(RAIZ).at(-1), 'SIGKILL', `${detalle}: la raiz no recibio SIGKILL`);
  assert.deepEqual(equipo.de(PROPIO), [], `${detalle}: el script recibio una senal`);
}

describe('matarArbolUnix con un sistema simulado', () => {
  test('C2: cierra la raiz, todos sus hijos y el nieto, y no toca a nadie mas', () => {
    const equipo = crearEquipo([
      [1, 0],
      [PROPIO, 1],
      [90, PROPIO],
      [RAIZ, 90],
      [101, RAIZ],
      [102, RAIZ],
      [103, RAIZ],
      [104, 102],
      [105, 104],
      [200, 90],
      [201, 200],
    ]);
    matarArbolUnix(RAIZ, equipo.sistema);
    comprobarCierre(equipo);
    assert.deepEqual([...equipo.vivos.keys()], [1, PROPIO, 90, 200, 201]);
    assert.deepEqual([...new Set(equipo.senales.map(([pid]) => pid))].sort(), [100, 101, 102, 103, 104, 105]);
    for (const pid of [100, 101, 102, 103, 104, 105]) assert.deepEqual(equipo.de(pid), ['SIGSTOP', 'SIGKILL']);
  });

  test('los hijos se cierran antes que su padre y la raiz al final', () => {
    const equipo = crearEquipo([
      [RAIZ, 90],
      [101, RAIZ],
      [102, 101],
      [103, 102],
    ]);
    matarArbolUnix(RAIZ, equipo.sistema);
    const cierres = equipo.senales.filter(([, n]) => n === 'SIGKILL').map(([pid]) => pid);
    assert.deepEqual(cierres, [103, 102, 101, RAIZ]);
  });

  test('sin hijos termina en dos pasadas, con una pausa corta entre ellas', () => {
    const equipo = crearEquipo([[RAIZ, 90]]);
    matarArbolUnix(RAIZ, equipo.sistema);
    assert.deepEqual(equipo.senales, [
      [RAIZ, 'SIGSTOP'],
      [RAIZ, 'SIGKILL'],
    ]);
    assert.equal(equipo.listas, 2);
    assert.equal(equipo.pausas.length, 1);
    assert.ok(equipo.pausas[0] > 0 && equipo.pausas[0] <= 50, `pausa=${equipo.pausas[0]}`);
  });

  test('C2: cierra a los que nacen en cada una de las primeras pasadas', () => {
    const equipo = crearEquipo([[RAIZ, 90], [101, RAIZ]], {
      alListar: (n, e) => {
        if (n >= 2 && n <= 5) e.poner(100 + n, 99 + n);
      },
    });
    matarArbolUnix(RAIZ, equipo.sistema);
    comprobarCierre(equipo);
    assert.equal(equipo.vivos.size, 0);
  });

  test('C2: un hijo que falta en la lista que ya muestra detenido a su padre tambien se cierra', () => {
    const equipo = crearEquipo([[RAIZ, 90]], {
      // En la primera lista la raiz ya sale detenida, pero su hijo no alcanzo a salir.
      alListar: (n, e) => {
        if (n === 2) e.poner(101, RAIZ);
      },
    });
    matarArbolUnix(RAIZ, equipo.sistema);
    assert.equal(equipo.vivos.size, 0);
  });

  test('C2: espera a que la raiz y cada descendiente se detengan antes de dar el arbol por completo', () => {
    for (const lento of [RAIZ, 101, 102, 103]) {
      const equipo = crearEquipo(
        [
          [RAIZ, 90],
          [101, RAIZ],
          [102, RAIZ],
          [103, RAIZ],
        ],
        {
          alListar: (n, e) => {
            const proceso = e.vivos.get(lento);
            if (n < 6) proceso.estado = 'D';
            if (n === 6) {
              e.poner(110, lento);
              proceso.estado = 'T';
            }
          },
        },
      );
      matarArbolUnix(RAIZ, equipo.sistema);
      comprobarCierre(equipo, `lento ${lento}`);
      assert.equal(equipo.vivos.size, 0, `lento ${lento}`);
    }
  });

  test('C2: un proceso en espera de disco no cuenta como quieto: al despertar aun puede lanzar un hijo', () => {
    // U es la espera de disco de macOS.
    for (const estado of ['D', 'D+', 'U']) {
      for (const enDisco of [RAIZ, 101, 102, 103]) {
        const detalle = `${estado} en ${enDisco}`;
        const equipo = crearEquipo(
          [
            [RAIZ, 90],
            [101, RAIZ],
            [102, RAIZ],
            [103, RAIZ],
          ],
          {
            alListar: (n, e) => {
              if (n === 6) e.vivos.get(enDisco).estado = 'T';
            },
            // Si el cierre empieza sin esperarlo, despierta y su hijo se escapa.
            alSenal: (_pid, nombre, e) => {
              if (nombre === 'SIGKILL' && e.vivos.get(enDisco)?.estado === estado) e.poner(110, enDisco);
            },
          },
        );
        Object.assign(equipo.vivos.get(enDisco), { estado, noSeDetiene: true });
        matarArbolUnix(RAIZ, equipo.sistema);
        comprobarCierre(equipo, detalle);
        assert.deepEqual([...equipo.vivos.keys()], [], detalle);
      }
    }
  });

  test('un zombi cuenta como terminado y los estados con marcas de macOS valen', () => {
    for (const estado of ['Z', 'Z+', 'T+', 'Ts']) {
      const equipo = crearEquipo([[RAIZ, 90]]);
      equipo.poner(101, RAIZ, { estado, noSeDetiene: true });
      matarArbolUnix(RAIZ, equipo.sistema);
      assert.equal(equipo.listas, 3, estado);
      assert.deepEqual(equipo.de(101), ['SIGSTOP', 'SIGKILL'], estado);
    }
  });

  test('C2: sigue a los hijos de un descendiente cuyo padre termino antes de congelarse', () => {
    const equipo = crearEquipo(
      [
        [RAIZ, 90],
        [101, RAIZ],
        [102, 101],
      ],
      {
        alSenal: (pid, nombre, e) => {
          if (pid !== 101 || nombre !== 'SIGSTOP') return;
          e.vivos.delete(101);
          e.vivos.get(102).ppid = 1;
          e.poner(103, 102);
        },
      },
    );
    matarArbolUnix(RAIZ, equipo.sistema);
    comprobarCierre(equipo);
    assert.equal(equipo.vivos.size, 0);
  });

  test('C3: un PID reutilizado se suelta y no se cierra, sea el primero, el segundo o el ultimo', () => {
    for (const reusado of [101, 102, 103]) {
      // Con otro padre, y con el mismo: lo que cuenta es la hora de inicio.
      for (const ppid of [1, RAIZ]) {
        const equipo = crearEquipo(
          [
            [RAIZ, 90],
            [101, RAIZ],
            [102, RAIZ],
            [103, RAIZ],
          ],
          {
            alListar: (n, e) => {
              if (n !== 2) return;
              e.poner(reusado, ppid, { inicio: 'otro' });
              e.poner(300, reusado);
            },
          },
        );
        matarArbolUnix(RAIZ, equipo.sistema);
        comprobarCierre(equipo);
        const detalle = `reusado ${reusado} con padre ${ppid}`;
        assert.deepEqual(equipo.de(reusado), ['SIGSTOP', 'SIGCONT'], detalle);
        assert.deepEqual(equipo.de(300), [], detalle);
        assert.deepEqual([...equipo.vivos.keys()].sort(), [reusado, 300], detalle);
      }
    }
  });

  test('C3: el reuso tambien se nota despues de una pasada que ya lo habia comprobado', () => {
    const equipo = crearEquipo([[RAIZ, 90], [101, RAIZ], [102, RAIZ]], {
      alListar: (n, e) => {
        if (n === 3) e.poner(101, 1, { inicio: 'otro' });
        else if (n < 3) e.vivos.get(102).estado = 'D';
        else if (e.vivos.has(102)) e.vivos.get(102).estado = 'T';
      },
    });
    matarArbolUnix(RAIZ, equipo.sistema);
    comprobarCierre(equipo);
    assert.deepEqual(equipo.de(101), ['SIGSTOP', 'SIGCONT']);
    assert.deepEqual([...equipo.vivos.keys()], [101]);
  });

  test('C3: un descendiente que ya no sale en la lista no recibe SIGKILL', () => {
    const equipo = crearEquipo([[RAIZ, 90], [101, RAIZ], [102, RAIZ]], {
      alListar: (n, e) => {
        // Comprobado en la segunda pasada, termina antes de la tercera.
        if (n === 3) e.vivos.delete(101);
      },
    });
    matarArbolUnix(RAIZ, equipo.sistema);
    assert.deepEqual(equipo.de(101), ['SIGSTOP', 'SIGCONT']);
    assert.deepEqual(equipo.de(102), ['SIGSTOP', 'SIGKILL']);
    // Uno que ya no existe no obliga a esperar hasta el tope.
    assert.equal(equipo.listas, 3);
  });

  test('C3: si el PID de la raiz pasa a otro proceso, ni el ni sus hijos se cierran', () => {
    const equipo = crearEquipo([[RAIZ, 90], [101, RAIZ]], {
      alListar: (n, e) => {
        if (n !== 2) return;
        e.vivos.get(101).ppid = 1;
        e.poner(RAIZ, 1, { inicio: 'otro' });
        e.poner(300, RAIZ);
      },
    });
    matarArbolUnix(RAIZ, equipo.sistema);
    assert.deepEqual(equipo.de(RAIZ), ['SIGSTOP', 'SIGCONT']);
    assert.deepEqual(equipo.de(101), ['SIGSTOP', 'SIGKILL']);
    assert.deepEqual(equipo.de(300), []);
  });

  test('C3: un PID que falto en una lista se descarta para siempre, aunque vuelva con el mismo inicio', () => {
    for (const perdido of [RAIZ, 101, 102, 103]) {
      for (const inicio of [`inicio-${perdido}`, 'otro']) {
        // Vuelve en la lista siguiente, o cuando ya no se puede leer ninguna.
        for (const falla of [false, true]) {
          const equipo = crearEquipo([[RAIZ, 90], [101, RAIZ], [102, RAIZ], [103, RAIZ]], {
            alListar: (n, e) => {
              if (n === 2) e.terminar(perdido);
              if (n === 3) {
                // Bajo la raiz, la busqueda de descendientes lo encontraria otra vez.
                e.poner(perdido, perdido === RAIZ ? 1 : RAIZ, { inicio });
                e.poner(300, perdido);
              }
              return falla && n >= 3 ? null : undefined;
            },
          });
          matarArbolUnix(RAIZ, equipo.sistema);
          const detalle = `${perdido}, ${inicio}, ${falla ? 'sin lista' : 'con lista'}`;
          assert.deepEqual(equipo.de(perdido), ['SIGSTOP', 'SIGCONT'], detalle);
          assert.deepEqual(equipo.de(300), [], detalle);
          assert.deepEqual([...equipo.vivos.keys()].sort(), [perdido, 300], detalle);
        }
      }
    }
  });

  test('C3: si la raiz falta en la primera lista, su PID no se cierra aunque vuelva', () => {
    const equipo = crearEquipo([[RAIZ, 90]], {
      alListar: (n, e) => {
        if (n === 1) e.terminar(RAIZ);
        if (n !== 2) return;
        e.poner(RAIZ, 1, { inicio: 'otro' });
        e.poner(300, RAIZ);
      },
    });
    matarArbolUnix(RAIZ, equipo.sistema);
    assert.deepEqual(equipo.senales, [[RAIZ, 'SIGSTOP'], [RAIZ, 'SIGCONT']]);
  });

  test('C3: un descendiente que da ESRCH al congelarlo se descarta, y su PID no recibe mas senales', () => {
    for (const perdido of [101, 102, 103]) {
      const equipo = crearEquipo([[RAIZ, 90], [101, RAIZ], [102, RAIZ], [103, RAIZ]], {
        alSenal: (pid, _nombre, e) => {
          if (pid === perdido) e.terminar(perdido);
        },
        // El mismo segundo en macOS: el `inicio` no lo distingue.
        alListar: (n, e) => {
          if (n !== 2) return;
          e.poner(perdido, RAIZ, { inicio: `inicio-${perdido}` });
          e.poner(300, perdido);
        },
      });
      matarArbolUnix(RAIZ, equipo.sistema);
      assert.deepEqual(equipo.de(perdido), ['SIGSTOP'], `${perdido}`);
      assert.deepEqual([...equipo.vivos.keys()].sort(), [perdido, 300], `${perdido}`);
    }
  });

  test('C4: el propio script no recibe senales aunque descienda de la raiz o sea la raiz', () => {
    const equipo = crearEquipo([
      [RAIZ, 90],
      [101, RAIZ],
      [PROPIO, 101],
      [102, PROPIO],
      [103, RAIZ],
    ]);
    matarArbolUnix(RAIZ, equipo.sistema);
    comprobarCierre(equipo);
    assert.deepEqual([...equipo.vivos.keys()], [PROPIO, 102]);

    const propio = crearEquipo([[PROPIO, 1], [101, PROPIO]]);
    matarArbolUnix(PROPIO, propio.sistema);
    assert.deepEqual(propio.senales, []);
    assert.equal(propio.listas, 0);

    // Sin `pidPropio`, el protegido es el proceso que llama.
    const { listar, senal } = propio.sistema;
    matarArbolUnix(process.pid, { listar, senal });
    assert.deepEqual(propio.senales, []);
  });

  test('C5: si una lista no se puede leer, se intenta otra vez y cae el arbol completo', () => {
    for (const fallan of [[1], [2], [3], [1, 2, 3]]) {
      const equipo = crearEquipo([[RAIZ, 90], [101, RAIZ], [102, 101]], {
        alListar: (n) => (fallan.includes(n) ? null : undefined),
      });
      matarArbolUnix(RAIZ, equipo.sistema);
      comprobarCierre(equipo, `${fallan}`);
      assert.equal(equipo.vivos.size, 0, `${fallan}`);
      // Las tres de siempre y las que fallaron, con una pausa despues de cada una.
      assert.equal(equipo.listas, 3 + fallan.length, `${fallan}`);
      assert.equal(equipo.pausas.length, equipo.listas - 1, `${fallan}`);
      assert.ok(equipo.pausas.every((ms) => ms > 0), `${equipo.pausas}`);
    }
  });

  test('C5: si ninguna lista se puede leer hasta el tope, solo se cierra la raiz', () => {
    const equipo = crearEquipo([[RAIZ, 90], [101, RAIZ]], { alListar: () => null });
    const inicio = equipo.reloj;
    matarArbolUnix(RAIZ, equipo.sistema);
    assert.deepEqual(equipo.senales, [[RAIZ, 'SIGSTOP'], [RAIZ, 'SIGKILL']]);
    const gastado = equipo.reloj - inicio;
    assert.ok(gastado >= 1500 && gastado <= TOPE_MS, `gastado=${gastado}`);
  });

  test('C5: si la lista lanza un error o no es una lista, la raiz se cierra enseguida', () => {
    const fallos = {
      'otro valor': () => 'sin lista',
      error: () => {
        throw new Error('sin ps');
      },
    };
    for (const [nombre, fallo] of Object.entries(fallos)) {
      const equipo = crearEquipo([[RAIZ, 90], [101, RAIZ]], { alListar: fallo });
      matarArbolUnix(RAIZ, equipo.sistema);
      assert.deepEqual(equipo.senales, [[RAIZ, 'SIGSTOP'], [RAIZ, 'SIGKILL']], nombre);
      assert.equal(equipo.listas, 1, nombre);
    }
  });

  test('C5: si las listas dejan de leerse, se cierra lo comprobado y se suelta el resto', () => {
    const equipo = crearEquipo([[RAIZ, 90], [101, RAIZ], [102, RAIZ]], {
      alListar: (n, e) => {
        if (n === 2) e.poner(103, 102);
        return n >= 3 ? null : undefined;
      },
    });
    matarArbolUnix(RAIZ, equipo.sistema);
    comprobarCierre(equipo);
    assert.deepEqual(equipo.de(101), ['SIGSTOP', 'SIGKILL']);
    assert.deepEqual(equipo.de(102), ['SIGSTOP', 'SIGKILL']);
    assert.deepEqual(equipo.de(103), ['SIGSTOP', 'SIGCONT']);

    const segunda = crearEquipo([[RAIZ, 90], [101, RAIZ], [102, RAIZ]], {
      alListar: (n) => (n >= 2 ? null : undefined),
    });
    matarArbolUnix(RAIZ, segunda.sistema);
    comprobarCierre(segunda);
    assert.deepEqual([...segunda.vivos.values()].map((p) => [p.pid, p.estado]), [[101, 'S'], [102, 'S']]);
  });

  test('C6: una senal que falla en un descendiente no impide cerrar a los demas', () => {
    for (const codigo of ['ESRCH', 'EPERM']) {
      for (const malo of [101, 102, 103]) {
        const equipo = crearEquipo(
          [
            [RAIZ, 90],
            [101, RAIZ],
            [102, RAIZ],
            [103, RAIZ],
          ],
          {
            alSenal: (pid, _nombre, e) => {
              if (pid !== malo) return;
              if (codigo === 'ESRCH') e.vivos.delete(malo);
              throw errorDeSenal(codigo);
            },
          },
        );
        matarArbolUnix(RAIZ, equipo.sistema);
        comprobarCierre(equipo, `${codigo} en ${malo}`);
        assert.deepEqual([...equipo.vivos.keys()], codigo === 'EPERM' ? [malo] : [], `${codigo} en ${malo}`);
      }
    }
  });

  test('C6: una raiz que no existe termina ahi; con otro error se intenta cerrar igual', () => {
    const muerta = crearEquipo([[101, RAIZ]]);
    matarArbolUnix(RAIZ, muerta.sistema);
    assert.deepEqual(muerta.senales, [[RAIZ, 'SIGSTOP']]);
    assert.equal(muerta.listas, 0);

    const ajena = crearEquipo([[RAIZ, 90], [101, RAIZ]], {
      alSenal: (pid) => {
        if (pid === RAIZ) throw errorDeSenal('EPERM');
      },
    });
    matarArbolUnix(RAIZ, ajena.sistema);
    assert.deepEqual(ajena.de(RAIZ), ['SIGSTOP', 'SIGKILL']);
    assert.deepEqual(ajena.de(101), ['SIGSTOP', 'SIGKILL']);
  });

  test('C6: un pid invalido no hace nada y repetir la llamada tampoco', () => {
    const equipo = crearEquipo([[0, 0], [RAIZ, 0]]);
    for (const pid of [0, -1, -100, 1.5, NaN, Infinity, '100', null, undefined, {}]) {
      matarArbolUnix(pid, equipo.sistema);
    }
    assert.deepEqual(equipo.senales, []);
    matarArbolUnix(RAIZ, equipo.sistema);
    const antes = equipo.senales.length;
    matarArbolUnix(RAIZ, equipo.sistema);
    assert.deepEqual(equipo.senales.slice(antes), [[RAIZ, 'SIGSTOP']]);
  });

  test('C7: si nacen descendientes en cada pasada, cierra lo comprobado antes de 2 s', () => {
    for (const msPorLista of [1, 170, 600]) {
      const equipo = crearEquipo([[RAIZ, 90]], {
        msPorLista,
        alListar: (n, e) => e.poner(1000 + n, n === 1 ? RAIZ : 999 + n),
      });
      const inicio = equipo.reloj;
      matarArbolUnix(RAIZ, equipo.sistema);
      comprobarCierre(equipo, `${msPorLista} ms por lista`);
      const gastado = equipo.reloj - inicio;
      // La lista que ya empezo puede pasarse; la real recibe lo que queda.
      assert.ok(gastado >= 1500 && gastado < TOPE_MS + msPorLista, `gastado=${gastado}`);
      assert.deepEqual([...equipo.vivos.keys()], [1000 + equipo.listas], 'solo queda el ultimo, sin comprobar');
    }
  });

  test('C7: si uno no llega a congelarse, igual se cierra al vencer el tope', () => {
    for (const terco of [RAIZ, 101, 102]) {
      const equipo = crearEquipo([[RAIZ, 90], [101, RAIZ], [102, RAIZ]]);
      equipo.vivos.get(terco).noSeDetiene = true;
      const inicio = equipo.reloj;
      matarArbolUnix(RAIZ, equipo.sistema);
      comprobarCierre(equipo, `terco ${terco}`);
      assert.equal(equipo.vivos.size, 0, `terco ${terco}`);
      const gastado = equipo.reloj - inicio;
      assert.ok(gastado >= 1500 && gastado <= TOPE_MS, `gastado=${gastado}`);
    }
  });

  test('C7: la lista recibe el tiempo que queda y la pausa no lo pasa', () => {
    const equipo = crearEquipo([[RAIZ, 90]], { msPorLista: 389 });
    equipo.vivos.get(RAIZ).noSeDetiene = true;
    const inicio = equipo.reloj;
    matarArbolUnix(RAIZ, equipo.sistema);
    assert.ok(equipo.limites.length >= 4);
    assert.ok(equipo.limites[0] < TOPE_MS && equipo.limites[0] > 1500, `limites=${equipo.limites}`);
    for (let i = 1; i < equipo.limites.length; i += 1) {
      assert.equal(equipo.limites[i - 1] - equipo.limites[i], 389 + equipo.pausas[i - 1]);
    }
    assert.ok(equipo.pausas.every((ms) => ms >= 0), `pausas=${equipo.pausas}`);
    assert.ok(equipo.reloj - inicio <= equipo.limites[0] + 389);

    // Falta menos que una pausa completa para el limite.
    const justo = crearEquipo([[RAIZ, 90]], { msPorLista: 1897 });
    matarArbolUnix(RAIZ, justo.sistema);
    assert.deepEqual(justo.pausas, [justo.limites[0] - 1897]);
  });

  test('C12: un error en cualquier llamada del sistema no deja nada congelado', () => {
    for (const nombre of ['listar', 'senal', 'pausa', 'ahora']) {
      for (let falla = 1; falla <= 14; falla += 1) {
        for (const siempre of [false, true]) {
          const equipo = crearEquipo([[RAIZ, 90], [101, RAIZ], [102, 101], [200, 90]], {
            alListar: (n, e) => {
              if (n === 2) e.poner(103, RAIZ);
            },
          });
          const original = equipo.sistema[nombre];
          let llamadas = 0;
          equipo.sistema[nombre] = (...args) => {
            llamadas += 1;
            const lanza = siempre ? llamadas >= falla : llamadas === falla;
            if (lanza && nombre === 'senal') equipo.senales.push(args);
            if (lanza) throw new Error(`${nombre} ${falla}`);
            return original(...args);
          };
          const detalle = `${nombre}, llamada ${falla}${siempre ? ' en adelante' : ''}`;
          assert.doesNotThrow(() => matarArbolUnix(RAIZ, equipo.sistema), detalle);
          comprobarCierre(equipo, detalle);
          assert.deepEqual(equipo.de(200), [], detalle);
        }
      }
    }
  });
});

describe('lista de procesos en Linux y macOS', () => {
  // Campos 5 a 21 de /proc/<pid>/stat.
  const CAMPOS = '1 1 0 -1 4194560 0 0 0 0 1 2 0 0 20 0 1 0';
  const stat = (pid, comm, estado, ppid, inicio) => `${pid} (${comm}) ${estado} ${ppid} ${CAMPOS} ${inicio} 1000 200\n`;

  function carpeta(t) {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'arbol-unix-'));
    t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
    return raiz;
  }

  // Un `ps` falso: un script de node que recibe los mismos argumentos.
  function psFalso(t, codigo) {
    const ruta = path.join(carpeta(t), 'ps.cjs');
    fs.writeFileSync(ruta, codigo, 'utf8');
    return { raizProc: path.join(path.dirname(ruta), 'sin-proc'), ps: [process.execPath, ruta] };
  }

  test('C8: procesoDeStat acepta comm con espacios, parentesis y saltos', () => {
    for (const comm of ['node', 'a b', 'a) S 9 9', '(', ')', 'x\ny', 'x) T 7\n(y']) {
      assert.deepEqual(
        procesoDeStat(7, stat(7, comm, 'S', 42, 9876)),
        { pid: 7, ppid: 42, estado: 'S', inicio: 9876 },
        JSON.stringify(comm),
      );
    }
    assert.equal(procesoDeStat(7, ''), null);
    assert.equal(procesoDeStat(7, '7 (x) S 42'), null);
    assert.equal(procesoDeStat(7, stat(7, 'x', 'S', '-1', 9876)), null);
  });

  test('C8: con /proc salta lo que no es un proceso y lo que desaparece a mitad de la lectura', (t) => {
    const raizProc = carpeta(t);
    const poner = (nombre, texto) => {
      fs.mkdirSync(path.join(raizProc, nombre));
      if (texto !== null) fs.writeFileSync(path.join(raizProc, nombre, 'stat'), texto, 'utf8');
    };
    poner('11', stat(11, 'a) b\nc', 'S', 1, 500));
    poner('12', null);
    poner('13', 'cortado');
    poner('14', stat(14, 'x', 'T', 11, 501));
    poner('self', stat(14, 'x', 'T', 11, 501));
    poner('0', stat(0, 'x', 'S', 0, 1));
    const lista = listarProcesosUnix(1000, { raizProc, ps: ['no-debe-usarse'] });
    assert.deepEqual(
      lista.sort((a, b) => a.pid - b.pid),
      [
        { pid: 11, ppid: 1, estado: 'S', inicio: 500 },
        { pid: 14, ppid: 11, estado: 'T', inicio: 501 },
      ],
    );
  });

  test('C8: con /proc, una lectura incompleta da null y no una lista a medias', (t) => {
    const raizProc = carpeta(t);
    for (const pid of [11, 12, 13]) {
      fs.mkdirSync(path.join(raizProc, `${pid}`));
      fs.writeFileSync(path.join(raizProc, `${pid}`, 'stat'), stat(pid, 'x', 'S', 1, 500), 'utf8');
    }
    // `ps` si responde: una lectura incompleta tampoco se cambia por la suya.
    const opciones = { ...psFalso(t, "console.log('7 1 S Mon Jan 12 17:45:00 2026');"), raizProc };
    const pids = (limiteMs) => listarProcesosUnix(limiteMs, opciones)?.map(({ pid }) => pid).sort() ?? null;
    assert.deepEqual(pids(1000), [11, 12, 13]);
    // El tiempo se acaba despues de abrir la carpeta
    let llamadas = 0;
    const reloj = t.mock.method(performance, 'now', () => (llamadas++ ? 5000 : 0));
    assert.equal(pids(1000), null);
    reloj.mock.restore();

    const { readFileSync, readdirSync } = fs;
    const fallar = (nombre, original, malo, code) =>
      t.mock.method(fs, nombre, (ruta, ...resto) => {
        if (ruta === malo) throw Object.assign(new Error(code), { code });
        return original(ruta, ...resto);
      });
    for (const pid of [11, 12, 13]) {
      const otros = [11, 12, 13].filter((otro) => otro !== pid);
      for (const [code, esperado] of [
        // Termino, o es de otro usuario
        ['ENOENT', otros],
        ['ESRCH', otros],
        ['EACCES', otros],
        ['EPERM', otros],
        // Puede seguir vivo
        ['EMFILE', null],
        ['ENFILE', null],
        ['ENOMEM', null],
        ['EIO', null],
      ]) {
        const doble = fallar('readFileSync', readFileSync, `${raizProc}/${pid}/stat`, code);
        assert.deepEqual(pids(1000), esperado, `${code} en ${pid}`);
        doble.mock.restore();
      }
    }
    for (const code of ['ENFILE', 'EMFILE', 'EACCES']) {
      const doble = fallar('readdirSync', readdirSync, raizProc, code);
      assert.equal(pids(1000), null, code);
      doble.mock.restore();
    }
  });

  test('C8: la forma de ps acepta solo lineas completas', () => {
    const salida = [
      '    1     0 Ss   Thu Dec  4 07:05:09 2025',
      '  321     1 T+   Mon Jan 12 17:45:00 2026    ',
      '  322     1 S    Mon Jan 12 17:45:00 20',
      '  323     1 S    Mon Jan 12',
      '  324     1 S',
      '  325     1      Mon Jan 12 17:45:00 2026',
      '    0     0 Ss   Mon Jan 12 17:45:00 2026',
      '  -5     1 S    Mon Jan 12 17:45:00 2026',
      '  326   abc S    Mon Jan 12 17:45:00 2026',
      'x 327     1 S    Mon Jan 12 17:45:00 2026',
      '  328     1 S    Mon Jan 12 17:45:00 2026 sobra',
      '',
      '  329   321 Z    Tue Feb  3 00:00:00 2026',
    ].join('\n');
    assert.deepEqual(procesosDePs(salida), [
      { pid: 1, ppid: 0, estado: 'Ss', inicio: 'Thu Dec  4 07:05:09 2025' },
      { pid: 321, ppid: 1, estado: 'T+', inicio: 'Mon Jan 12 17:45:00 2026' },
      { pid: 329, ppid: 321, estado: 'Z', inicio: 'Tue Feb  3 00:00:00 2026' },
    ]);
  });

  test('sin /proc, o con uno que no se entiende, usa ps con LC_ALL=C', (t) => {
    const opciones = psFalso(
      t,
      `const bien = process.env.LC_ALL === 'C' && process.argv.slice(2).join(' ') === '-axo pid=,ppid=,state=,lstart=';
       console.log(bien ? '7 1 S Mon Jan 12 17:45:00 2026' : 'mal');`,
    );
    const esperado = [{ pid: 7, ppid: 1, estado: 'S', inicio: 'Mon Jan 12 17:45:00 2026' }];
    // Con el equipo cargado, arrancar node puede pasar del limite de ps.
    const listar = (extra) => {
      for (let i = 0; i < 5; i += 1) {
        const lista = listarProcesosUnix(1000, { ...opciones, ...extra });
        if (lista) return lista;
      }
      return null;
    };
    assert.deepEqual(listar({}), esperado);
    const raizProc = carpeta(t);
    fs.mkdirSync(path.join(raizProc, '7'));
    fs.writeFileSync(path.join(raizProc, '7', 'stat'), 'otro formato', 'utf8');
    assert.deepEqual(listar({ raizProc }), esperado);
  });

  test('C5: un ps que no existe, falla o no dice nada util da null', (t) => {
    const linea = "console.log('7 1 S Mon Jan 12 17:45:00 2026');";
    const { raizProc } = psFalso(t, '');
    assert.equal(listarProcesosUnix(1000, { raizProc, ps: ['ps-que-no-existe-86'] }), null);
    assert.equal(listarProcesosUnix(1000, psFalso(t, `${linea} process.exitCode = 1;`)), null);
    assert.equal(listarProcesosUnix(1000, psFalso(t, '')), null);
  });

  test('C5: un ps colgado se corta con el tiempo que queda y nunca pasa de su propio limite', (t) => {
    // Escribe una linea valida y no termina: lo que alcanzo a decir no vale.
    const opciones = psFalso(
      t,
      `process.on('SIGTERM', () => {});
       console.log('7 1 S Mon Jan 12 17:45:00 2026');
       setTimeout(() => {}, 30000);`,
    );
    for (const [limiteMs, maximo] of [[300.5, 900], [60000, 1900], [undefined, 1900], [-5, 900]]) {
      const inicio = performance.now();
      assert.equal(listarProcesosUnix(limiteMs, opciones), null);
      const gastado = performance.now() - inicio;
      assert.ok(gastado < maximo, `limite ${limiteMs}: ${gastado} ms`);
    }
  });

  test('C5: con ps colgado o ausente, el cierre vuelve a tiempo y cierra la raiz', (t) => {
    const colgado = psFalso(t, 'setTimeout(() => {}, 30000);');
    for (const opciones of [colgado, { ...colgado, ps: ['ps-que-no-existe-86'] }]) {
      const senales = [];
      const inicio = performance.now();
      matarArbolUnix(RAIZ, {
        listar: (ms) => listarProcesosUnix(ms, opciones),
        senal: (pid, nombre) => senales.push([pid, nombre]),
      });
      // El tope exacto se comprueba con el reloj simulado; aqui, con holgura por la carga del equipo.
      assert.ok(performance.now() - inicio < TOPE_MS + 250);
      assert.deepEqual(senales, [[RAIZ, 'SIGSTOP'], [RAIZ, 'SIGKILL']]);
    }
  });

  test('C7: con el reloj y la pausa reales, un arbol que no se congela se corta a los 2 s', () => {
    const senales = [];
    let listas = 0;
    const inicio = performance.now();
    matarArbolUnix(RAIZ, {
      listar: () => {
        listas += 1;
        return [{ pid: RAIZ, ppid: 1, estado: 'R', inicio: 1 }];
      },
      senal: (pid, nombre) => senales.push([pid, nombre]),
    });
    const gastado = performance.now() - inicio;
    // El tope exacto se comprueba con el reloj simulado; aqui, con holgura por la carga del equipo.
    assert.ok(gastado > 1500 && gastado < TOPE_MS + 250, `gastado=${gastado}`);
    // Sin la pausa serian miles de listas.
    assert.ok(listas > 10 && listas < 400, `listas=${listas}`);
    assert.deepEqual(senales, [[RAIZ, 'SIGSTOP'], [RAIZ, 'SIGKILL']]);
  });
});

describe('matarArbolPid segun el sistema', () => {
  // Corre `matarArbolPid` como si el equipo fuera `plataforma`, sin tocar nada real.
  function conPlataforma(t, plataforma, pid) {
    const original = Object.getOwnPropertyDescriptor(process, 'platform');
    const taskkill = t.mock.method(childProcess, 'spawnSync', () => ({ status: 0, stdout: '' }));
    const lecturas = t.mock.method(fs, 'readdirSync', () => []);
    const senales = t.mock.method(process, 'kill', () => {
      throw errorDeSenal('ESRCH');
    });
    syncBuiltinESMExports();
    Object.defineProperty(process, 'platform', { ...original, value: plataforma });
    try {
      matarArbolPid(pid);
    } finally {
      Object.defineProperty(process, 'platform', original);
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
    const llamadas = (doble) => doble.mock.calls.map((llamada) => llamada.arguments);
    return { taskkill: llamadas(taskkill), lecturas: llamadas(lecturas), senales: llamadas(senales) };
  }

  test('C9: en Windows llama una vez a taskkill y no manda senales ni lee listas', (t) => {
    const res = conPlataforma(t, 'win32', 4321);
    assert.deepEqual(res.taskkill, [
      ['taskkill', ['/PID', '4321', '/T', '/F'], { windowsHide: true, stdio: 'ignore' }],
    ]);
    assert.deepEqual(res.senales, []);
    assert.deepEqual(res.lecturas, []);
  });

  test('en Linux y macOS congela la raiz y no llama a taskkill', (t) => {
    for (const plataforma of ['linux', 'darwin']) {
      const res = conPlataforma(t, plataforma, 4321);
      assert.deepEqual(res.senales, [[4321, 'SIGSTOP']], plataforma);
      assert.deepEqual(res.taskkill, [], plataforma);
    }
  });

  test('C6: un pid invalido no hace nada en ningun sistema', (t) => {
    for (const plataforma of ['win32', 'linux']) {
      for (const pid of [0, -1, 1.5, '4321', undefined]) {
        assert.deepEqual(conPlataforma(t, plataforma, pid), { taskkill: [], lecturas: [], senales: [] });
      }
    }
  });
});

describe('matarArbolPid con procesos reales', {
  skip: process.platform === 'win32' ? 'en Windows el arbol lo cierra taskkill, sin senales' : false,
}, () => {
  const esperar = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  let contador = 0;

  // Marca unica que llevan en su linea de comando todos los procesos de un
  // arbol. Sirve ademas de duracion para `sleep`: unos 29 s y se cierra solo.
  function crearMarca(t) {
    contador += 1;
    const marca = `29.${process.pid}${String(contador).padStart(3, '0')}7`;
    t.after(() => {
      for (const { pid } of conMarca(marca)) {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // Ya termino
        }
      }
    });
    return marca;
  }

  function conMarca(marca) {
    const res = spawnSync('ps', ['-axo', 'pid=,ppid=,state=,args='], { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 });
    assert.equal(res.status, 0, res.stderr);
    return res.stdout
      .split('\n')
      .filter((linea) => linea.includes(marca))
      .map((linea) => linea.trim().split(/\s+/))
      .map(([pid, ppid, estado]) => ({ pid: Number(pid), ppid: Number(ppid), estado }))
      .filter(({ estado }) => !estado.startsWith('Z'));
  }

  async function esperarMarca(marca, cumple) {
    const limite = Date.now() + 10000;
    for (;;) {
      const lista = conMarca(marca);
      if (cumple(lista) || Date.now() > limite) return lista;
      await esperar(20);
    }
  }

  // Un proceso de node con `n` hijos, y uno mas por cada nivel que quede. Cada
  // uno en su propio grupo, para que no los alcance una senal al grupo.
  const RAMA = `
    const { spawn } = require('node:child_process');
    const [codigo, marca, n, niveles] = process.argv.slice(1);
    setTimeout(() => process.exit(0), 29000);
    if (Number(niveles) > 0) {
      for (let i = 0; i < Number(n); i += 1) {
        spawn(process.execPath, ['-e', codigo, codigo, marca, '1', String(niveles - 1)], {
          detached: true, stdio: 'ignore',
        }).unref();
      }
    }`;

  function lanzarRama(marca, n, niveles) {
    return spawn(process.execPath, ['-e', RAMA, RAMA, marca, String(n), String(niveles)], { stdio: 'ignore' });
  }

  const LISTAS = {
    'lista por defecto': undefined,
    'lista con ps': { listar: (ms) => listarProcesosUnix(ms, { raizProc: '/no-existe' }) },
  };

  for (const [nombre, sistema] of Object.entries(LISTAS)) {
    const cerrar = (pid) => (sistema ? matarArbolUnix(pid, sistema) : matarArbolPid(pid));

    test(`C2: mueren la raiz, sus tres hijos y los nietos (${nombre})`, async (t) => {
      const marca = crearMarca(t);
      const raiz = lanzarRama(marca, 3, 2);
      assert.equal((await esperarMarca(marca, (l) => l.length === 7)).length, 7);
      cerrar(raiz.pid);
      assert.deepEqual(await esperarMarca(marca, (l) => l.length === 0), []);
      cerrar(raiz.pid);
    });

    test(`C2: no escapa ningun hijo de un padre que lanza sin parar (${nombre})`, async (t) => {
      for (let intento = 0; intento < 5; intento += 1) {
        const marca = crearMarca(t);
        // Dos niveles lanzando a la vez, con un maximo por si el cierre falla.
        const lanzador = `i=0; while [ $i -lt 1500 ]; do sleep ${marca} & i=$((i+1)); done; wait`;
        const raiz = spawn('sh', ['-c', `(${lanzador}) & ${lanzador}`], { stdio: 'ignore' });
        assert.ok((await esperarMarca(marca, (l) => l.length > 30)).length > 30);
        const inicio = performance.now();
        cerrar(raiz.pid);
        assert.ok(performance.now() - inicio < TOPE_MS + 500);
        assert.deepEqual(await esperarMarca(marca, (l) => l.length === 0), []);
      }
    });
  }

  test('C4: el padre y el hermano de la raiz siguen vivos y sin detenerse', async (t) => {
    const marca = crearMarca(t);
    const padre = lanzarRama(marca, 2, 2);
    const antes = await esperarMarca(marca, (l) => l.length === 5);
    assert.equal(antes.length, 5);
    const [raiz, hermano] = antes.filter((p) => p.ppid === padre.pid);
    const sobrino = antes.find((p) => p.ppid === hermano.pid);
    matarArbolPid(raiz.pid);
    const despues = await esperarMarca(marca, (l) => l.length === 3);
    assert.deepEqual(
      despues.map((p) => p.pid).sort((a, b) => a - b),
      [padre.pid, hermano.pid, sobrino.pid].sort((a, b) => a - b),
    );
    assert.ok(despues.every((p) => !p.estado.startsWith('T')), JSON.stringify(despues));
  });

  test('C5: sin lista de procesos la raiz muere y sus hijos no quedan congelados', async (t) => {
    const marca = crearMarca(t);
    const raiz = lanzarRama(marca, 2, 1);
    assert.equal((await esperarMarca(marca, (l) => l.length === 3)).length, 3);
    let listas = 0;
    matarArbolUnix(raiz.pid, {
      listar: () => {
        listas += 1;
        return listas === 1 ? listarProcesosUnix() : null;
      },
    });
    const quedan = await esperarMarca(marca, (l) => l.length === 2 && l.every((p) => !p.estado.startsWith('T')));
    assert.equal(quedan.length, 2);
    assert.ok(quedan.every((p) => p.pid !== raiz.pid && !p.estado.startsWith('T')), JSON.stringify(quedan));
  });
});
