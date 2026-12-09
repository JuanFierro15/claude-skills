// Pruebas del verificador del bloque e2b-metricas-datos-raros.
// Comprueba los criterios C1 a C10 con casos de borde propios.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { formatearMetricasMd, formatearTokens, recolectarMetricas } from '../lib/metricas.mjs';

const DIR_SCRIPTS = path.dirname(fileURLToPath(import.meta.url));
const RUTA_CICLO = path.join(DIR_SCRIPTS, '..', 'ciclo.mjs');
const DATOS_REALES = 'C:/Users/juand/.claude/skills-worktrees/bloques/e2b-metricas-datos-raros/datos-reales';

function crearRaiz(t) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verificador-raros-'));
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

function porNombre(bloques) {
  return new Map(bloques.map((bloque) => [bloque.bloque, bloque]));
}

test('V1/C1: carpetas con solo resultados invalidos no salen en bloques y sus archivos van a errores', (t) => {
  const raiz = crearRaiz(t);
  escribirTexto(path.join(raiz, 'solo-roto', 'resultado.json'), '{ roto');
  escribirTexto(path.join(raiz, 'solo-array', 'resultado.json'), '[]');
  escribirTexto(path.join(raiz, 'mixta', 'resultado.json'), '{ roto');
  escribirJson(path.join(raiz, 'mixta', 'resultado-intento1.json'), { estado: 'ESCALADO', codigo: 'C1' });
  // Un intento invalido adicional en la carpeta mixta no cambia el conteo
  escribirTexto(path.join(raiz, 'mixta', 'resultado-intento2.json'), '[]');

  const metricas = recolectarMetricas(raiz);
  const nombres = metricas.bloques.map((bloque) => bloque.bloque);
  assert.deepEqual(nombres, ['mixta']);
  assert.equal(metricas.totales.bloques, 1);
  const mixta = porNombre(metricas.bloques).get('mixta');
  assert.equal(mixta.intentos, 1);
  assert.equal(mixta.estado, 'ESCALADO');
  assert.equal(mixta.codigo, 'C1');
  const motivos = new Map(metricas.errores.map((error) => [error.archivo, error.motivo]));
  assert.equal(motivos.get('solo-array/resultado.json'), 'no es un objeto');
  assert.equal(motivos.get('mixta/resultado-intento2.json'), 'no es un objeto');
  for (const archivo of ['solo-roto/resultado.json', 'mixta/resultado.json']) {
    assert.ok(motivos.get(archivo).startsWith('no es JSON valido: '), archivo);
  }
  assert.equal(motivos.size, 4);
  assert.ok(
    metricas.errores.every((error) =>
      error.motivo === 'no es un objeto' || error.motivo.startsWith('no es JSON valido: '),
    ),
  );
});

test('V2/C2: el Markdown avisa con cero bloques y usa la seccion nueva con bloques validos', (t) => {
  const raiz = crearRaiz(t);
  escribirTexto(path.join(raiz, 'roto', 'resultado.json'), '{ roto');
  const metricas = recolectarMetricas(raiz);
  const md = formatearMetricasMd(metricas);
  assert.ok(md.includes(`No hay resultados de bloques en ${metricas.carpeta}.`));
  assert.ok(md.includes('- roto/resultado.json: '));
  assert.ok(!md.includes('### Archivos que no se pudieron leer'));
  assert.ok(!md.includes('### Errores'));

  const raizMixta = crearRaiz(t);
  escribirTexto(path.join(raizMixta, 'roto', 'resultado.json'), '{ roto');
  escribirJson(path.join(raizMixta, 'bueno', 'resultado.json'), { estado: 'APROBADO', correcciones: 0 });
  const mdMixta = formatearMetricasMd(recolectarMetricas(raizMixta));
  assert.ok(mdMixta.includes('### Archivos que no se pudieron leer'));
  assert.ok(mdMixta.includes('- roto/resultado.json:'));
  assert.ok(!mdMixta.includes('### Errores'));
});

