// Pruebas del verificador para la senal pruebaCambiada (bloque issue-45-senal).
// Complementan las del implementador con casos limite propios.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';

import { compararLineasConHead, detectarSenales, formatearSenalesMd } from '../lib/senales.mjs';

const FIT = "fit('foco', () => {});";

function gitEn(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function crearRepo(t, carpeta = 'repo') {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-senales-'));
  t.after(() => {
    fs.rmSync(raiz, { recursive: true, force: true });
  });
  const repo = path.join(raiz, carpeta);
  fs.mkdirSync(repo, { recursive: true });
  gitEn(repo, ['init']);
  gitEn(repo, ['config', 'user.name', 'Verificador']);
  gitEn(repo, ['config', 'user.email', 'verificador@example.com']);
  gitEn(repo, ['config', 'core.autocrlf', 'false']);
  return { raiz, repo };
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

function detectar(repo, opciones = {}) {
  return detectarSenales({
    repo,
    rutaExcluidaBloque: opciones.bloque ?? null,
    ignorar: opciones.ignorar ?? [],
  });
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

test('V-C1: cambiar la primera, una del medio y la ultima da una senal por linea', (t) => {
  const { repo } = crearRepo(t);
  escribir(
    repo,
    'tests/bordes.spec.ts',
    ['const a = 1;', 'const b = 2;', 'const c = 3;', 'const d = 4;', 'const e = 5;', 'const f = 6;', 'const g = 7;', ''].join('\n'),
  );
  confirmar(repo);

  escribir(
    repo,
    'tests/bordes.spec.ts',
    ['const a = 11;', 'const b = 2;', 'const c = 3;', 'const d = 44;', 'const e = 5;', 'const f = 6;', 'const g = 77;', ''].join('\n'),
  );

  assert.deepEqual(detectar(repo), [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/bordes.spec.ts',
      linea: 1,
      detalle: 'HEAD 1: antes: const a = 1; | ahora: const a = 11;',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/bordes.spec.ts',
      linea: 4,
      detalle: 'HEAD 4: antes: const d = 4; | ahora: const d = 44;',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/bordes.spec.ts',
      linea: 7,
      detalle: 'HEAD 7: antes: const g = 7; | ahora: const g = 77;',
    },
  ]);
});

test('V-C2: pruebas nuevas con lineas repetidas al principio, medio y final no dan senal', (t) => {
  const { repo } = crearRepo(t);
  escribir(
    repo,
    'tests/repeticion.spec.ts',
    ["test('vieja1', () => {", '  expect(1).toBe(1);', '});', "test('vieja2', () => {", '  expect(2).toBe(2);', '});', ''].join('\n'),
  );
  confirmar(repo);

  escribir(
    repo,
    'tests/repeticion.spec.ts',
    [
      '});',
      "test('nueva1', () => {",
      '  expect(1).toBe(1);',
      '});',
      "test('vieja1', () => {",
      '  expect(1).toBe(1);',
      '});',
      '});',
      "test('nueva2', () => {",
      '  expect(2).toBe(2);',
      '});',
      "test('vieja2', () => {",
      '  expect(2).toBe(2);',
      '});',
      '});',
      "test('nueva3', () => {",
      '  expect(3).toBe(3);',
      '});',
      '',
    ].join('\n'),
  );

  assert.deepEqual(detectar(repo), []);
});

test('V-C3: borrar un rango del medio y las primeras lineas da rango y linea 1', (t) => {
  const { repo } = crearRepo(t);
  escribir(
    repo,
    'tests/inicio2.spec.ts',
    ['const x = 1;', 'const y = 2;', 'const z = 3;', "test('t', () => {", '  expect(x).toBe(1);', '});', ''].join('\n'),
  );
  escribir(
    repo,
    'tests/medio2.spec.ts',
    ['const a = 1;', "test('t', () => {", '  const c = 3;', '  const d = 4;', '  const e = 5;', '  expect(c).toBe(3);', '});', ''].join('\n'),
  );
  confirmar(repo);

  escribir(repo, 'tests/inicio2.spec.ts', ["test('t', () => {", '  expect(x).toBe(1);', '});', ''].join('\n'));
  escribir(
    repo,
    'tests/medio2.spec.ts',
    ['const a = 1;', "test('t', () => {", '  expect(c).toBe(3);', '});', ''].join('\n'),
  );

  assert.deepEqual(detectar(repo), [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/inicio2.spec.ts',
      linea: 1,
      detalle: 'HEAD 1-3: antes: const x = 1; / const y = 2; / const z = 3; | ahora: (nada en ese lugar)',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/medio2.spec.ts',
      linea: 2,
      detalle: 'HEAD 3-5: antes: const c = 3; / const d = 4; / const e = 5; | ahora: (nada en ese lugar)',
    },
  ]);
});

test('V-C4: linea borrada de la segunda prueba vieja reaparece en una prueba nueva al final', (t) => {
  const { repo } = crearRepo(t);
  escribir(
    repo,
    'tests/vieja2.spec.ts',
    [
      "test('vieja1', () => {",
      '  expect(1).toBe(1);',
      '});',
      "test('vieja2', () => {",
      '  assert.equal(r, 0);',
      '  expect(2).toBe(2);',
      '});',
      '',
    ].join('\n'),
  );
  confirmar(repo);

  escribir(
    repo,
    'tests/vieja2.spec.ts',
    [
      "test('vieja1', () => {",
      '  expect(1).toBe(1);',
      '});',
      "test('vieja2', () => {",
      '  expect(2).toBe(2);',
      '});',
      "test('nueva', () => {",
      '  assert.equal(r, 0);',
      '});',
      '',
    ].join('\n'),
  );

  assert.deepEqual(detectar(repo), [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/vieja2.spec.ts',
      linea: 4,
      detalle: 'HEAD 5: antes: assert.equal(r, 0); | ahora: (nada en ese lugar)',
    },
  ]);
});

