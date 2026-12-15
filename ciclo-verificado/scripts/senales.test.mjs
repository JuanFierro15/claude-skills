import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';

import { compararLineasConHead, detectarSenales, formatearSenalesMd } from './lib/senales.mjs';

function gitEn(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function crearRepo(t) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'senales-test-'));
  t.after(() => {
    fs.rmSync(raiz, { recursive: true, force: true });
  });
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  gitEn(repo, ['init']);
  gitEn(repo, ['config', 'user.name', 'Pruebas']);
  gitEn(repo, ['config', 'user.email', 'pruebas@example.com']);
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

// Tokens partidos para que este archivo nunca empiece una linea con fit(, etc.
const FIT = "fit('foco', () => {});";

test('C1: cambiar lineas de una prueba vieja da una senal por grupo con linea de hoy', (t) => {
  const repo = crearRepo(t);
  escribir(
    repo,
    'tests/cambio.spec.ts',
    [
      'const a = 1;',
      'expect(1).toBe(1);',
      'expect(2).toBe(2);',
      'expect(3).toBe(3);',
      'expect(4).toBe(4);',
      'expect(5).toBe(5);',
      '// fin',
      '',
    ].join('\n'),
  );
  confirmar(repo);

  escribir(
    repo,
    'tests/cambio.spec.ts',
    [
      'const a = 2;',
      'expect(1).toBe(1);',
      'expect(2).toBe(20);',
      'expect(3).toBe(3);',
      'expect(4).toBe(40);',
      'expect(5).toBe(5);',
      '// final',
      '',
    ].join('\n'),
  );

  assert.deepEqual(detectar(repo), [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/cambio.spec.ts',
      linea: 1,
      detalle: 'HEAD 1: antes: const a = 1; | ahora: const a = 2;',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/cambio.spec.ts',
      linea: 3,
      detalle: 'HEAD 3: antes: expect(2).toBe(2); | ahora: expect(2).toBe(20);',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/cambio.spec.ts',
      linea: 5,
      detalle: 'HEAD 5: antes: expect(4).toBe(4); | ahora: expect(4).toBe(40);',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/cambio.spec.ts',
      linea: 7,
      detalle: 'HEAD 7: antes: // fin | ahora: // final',
    },
  ]);
});

test('C2: agregar pruebas nuevas en un archivo viejo no da pruebaCambiada', (t) => {
  const repo = crearRepo(t);
  escribir(
    repo,
    'tests/agregar.spec.ts',
    [
      "test('vieja1', () => {",
      '  expect(1).toBe(1);',
      '});',
      "test('vieja2', () => {",
      '  expect(2).toBe(2);',
      '});',
      '',
    ].join('\n'),
  );
  confirmar(repo);

  escribir(
    repo,
    'tests/agregar.spec.ts',
    [
      "test('nueva-principio', () => {",
      '  expect(9).toBe(9);',
      '});',
      "test('vieja1', () => {",
      '  expect(1).toBe(1);',
      '});',
      "test('nueva-medio', () => {",
      '  expect(8).toBe(8);',
      '});',
      "test('vieja2', () => {",
      '  expect(2).toBe(2);',
      '});',
      "test('nueva-final', () => {",
      '  expect(7).toBe(7);',
      '});',
      '',
    ].join('\n'),
  );

  assert.deepEqual(detectar(repo), []);
});

