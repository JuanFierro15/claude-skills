// Verificacion independiente del bloque o3b-limite-ruta-repo.
// Solo este archivo: comprobar los criterios C1 y C2 con casos de ruptura
// extra y C3 por lectura del codigo (los de punta a punta los corre el
// comando de prueba del bloque).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test } from 'node:test';

import { elegirProcesosACerrar } from '../ciclo.mjs';
import { fijarPidPropio } from '../pruebas/pid-fijo.mjs';

fijarPidPropio();

const DIR = path.dirname(fileURLToPath(import.meta.url));
// ciclo.mjs y sus modulos de lib/, en orden fijo y separados por una marca de
// fin de archivo, para que el cuerpo de una funcion no cruce al archivo siguiente.
const FIN_DE_ARCHIVO = '\n// <fin de archivo>\n';
const MODULOS_LIB = fs.readdirSync(path.join(DIR, '..', 'lib')).filter((n) => n.endsWith('.mjs')).sort();
const CODIGO_CICLO = ['ciclo.mjs', ...MODULOS_LIB.map((n) => `lib/${n}`)]
  .map((r) => fs.readFileSync(path.join(DIR, '..', r), 'utf8'))
  .join(FIN_DE_ARCHIVO);

const P = (pid, ppid, nombre, comando, inicioMs) => ({ pid, ppid, nombre, comando, inicioMs });

function cerrar(comandos, { repo = 'C:/trabajo/convite', desdeMs = 1000, raizPid = 10 } = {}) {
  const lista = Array.isArray(comandos) ? comandos : [comandos];
  return elegirProcesosACerrar({
    vistos: [],
    finales: lista.map((comando, i) => P(100 + i, 999, 'node', comando, 2000)),
    raizPid,
    desdeMs,
    repo,
  }).map((p) => p.pid - 100);
}

describe('ruta-repo: C1 marca huerfano con cada comando del criterio', () => {
  const comandos = [
    'node C:/trabajo/convite/x.js',
    'node C:\\trabajo\\convite\\x.js',
    'node "C:/trabajo/convite"',
    "node 'C:/Trabajo/Convite'",
    'cmd /c cd C:/trabajo/convite && npm test',
    'node C:/trabajo/convite',
  ];

  for (const comando of comandos) {
    test(`solo: ${comando}`, () => {
      const r = elegirProcesosACerrar({
        vistos: [],
        finales: [P(60, 999, 'node', comando, 2000)],
        raizPid: 10,
        desdeMs: 1000,
        repo: 'C:/trabajo/convite',
      });
      assert.deepEqual(
        r.map((p) => [p.regla, p.pid, p.inicioMs >= 1000]),
        [['huerfano', 60, true]],
      );
    });
  }

  test('los seis a la vez: primero, ultimo y todos en el medio', () => {
    assert.deepEqual(cerrar(comandos), [0, 1, 2, 3, 4, 5]);
  });

  test('mayusculas y barras invertidas en todo el comando', () => {
    assert.deepEqual(cerrar('node C:\\TRABAJO\\CONVITE\\x.js'), [0]);
  });
});

describe('ruta-repo: C2 no marca hermanos y si la mezcla', () => {
  const comandos = [
    'node C:/trabajo/convite-worktrees/x/a.js',
    'node C:/trabajo/convite2/a.js',
    'node C:\\trabajo\\convite.bak\\a.js',
  ];

  for (const comando of comandos) {
    test(`solo: ${comando}`, () => {
      assert.deepEqual(cerrar(comando), []);
    });
  }

  test('los tres a la vez: ninguno se marca (segundo y ultimo incluidos)', () => {
    assert.deepEqual(cerrar(comandos), []);
  });

  test('mezcla convite-worktrees + convite: se marca por la segunda aparicion', () => {
    assert.deepEqual(
      cerrar('node C:/trabajo/convite-worktrees/x C:/trabajo/convite/a.js'),
      [0],
    );
    assert.deepEqual(
      cerrar('node C:/trabajo/convite/a.js C:/trabajo/convite-worktrees/x'),
      [0],
    );
  });
});

