import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { formatearMetricasMd, formatearTokens, recolectarMetricas } from './lib/metricas.mjs';

const DIR_SCRIPTS = path.dirname(fileURLToPath(import.meta.url));
const RUTA_CICLO = path.join(DIR_SCRIPTS, 'ciclo.mjs');

function crearRaiz(t) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'ciclo-metricas-'));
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

function listarArchivos(dir) {
  const mapa = new Map();
  const recorrer = (actual) => {
    for (const entrada of fs.readdirSync(actual, { withFileTypes: true })) {
      const ruta = path.join(actual, entrada.name);
      if (entrada.isDirectory()) {
        recorrer(ruta);
      } else {
        mapa.set(path.relative(dir, ruta), fs.readFileSync(ruta, 'utf8'));
      }
    }
  };
  recorrer(dir);
  return mapa;
}

test('C1: usa resultado.json como final y suma tokens, costo y duracion de todos los intentos', (t) => {
  const raiz = crearRaiz(t);
  const bloque = path.join(raiz, 'bloque');
  escribirJson(
    path.join(bloque, 'resultado.json'),
    resultado({
      estado: 'ESCALADO',
      codigo: 'NO_CONVERGE',
      parUsado: 'respaldo',
      correcciones: 2,
      modelos: { implementador: 'claude:sonnet' },
      duracionSegundos: 100,
      consumo: [turno({ tokensEntrada: 1000, tokensCache: 2000, tokensSalida: 300, costoUsd: 0.25 })],
    }),
  );
  escribirJson(
    path.join(bloque, 'resultado-intento1.json'),
    resultado({
      duracionSegundos: 50,
      consumo: [turno({ motor: 'claude', modelo: 'sonnet', tokensEntrada: 400, tokensCache: 500, tokensSalida: 60, costoUsd: 0.75 })],
    }),
  );

  const metricas = recolectarMetricas(raiz);
  assert.equal(metricas.bloques.length, 1);
  const [datos] = metricas.bloques;
  assert.equal(datos.bloque, 'bloque');
  assert.equal(datos.intentos, 2);
  assert.equal(datos.tokensEntrada, 1400);
  assert.equal(datos.tokensCache, 2500);
  assert.equal(datos.tokensSalida, 360);
  assert.equal(datos.costoUsd, 1);
  assert.equal(datos.duracionSegundos, 150);
  assert.equal(datos.estado, 'ESCALADO');
  assert.equal(datos.codigo, 'NO_CONVERGE');
  assert.equal(datos.parUsado, 'respaldo');
  assert.equal(datos.correcciones, 2);
  assert.deepEqual(datos.modelos, { implementador: 'claude:sonnet' });
});

test('C1: sin resultado.json el final es el intento de mayor numero', (t) => {
  const raiz = crearRaiz(t);
  const bloque = path.join(raiz, 'bloque');
  escribirJson(
    path.join(bloque, 'resultado-intento1.json'),
    resultado({ estado: 'ESCALADO', codigo: 'NO_CONVERGE' }),
  );
  escribirJson(
    path.join(bloque, 'resultado-intento2.json'),
    resultado({ estado: 'APROBADO', codigo: 'OK', correcciones: 1 }),
  );

  const [datos] = recolectarMetricas(raiz).bloques;
  assert.equal(datos.intentos, 2);
  assert.equal(datos.estado, 'APROBADO');
  assert.equal(datos.codigo, 'OK');
  assert.equal(datos.correcciones, 1);
});

test('C2: recorre carpetas anidadas, ordena por ruta y suma los totales', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(
    path.join(raiz, 'etapas', '1', 'bloques', 'a', 'resultado.json'),
    resultado({ consumo: [turno({ tokensEntrada: 1000, tokensCache: 100, tokensSalida: 10, costoUsd: 0.5 })], duracionSegundos: 60 }),
  );
  escribirJson(
    path.join(raiz, 'etapas', '1', 'bloques', 'b', 'resultado.json'),
    resultado({ consumo: [turno({ tokensEntrada: 2000, tokensCache: 200, tokensSalida: 20, costoUsd: 1.5 })], duracionSegundos: 120 }),
  );
  escribirJson(
    path.join(raiz, 'etapas', '2', 'bloques', 'c', 'resultado.json'),
    resultado({ consumo: [turno({ tokensEntrada: 3000, tokensCache: 300, tokensSalida: 30, costoUsd: 2 })], duracionSegundos: 180 }),
  );

  const metricas = recolectarMetricas(raiz);
  assert.deepEqual(
    metricas.bloques.map((bloque) => bloque.bloque),
    ['etapas/1/bloques/a', 'etapas/1/bloques/b', 'etapas/2/bloques/c'],
  );
  assert.equal(metricas.totales.bloques, 3);
  assert.equal(metricas.totales.tokensEntrada, 6000);
  assert.equal(metricas.totales.tokensCache, 600);
  assert.equal(metricas.totales.tokensSalida, 60);
  assert.equal(metricas.totales.costoUsd, 4);
  assert.equal(metricas.totales.duracionSegundos, 360);
});

test('C2: un resultado.json en la raiz sale como bloque .', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(path.join(raiz, 'resultado.json'), resultado());

  const metricas = recolectarMetricas(raiz);
  assert.equal(metricas.bloques.length, 1);
  assert.equal(metricas.bloques[0].bloque, '.');
});