test('V-C5: binario y grande en HEAD, CRLF/LF y BOM en ambas direcciones no dan pruebaCambiada', (t) => {
  const { repo } = crearRepo(t);
  escribir(repo, 'src/codigo2.ts', 'export const a = 1;\n');
  escribir(repo, 'tests/borrado2.spec.ts', "test('b', () => {});\n");
  escribir(repo, 'tests/lfacrlf.spec.ts', 'const a = 1;\nconst b = 2;\n');
  escribir(repo, 'tests/crlfaflf.spec.ts', 'const a = 1;\r\nconst b = 2;\r\n');
  escribir(repo, 'tests/conbom.spec.ts', '\uFEFFconst a = 1;\n');
  escribir(repo, 'tests/sinbom.spec.ts', 'const a = 1;\n');
  const binarioHead = Buffer.concat([
    Buffer.from('const a = 1;\n', 'utf8'),
    Buffer.alloc(4000, 0),
    Buffer.from('fin\n', 'utf8'),
  ]);
  fs.writeFileSync(path.join(repo, 'tests/binarioHead.spec.ts'), binarioHead);
  fs.writeFileSync(path.join(repo, 'tests/grandeHead.spec.ts'), Buffer.alloc(2 * 1024 * 1024 + 1, 120));
  confirmar(repo);

  escribir(repo, 'tests/nueva2.spec.ts', "test('nueva', () => {});\n");
  escribir(repo, 'src/codigo2.ts', 'export const a = 2;\n');
  fs.rmSync(path.join(repo, 'tests/borrado2.spec.ts'));
  escribir(repo, 'tests/lfacrlf.spec.ts', 'const a = 1;\r\nconst b = 2;\r\n');
  escribir(repo, 'tests/crlfaflf.spec.ts', 'const a = 1;\nconst b = 2;\n');
  escribir(repo, 'tests/conbom.spec.ts', 'const a = 1;\n');
  escribir(repo, 'tests/sinbom.spec.ts', '\uFEFFconst a = 1;\n');
  escribir(repo, 'tests/binarioHead.spec.ts', 'const a = 2;\n');
  escribir(repo, 'tests/grandeHead.spec.ts', 'const a = 2;\n');

  assert.deepEqual(detectar(repo), [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/binarioHead.spec.ts',
      linea: null,
      detalle: 'no se pudo comparar con HEAD: el archivo de HEAD pasa de 2 MB o es binario',
    },
    { tipo: 'pruebaBorrada', archivo: 'tests/borrado2.spec.ts', linea: null, detalle: 'borrado' },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/grandeHead.spec.ts',
      linea: null,
      detalle: 'no se pudo comparar con HEAD: el archivo de HEAD pasa de 2 MB o es binario',
    },
  ]);
});