describe('ruta-repo: intentos de ruptura del limite de ruta', () => {
  test('ruta con barra final en el repo y sin barra en el comando', () => {
    assert.deepEqual(
      cerrar('node C:\\trabajo\\convite\\x.js', { repo: 'C:\\trabajo\\convite\\' }),
      [0],
    );
  });

  test('ruta seguida de tab o de dos puntos no cuenta (solo separador, comilla, espacio o final)', () => {
    assert.deepEqual(cerrar('node C:/trabajo/convite\tx.js'), []);
    assert.deepEqual(cerrar('node C:/trabajo/convite=x.js'), []);
    assert.deepEqual(cerrar('node C:/trabajo/convite:x.js'), []);
  });

  test('ruta como ultima aparicion del comando, precedida de otras rutas hermanas', () => {
    assert.deepEqual(
      cerrar('node C:/trabajo/convite2/a.js C:/trabajo/convite.bak/a.js C:/trabajo/convite/end.js', {
        raizPid: null,
      }),
      [0],
    );
    // El ultimo de tres procesos: solo el tercero nombra el repo con limite.
    assert.deepEqual(
      cerrar([
        'node C:/trabajo/convite-worktrees/a.js',
        'node C:/trabajo/convite-ok/a.js',
        'node C:/trabajo/convite/b.js',
      ]),
      [2],
    );
  });

  test('marcar dos veces la misma cosa no duplica ni repite el cierre', () => {
    const uno = elegirProcesosACerrar({
      vistos: [],
      finales: [P(60, 999, 'node', 'node C:/trabajo/Convite/x.js', 2000)],
      raizPid: 10,
      desdeMs: 1000,
      repo: 'C:/trabajo/convite',
    });
    const dos = elegirProcesosACerrar({
      vistos: [],
      finales: [P(60, 999, 'node', 'node C:/trabajo/Convite/x.js', 2000)],
      raizPid: 10,
      desdeMs: 1000,
      repo: 'C:/trabajo/convite',
    });
    assert.deepEqual(uno, dos);
    assert.equal(uno.length, 1);
  });

  test('una vez marcado no vuelve a aparecer en la lista', () => {
    const p = P(60, 999, 'node', 'node C:/trabajo/convite/a.js', 2000);
    const r = elegirProcesosACerrar({
      vistos: [],
      finales: [p, p],
      raizPid: 10,
      desdeMs: 1000,
      repo: 'C:/trabajo/convite',
    });
    assert.equal(r.length, 1);
  });
});

describe('ruta-repo: C3 por lectura del codigo (no se puede ejecutar como unidad)', () => {
  test('no existe matarArbolSoloRaiz ni la opcion matarArbol en ejecutarProcesoConLimite', () => {
    assert.equal(CODIGO_CICLO.includes('matarArbolSoloRaiz'), false);
    const inicio = CODIGO_CICLO.indexOf('function ejecutarProcesoConLimite');
    assert.ok(inicio !== -1);
    // El cuerpo termina en la siguiente funcion (con o sin export) o en el fin de su archivo.
    const resto = CODIGO_CICLO.slice(inicio + 1);
    const corte = resto.search(/\n(?:export )?(?:async )?function |\n\/\/ <fin de archivo>\n/);
    assert.ok(corte !== -1);
    const cuerpo = CODIGO_CICLO.slice(inicio, inicio + 1 + corte);
    // El cierre al agotar el tiempo es del arbol completo, sin opcion que lo apague:
    // `matarArbol:` no aparece como opcion, solo se llama a matarArbolProceso(child).
    assert.equal(cuerpo.includes('matarArbol:'), false);
    assert.equal(cuerpo.includes('matarArbolSoloRaiz'), false);
    assert.ok(cuerpo.includes('matarArbolProceso(child)'));
  });
});