test('C3: los totales cuentan aprobados por ronda, escalados por codigo, errores y relanzados', (t) => {
  const raiz = crearRaiz(t);
  const crear = (nombre, datos, intentos = 1) => {
    for (let i = 1; i < intentos; i += 1) {
      escribirJson(path.join(raiz, nombre, `resultado-intento${i}.json`), resultado());
    }
    escribirJson(path.join(raiz, nombre, 'resultado.json'), datos);
  };
  crear('a', resultado({ correcciones: 0 }));
  crear('b', resultado({ correcciones: 0 }));
  crear('c', resultado({ correcciones: 1 }));
  crear('d', resultado({ correcciones: 2 }));
  crear('e', resultado({ estado: 'ESCALADO', codigo: 'NO_CONVERGE', correcciones: 2 }));
  crear('f', resultado({ estado: 'ESCALADO', codigo: 'SIN_CUOTA' }));
  crear('g', resultado({ estado: 'ERROR', codigo: 'INTERNO' }));
  crear('h', resultado({ estado: 'ERROR', codigo: 'INTERNO' }), 2);

  const { totales } = recolectarMetricas(raiz);
  assert.deepEqual(totales.aprobadosPorRonda, { 0: 2, 1: 1, 2: 1 });
  assert.equal(totales.aprobados, 4);
  assert.deepEqual(totales.escalados, { NO_CONVERGE: 1, SIN_CUOTA: 1 });
  assert.equal(totales.errores, 2);
  assert.equal(totales.relanzados, 1);
  assert.equal(totales.bloques, 8);
});

test('C4: costoUsd es null sin numeros y suma los numeros en un bloque mixto', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(
    path.join(raiz, 'solo-null', 'resultado.json'),
    resultado({ consumo: [turno({ costoUsd: null }), turno({ costoUsd: '0.5' })] }),
  );
  escribirJson(
    path.join(raiz, 'mixto', 'resultado.json'),
    resultado({ consumo: [turno({ costoUsd: null }), turno({ costoUsd: 1.25 }), turno({ costoUsd: 0.75 })] }),
  );

  const metricas = recolectarMetricas(raiz);
  const soloNull = metricas.bloques.find((bloque) => bloque.bloque === 'solo-null');
  const mixto = metricas.bloques.find((bloque) => bloque.bloque === 'mixto');
  assert.equal(soloNull.costoUsd, null);
  assert.equal(mixto.costoUsd, 2);
  assert.equal(metricas.totales.costoUsd, 2);
  assert.equal(metricas.totales.porModelo['opencode:nan/modelo'].turnos, 5);
});

test('C4: porModelo agrupa por motor y modelo y usa ? cuando falta uno', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(
    path.join(raiz, 'bloque', 'resultado.json'),
    resultado({
      consumo: [
        turno({ motor: 'opencode', modelo: 'm1', tokensEntrada: 10, tokensCache: 20, tokensSalida: 30, costoUsd: 1 }),
        turno({ motor: 'opencode', modelo: 'm1', tokensEntrada: 5, tokensCache: 6, tokensSalida: 7, costoUsd: 2 }),
        turno({ motor: undefined, modelo: 'm2', tokensEntrada: 1, tokensCache: 2, tokensSalida: 3, costoUsd: null }),
        turno({ motor: 'claude', modelo: undefined, tokensEntrada: 4, tokensCache: 5, tokensSalida: 6, costoUsd: null }),
      ],
    }),
  );

  const [bloque] = recolectarMetricas(raiz).bloques;
  assert.deepEqual(bloque.porModelo['opencode:m1'], {
    turnos: 2,
    tokensEntrada: 15,
    tokensCache: 26,
    tokensSalida: 37,
    costoUsd: 3,
  });
  assert.deepEqual(bloque.porModelo['?:m2'], {
    turnos: 1,
    tokensEntrada: 1,
    tokensCache: 2,
    tokensSalida: 3,
    costoUsd: null,
  });
  assert.deepEqual(bloque.porModelo['claude:?'], {
    turnos: 1,
    tokensEntrada: 4,
    tokensCache: 5,
    tokensSalida: 6,
    costoUsd: null,
  });
});

test('C5: un resultado roto va a errores y los demas bloques se procesan', (t) => {
  const raiz = crearRaiz(t);
  escribirTexto(path.join(raiz, 'roto', 'resultado.json'), '{ esto no es json');
  escribirTexto(path.join(raiz, 'no-objeto', 'resultado.json'), '[]');
  escribirJson(path.join(raiz, 'bueno', 'resultado.json'), resultado());
  escribirTexto(path.join(raiz, 'roto-con-intento', 'resultado.json'), '{ roto');
  escribirJson(
    path.join(raiz, 'roto-con-intento', 'resultado-intento1.json'),
    resultado({ estado: 'APROBADO', correcciones: 1 }),
  );

  const metricas = recolectarMetricas(raiz);
  assert.deepEqual(
    metricas.errores.map((error) => error.archivo),
    ['no-objeto/resultado.json', 'roto-con-intento/resultado.json', 'roto/resultado.json'],
  );
  assert.equal(typeof metricas.errores[0].motivo, 'string');
  assert.ok(metricas.errores[0].motivo.length > 0);
  assert.deepEqual(
    metricas.bloques.map((bloque) => bloque.bloque),
    ['bueno', 'roto-con-intento'],
  );
  assert.equal(metricas.bloques.find((bloque) => bloque.bloque === 'bueno').estado, 'APROBADO');
  const conIntento = metricas.bloques.find((bloque) => bloque.bloque === 'roto-con-intento');
  assert.equal(conIntento.intentos, 1);
  assert.equal(conIntento.correcciones, 1);
});