test('V3/C3: los cinco casos de la instruccion dan el resumen exacto y sin basura en el Markdown', (t) => {
  const raiz = crearRaiz(t);
  escribirTexto(path.join(raiz, 'roto', 'resultado.json'), '{ roto');
  escribirJson(path.join(raiz, 'a', 'resultado.json'), { estado: 'APROBADO', correcciones: 2 });
  escribirJson(path.join(raiz, 'b', 'resultado.json'), { estado: 'APROBADO' });
  escribirJson(path.join(raiz, 'c', 'resultado.json'), { estado: 'APROBADO', correcciones: 0, consumo: [null] });
  escribirJson(path.join(raiz, 'esc', 'resultado.json'), { estado: 'ESCALADO' });

  const metricas = recolectarMetricas(raiz);
  const md = formatearMetricasMd(metricas);
  assert.ok(md.includes('- Bloques: 4'));
  assert.ok(md.includes('- Aprobados: 3 (r0: 1, r2: 1, r?: 1)'));
  assert.ok(md.includes('- Escalados: 1 (?: 1)'));
  assert.ok(md.includes('- Errores: 0'));
  assert.ok(md.includes('- Otros: 0'));
  assert.ok(!md.includes('?:?'));
  assert.ok(!md.includes('null'));
  assert.ok(!md.includes('NaN'));
  assert.ok(!md.includes('undefined'));
});

test('V4/C4: el orden de rondas es numerico con ? al final y los valores raros cuentan como ?', (t) => {
  const raiz = crearRaiz(t);
  // En este orden de carpetas: r2, sin correcciones, r0 y r10
  escribirJson(path.join(raiz, 'p1', 'resultado.json'), { estado: 'APROBADO', correcciones: 2 });
  escribirJson(path.join(raiz, 'p2', 'resultado.json'), { estado: 'APROBADO' });
  escribirJson(path.join(raiz, 'p3', 'resultado.json'), { estado: 'APROBADO', correcciones: 0 });
  escribirJson(path.join(raiz, 'p4', 'resultado.json'), { estado: 'APROBADO', correcciones: 10 });

  const metricas = recolectarMetricas(raiz);
  const md = formatearMetricasMd(metricas);
  assert.ok(md.includes('- Aprobados: 4 (r0: 1, r2: 1, r10: 1, r?: 1)'));

  // Valores raros de correcciones cuentan como ? y la tabla muestra — en Rondas
  const raizRara = crearRaiz(t);
  escribirJson(path.join(raizRara, 'neg', 'resultado.json'), { estado: 'APROBADO', correcciones: -1 });
  escribirJson(path.join(raizRara, 'dec', 'resultado.json'), { estado: 'APROBADO', correcciones: 1.5 });
  escribirJson(path.join(raizRara, 'txt', 'resultado.json'), { estado: 'APROBADO', correcciones: '2' });
  const rara = recolectarMetricas(raizRara);
  assert.deepEqual(rara.totales.aprobadosPorRonda, { '?': 3 });
  const mdRara = formatearMetricasMd(rara);
  assert.ok(mdRara.includes('- Aprobados: 3 (r?: 3)'));
  const fila = mdRara.split('\n').find((linea) => linea.startsWith('| neg |'));
  const filaDec = mdRara.split('\n').find((linea) => linea.startsWith('| dec |'));
  const filaTxt = mdRara.split('\n').find((linea) => linea.startsWith('| txt |'));
  for (const linea of [fila, filaDec, filaTxt]) {
    const columnas = linea.split('|').map((celda) => celda.trim());
    assert.equal(columnas[4], '—'); // Rondas
  }
});