test('V-C6: dos cambios cercanos y una prueba agregada pegada dan lo mismo con y sin config global', (t) => {
  const { repo } = crearRepo(t);
  escribir(
    repo,
    'tests/cerca2.spec.ts',
    ['const a = 1;', 'const b = 2;', 'const c = 3;', 'const d = 4;', 'const e = 5;', 'const f = 6;', 'const g = 7;', ''].join('\n'),
  );
  escribir(repo, 'tests/pegada.spec.ts', ['const base = 1;', 'const d = 4;', 'const e = 5;', ''].join('\n'));
  confirmar(repo);

  escribir(
    repo,
    'tests/cerca2.spec.ts',
    ['const a = 1;', 'const b = 20;', 'const c = 3;', 'const d = 40;', 'const e = 5;', 'const f = 6;', 'const g = 70;', ''].join('\n'),
  );
  escribir(
    repo,
    'tests/pegada.spec.ts',
    ['const base = 1;', 'const d = 40;', "test('nueva', () => {", '  expect(9).toBe(9);', '});', 'const e = 5;', ''].join('\n'),
  );

  const esperadasCerca = [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/cerca2.spec.ts',
      linea: 2,
      detalle: 'HEAD 2: antes: const b = 2; | ahora: const b = 20;',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/cerca2.spec.ts',
      linea: 4,
      detalle: 'HEAD 4: antes: const d = 4; | ahora: const d = 40;',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/cerca2.spec.ts',
      linea: 7,
      detalle: 'HEAD 7: antes: const g = 7; | ahora: const g = 70;',
    },
  ];
  const senalPegada = {
    tipo: 'pruebaCambiada',
    archivo: 'tests/pegada.spec.ts',
    linea: 2,
    detalle: "HEAD 2: antes: const d = 4; | ahora: const d = 40; / test('nueva', () => { / expect(9).toBe(9); / });",
  };
  const sinConfig = detectar(repo);
  assert.deepEqual(sinConfig, [...esperadasCerca, senalPegada]);

  // En pegada.spec.ts hay un cambio pegado a una prueba agregada: la prueba
  // agregada no da senal propia; el cambio de la linea 2 si.
  const senalesPegada = sinConfig.filter((senal) => senal.archivo === 'tests/pegada.spec.ts');
  assert.deepEqual(senalesPegada, [senalPegada]);

  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-gitconfig-'));
  t.after(() => {
    fs.rmSync(raiz, { recursive: true, force: true });
  });
  const configGlobal = path.join(raiz, 'gitconfig');
  fs.writeFileSync(
    configGlobal,
    [
      '[diff]',
      '  interHunkContext = 10',
      '  context = 10',
      '  external = /no/existe/comando-diff',
      '[color]',
      '  ui = always',
      '  diff = always',
      '',
    ].join('\n'),
  );
  guardarVariables(t, ['GIT_CONFIG_GLOBAL']);
  process.env.GIT_CONFIG_GLOBAL = configGlobal;

  assert.deepEqual(detectar(repo), [...esperadasCerca, senalPegada]);
  assert.deepEqual(
    detectar(repo).filter((senal) => senal.archivo === 'tests/pegada.spec.ts'),
    senalesPegada,
  );
});