test('C5: consumo ausente, no arreglo o con tokens no numericos suma 0 y un campo ausente sale null', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(path.join(raiz, 'sin-consumo', 'resultado.json'), { estado: 'APROBADO', duracionSegundos: 5 });
  escribirJson(path.join(raiz, 'consumo-roto', 'resultado.json'), {
    estado: 'APROBADO',
    consumo: 123,
    duracionSegundos: '10',
  });
  escribirJson(path.join(raiz, 'tokens-rotos', 'resultado.json'), {
    estado: 'APROBADO',
    consumo: [null, { tokensEntrada: '10', tokensCache: null, tokensSalida: undefined }],
  });

  const metricas = recolectarMetricas(raiz);
  assert.deepEqual(metricas.errores, []);
  for (const bloque of metricas.bloques) {
    assert.equal(bloque.tokensEntrada, 0);
    assert.equal(bloque.tokensCache, 0);
    assert.equal(bloque.tokensSalida, 0);
    assert.equal(bloque.costoUsd, null);
  }
  const sinConsumo = metricas.bloques.find((bloque) => bloque.bloque === 'sin-consumo');
  assert.equal(sinConsumo.codigo, null);
  assert.equal(sinConsumo.parUsado, null);
  assert.equal(sinConsumo.correcciones, null);
  assert.equal(sinConsumo.modelos, null);
  assert.equal(metricas.bloques.find((bloque) => bloque.bloque === 'consumo-roto').duracionSegundos, 0);
  assert.equal(metricas.bloques.find((bloque) => bloque.bloque === 'tokens-rotos').duracionSegundos, 0);
});

test('C5: no entra en node_modules ni en .git', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(path.join(raiz, 'node_modules', 'x', 'resultado.json'), resultado());
  escribirJson(path.join(raiz, '.git', 'resultado.json'), resultado());
  escribirJson(path.join(raiz, 'bloque', 'resultado.json'), resultado());

  const metricas = recolectarMetricas(raiz);
  assert.deepEqual(
    metricas.bloques.map((bloque) => bloque.bloque),
    ['bloque'],
  );
});

test('C5: no sigue un enlace o junction a otra carpeta', (t) => {
  const raiz = crearRaiz(t);
  const externo = path.join(raiz, 'externo');
  escribirJson(path.join(externo, 'resultado.json'), resultado());
  const escaneada = path.join(raiz, 'escaneada');
  fs.mkdirSync(escaneada, { recursive: true });
  fs.symlinkSync(externo, path.join(escaneada, 'enlace'), process.platform === 'win32' ? 'junction' : 'dir');

  const metricas = recolectarMetricas(escaneada);
  assert.deepEqual(metricas.bloques, []);
  assert.deepEqual(metricas.errores, []);
});

test('C6: --metricas imprime el Markdown y sale con 0', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(path.join(raiz, 'bloque', 'resultado.json'), resultado());

  const res = correrCiclo([raiz]);
  assert.equal(res.status, 0);
  assert.ok(res.stdout.startsWith('## Métricas del ciclo'));
  assert.ok(res.stdout.includes('Carpeta: '));
  assert.ok(res.stdout.includes('| Bloque | Estado | Implementó | Rondas | Intentos | Entrada | Caché | Salida | USD | Duración |'));
  assert.ok(res.stdout.includes('| bloque | APROBADO |'));
});

test('C6: --json imprime el mismo objeto que recolectarMetricas y sale con 0', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(
    path.join(raiz, 'bloque', 'resultado.json'),
    resultado({ consumo: [turno({ tokensEntrada: 1234, costoUsd: 0.5 })] }),
  );

  const res = correrCiclo([raiz, '--json']);
  assert.equal(res.status, 0);
  assert.deepEqual(JSON.parse(res.stdout), recolectarMetricas(raiz));
});

test('C6: sin carpeta, ruta inexistente, archivo o argumento desconocido salen con 2', (t) => {
  const raiz = crearRaiz(t);
  const archivo = path.join(raiz, 'archivo.txt');
  escribirTexto(archivo, 'x');
  const noExiste = path.join(raiz, 'no-existe');
  const casos = [
    [[], 'configuracion: falta la carpeta de resultados'],
    [[noExiste], `configuracion: no existe la carpeta ${noExiste}`],
    [[archivo], `configuracion: ${archivo} no es una carpeta`],
    [[raiz, '--otro'], 'configuracion: argumento no reconocido: --otro'],
    [[raiz, 'otra-carpeta'], 'configuracion: argumento no reconocido: otra-carpeta'],
  ];
  for (const [args, mensaje] of casos) {
    const res = correrCiclo(args);
    assert.equal(res.status, 2);
    assert.deepEqual(JSON.parse(res.stdout), { error: mensaje });
  }
});

test('C6: una carpeta vacia sale con 0 y avisa que no hay resultados', (t) => {
  const raiz = crearRaiz(t);
  const vacia = path.join(raiz, 'vacia');
  fs.mkdirSync(vacia);

  const res = correrCiclo([vacia]);
  assert.equal(res.status, 0);
  assert.ok(res.stdout.includes('No hay resultados de bloques en'));
});