test('C3: borrar lineas da el rango de HEAD y linea 1 si se borran las primeras', (t) => {
  const repo = crearRepo(t);
  escribir(
    repo,
    'tests/inicio.spec.ts',
    ['const x = 1;', 'const y = 2;', "test('t', () => {", '  expect(x).toBe(1);', '});', ''].join('\n'),
  );
  escribir(
    repo,
    'tests/rango.spec.ts',
    [
      'const a = 1;',
      'const b = 2;',
      "test('t', () => {",
      '  const c = 3;',
      '  const d = 4;',
      '  expect(c).toBe(3);',
      '});',
      '',
    ].join('\n'),
  );
  confirmar(repo);

  escribir(
    repo,
    'tests/inicio.spec.ts',
    ["test('t', () => {", '  expect(x).toBe(1);', '});', ''].join('\n'),
  );
  escribir(
    repo,
    'tests/rango.spec.ts',
    ['const a = 1;', 'const b = 2;', "test('t', () => {", '  expect(c).toBe(3);', '});', ''].join('\n'),
  );

  assert.deepEqual(detectar(repo), [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/inicio.spec.ts',
      linea: 1,
      detalle: 'HEAD 1-2: antes: const x = 1; / const y = 2; | ahora: (nada en ese lugar)',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/rango.spec.ts',
      linea: 3,
      detalle: 'HEAD 4-5: antes: const c = 3; / const d = 4; | ahora: (nada en ese lugar)',
    },
  ]);
});

test('C4: una linea borrada se marca aunque reaparezca en una prueba nueva', (t) => {
  const repo = crearRepo(t);
  escribir(
    repo,
    'tests/vieja.spec.ts',
    ["test('vieja', () => {", '  assert.equal(r, 0);', '  expect(r).toBe(0);', '});', ''].join('\n'),
  );
  confirmar(repo);

  escribir(
    repo,
    'tests/vieja.spec.ts',
    [
      "test('vieja', () => {",
      '  expect(r).toBe(0);',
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
      archivo: 'tests/vieja.spec.ts',
      linea: 1,
      detalle: 'HEAD 2: antes: assert.equal(r, 0); | ahora: (nada en ese lugar)',
    },
  ]);
});

test('C5: archivo nuevo, no prueba, borrado, binario, grande o solo fin de linea/BOM no dan pruebaCambiada', (t) => {
  const repo = crearRepo(t);
  escribir(repo, 'src/codigo.ts', 'export const a = 1;\n');
  escribir(repo, 'tests/borrado.spec.ts', "test('b', () => {});\n");
  escribir(repo, 'tests/crlf.spec.ts', 'const a = 1;\nconst b = 2;\n');
  escribir(repo, 'tests/bom.spec.ts', 'const a = 1;\n');
  escribir(repo, 'tests/final.spec.ts', 'const a = 1;\n');
  fs.mkdirSync(path.join(repo, 'tests'), { recursive: true });
  fs.writeFileSync(
    path.join(repo, 'tests/binario.spec.ts'),
    Buffer.concat([Buffer.from('const a = 1;\n', 'utf8'), Buffer.from([0]), Buffer.from('x\n', 'utf8')]),
  );
  fs.writeFileSync(path.join(repo, 'tests/grande.spec.ts'), `const a = 1;\n${'z'.repeat(2 * 1024 * 1024)}`);
  confirmar(repo);

  escribir(repo, 'tests/nueva.spec.ts', "test('nueva', () => {});\n");
  escribir(repo, 'src/codigo.ts', 'export const a = 2;\n');
  fs.rmSync(path.join(repo, 'tests/borrado.spec.ts'));
  escribir(repo, 'tests/crlf.spec.ts', 'const a = 1;\r\nconst b = 2;\r\n');
  escribir(repo, 'tests/bom.spec.ts', '\uFEFFconst a = 1;\n');
  escribir(repo, 'tests/final.spec.ts', 'const a = 1;');
  escribir(repo, 'tests/binario.spec.ts', 'const a = 2;\n');
  escribir(repo, 'tests/grande.spec.ts', 'const a = 2;\n');

  assert.deepEqual(detectar(repo), [
    { tipo: 'pruebaBorrada', archivo: 'tests/borrado.spec.ts', linea: null, detalle: 'borrado' },
  ]);
});