test('V5/C5: campos con tipo equivocado salen null, estados raros cuentan en otros y la suma cierra', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(path.join(raiz, 'num', 'resultado.json'), { estado: 42, codigo: '', parUsado: {}, modelos: [] });
  escribirJson(path.join(raiz, 'vacio', 'resultado.json'), { estado: '' });
  escribirJson(path.join(raiz, 'sin-estado', 'resultado.json'), { codigo: 'X' });
  escribirJson(path.join(raiz, 'raro', 'resultado.json'), { estado: 'RARO' });
  escribirJson(path.join(raiz, 'bien', 'resultado.json'), { estado: 'APROBADO', correcciones: 0 });
  escribirJson(path.join(raiz, 'esc', 'resultado.json'), { estado: 'ESCALADO', codigo: 'C' });
  escribirJson(path.join(raiz, 'fallo', 'resultado.json'), { estado: 'ERROR' });

  const metricas = recolectarMetricas(raiz);
  const bloques = porNombre(metricas.bloques);
  for (const nombre of ['num', 'vacio']) {
    assert.equal(bloques.get(nombre).estado, null);
    assert.equal(bloques.get(nombre).codigo, null);
    assert.equal(bloques.get(nombre).parUsado, null);
    assert.equal(bloques.get(nombre).modelos, null);
  }
  assert.equal(bloques.get('sin-estado').estado, null);
  const totales = metricas.totales;
  assert.equal(totales.bloques, 7);
  assert.equal(totales.aprobados, 1);
  assert.equal(totales.escalados['C'], 1);
  assert.equal(totales.errores, 1);
  assert.equal(totales.otros, 4); // num, vacio, sin-estado y raro
  assert.equal(totales.bloques, totales.aprobados + Object.values(totales.escalados).reduce((a, n) => a + n, 0) + totales.errores + totales.otros);
});

test('V6/C6: claves peligrosas quedan como propiedades propias y el JSON de --json coincide', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(path.join(raiz, 'e1', 'resultado.json'), { estado: 'ESCALADO', codigo: 'toString' });
  escribirJson(path.join(raiz, 'e2', 'resultado.json'), { estado: 'ESCALADO', codigo: '__proto__' });
  escribirJson(path.join(raiz, 'e3', 'resultado.json'), {
    estado: 'APROBADO',
    correcciones: 0,
    consumo: [{ motor: '__proto__', modelo: 'constructor', tokensEntrada: 1 }],
  });

  const { totales } = recolectarMetricas(raiz);
  assert.equal(Object.getPrototypeOf(totales.escalados), Object.prototype);
  assert.ok(Object.prototype.hasOwnProperty.call(totales.escalados, 'toString'));
  assert.ok(Object.prototype.hasOwnProperty.call(totales.escalados, '__proto__'));
  assert.equal(totales.escalados.toString, 1);
  assert.equal(totales.escalados.__proto__, 1);
  assert.ok(Object.prototype.hasOwnProperty.call(totales.porModelo, '__proto__:constructor'));
  assert.equal(totales.porModelo['__proto__:constructor'].turnos, 1);
  assert.equal(totales.porModelo['__proto__:constructor'].tokensEntrada, 1);

  const md = formatearMetricasMd(recolectarMetricas(raiz));
  assert.ok(md.includes('- Escalados: 2 (__proto__: 1, toString: 1)'));

  const corrido = spawnSync(process.execPath, [RUTA_CICLO, '--metricas', raiz, '--json'], {
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(corrido.status, 0);
  const desdeCli = JSON.parse(corrido.stdout);
  assert.deepStrictEqual(desdeCli, recolectarMetricas(raiz));
  // __proto__ sobrevive la serializacion como dato
  assert.ok(Object.prototype.hasOwnProperty.call(desdeCli.totales.escalados, '__proto__'));
});

test('V7/C7: los elementos de consumo que no son objeto plano no suman ni crean turno', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(path.join(raiz, 'raro', 'resultado.json'), {
    estado: 'APROBADO',
    consumo: [
      null,
      3,
      'x',
      [],
      turno({ tokensEntrada: 7, tokensCache: 8, tokensSalida: 9, costoUsd: 1 }),
    ],
  });
  escribirJson(path.join(raiz, 'ultimo', 'resultado.json'), {
    estado: 'APROBADO',
    consumo: [turno({ tokensEntrada: 5 }), null, [], 'x', 3],
  });

  const bloques = porNombre(recolectarMetricas(raiz).bloques);
  const raro = bloques.get('raro');
  assert.equal(raro.tokensEntrada, 7);
  assert.equal(raro.tokensCache, 8);
  assert.equal(raro.tokensSalida, 9);
  assert.equal(raro.costoUsd, 1);
  assert.deepEqual(Object.keys(raro.porModelo), ['opencode:nan/modelo']);
  assert.equal(raro.porModelo['opencode:nan/modelo'].turnos, 1);
  const ultimo = bloques.get('ultimo');
  assert.equal(ultimo.tokensEntrada, 5);
  assert.equal(ultimo.tokensSalida, 50);
});