test('V-C7: si falla la comparacion no se lanza, la senal queda con linea null y las demas senales siguen', (t) => {
  const { repo, raiz } = crearRepo(t, 'repo2');
  escribir(repo, 'tests/falla2.spec.ts', 'const a = 1;\n');
  escribir(repo, 'package.json', '{}\n');
  confirmar(repo);
  escribir(repo, 'tests/falla2.spec.ts', `${'const a = 2;\n'}${FIT}\n`);
  escribir(repo, 'package.json', '{ "a": 1 }\n');
  escribir(repo, 'tests/otrafoca.spec.ts', `${FIT}\n`);

  const noExiste = path.join(raiz, 'no-existe', 'tmp');
  guardarVariables(t, ['TMP', 'TEMP', 'TMPDIR']);
  process.env.TMP = noExiste;
  process.env.TEMP = noExiste;
  process.env.TMPDIR = noExiste;

  let senales;
  assert.doesNotThrow(() => {
    senales = detectar(repo);
  });
  assert.equal(senales.length, 4);
  assert.deepEqual(senales[0], {
    tipo: 'configuracion',
    archivo: 'package.json',
    linea: null,
    detalle: 'modificado',
  });
  assert.equal(senales[1].tipo, 'pruebaCambiada');
  assert.equal(senales[1].archivo, 'tests/falla2.spec.ts');
  assert.equal(senales[1].linea, null);
  assert.ok(senales[1].detalle.startsWith('no se pudo comparar con HEAD: '));
  assert.ok(senales[1].detalle.length > 'no se pudo comparar con HEAD: '.length);
  assert.deepEqual(senales[2], { tipo: 'foco', archivo: 'tests/falla2.spec.ts', linea: 2, detalle: FIT });
  assert.deepEqual(senales[3], { tipo: 'foco', archivo: 'tests/otrafoca.spec.ts', linea: 1, detalle: FIT });
});

test('V-C7: el mensaje del error es el de git que no arranca, sin codigo o con codigo mayor que 1', (t) => {
  assert.throws(
    () =>
      compararLineasConHead(['a'], ['b'], () => ({
        error: new Error('git no arranca'),
        status: null,
        stdout: Buffer.alloc(0),
      })),
    /git no arranca/,
  );
  assert.throws(
    () => compararLineasConHead(['a'], ['b'], () => ({ status: null, stdout: Buffer.alloc(0) })),
    /codigo null/,
  );
  assert.throws(
    () => compararLineasConHead(['a'], ['b'], () => ({ status: 7, stdout: Buffer.alloc(0) })),
    /codigo 7/,
  );
});

test('V-C8: no queda carpeta temporal ni cuando git falla dentro de la comparacion', (t) => {
  const { repo } = crearRepo(t, 'repo3');
  escribir(repo, 'tests/tmp2.spec.ts', 'const a = 1;\n');
  confirmar(repo);
  escribir(repo, 'tests/tmp2.spec.ts', 'const a = 2;\n');

  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-tmpdir-'));
  t.after(() => {
    fs.rmSync(raiz, { recursive: true, force: true });
  });
  guardarVariables(t, ['TMP', 'TEMP', 'TMPDIR']);
  process.env.TMP = raiz;
  process.env.TEMP = raiz;
  process.env.TMPDIR = raiz;

  assert.deepEqual(detectar(repo), [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/tmp2.spec.ts',
      linea: 1,
      detalle: 'HEAD 1: antes: const a = 1; | ahora: const a = 2;',
    },
  ]);
  assert.deepEqual(fs.readdirSync(raiz).filter((nombre) => nombre.startsWith('senales-diff-')), []);

  assert.throws(
    () =>
      compararLineasConHead(['a'], ['b'], () => ({
        error: new Error('git no arranca'),
        status: null,
        stdout: Buffer.alloc(0),
      })),
    /git no arranca/,
  );
  assert.deepEqual(fs.readdirSync(raiz).filter((nombre) => nombre.startsWith('senales-diff-')), []);
});

test('V-C9: exacto 200 completo, 201 recortado, y union con / sin espacios de extremos', (t) => {
  const { repo } = crearRepo(t, 'repo4');
  escribir(repo, 'tests/exacto2.spec.ts', `${'x'.repeat(200)}\n`);
  escribir(repo, 'tests/larga2.spec.ts', `${'a'.repeat(201)}\n`);
  escribir(
    repo,
    'tests/espacios2.spec.ts',
    ['   const a = 1;   ', '\tconst b = 2;\t', ''].join('\n'),
  );
  confirmar(repo);

  escribir(repo, 'tests/exacto2.spec.ts', `${'y'.repeat(200)}\n`);
  escribir(repo, 'tests/larga2.spec.ts', `${'b'.repeat(201)}\n`);
  escribir(
    repo,
    'tests/espacios2.spec.ts',
    ['   const a = 3;   ', '\tconst b = 4;\t', ''].join('\n'),
  );

  assert.deepEqual(detectar(repo), [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/espacios2.spec.ts',
      linea: 1,
      detalle: 'HEAD 1-2: antes: const a = 1; / const b = 2; | ahora: const a = 3; / const b = 4;',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/exacto2.spec.ts',
      linea: 1,
      detalle: `HEAD 1: antes: ${'x'.repeat(200)} | ahora: ${'y'.repeat(200)}`,
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/larga2.spec.ts',
      linea: 1,
      detalle: `HEAD 1: antes: ${'a'.repeat(200)}... | ahora: ${'b'.repeat(200)}...`,
    },
  ]);
});

