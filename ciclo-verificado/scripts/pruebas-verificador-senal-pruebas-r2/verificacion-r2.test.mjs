// Pruebas de verificacion independiente (r2) del bloque issue-45-correcciones.
// Cubren C1 a C6 de la verificacion con casos y expectativas escritas a mano.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';

import { compararLineasConHead, detectarSenales } from '../lib/senales.mjs';

function gitEn(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function crearRepo(t) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-r2-'));
  t.after(() => {
    fs.rmSync(raiz, { recursive: true, force: true });
  });
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  gitEn(repo, ['init']);
  gitEn(repo, ['config', 'user.name', 'Verificador']);
  gitEn(repo, ['config', 'user.email', 'verificador@example.com']);
  gitEn(repo, ['config', 'core.autocrlf', 'false']);
  return repo;
}

function escribir(repo, rutaRel, contenido) {
  const destino = path.join(repo, rutaRel);
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  fs.writeFileSync(destino, contenido);
}

function confirmar(repo) {
  gitEn(repo, ['add', '-A']);
  gitEn(repo, ['commit', '-m', 'inicial']);
}

function detectar(repo) {
  return detectarSenales({ repo, rutaExcluidaBloque: null, ignorar: [] });
}

function guardarVariables(t, nombres) {
  const previos = new Map();
  for (const nombre of nombres) previos.set(nombre, process.env[nombre]);
  t.after(() => {
    for (const [nombre, valor] of previos) {
      if (valor === undefined) delete process.env[nombre];
      else process.env[nombre] = valor;
    }
  });
  return previos;
}

const DOS_MB = 2 * 1024 * 1024;

test('V2-C1a: prueba vieja de hoy con \\0 en la primera linea avisa; nueva y no prueba con \\0 no avisan', (t) => {
  const repo = crearRepo(t);
  escribir(repo, 'tests/vieja.spec.ts', 'expect(1).toBe(1);\n');
  escribir(repo, 'src/codigo.ts', 'export const a = 1;\n');
  confirmar(repo);

  // Cambio la asercion y agrego \0 en la primera linea del archivo de hoy.
  fs.writeFileSync(
    path.join(repo, 'tests/vieja.spec.ts'),
    Buffer.concat([Buffer.from('\0expect(1).toBe(2);\n')]),
  );
  // Archivo nuevo (no estaba en HEAD) de prueba y uno que no es de prueba.
  fs.writeFileSync(
    path.join(repo, 'tests/nueva.spec.ts'),
    Buffer.concat([Buffer.from('expect(1).toBe(3);\n'), Buffer.from([0])]),
  );
  fs.writeFileSync(
    path.join(repo, 'src/codigo.ts'),
    Buffer.concat([Buffer.from('export const a = 2;\n'), Buffer.from([0])]),
  );

  const senales = detectar(repo);
  assert.deepEqual(senales, [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/vieja.spec.ts',
      linea: null,
      detalle: 'no se pudo comparar con HEAD: el archivo de hoy pasa de 2 MB o es binario',
    },
  ]);
});

test('V2-C1b: prueba vieja de hoy en 2 MB + 1 avisa; en 2 MB exactos se compara y las demas senales siguen', (t) => {
  const repo = crearRepo(t);
  const cola = 'y'.repeat(DOS_MB - Buffer.byteLength('expect(1).toBe(1);\n'));
  escribir(repo, 'tests/grande1.spec.ts', `expect(1).toBe(1);\n${cola}`);
  escribir(repo, 'tests/justa.spec.ts', `expect(1).toBe(1);\n${cola}`);
  confirmar(repo);

  // 2 MB + 1 byte: el detalle trimado no cambia (cola de y), pero el tamano si.
  escribir(repo, 'tests/grande1.spec.ts', `expect(1).toBe(2);\n${cola}y`);
  // 2 MB exactos: se compara normal.
  escribir(repo, 'tests/justa.spec.ts', `expect(1).toBe(2);\n${cola}`);

  assert.deepEqual(detectar(repo), [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/grande1.spec.ts',
      linea: null,
      detalle: 'no se pudo comparar con HEAD: el archivo de hoy pasa de 2 MB o es binario',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/justa.spec.ts',
      linea: 1,
      detalle: 'HEAD 1: antes: expect(1).toBe(1); | ahora: expect(1).toBe(2);',
    },
  ]);
});

test('V2-C1c: prueba vieja con HEAD binario y de hoy normal avisa por HEAD', (t) => {
  const repo = crearRepo(t);
  escribir(repo, 'tests/binhead.spec.ts', 'expect(1).toBe(1);\n');
  fs.writeFileSync(
    path.join(repo, 'tests/binhead.spec.ts'),
    Buffer.concat([Buffer.from('expect(1).toBe(1);\n'), Buffer.from([0])]),
  );
  confirmar(repo);
  escribir(repo, 'tests/binhead.spec.ts', 'expect(1).toBe(2);\n');

  assert.deepEqual(detectar(repo), [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/binhead.spec.ts',
      linea: null,
      detalle: 'no se pudo comparar con HEAD: el archivo de HEAD pasa de 2 MB o es binario',
    },
  ]);
});

