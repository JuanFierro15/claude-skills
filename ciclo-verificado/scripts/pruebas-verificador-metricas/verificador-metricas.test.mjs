// Pruebas del verificador para el bloque e2-metricas.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { formatearTokens, recolectarMetricas } from '../lib/metricas.mjs';

const DIR_SCRIPTS = path.dirname(fileURLToPath(import.meta.url));
const RUTA_CICLO = path.resolve(DIR_SCRIPTS, '..', 'ciclo.mjs');

function crearRaiz(t) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'ciclo-metricas-verificador-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  return raiz;
}

function escribirJson(ruta, datos) {
  fs.mkdirSync(path.dirname(ruta), { recursive: true });
  fs.writeFileSync(ruta, `${JSON.stringify(datos, null, 2)}\n`, 'utf8');
}

function escribirTexto(ruta, texto) {
  fs.mkdirSync(path.dirname(ruta), { recursive: true });
  fs.writeFileSync(ruta, texto, 'utf8');
}

function turno(opciones = {}) {
  return {
    motor: 'opencode',
    modelo: 'nan/modelo',
    tokensEntrada: 100,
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
    duracionSegundos: 10,
    consumo: [turno()],
    ...opciones,
  };
}

function correrCiclo(args, env = {}) {
  return spawnSync(process.execPath, [RUTA_CICLO, '--metricas', ...args], {
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, ...env },
  });
}

test('C1: sin resultado.json con tres intentos el final es el ultimo (intento3)', (t) => {
  const raiz = crearRaiz(t);
  const bloque = path.join(raiz, 'bloque');
  escribirJson(path.join(bloque, 'resultado-intento1.json'), resultado({ estado: 'ESCALADO', codigo: 'A' }));
  escribirJson(path.join(bloque, 'resultado-intento2.json'), resultado({ estado: 'ESCALADO', codigo: 'B' }));
  escribirJson(path.join(bloque, 'resultado-intento3.json'), resultado({ estado: 'APROBADO', codigo: 'OK', correcciones: 1 }));

  const [datos] = recolectarMetricas(raiz).bloques;
  assert.equal(datos.intentos, 3);
  assert.equal(datos.estado, 'APROBADO');
  assert.equal(datos.codigo, 'OK');
  assert.equal(datos.correcciones, 1);
});

test('C1: con resultado.json roto el final es el intento de mayor numero y el roto va a errores', (t) => {
  const raiz = crearRaiz(t);
  const bloque = path.join(raiz, 'bloque');
  escribirTexto(path.join(bloque, 'resultado.json'), '{ roto');
  escribirJson(path.join(bloque, 'resultado-intento1.json'), resultado({ estado: 'ESCALADO', codigo: 'A' }));
  escribirJson(path.join(bloque, 'resultado-intento2.json'), resultado({ estado: 'APROBADO', codigo: 'OK', correcciones: 1 }));

  const metricas = recolectarMetricas(raiz);
  assert.equal(metricas.errores.length, 1);
  assert.equal(metricas.errores[0].archivo, 'bloque/resultado.json');
  const [datos] = metricas.bloques;
  assert.equal(datos.intentos, 2);
  assert.equal(datos.estado, 'APROBADO');
  assert.equal(datos.correcciones, 1);
});

test('C1: llamar recolectarMetricas dos veces da el mismo resultado', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(path.join(raiz, 'a', 'resultado.json'), resultado());
  escribirJson(path.join(raiz, 'b', 'resultado-intento1.json'), resultado({ correcciones: 3 }));

  const primera = recolectarMetricas(raiz);
  const segunda = recolectarMetricas(raiz);
  assert.deepEqual(segunda, primera);
});

test('C5: los nombres limite no cuentan (intento0, sufijos y mayusculas de otro nombre)', (t) => {
  const raiz = crearRaiz(t);
  const bloque = path.join(raiz, 'bloque');
  escribirJson(path.join(bloque, 'resultado-intento0.json'), resultado({ correcciones: 9 }));
  escribirJson(path.join(bloque, 'resultado.json.txt'), resultado({ correcciones: 9 }));
  escribirJson(path.join(bloque, 'resultado-intento1.json.bak'), resultado({ correcciones: 9 }));
  escribirJson(path.join(bloque, 'resultado-intentoabc.json'), resultado({ correcciones: 9 }));
  escribirJson(path.join(bloque, 'RESULTADO.JSON'), resultado({ correcciones: 9 }));
  escribirJson(path.join(bloque, 'Resultado-intento2.json'), resultado({ correcciones: 9 }));
  escribirJson(path.join(bloque, 'resultado-intento10.json'), resultado({ correcciones: 10 }));

  const metricas = recolectarMetricas(raiz);
  assert.deepEqual(metricas.bloques.map((b) => b.bloque), ['bloque']);
  assert.equal(metricas.bloques[0].intentos, 1);
  assert.equal(metricas.bloques[0].correcciones, 10);
  assert.deepEqual(metricas.errores, []);
});