test('C6: sin bloques el Markdown lista los errores', () => {
  const md = formatearMetricasMd({
    carpeta: 'C:/resultados',
    bloques: [],
    totales: {},
    errores: [{ archivo: 'a/resultado.json', motivo: 'no es JSON valido' }],
  });
  assert.ok(md.startsWith('## Métricas del ciclo'));
  assert.ok(md.includes('No hay resultados de bloques en C:/resultados.'));
  assert.ok(md.includes('- a/resultado.json: no es JSON valido'));
});

test('C7: formatearTokens respeta millones, miles y numeros chicos', () => {
  assert.equal(formatearTokens(5234567), '5,2 M');
  assert.equal(formatearTokens(1000000), '1,0 M');
  assert.equal(formatearTokens(999999), '1000 k');
  assert.equal(formatearTokens(12345), '12 k');
  assert.equal(formatearTokens(1000), '1 k');
  assert.equal(formatearTokens(999), '999');
  assert.equal(formatearTokens(0), '0');
});

test('C7: el Markdown escribe USD con coma, guion largo y duracion en minutos', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(
    path.join(raiz, 'caro', 'resultado.json'),
    resultado({
      duracionSegundos: 125,
      consumo: [turno({ costoUsd: 1.9, tokensEntrada: 5234567 })],
    }),
  );
  escribirJson(
    path.join(raiz, 'gratis', 'resultado.json'),
    resultado({ duracionSegundos: 30, consumo: [turno({ costoUsd: null })] }),
  );

  const md = formatearMetricasMd(recolectarMetricas(raiz));
  const lineaCaro = md.split('\n').find((linea) => linea.startsWith('| caro |'));
  assert.ok(lineaCaro.endsWith('| 1,90 | 2 min |'));
  assert.ok(lineaCaro.includes('| 5,2 M |'));
  const lineaGratis = md.split('\n').find((linea) => linea.startsWith('| gratis |'));
  assert.ok(lineaGratis.endsWith('| — | 1 min |'));
});

test('C7: el Markdown muestra el estado escalado con codigo, las rondas, los errores y la tabla por modelo', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(
    path.join(raiz, 'escalado', 'resultado.json'),
    resultado({ estado: 'ESCALADO', codigo: 'NO_CONVERGE', correcciones: 2 }),
  );
  escribirJson(path.join(raiz, 'aprobado', 'resultado.json'), resultado({ correcciones: 1 }));
  escribirTexto(path.join(raiz, 'roto', 'resultado.json'), '{ roto');

  const md = formatearMetricasMd(recolectarMetricas(raiz));
  assert.ok(md.includes('| escalado | ESCALADO (NO_CONVERGE) |'));
  assert.ok(md.includes('- Aprobados: 1 (r1: 1)'));
  assert.ok(md.includes('- Escalados: 1 (NO_CONVERGE: 1)'));
  assert.ok(md.includes('| Modelo | Turnos | Entrada | Caché | Salida | USD |'));
  assert.ok(md.includes('### Archivos que no se pudieron leer'));
  assert.ok(md.includes('- roto/resultado.json:'));
});

test('C8: --metricas no cambia la carpeta ni lanza motores', (t) => {
  const raiz = crearRaiz(t);
  const carpeta = path.join(raiz, 'resultados');
  escribirJson(path.join(carpeta, 'a', 'resultado.json'), resultado());
  escribirJson(path.join(carpeta, 'b', 'resultado-intento1.json'), resultado());
  const antes = listarArchivos(carpeta);

  const marca = path.join(raiz, 'marca.txt');
  const marcaScript = path.join(raiz, 'marca.mjs');
  escribirTexto(
    marcaScript,
    "import fs from 'node:fs';\nfs.writeFileSync(process.env.CICLO_MARCA_ARCHIVO, 'x');\n",
  );
  let motor;
  if (process.platform === 'win32') {
    motor = path.join(raiz, 'marca.cmd');
    escribirTexto(motor, `@node "${marcaScript}"\r\n`);
  } else {
    motor = path.join(raiz, 'marca.sh');
    escribirTexto(motor, `#!/bin/sh\nexec node "${marcaScript}"\n`);
    fs.chmodSync(motor, 0o755);
  }

  const res = correrCiclo([carpeta], {
    CICLO_AGY: motor,
    CICLO_OPENCODE: motor,
    CICLO_MARCA_ARCHIVO: marca,
  });
  assert.equal(res.status, 0);
  assert.equal(fs.existsSync(marca), false);
  const despues = listarArchivos(carpeta);
  assert.deepEqual([...despues.keys()], [...antes.keys()]);
  for (const [archivo, contenido] of antes) {
    assert.equal(despues.get(archivo), contenido);
  }
});