test('V2-C1d: prueba vieja con HEAD de 2 MB + 1 byte y de hoy normal avisa por HEAD', (t) => {
  const repo = crearRepo(t);
  escribir(repo, 'tests/grandehead.spec.ts', 'z'.repeat(DOS_MB + 1));
  confirmar(repo);
  escribir(repo, 'tests/grandehead.spec.ts', 'expect(1).toBe(2);\n');

  assert.deepEqual(detectar(repo), [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/grandehead.spec.ts',
      linea: null,
      detalle: 'no se pudo comparar con HEAD: el archivo de HEAD pasa de 2 MB o es binario',
    },
  ]);
});

test('V2-C1e: si leer el archivo de hoy falla, la prueba vieja avisa con el mensaje del error', (t) => {
  const repo = crearRepo(t);
  escribir(repo, 'tests/lectura.spec.ts', 'expect(1).toBe(1);\n');
  escribir(repo, 'src/lectura.ts', 'export const a = 1;\n');
  confirmar(repo);

  escribir(repo, 'tests/lectura.spec.ts', 'expect(1).toBe(2);\n');
  escribir(repo, 'src/lectura.ts', 'export const a = 2;\n');

  const fallidas = new Set([
    path.join(repo, 'tests/lectura.spec.ts'),
    path.join(repo, 'src/lectura.ts'),
  ]);
  const leidas = new Map();
  const leerOriginal = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', function (ruta, ...args) {
    if (typeof ruta === 'string' && fallidas.has(ruta)) {
      // La primera lectura es la del hash de la instantanea; se deja pasar.
      // La segunda es la lectura del contenido y ahi se simula el fallo.
      const veces = (leidas.get(ruta) ?? 0) + 1;
      leidas.set(ruta, veces);
      if (veces >= 2) {
        const err = new Error('EBUSY: el recurso esta ocupado');
        err.code = 'EBUSY';
        throw err;
      }
    }
    return leerOriginal.call(fs, ruta, ...args);
  });

  const senales = detectar(repo);
  const esperada = senales.find((s) => s.archivo === 'tests/lectura.spec.ts');
  assert.ok(esperada, 'falta la senal de tests/lectura.spec.ts');
  assert.equal(esperada.tipo, 'pruebaCambiada');
  assert.equal(esperada.linea, null);
  assert.ok(
    esperada.detalle.startsWith('no se pudo comparar con HEAD: '),
    `detalle inesperado: ${esperada.detalle}`,
  );
  assert.ok(esperada.detalle.includes('EBUSY'), `detalle sin el error: ${esperada.detalle}`);
  // El archivo que no es de prueba no avisa por el fallo de lectura.
  assert.deepEqual(
    senales.filter((s) => s.archivo === 'src/lectura.ts'),
    [],
  );
});

test('V2-C2: GIT_DIFF_OPTS -u3 y --unified=5 no cambian nada y process.env queda igual', (t) => {
  const repo = crearRepo(t);
  escribir(
    repo,
    'tests/cambio.spec.ts',
    ['const a = 1;', 'const b = 2;', 'const c = 3;', 'const d = 4;', ''].join('\n'),
  );
  escribir(repo, 'tests/soloagregada.spec.ts', 'const base = 1;\n');
  confirmar(repo);

  escribir(
    repo,
    'tests/cambio.spec.ts',
    ['const a = 1;', 'const b = 2;', 'const c = 30;', 'const d = 4;', ''].join('\n'),
  );
  escribir(
    repo,
    'tests/soloagregada.spec.ts',
    ["const base = 1;", "test('otra', () => {", '  expect(9).toBe(9);', '});', ''].join('\n'),
  );

  const esperadas = [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/cambio.spec.ts',
      linea: 3,
      detalle: 'HEAD 3: antes: const c = 3; | ahora: const c = 30;',
    },
  ];

  guardarVariables(t, ['GIT_DIFF_OPTS']);
  process.env.GIT_DIFF_OPTS = '-u3';
  assert.deepEqual(detectar(repo), esperadas);
  assert.equal(process.env.GIT_DIFF_OPTS, '-u3');

  process.env.GIT_DIFF_OPTS = '--unified=5';
  assert.deepEqual(detectar(repo), esperadas);
  assert.equal(process.env.GIT_DIFF_OPTS, '--unified=5');
});