test('V8/C8: formatearTokens y los USD devuelven guion largo con valores que no son numero', (t) => {
  for (const valor of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(formatearTokens(valor), '—', String(valor));
  }
  assert.equal(formatearTokens(999999), '1000 k');
  assert.equal(formatearTokens(1000000), '1,0 M');
  assert.equal(formatearTokens(0), '0');

  const raiz = crearRaiz(t);
  escribirJson(path.join(raiz, 'raro', 'resultado.json'), {
    estado: 'APROBADO',
    consumo: [],
    duracionSegundos: null,
  });
  const md = formatearMetricasMd(recolectarMetricas(raiz));
  // Sin consumos ni costo: tokens y duracion son numeros (0), el USD sale —
  assert.ok(md.includes('- Tokens: 0 de entrada, 0 de caché, 0 de salida'));
  assert.ok(md.includes('- USD: —'));
  assert.ok(md.includes('| — | 0 min |'));
  assert.ok(!md.includes('NaN'));
  assert.ok(!md.includes('undefined'));
});

test('V9/C9: el final es el intento de mayor numero y las mayusculas no cuentan', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(path.join(raiz, 'bloque', 'resultado-intento2.json'), { estado: 'APROBADO', correcciones: 2 });
  escribirJson(path.join(raiz, 'bloque', 'resultado-intento10.json'), { estado: 'ESCALADO', codigo: 'X' });
  escribirJson(path.join(raiz, 'bloque', 'RESULTADO.JSON'), { estado: 'APROBADO', correcciones: 99 });
  escribirJson(path.join(raiz, 'bloque', 'Resultado-intento2.json'), { estado: 'APROBADO', correcciones: 98 });

  const [datos] = recolectarMetricas(raiz).bloques;
  assert.equal(datos.intentos, 2);
  assert.equal(datos.estado, 'ESCALADO');
  assert.equal(datos.correcciones, null);
  assert.equal(datos.codigo, 'X');
  assert.deepEqual(recolectarMetricas(raiz).errores, []);
});

test('V10/C10: los datos reales salen con 0, tres bloques y sin errores ni escrituras', (t) => {
  const instantanea = new Map();
  const recorrer = (dir, destino) => {
    for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
      const ruta = path.join(dir, entrada.name);
      if (entrada.isDirectory()) recorrer(ruta, destino);
      else destino.set(ruta, fs.readFileSync(ruta, 'utf8'));
    }
  };
  recorrer(DATOS_REALES, instantanea);

  const corrido = spawnSync(
    process.execPath,
    [RUTA_CICLO, '--metricas', DATOS_REALES, '--json'],
    { encoding: 'utf8', windowsHide: true },
  );
  assert.equal(corrido.status, 0, `salio con ${corrido.status}: ${corrido.stderr}`);
  const metricas = JSON.parse(corrido.stdout);
  assert.equal(metricas.bloques.length, 3);
  const nombres = metricas.bloques.map((bloque) => bloque.bloque).sort();
  assert.deepEqual(nombres, ['a7-auditoria-sin-analizador', 'm1-particion', 'o5-presupuesto-nan']);
  const a7 = metricas.bloques.find((bloque) => bloque.bloque === 'a7-auditoria-sin-analizador');
  assert.equal(a7.intentos, 2);
  assert.deepEqual(metricas.errores, []);
  assert.equal(metricas.totales.otros, 0);

  const despues = new Map();
  recorrer(DATOS_REALES, despues);
  assert.deepEqual([...despues.keys()], [...instantanea.keys()]);
  for (const [ruta, contenido] of instantanea) {
    assert.equal(despues.get(ruta), contenido);
  }
});