test('C6: la configuracion global de git no cambia el resultado', (t) => {
  const repo = crearRepo(t);
  escribir(
    repo,
    'tests/cerca.spec.ts',
    [
      'const a = 1;',
      'const b = 2;',
      'const c = 3;',
      'const d = 4;',
      'const e = 5;',
      'const f = 6;',
      'const g = 7;',
      '',
    ].join('\n'),
  );
  escribir(repo, 'tests/otro.spec.ts', 'const base = 1;\n');
  confirmar(repo);

  escribir(
    repo,
    'tests/cerca.spec.ts',
    [
      'const a = 1;',
      'const b = 20;',
      'const c = 3;',
      'const d = 40;',
      'const e = 5;',
      'const f = 6;',
      'const g = 7;',
      '',
    ].join('\n'),
  );
  escribir(
    repo,
    'tests/otro.spec.ts',
    ["const base = 1;", "test('nueva', () => {", '  expect(1).toBe(1);', '});', ''].join('\n'),
  );

  const esperadas = [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/cerca.spec.ts',
      linea: 2,
      detalle: 'HEAD 2: antes: const b = 2; | ahora: const b = 20;',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/cerca.spec.ts',
      linea: 4,
      detalle: 'HEAD 4: antes: const d = 4; | ahora: const d = 40;',
    },
  ];
  assert.deepEqual(detectar(repo), esperadas);

  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'senales-gitconfig-'));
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

  assert.deepEqual(detectar(repo), esperadas);
});

test('C7: si la comparacion falla queda una senal con linea null y las demas siguen', (t) => {
  const repo = crearRepo(t);
  escribir(repo, 'tests/falla.spec.ts', 'const a = 1;\n');
  confirmar(repo);
  escribir(repo, 'tests/falla.spec.ts', 'const a = 2;\n');
  escribir(repo, 'tests/foco.spec.ts', `${FIT}\n`);

  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'senales-sin-tmp-'));
  t.after(() => {
    fs.rmSync(raiz, { recursive: true, force: true });
  });
  const noExiste = path.join(raiz, 'no-existe', 'tmp');
  guardarVariables(t, ['TMP', 'TEMP', 'TMPDIR']);
  process.env.TMP = noExiste;
  process.env.TEMP = noExiste;
  process.env.TMPDIR = noExiste;

  let senales;
  assert.doesNotThrow(() => {
    senales = detectar(repo);
  });
  assert.equal(senales.length, 2);
  assert.deepEqual(senales[1], { tipo: 'foco', archivo: 'tests/foco.spec.ts', linea: 1, detalle: FIT });
  assert.equal(senales[0].tipo, 'pruebaCambiada');
  assert.equal(senales[0].archivo, 'tests/falla.spec.ts');
  assert.equal(senales[0].linea, null);
  assert.ok(senales[0].detalle.startsWith('no se pudo comparar con HEAD: '));
  assert.ok(senales[0].detalle.length > 'no se pudo comparar con HEAD: '.length);
});

test('C7: compararLineasConHead lanza el error si git no arranca, no da codigo o sale con codigo mayor que 1', (t) => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'senales-helper-'));
  t.after(() => {
    fs.rmSync(raiz, { recursive: true, force: true });
  });
  guardarVariables(t, ['TMP', 'TEMP', 'TMPDIR']);
  process.env.TMP = raiz;
  process.env.TEMP = raiz;
  process.env.TMPDIR = raiz;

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
    () => compararLineasConHead(['a'], ['b'], () => ({ status: 2, stdout: Buffer.alloc(0) })),
    /codigo 2/,
  );

  assert.deepEqual(compararLineasConHead(['a'], ['a'], () => ({ status: 0, stdout: Buffer.alloc(0) })), []);
  const salida = ['@@ -2 +3 @@', '@@ -5,2 +6,0 @@', '@@ -8,0 +9 @@', ''].join('\n');
  assert.deepEqual(
    compararLineasConHead(
      ['l1', 'l2', 'l3', 'l4', 'viejo5', 'viejo6', 'l7', 'l8'],
      ['l1', 'l2', 'nuevo3', 'l4', 'l5', 'l6', 'l7', 'l8', 'nuevo9'],
      () => ({ status: 1, stdout: Buffer.from(salida, 'utf8') }),
    ),
    [
      { a: 2, b: 1, c: 3, d: 1, viejo: 'l2', nuevo: 'nuevo3' },
      { a: 5, b: 2, c: 6, d: 0, viejo: 'viejo5 / viejo6', nuevo: '(nada en ese lugar)' },
      { a: 8, b: 0, c: 9, d: 1, viejo: '', nuevo: 'nuevo9' },
    ],
  );
  assert.deepEqual(fs.readdirSync(raiz).filter((nombre) => nombre.startsWith('senales-diff-')), []);
});

