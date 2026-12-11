// Pruebas del verificador del bloque p3-metricas-relanzados.
// Complementan metricas.test.mjs con casos limite que el implementador no cubrio.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { formatearMetricasMd, recolectarMetricas } from '../lib/metricas.mjs';

const DIR_SCRIPTS = path.dirname(fileURLToPath(import.meta.url));
const RUTA_CICLO = path.join(DIR_SCRIPTS, '..', 'ciclo.mjs');

function crearRaiz(t) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verificador-relanzados-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  return raiz;
}

function escribirJson(ruta, datos) {
  fs.mkdirSync(path.dirname(ruta), { recursive: true });
  fs.writeFileSync(ruta, `${JSON.stringify(datos, null, 2)}\n`, 'utf8');
}

function turno(opciones = {}) {
  return {
    motor: 'opencode',
    modelo: 'nan/modelo',
    tokensEntrada: 1000,
    tokensCache: 200,
    tokensSalida: 50,
    costoUsd: null,
    ...opciones,
  };
}

function resultado(opciones = {}) {
  return {
    estado: 'APROBADO',
    codigo: 'OK',
    parUsado: 'principal',
    correcciones: 0,
    modelos: { implementador: 'opencode:nan/modelo' },
    duracionSegundos: 30,
    consumo: [turno()],
    ...opciones,
  };
}

function filaBloque(md, nombre) {
  return md.split('\n').find((linea) => linea.startsWith(`| ${nombre} |`));
}

// C1: la fila completa conserva las columnas de tokens, USD y duracion.
test('V-C1: la fila de R conserva las columnas de siempre despues de Intentos', () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verificador-relanzados-'));
  escribirJson(
    path.join(raiz, 'R', 'resultado-intento1.json'),
    resultado({
      estado: 'ESCALADO',
      codigo: 'NO_CONVERGE',
      correcciones: 2,
      modelos: { implementador: 'opencode:nan/deepseek-v4-flash#high' },
      consumo: [turno({ tokensEntrada: 900, tokensCache: 100, tokensSalida: 20, costoUsd: 0.05 })],
      duracionSegundos: 20,
    }),
  );
  escribirJson(
    path.join(raiz, 'R', 'resultado.json'),
    resultado({
      correcciones: 0,
      modelos: { implementador: 'claude:sonnet@high' },
      consumo: [turno({ tokensEntrada: 100, tokensCache: 100, tokensSalida: 30, costoUsd: 0.07 })],
      duracionSegundos: 40,
    }),
  );
  const md = formatearMetricasMd(recolectarMetricas(raiz));
  assert.equal(
    filaBloque(md, 'R'),
    '| R | APROBADO | nan/deepseek-v4-flash#high → sonnet@high | 0 (2 antes) | 2 | 1 k | 200 | 50 | 0,12 | 1 min |',
  );
  assert.ok(md.includes('| Bloque | Estado | Implementó | Rondas | Intentos | Entrada | Caché | Salida | USD | Duración |'));
  fs.rmSync(raiz, { recursive: true, force: true });
});

// C2: valor limite, el relanzado aprobado sin correcciones validas cae en r? tras relanzar.
test('V-C2: un relanzado sin correcciones del final va a r? tras relanzar y las dos mapas suman aprobados', () => {
  const raiz = crearRaiz({ after() {} });
  escribirJson(
    path.join(raiz, 'R', 'resultado-intento1.json'),
    resultado({ estado: 'ESCALADO', codigo: 'NO_CONVERGE', correcciones: 2 }),
  );
  escribirJson(path.join(raiz, 'R', 'resultado.json'), resultado({ correcciones: undefined }));
  escribirJson(path.join(raiz, 'A', 'resultado.json'), resultado({ correcciones: 0 }));
  escribirJson(path.join(raiz, 'B', 'resultado.json'), resultado({ correcciones: 1 }));

  const metricas = recolectarMetricas(raiz);
  const md = formatearMetricasMd(metricas);
  assert.ok(md.includes('- Aprobados: 3 (r0: 1, r1: 1, r? tras relanzar: 1)'));
  const sumaMapas =
    Object.values(metricas.totales.aprobadosPorRonda).reduce((a, b) => a + b, 0) +
    Object.values(metricas.totales.aprobadosTrasRelanzarPorRonda).reduce((a, b) => a + b, 0);
  assert.equal(sumaMapas, metricas.totales.aprobados);
  assert.deepEqual(metricas.totales.aprobadosPorRonda, { 0: 1, 1: 1 });
  assert.deepEqual(metricas.totales.aprobadosTrasRelanzarPorRonda, { '?': 1 });
});

// C3: los repetidos seguidos se juntan, pero un repetido no seguido no se junta.
test('V-C3: DeepSeek, Sonnet y DeepSeek no se juntan y las rondas suman 3 antes', () => {
  const raiz = crearRaiz({ after() {} });
  escribirJson(
    path.join(raiz, 'R', 'resultado-intento1.json'),
    resultado({ correcciones: 2, modelos: { implementador: 'opencode:nan/deepseek-v4-flash#high' } }),
  );
  escribirJson(
    path.join(raiz, 'R', 'resultado-intento2.json'),
    resultado({ correcciones: 1, modelos: { implementador: 'claude:sonnet@high' } }),
  );
  escribirJson(
    path.join(raiz, 'R', 'resultado.json'),
    resultado({ correcciones: 0, modelos: { implementador: 'opencode:nan/deepseek-v4-flash#high' } }),
  );
  const md = formatearMetricasMd(recolectarMetricas(raiz));
  assert.equal(
    filaBloque(md, 'R'),
    '| R | APROBADO | nan/deepseek-v4-flash#high → sonnet@high → nan/deepseek-v4-flash#high | 0 (3 antes) | 3 | 3 k | 600 | 150 | — | 2 min |',
  );
});