test('V-C10: sin pruebaCambiada no va el parrafo; vacio nombra las lineas cambiadas', () => {
  const intro =
    'El script comparó los cambios del bloque con `HEAD` y encontró esto. Por cada señal: si la instrucción o un criterio la pide, dilo en la evidencia del criterio que corresponda; si no, es un hallazgo bloqueante. Una prueba enfocada (`foco`) siempre es bloqueante: apaga el resto de la suite sin cambiar el código de salida.';

  const conBorrada = formatearSenalesMd([
    { tipo: 'pruebaBorrada', archivo: 'tests/x.spec.ts', linea: null, detalle: 'borrado' },
  ]);
  assert.ok(!conBorrada.includes('Una `pruebaCambiada` son líneas'));
  assert.equal(
    conBorrada,
    [
      '## Señales del script',
      '',
      intro,
      '',
      '- `pruebaBorrada` en `tests/x.spec.ts`: borrado',
      '',
    ].join('\n'),
  );

  const conCambiada = formatearSenalesMd([
    { tipo: 'pruebaBorrada', archivo: 'tests/x.spec.ts', linea: null, detalle: 'borrado' },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/y.spec.ts',
      linea: 5,
      detalle: 'HEAD 5: antes: a | ahora: b',
    },
  ]);
  assert.ok(conCambiada.includes('Una `pruebaCambiada` son líneas cambiadas o borradas de una prueba que ya existía.'));
  const lineas = conCambiada.split('\n');
  const indiceParrafo = lineas.findIndex((linea) => linea.startsWith('Una `pruebaCambiada`'));
  assert.equal(lineas[indiceParrafo - 1], '');
  assert.equal(lineas[indiceParrafo + 2].startsWith('- `pruebaBorrada`'), true);

  const vacio = formatearSenalesMd([]);
  assert.ok(
    vacio.includes(
      'no encontró pruebas borradas, desactivadas, enfocadas o con menos aserciones, ni líneas cambiadas o borradas en pruebas que ya existían, ni silenciadores del lint o de los tipos, ni cambios de configuración.',
    ),
  );
});

test('V-limite: archivo de prueba vacio en HEAD, vaciado en disco, y linea con falso encabezado de hunk', (t) => {
  const { repo } = crearRepo(t, 'repo5');
  escribir(repo, 'tests/vaciohead2.spec.ts', '');
  escribir(repo, 'tests/vaciado2.spec.ts', 'const a = 1;\nconst b = 2;\n');
  escribir(repo, 'tests/falsahunk2.spec.ts', ['const a = 1;', '  // @@ -9,9 +9,9 @@ marca', 'const b = 2;', ''].join('\n'));
  confirmar(repo);

  escribir(repo, 'tests/vaciohead2.spec.ts', "test('nueva', () => {});\n");
  escribir(repo, 'tests/vaciado2.spec.ts', '');
  escribir(repo, 'tests/falsahunk2.spec.ts', 'const a = 1;\nconst b = 2;\n');

  assert.deepEqual(detectar(repo), [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/falsahunk2.spec.ts',
      linea: 1,
      detalle: 'HEAD 2: antes: // @@ -9,9 +9,9 @@ marca | ahora: (nada en ese lugar)',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/vaciado2.spec.ts',
      linea: 1,
      detalle: 'HEAD 1-2: antes: const a = 1; / const b = 2; | ahora: (nada en ese lugar)',
    },
  ]);
});