test('V2-C3: indentHeuristic false y true dan HEAD 1-3 con linea 1 en los dos casos', (t) => {
  const repo = crearRepo(t);
  escribir(
    repo,
    'tests/sangria.spec.ts',
    ['beforeEach(() => {', '  a();', '});', 'beforeEach(() => {', '  b();', '});', ''].join('\n'),
  );
  confirmar(repo);
  escribir(repo, 'tests/sangria.spec.ts', ['beforeEach(() => {', '  b();', '});', ''].join('\n'));

  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-r2-config-'));
  t.after(() => {
    fs.rmSync(raiz, { recursive: true, force: true });
  });
  const configGlobal = path.join(raiz, 'gitconfig');
  guardarVariables(t, ['GIT_CONFIG_GLOBAL']);
  process.env.GIT_CONFIG_GLOBAL = configGlobal;

  const esperadas = [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/sangria.spec.ts',
      linea: 1,
      detalle: 'HEAD 1-3: antes: beforeEach(() => { / a(); / }); | ahora: (nada en ese lugar)',
    },
  ];

  fs.writeFileSync(configGlobal, '[diff]\n\tindentHeuristic = false\n');
  assert.deepEqual(detectar(repo), esperadas);

  fs.writeFileSync(configGlobal, '[diff]\n\tindentHeuristic = true\n');
  assert.deepEqual(detectar(repo), esperadas);
});

test('V2-C4: linea agregada con \\r, \\u2028 o \\u2029 y falso encabezado no da senal y se leen todos los grupos', (t) => {
  const repo = crearRepo(t);
  escribir(repo, 'tests/falsos.spec.ts', 'const base = 1;\n');
  escribir(
    repo,
    'tests/varios.spec.ts',
    ['const a = 1;', 'const b = 2;', 'const c = 3;', 'const d = 4;', 'const e = 5;', ''].join('\n'),
  );
  confirmar(repo);

  escribir(
    repo,
    'tests/falsos.spec.ts',
    ['const base = 1;', '// x\r@@ -1,1 +1,1 @@', '// x\u2028@@ -1,1 +1,1 @@', '// x\u2029@@ -1,1 +1,1 @@', ''].join('\n'),
  );
  escribir(
    repo,
    'tests/varios.spec.ts',
    ['const a = 10;', 'const b = 2;', 'const c = 3;', 'const d = 4;', 'const e = 50;', ''].join('\n'),
  );

  assert.deepEqual(detectar(repo), [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/varios.spec.ts',
      linea: 1,
      detalle: 'HEAD 1: antes: const a = 1; | ahora: const a = 10;',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/varios.spec.ts',
      linea: 5,
      detalle: 'HEAD 5: antes: const e = 5; | ahora: const e = 50;',
    },
  ]);
});

test('V2-C5: rmSync con EBUSY no pierde las senales y el error de git conserva su mensaje', (t) => {
  const repo = crearRepo(t);
  escribir(repo, 'tests/limpieza.spec.ts', 'const a = 1;\n');
  confirmar(repo);
  escribir(repo, 'tests/limpieza.spec.ts', 'const a = 2;\n');

  const borrarOriginal = fs.rmSync;
  const carpetasFallidas = [];
  t.mock.method(fs, 'rmSync', function (ruta, ...args) {
    if (typeof ruta === 'string' && path.basename(ruta).startsWith('senales-diff-')) {
      carpetasFallidas.push(ruta);
      const err = new Error('EBUSY: resource busy or locked');
      err.code = 'EBUSY';
      throw err;
    }
    return borrarOriginal.call(fs, ruta, ...args);
  });
  t.after(() => {
    for (const carpeta of carpetasFallidas) {
      borrarOriginal(carpeta, { recursive: true, force: true });
    }
  });

  assert.deepEqual(detectar(repo), [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/limpieza.spec.ts',
      linea: 1,
      detalle: 'HEAD 1: antes: const a = 1; | ahora: const a = 2;',
    },
  ]);
  assert.ok(carpetasFallidas.length >= 1, 'el mock de rmSync no se uso');

  assert.throws(
    () =>
      compararLineasConHead(['a'], ['b'], () => ({
        error: new Error('git no arranca'),
        status: null,
        stdout: Buffer.alloc(0),
      })),
    /git no arranca/,
  );
});

test('V2-C6: sangria y cambio despues del caracter 200 llevan el sufijo; cambio visible no', (t) => {
  const repo = crearRepo(t);
  const cola = 'w'.repeat(210);
  escribir(repo, 'tests/sangria.spec.ts', 'const a = 1;\n');
  escribir(repo, 'tests/corte.spec.ts', `${cola}uno\n`);
  escribir(repo, 'tests/visible.spec.ts', 'const a = 1;\n');
  confirmar(repo);

  escribir(repo, 'tests/sangria.spec.ts', '    const a = 1;\n');
  escribir(repo, 'tests/corte.spec.ts', `${cola}dos\n`);
  escribir(repo, 'tests/visible.spec.ts', 'const a = 2;\n');

  const recorte = `${'w'.repeat(200)}...`;
  assert.deepEqual(detectar(repo), [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/corte.spec.ts',
      linea: 1,
      detalle: `HEAD 1: antes: ${recorte} | ahora: ${recorte} (el recorte no muestra la diferencia)`,
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/sangria.spec.ts',
      linea: 1,
      detalle: 'HEAD 1: antes: const a = 1; | ahora: const a = 1; (el recorte no muestra la diferencia)',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/visible.spec.ts',
      linea: 1,
      detalle: 'HEAD 1: antes: const a = 1; | ahora: const a = 2;',
    },
  ]);
});