test('C9: una carpeta con solo resultados invalidos no es bloque y el resumen usa ?', (t) => {
  const raiz = crearRaiz(t);
  escribirTexto(path.join(raiz, 'roto', 'resultado.json'), '{ roto');
  escribirJson(path.join(raiz, 'a', 'resultado.json'), { estado: 'APROBADO', correcciones: 2 });
  escribirJson(path.join(raiz, 'b', 'resultado.json'), { estado: 'APROBADO' });
  escribirJson(path.join(raiz, 'c', 'resultado.json'), { estado: 'APROBADO', correcciones: 0, consumo: [null] });
  escribirJson(path.join(raiz, 'esc', 'resultado.json'), { estado: 'ESCALADO' });

  const metricas = recolectarMetricas(raiz);
  assert.deepEqual(metricas.bloques.map((bloque) => bloque.bloque), ['a', 'b', 'c', 'esc']);
  assert.deepEqual(metricas.errores.map((error) => error.archivo), ['roto/resultado.json']);
  assert.ok(metricas.errores[0].motivo.startsWith('no es JSON valido: '));
  assert.equal(metricas.totales.bloques, 4);
  assert.equal(metricas.totales.aprobados, 3);
  assert.deepEqual(metricas.totales.aprobadosPorRonda, { 0: 1, 2: 1, '?': 1 });
  assert.deepEqual(metricas.totales.escalados, { '?': 1 });
  assert.equal(metricas.totales.errores, 0);
  assert.equal(metricas.totales.otros, 0);
  assert.deepEqual(metricas.totales.porModelo, {});

  const md = formatearMetricasMd(metricas);
  assert.ok(md.includes('- Bloques: 4'));
  assert.ok(md.includes('- Aprobados: 3 (r0: 1, r2: 1, r?: 1)'));
  assert.ok(md.includes('- Escalados: 1 (?: 1)'));
  assert.ok(md.includes('- Errores: 0'));
  assert.ok(md.includes('- Otros: 0'));
  assert.ok(md.includes('### Archivos que no se pudieron leer'));
  assert.ok(md.includes('- roto/resultado.json: no es JSON valido: '));
  assert.ok(!md.includes('?:?'));
});

test('C9: una carpeta sin resultados validos no es bloque y el Markdown avisa', (t) => {
  const raiz = crearRaiz(t);
  escribirTexto(path.join(raiz, 'solo-roto', 'resultado.json'), '{ roto');
  escribirTexto(path.join(raiz, 'solo-array', 'resultado.json'), '[]');

  const metricas = recolectarMetricas(raiz);
  assert.deepEqual(metricas.bloques, []);
  assert.equal(metricas.totales.bloques, 0);
  assert.deepEqual(
    metricas.errores.map((error) => error.archivo),
    ['solo-array/resultado.json', 'solo-roto/resultado.json'],
  );
  assert.equal(metricas.errores[0].motivo, 'no es un objeto');
  assert.ok(metricas.errores[1].motivo.startsWith('no es JSON valido: '));

  const md = formatearMetricasMd(metricas);
  assert.ok(md.includes(`No hay resultados de bloques en ${metricas.carpeta}.`));
  assert.ok(md.includes('- solo-array/resultado.json: no es un objeto'));
  assert.ok(md.includes('- solo-roto/resultado.json: no es JSON valido: '));

  const raizMixta = crearRaiz(t);
  escribirTexto(path.join(raizMixta, 'bloque', 'resultado.json'), '{ roto');
  escribirJson(path.join(raizMixta, 'bloque', 'resultado-intento1.json'), { estado: 'APROBADO', correcciones: 0 });
  const mixta = recolectarMetricas(raizMixta);
  assert.equal(mixta.bloques.length, 1);
  assert.equal(mixta.bloques[0].intentos, 1);
  assert.deepEqual(mixta.errores.map((error) => error.archivo), ['bloque/resultado.json']);
});

test('C9: estado, codigo, parUsado, correcciones y modelos con tipo equivocado salen null', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(path.join(raiz, 'tipos', 'resultado.json'), {
    estado: 42,
    codigo: '',
    parUsado: [],
    correcciones: -1,
    modelos: [],
  });
  escribirJson(path.join(raiz, 'decimal', 'resultado.json'), { estado: 'APROBADO', correcciones: 2.5 });
  escribirJson(path.join(raiz, 'texto', 'resultado.json'), { estado: 'APROBADO', correcciones: '2' });
  escribirJson(path.join(raiz, 'modelo-texto', 'resultado.json'), { estado: 'APROBADO', modelos: 'x' });

  const bloques = new Map(recolectarMetricas(raiz).bloques.map((bloque) => [bloque.bloque, bloque]));
  const tipos = bloques.get('tipos');
  assert.equal(tipos.estado, null);
  assert.equal(tipos.codigo, null);
  assert.equal(tipos.parUsado, null);
  assert.equal(tipos.correcciones, null);
  assert.equal(tipos.modelos, null);
  assert.equal(bloques.get('decimal').correcciones, null);
  assert.equal(bloques.get('texto').correcciones, null);
  assert.equal(bloques.get('modelo-texto').modelos, null);
  assert.equal(bloques.get('decimal').estado, 'APROBADO');
});