test('C4: tokens y costo que no son numeros finitos cuentan 0 o null', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(
    path.join(raiz, 'raro', 'resultado.json'),
    resultado({
      consumo: [
        turno({ tokensEntrada: null, tokensCache: '500', tokensSalida: {}, costoUsd: null }),
        turno({ tokensEntrada: 'x', tokensCache: false, tokensSalida: [], costoUsd: '2' }),
      ],
      duracionSegundos: null,
    }),
  );

  const [bloque] = recolectarMetricas(raiz).bloques;
  assert.equal(bloque.tokensEntrada, 0);
  assert.equal(bloque.tokensCache, 0);
  assert.equal(bloque.tokensSalida, 0);
  assert.equal(bloque.costoUsd, null);
  assert.equal(bloque.duracionSegundos, 0);
});

test('C3: dos escalados con el mismo codigo cuentan 2', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(path.join(raiz, 'a', 'resultado.json'), resultado({ estado: 'ESCALADO', codigo: 'NO_CONVERGE' }));
  escribirJson(path.join(raiz, 'b', 'resultado.json'), resultado({ estado: 'ESCALADO', codigo: 'NO_CONVERGE' }));

  const { totales } = recolectarMetricas(raiz);
  assert.deepEqual(totales.escalados, { NO_CONVERGE: 2 });
});

test('C4: cuando ningun bloque tiene costo, totales.costoUsd es null', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(path.join(raiz, 'a', 'resultado.json'), resultado());
  escribirJson(path.join(raiz, 'b', 'resultado.json'), resultado());

  const { totales } = recolectarMetricas(raiz);
  assert.equal(totales.costoUsd, null);
});

test('C5: node_modules y .git anidados no aparecen', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(path.join(raiz, 'etapas', '1', 'node_modules', 'x', 'resultado.json'), resultado());
  escribirJson(path.join(raiz, 'etapas', '1', 'bloques', 'a', 'resultado.json'), resultado());
  escribirJson(path.join(raiz, '.git', 'objetos', 'resultado.json'), resultado());

  const metricas = recolectarMetricas(raiz);
  assert.deepEqual(metricas.bloques.map((b) => b.bloque), ['etapas/1/bloques/a']);
});

test('C5: un junction directo en la raiz escaneada no se sigue', (t) => {
  const raiz = crearRaiz(t);
  const externo = fs.mkdtempSync(path.join(os.tmpdir(), 'ciclo-metricas-externo-'));
  t.after(() => fs.rmSync(externo, { recursive: true, force: true }));
  escribirJson(path.join(externo, 'resultado.json'), resultado());
  fs.symlinkSync(externo, path.join(raiz, 'enlace'), process.platform === 'win32' ? 'junction' : 'dir');

  const metricas = recolectarMetricas(raiz);
  assert.deepEqual(metricas.bloques, []);
  assert.deepEqual(metricas.errores, []);
});

test('C6: un argumento desconocido solo se reporta como argumento no reconocido', (t) => {
  const res = correrCiclo(['--otro']);
  assert.equal(res.status, 2);
  const salida = JSON.parse(res.stdout);
  assert.equal(salida.error, 'configuracion: argumento no reconocido: --otro');
});

test('C6: sin carpeta el error dice que falta', (t) => {
  const res = correrCiclo([]);
  assert.equal(res.status, 2);
  const salida = JSON.parse(res.stdout);
  assert.equal(salida.error, 'configuracion: falta la carpeta de resultados');
});

test('C6: dos carpetas se reportan como argumento no reconocido', (t) => {
  const raiz = crearRaiz(t);
  const otra = path.join(raiz, 'otra-carpeta');
  const res = correrCiclo([raiz, otra]);
  assert.equal(res.status, 2);
  const salida = JSON.parse(res.stdout);
  assert.equal(salida.error, `configuracion: argumento no reconocido: ${otra}`);
});

test('C6: --json con una carpeta vacia sale con 0 y bloques vacios', (t) => {
  const raiz = crearRaiz(t);
  const res = correrCiclo([raiz, '--json']);
  assert.equal(res.status, 0);
  const salida = JSON.parse(res.stdout);
  assert.deepEqual(salida.bloques, []);
  assert.deepEqual(salida.errores, []);
});

test('C8: correr --metricas dos veces da la misma salida byte a byte', (t) => {
  const raiz = crearRaiz(t);
  const carpeta = path.join(raiz, 'resultados');
  escribirJson(path.join(carpeta, 'a', 'resultado.json'), resultado());
  const primera = correrCiclo([carpeta]);
  assert.equal(primera.status, 0);
  const segunda = correrCiclo([carpeta]);
  assert.equal(segunda.status, 0);
  assert.equal(segunda.stdout, primera.stdout);
});

test('C8: con --json la carpeta tampoco cambia', (t) => {
  const raiz = crearRaiz(t);
  const carpeta = path.join(raiz, 'resultados');
  escribirJson(path.join(carpeta, 'a', 'resultado.json'), resultado());
  const antes = fs.readFileSync(path.join(carpeta, 'a', 'resultado.json'), 'utf8');
  const res = correrCiclo([carpeta, '--json']);
  assert.equal(res.status, 0);
  assert.equal(fs.readFileSync(path.join(carpeta, 'a', 'resultado.json'), 'utf8'), antes);
});

test('C7: formatearTokens en el limite de millones y de miles', () => {
  assert.equal(formatearTokens(1000001), '1,0 M');
  assert.equal(formatearTokens(1500), '2 k');
  assert.equal(formatearTokens(1499), '1 k');
  assert.equal(formatearTokens(1001), '1 k');
});