test('C8: no queda ninguna carpeta temporal senales-diff- despues de comparar', (t) => {
  const repo = crearRepo(t);
  escribir(repo, 'tests/tmp.spec.ts', 'const a = 1;\n');
  confirmar(repo);
  escribir(repo, 'tests/tmp.spec.ts', 'const a = 2;\n');

  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'senales-tmpdir-'));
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
      archivo: 'tests/tmp.spec.ts',
      linea: 1,
      detalle: 'HEAD 1: antes: const a = 1; | ahora: const a = 2;',
    },
  ]);
  assert.deepEqual(fs.readdirSync(raiz).filter((nombre) => nombre.startsWith('senales-diff-')), []);

  assert.throws(
    () => compararLineasConHead(['a'], ['b'], () => ({ status: 2, stdout: Buffer.alloc(0) })),
    /codigo 2/,
  );
  assert.deepEqual(fs.readdirSync(raiz).filter((nombre) => nombre.startsWith('senales-diff-')), []);
});

test('C9: los textos se recortan por separado a 200 caracteres y se unen con / sin espacios', (t) => {
  const repo = crearRepo(t);
  const docientos = 'a'.repeat(200);
  const larga = `${docientos}b`;
  escribir(repo, 'tests/exacto.spec.ts', `${'x'.repeat(200)}\n`);
  escribir(repo, 'tests/limite.spec.ts', `${docientos}\n`);
  escribir(
    repo,
    'tests/varias.spec.ts',
    ['  const a = 1;  ', '  const b = 2;  ', ''].join('\n'),
  );
  confirmar(repo);

  escribir(repo, 'tests/exacto.spec.ts', `${'y'.repeat(200)}\n`);
  escribir(repo, 'tests/limite.spec.ts', `${larga}\n`);
  escribir(
    repo,
    'tests/varias.spec.ts',
    ['  const a = 3;  ', '  const b = 4;  ', ''].join('\n'),
  );

  assert.deepEqual(detectar(repo), [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/exacto.spec.ts',
      linea: 1,
      detalle: `HEAD 1: antes: ${'x'.repeat(200)} | ahora: ${'y'.repeat(200)}`,
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/limite.spec.ts',
      linea: 1,
      detalle: `HEAD 1: antes: ${docientos} | ahora: ${docientos}...`,
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/varias.spec.ts',
      linea: 1,
      detalle: 'HEAD 1-2: antes: const a = 1; / const b = 2; | ahora: const a = 3; / const b = 4;',
    },
  ]);
});

test('archivo de prueba vacio en HEAD que hoy tiene una prueba no da pruebaCambiada', (t) => {
  const repo = crearRepo(t);
  escribir(repo, 'tests/vacio-head.spec.ts', '');
  confirmar(repo);

  escribir(repo, 'tests/vacio-head.spec.ts', "test('nueva', () => {\n  expect(1).toBe(1);\n});\n");

  assert.deepEqual(detectar(repo), []);
});