test('C9: los totales usan ? y no leen propiedades heredadas', (t) => {
  const raiz = crearRaiz(t);
  const crear = (nombre, datos) => escribirJson(path.join(raiz, nombre, 'resultado.json'), datos);
  crear('a', { estado: 'APROBADO', correcciones: 0 });
  crear('b', { estado: 'APROBADO', correcciones: 2 });
  crear('c', { estado: 'APROBADO' });
  crear('e1', { estado: 'ESCALADO', codigo: 'toString' });
  crear('e2', { estado: 'ESCALADO', codigo: '__proto__' });
  crear('e3', { estado: 'ESCALADO' });
  crear('o1', { estado: 'PENDIENTE' });
  crear('o2', {});

  const { totales } = recolectarMetricas(raiz);
  assert.equal(totales.aprobados, 3);
  assert.deepEqual(totales.aprobadosPorRonda, { 0: 1, 2: 1, '?': 1 });
  assert.equal(Object.getPrototypeOf(totales.escalados), Object.prototype);
  assert.ok(Object.prototype.hasOwnProperty.call(totales.escalados, '__proto__'));
  assert.ok(Object.prototype.hasOwnProperty.call(totales.escalados, 'toString'));
  assert.equal(totales.escalados.__proto__, 1);
  assert.equal(totales.escalados.toString, 1);
  assert.equal(totales.escalados['?'], 1);
  assert.deepEqual(Object.keys(totales.escalados).sort(), ['?', '__proto__', 'toString']);
  assert.equal(totales.errores, 0);
  assert.equal(totales.otros, 2);
  assert.equal(
    totales.bloques,
    totales.aprobados + Object.values(totales.escalados).reduce((acc, n) => acc + n, 0) + totales.errores + totales.otros,
  );

  const md = formatearMetricasMd(recolectarMetricas(raiz));
  assert.ok(md.includes('- Aprobados: 3 (r0: 1, r2: 1, r?: 1)'));
  assert.ok(md.includes('- Escalados: 3 (?: 1, __proto__: 1, toString: 1)'));
  assert.ok(md.includes('- Otros: 2'));
  assert.ok(!md.includes('NaN'));
});

test('C9: los elementos de consumo que no son objeto se ignoran', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(path.join(raiz, 'raro', 'resultado.json'), {
    estado: 'APROBADO',
    consumo: [
      null,
      'texto',
      42,
      [],
      ['x'],
      { motor: 'm', modelo: 'x', tokensEntrada: 7, tokensCache: 8, tokensSalida: 9, costoUsd: 1 },
    ],
  });

  const [bloque] = recolectarMetricas(raiz).bloques;
  assert.equal(bloque.tokensEntrada, 7);
  assert.equal(bloque.tokensCache, 8);
  assert.equal(bloque.tokensSalida, 9);
  assert.equal(bloque.costoUsd, 1);
  assert.deepEqual(Object.keys(bloque.porModelo), ['m:x']);
  assert.equal(bloque.porModelo['m:x'].turnos, 1);
});

test('C9: formatearTokens y los USD devuelven guion largo con valores que no son numero', () => {
  assert.equal(formatearTokens(null), '—');
  assert.equal(formatearTokens(undefined), '—');
  assert.equal(formatearTokens(Number.NaN), '—');
  assert.equal(formatearTokens(999999), '1000 k');

  const md = formatearMetricasMd({
    carpeta: 'C:/resultados',
    bloques: [
      {
        bloque: 'raro',
        estado: 'APROBADO',
        codigo: null,
        parUsado: null,
        correcciones: null,
        intentos: 1,
        tokensEntrada: Number.NaN,
        tokensCache: undefined,
        tokensSalida: null,
        costoUsd: Number.NaN,
        duracionSegundos: Number.NaN,
        porModelo: {},
      },
    ],
    totales: {
      bloques: 1,
      aprobados: 1,
      aprobadosPorRonda: { '?': 1 },
      escalados: {},
      errores: 0,
      otros: 0,
      relanzados: 0,
      tokensEntrada: Number.NaN,
      tokensCache: undefined,
      tokensSalida: null,
      costoUsd: undefined,
      duracionSegundos: Number.NaN,
      porModelo: {},
    },
    errores: [],
  });

  const linea = md.split('\n').find((fila) => fila.startsWith('| raro |'));
  assert.ok(linea.endsWith('| — | — |'));
  assert.ok(linea.includes('| — | — | — |'));
  assert.ok(md.includes('- Tokens: — de entrada, — de caché, — de salida'));
  assert.ok(md.includes('- USD: —'));
});

test('C1: sin resultado.json, con los intentos 2 y 10, el final es el 10 (orden numerico)', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(path.join(raiz, 'bloque', 'resultado-intento2.json'), resultado({ estado: 'ESCALADO', codigo: 'NO_CONVERGE', correcciones: 2 }));
  escribirJson(path.join(raiz, 'bloque', 'resultado-intento10.json'), resultado({ correcciones: 1 }));

  const { bloques } = recolectarMetricas(raiz);
  assert.equal(bloques.length, 1);
  assert.equal(bloques[0].intentos, 2);
  assert.equal(bloques[0].estado, 'APROBADO');
  assert.equal(bloques[0].codigo, 'OK');
  assert.equal(bloques[0].correcciones, 1);
});

function filaBloque(md, nombre) {
  return md.split('\n').find((linea) => linea.startsWith(`| ${nombre} |`));
}

test('C1: un bloque relanzado muestra el implementador de cada intento y las rondas anteriores', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(
    path.join(raiz, 'R', 'resultado-intento1.json'),
    resultado({
      estado: 'ESCALADO',
      codigo: 'NO_CONVERGE',
      correcciones: 2,
      modelos: { implementador: 'opencode:nan/deepseek-v4-flash#high' },
    }),
  );
  escribirJson(
    path.join(raiz, 'R', 'resultado.json'),
    resultado({
      estado: 'APROBADO',
      codigo: 'OK',
      correcciones: 0,
      modelos: { implementador: 'claude:sonnet@high' },
    }),
  );

  const md = formatearMetricasMd(recolectarMetricas(raiz));
  assert.ok(md.includes('| Bloque | Estado | Implementó | Rondas |'));
  assert.ok(filaBloque(md, 'R').startsWith('| R | APROBADO | nan/deepseek-v4-flash#high → sonnet@high | 0 (2 antes) | 2 |'));
});