// C4: correcciones negativas y no enteras de un intento anterior y del final.
test('V-C4: correcciones negativa y decimal cuentan como invalidas', () => {
  const raiz = crearRaiz({ after() {} });
  escribirJson(
    path.join(raiz, 'anterior-negativa', 'resultado-intento1.json'),
    resultado({ correcciones: -1 }),
  );
  escribirJson(path.join(raiz, 'anterior-negativa', 'resultado.json'), resultado({ correcciones: 0 }));
  escribirJson(
    path.join(raiz, 'anterior-decimal', 'resultado-intento1.json'),
    resultado({ correcciones: 1.5 }),
  );
  escribirJson(path.join(raiz, 'anterior-decimal', 'resultado.json'), resultado({ correcciones: 0 }));
  escribirJson(
    path.join(raiz, 'final-negativa', 'resultado-intento1.json'),
    resultado({ correcciones: 2 }),
  );
  escribirJson(path.join(raiz, 'final-negativa', 'resultado.json'), resultado({ correcciones: -1 }));

  const metricas = recolectarMetricas(raiz);
  const porNombre = new Map(metricas.bloques.map((bloque) => [bloque.bloque, bloque]));
  assert.equal(porNombre.get('anterior-negativa').correccionesAnteriores, null);
  assert.equal(porNombre.get('anterior-decimal').correccionesAnteriores, null);
  assert.equal(porNombre.get('final-negativa').correcciones, null);
  assert.equal(porNombre.get('final-negativa').correccionesAnteriores, 2);
  const md = formatearMetricasMd(metricas);
  assert.ok(filaBloque(md, 'anterior-negativa').includes('| 0 (? antes) |'));
  assert.ok(filaBloque(md, 'anterior-decimal').includes('| 0 (? antes) |'));
  assert.ok(filaBloque(md, 'final-negativa').includes('| — (2 antes) |'));
});

// C6: varios dos puntos y dos puntos al final.
test('V-C6: varios dos puntos corta en el primero y un implementador que termina en dos puntos da ?', () => {
  const raiz = crearRaiz({ after() {} });
  escribirJson(
    path.join(raiz, 'varios-dos-puntos', 'resultado.json'),
    resultado({ modelos: { implementador: 'opencode:nan/modelo:extra' } }),
  );
  escribirJson(
    path.join(raiz, 'solo-dos-puntos', 'resultado.json'),
    resultado({ modelos: { implementador: 'opencode:' } }),
  );
  const md = formatearMetricasMd(recolectarMetricas(raiz));
  assert.ok(filaBloque(md, 'varios-dos-puntos').includes('| nan/modelo:extra |'));
  assert.ok(filaBloque(md, 'solo-dos-puntos').includes('| ? |'));
});

// C7: el JSON por ciclo.mjs --json trae los campos nuevos y el orden de intentos.
test('V-C7: --json expone correccionesAnteriores e implementadores en orden 1, 2, final', () => {
  const raiz = crearRaiz({ after() {} });
  escribirJson(
    path.join(raiz, 'R', 'resultado-intento2.json'),
    resultado({ estado: 'ESCALADO', codigo: 'NO_CONVERGE', correcciones: 1, parUsado: 'respaldo', modelos: {} }),
  );
  escribirJson(
    path.join(raiz, 'R', 'resultado-intento1.json'),
    resultado({ estado: 'ESCALADO', codigo: 'NO_CONVERGE', correcciones: 2, parUsado: null, modelos: {} }),
  );
  escribirJson(
    path.join(raiz, 'R', 'resultado.json'),
    resultado({ correcciones: 0, modelos: { implementador: 'claude:sonnet@high' } }),
  );
  const res = spawnSync(process.execPath, [RUTA_CICLO, '--metricas', raiz, '--json'], {
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(res.status, 0);
  const datos = JSON.parse(res.stdout);
  const bloque = datos.bloques.find((b) => b.bloque === 'R');
  assert.equal(bloque.correccionesAnteriores, 3);
  assert.deepEqual(bloque.implementadores, [null, 'respaldo', 'claude:sonnet@high']);
  assert.deepEqual(datos.totales.aprobadosPorRonda, {});
  assert.deepEqual(datos.totales.aprobadosTrasRelanzarPorRonda, { 0: 1 });
});

// C11: --metricas no escribe ni modifica nada en la carpeta que lee.
test('V-C11: correr --metricas no cambia ni agrega archivos en la carpeta leida', () => {
  const raiz = crearRaiz({ after() {} });
  escribirJson(path.join(raiz, 'R', 'resultado-intento1.json'), resultado({ correcciones: 2 }));
  escribirJson(path.join(raiz, 'R', 'resultado.json'), resultado({ correcciones: 0 }));
  const huella = (dir) => {
    const mapa = new Map();
    const recorrer = (actual) => {
      for (const entrada of fs.readdirSync(actual, { withFileTypes: true })) {
        const ruta = path.join(actual, entrada.name);
        if (entrada.isDirectory()) recorrer(ruta);
        else mapa.set(path.relative(dir, ruta), crypto.createHash('sha256').update(fs.readFileSync(ruta)).digest('hex'));
      }
    };
    recorrer(dir);
    return mapa;
  };
  const antes = huella(raiz);
  const resMd = spawnSync(process.execPath, [RUTA_CICLO, '--metricas', raiz], { encoding: 'utf8', windowsHide: true });
  const resJson = spawnSync(process.execPath, [RUTA_CICLO, '--metricas', raiz, '--json'], {
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(resMd.status, 0);
  assert.equal(resJson.status, 0);
  assert.deepEqual(huella(raiz), antes);
});