test('archivo de prueba con dos lineas en HEAD que hoy esta vacio da una senal', (t) => {
  const repo = crearRepo(t);
  escribir(repo, 'tests/vaciado.spec.ts', 'const a = 1;\nconst b = 2;\n');
  confirmar(repo);

  escribir(repo, 'tests/vaciado.spec.ts', '');

  assert.deepEqual(detectar(repo), [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/vaciado.spec.ts',
      linea: 1,
      detalle: 'HEAD 1-2: antes: const a = 1; / const b = 2; | ahora: (nada en ese lugar)',
    },
  ]);
});

test('una linea borrada con forma de encabezado de diff da una sola senal', (t) => {
  const repo = crearRepo(t);
  escribir(
    repo,
    'tests/encabezado.spec.ts',
    ['// @@ -9,9 +9,9 @@ marca', "test('vieja', () => {", '  expect(1).toBe(1);', '});', ''].join('\n'),
  );
  confirmar(repo);

  escribir(repo, 'tests/encabezado.spec.ts', ["test('vieja', () => {", '  expect(1).toBe(1);', '});', ''].join('\n'));

  assert.deepEqual(detectar(repo), [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/encabezado.spec.ts',
      linea: 1,
      detalle: 'HEAD 1: antes: // @@ -9,9 +9,9 @@ marca | ahora: (nada en ese lugar)',
    },
  ]);
});

test('C10: formatearSenalesMd agrega el parrafo solo con pruebaCambiada y cambia el texto vacio', () => {
  const intro =
    'El script comparó los cambios del bloque con `HEAD` y encontró esto. Por cada señal: si la instrucción o un criterio la pide, dilo en la evidencia del criterio que corresponda; si no, es un hallazgo bloqueante. Una prueba enfocada (`foco`) siempre es bloqueante: apaga el resto de la suite sin cambiar el código de salida.';
  const parrafo =
    'Una `pruebaCambiada` son líneas cambiadas o borradas de una prueba que ya existía. Compárala con la lista de pruebas ajustables de la instrucción: se acepta solo el cambio exacto que pide para esa prueba, ampliar un `import`, o ajustar un helper o un `beforeEach` compartido sin cambiar la entrada ni lo que comprueban las demás pruebas viejas. El detalle va recortado: lee el grupo completo en `git diff HEAD`.';

  const sinCambiada = formatearSenalesMd([
    { tipo: 'foco', archivo: 'tests/a.spec.ts', linea: 12, detalle: FIT },
    { tipo: 'configuracion', archivo: 'tsconfig.json', linea: null, detalle: 'modificado' },
  ]);
  assert.equal(
    sinCambiada,
    [
      '## Señales del script',
      '',
      intro,
      '',
      `- \`foco\` en \`tests/a.spec.ts:12\`: ${FIT}`,
      '- `configuracion` en `tsconfig.json`: modificado',
      '',
    ].join('\n'),
  );

  const conCambiada = formatearSenalesMd([
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/a.spec.ts',
      linea: 3,
      detalle: 'HEAD 3: antes: const a = 1; | ahora: const a = 2;',
    },
    { tipo: 'foco', archivo: 'tests/b.spec.ts', linea: 2, detalle: FIT },
  ]);
  assert.equal(
    conCambiada,
    [
      '## Señales del script',
      '',
      intro,
      '',
      parrafo,
      '',
      '- `pruebaCambiada` en `tests/a.spec.ts:3`: HEAD 3: antes: const a = 1; | ahora: const a = 2;',
      `- \`foco\` en \`tests/b.spec.ts:2\`: ${FIT}`,
      '',
    ].join('\n'),
  );

  assert.equal(
    formatearSenalesMd([]),
    [
      '## Señales del script',
      '',
      'El script comparó los cambios del bloque con `HEAD` y no encontró pruebas borradas, desactivadas, enfocadas o con menos aserciones, ni líneas cambiadas o borradas en pruebas que ya existían, ni silenciadores del lint o de los tipos, ni cambios de configuración.',
      '',
    ].join('\n'),
  );
});