test('C6: sin modelo ni par en ningun intento, la celda Implementó dice —', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(path.join(raiz, 'S', 'resultado.json'), resultado({ parUsado: undefined, modelos: undefined }));
  escribirJson(path.join(raiz, 'T', 'resultado-intento1.json'), resultado({ parUsado: null, modelos: {} }));
  escribirJson(path.join(raiz, 'T', 'resultado.json'), resultado({ parUsado: undefined, modelos: undefined }));
  escribirJson(path.join(raiz, 'U', 'resultado-intento1.json'), resultado({ parUsado: null, modelos: {} }));
  escribirJson(path.join(raiz, 'U', 'resultado.json'), resultado({ parUsado: 'respaldo', modelos: undefined }));

  const md = formatearMetricasMd(recolectarMetricas(raiz));
  assert.ok(filaBloque(md, 'S').startsWith('| S | APROBADO | — | 0 | 1 |'));
  assert.ok(filaBloque(md, 'T').startsWith('| T | APROBADO | — | 0 (0 antes) | 2 |'));
  assert.ok(filaBloque(md, 'U').startsWith('| U | APROBADO | ? → respaldo | 0 (0 antes) | 2 |'));
});

test('C2: el resumen separa los aprobados relanzados y el JSON los cuenta aparte', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(
    path.join(raiz, 'R', 'resultado-intento1.json'),
    resultado({ estado: 'ESCALADO', codigo: 'NO_CONVERGE', correcciones: 2 }),
  );
  escribirJson(path.join(raiz, 'R', 'resultado.json'), resultado({ correcciones: 0 }));
  escribirJson(path.join(raiz, 'A', 'resultado.json'), resultado({ correcciones: 0 }));
  escribirJson(path.join(raiz, 'B', 'resultado.json'), resultado({ correcciones: 1 }));

  const metricas = recolectarMetricas(raiz);
  const md = formatearMetricasMd(metricas);
  assert.ok(md.includes('- Aprobados: 3 (r0: 1, r1: 1, r0 tras relanzar: 1)'));
  assert.deepEqual(metricas.totales.aprobadosPorRonda, { 0: 1, 1: 1 });
  assert.deepEqual(metricas.totales.aprobadosTrasRelanzarPorRonda, { 0: 1 });
});

test('C3: tres intentos suman las rondas anteriores y juntan los implementadores repetidos', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(
    path.join(raiz, 'R', 'resultado-intento1.json'),
    resultado({ correcciones: 2, modelos: { implementador: 'opencode:nan/deepseek-v4-flash#high' } }),
  );
  escribirJson(
    path.join(raiz, 'R', 'resultado-intento2.json'),
    resultado({ correcciones: 1, modelos: { implementador: 'opencode:nan/deepseek-v4-flash#high' } }),
  );
  escribirJson(
    path.join(raiz, 'R', 'resultado.json'),
    resultado({ correcciones: 0, modelos: { implementador: 'claude:sonnet@high' } }),
  );

  const metricas = recolectarMetricas(raiz);
  const [bloque] = metricas.bloques;
  assert.equal(bloque.correccionesAnteriores, 3);
  assert.deepEqual(bloque.implementadores, [
    'opencode:nan/deepseek-v4-flash#high',
    'opencode:nan/deepseek-v4-flash#high',
    'claude:sonnet@high',
  ]);
  const md = formatearMetricasMd(metricas);
  assert.ok(filaBloque(md, 'R').includes('| nan/deepseek-v4-flash#high → sonnet@high | 0 (3 antes) | 3 |'));
});

test('C4: un intento anterior sin correcciones da (? antes) y el final sin correcciones da un guion', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(
    path.join(raiz, 'previo-roto', 'resultado-intento1.json'),
    resultado({ correcciones: '2' }),
  );
  escribirJson(path.join(raiz, 'previo-roto', 'resultado.json'), resultado({ correcciones: 0 }));

  escribirJson(
    path.join(raiz, 'final-roto', 'resultado-intento1.json'),
    resultado({ correcciones: 2 }),
  );
  escribirJson(path.join(raiz, 'final-roto', 'resultado.json'), resultado({ correcciones: undefined }));

  const metricas = recolectarMetricas(raiz);
  const porNombre = new Map(metricas.bloques.map((bloque) => [bloque.bloque, bloque]));
  assert.equal(porNombre.get('previo-roto').correccionesAnteriores, null);
  assert.equal(porNombre.get('final-roto').correcciones, null);
  assert.equal(porNombre.get('final-roto').correccionesAnteriores, 2);

  const md = formatearMetricasMd(metricas);
  assert.ok(filaBloque(md, 'previo-roto').includes('| 0 (? antes) | 2 |'));
  assert.ok(filaBloque(md, 'final-roto').includes('| — (2 antes) | 2 |'));
});

test('C5: un solo intento conserva las Rondas de hoy y muestra su implementador', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(
    path.join(raiz, 'solo', 'resultado.json'),
    resultado({ correcciones: 1, modelos: { implementador: 'claude:sonnet@high' } }),
  );

  const [bloque] = recolectarMetricas(raiz).bloques;
  assert.equal(bloque.correccionesAnteriores, 0);
  assert.deepEqual(bloque.implementadores, ['claude:sonnet@high']);
  assert.ok(filaBloque(formatearMetricasMd(recolectarMetricas(raiz)), 'solo').includes('| sonnet@high | 1 | 1 |'));
});

test('C6: Implementó toma lo que sigue al primer dos puntos, luego parUsado y sin ninguno —', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(
    path.join(raiz, 'con-dos-puntos', 'resultado.json'),
    resultado({ modelos: { implementador: 'claude:sonnet@high' }, parUsado: 'principal' }),
  );
  escribirJson(
    path.join(raiz, 'sin-dos-puntos', 'resultado.json'),
    resultado({ modelos: { implementador: 'opencode' } }),
  );
  escribirJson(
    path.join(raiz, 'por-par', 'resultado.json'),
    resultado({ modelos: { implementador: '' }, parUsado: 'respaldo' }),
  );
  escribirJson(
    path.join(raiz, 'sin-nada', 'resultado.json'),
    resultado({ modelos: {}, parUsado: null }),
  );

  const metricas = recolectarMetricas(raiz);
  const md = formatearMetricasMd(metricas);
  assert.ok(filaBloque(md, 'con-dos-puntos').includes('| sonnet@high |'));
  assert.ok(filaBloque(md, 'sin-dos-puntos').includes('| opencode |'));
  assert.ok(filaBloque(md, 'por-par').includes('| respaldo |'));
  assert.ok(filaBloque(md, 'sin-nada').includes('| — |'));

  const mdSinIntentos = formatearMetricasMd({
    carpeta: 'C:/resultados',
    bloques: [
      {
        bloque: 'sin-intentos',
        estado: 'APROBADO',
        codigo: 'OK',
        correcciones: 0,
        intentos: 0,
        tokensEntrada: 0,
        tokensCache: 0,
        tokensSalida: 0,
        costoUsd: null,
        duracionSegundos: 0,
        porModelo: {},
      },
    ],
    totales: {
      bloques: 1,
      aprobados: 1,
      aprobadosPorRonda: { 0: 1 },
      aprobadosTrasRelanzarPorRonda: {},
      escalados: {},
      errores: 0,
      otros: 0,
      relanzados: 0,
      tokensEntrada: 0,
      tokensCache: 0,
      tokensSalida: 0,
      costoUsd: null,
      duracionSegundos: 0,
      porModelo: {},
    },
    errores: [],
  });
  assert.ok(filaBloque(mdSinIntentos, 'sin-intentos').includes('| — | 0 |'));
});

test('C7: el JSON trae correccionesAnteriores e implementadores completos por intento', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(
    path.join(raiz, 'R', 'resultado-intento1.json'),
    resultado({ correcciones: 2, modelos: { implementador: 'opencode:nan/deepseek-v4-flash#high' } }),
  );
  escribirJson(
    path.join(raiz, 'R', 'resultado.json'),
    resultado({ correcciones: 0, modelos: { implementador: 'claude:sonnet@high' } }),
  );
  escribirJson(path.join(raiz, 'solo', 'resultado.json'), resultado({ correcciones: 1 }));
  escribirJson(
    path.join(raiz, 'roto', 'resultado-intento1.json'),
    resultado({ correcciones: null, parUsado: null, modelos: {} }),
  );
  escribirJson(path.join(raiz, 'roto', 'resultado.json'), resultado({ correcciones: 0 }));

  const bloqueR = recolectarMetricas(raiz).bloques.find((bloque) => bloque.bloque === 'R');
  assert.equal(bloqueR.correccionesAnteriores, 2);
  assert.deepEqual(bloqueR.implementadores, [
    'opencode:nan/deepseek-v4-flash#high',
    'claude:sonnet@high',
  ]);

  const bloques = new Map(recolectarMetricas(raiz).bloques.map((bloque) => [bloque.bloque, bloque]));
  assert.equal(bloques.get('solo').correccionesAnteriores, 0);
  assert.equal(bloques.get('roto').correccionesAnteriores, null);
  assert.deepEqual(bloques.get('roto').implementadores, [null, 'opencode:nan/modelo']);
});

test('V69 C9: --metricas muestra el implementador de un bloque con parUsado respaldoVerificador', (t) => {
  const raiz = crearRaiz(t);
  escribirJson(
    path.join(raiz, 'V69', 'resultado.json'),
    resultado({
      parUsado: 'respaldoVerificador',
      modelos: {
        implementador: 'opencode:nan/deepseek-v4-flash#high',
        verificador: 'claude:sonnet@high',
      },
    }),
  );
  const metricas = recolectarMetricas(raiz);
  const [bloque] = metricas.bloques;
  assert.equal(bloque.parUsado, 'respaldoVerificador');
  assert.deepEqual(bloque.implementadores, ['opencode:nan/deepseek-v4-flash#high']);
  const md = formatearMetricasMd(metricas);
  assert.ok(
    filaBloque(md, 'V69').startsWith('| V69 | APROBADO | nan/deepseek-v4-flash#high | 0 | 1 |'),
    filaBloque(md, 'V69'),
  );
  const cli = correrCiclo([raiz]);
  assert.equal(cli.status, 0, cli.stderr);
  assert.ok(cli.stdout.includes('| V69 | APROBADO | nan/deepseek-v4-flash#high | 0 | 1 |'));
});
