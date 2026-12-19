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

test('C5: archivo nuevo, no prueba, borrado o solo fin de linea/BOM no dan pruebaCambiada', (t) => {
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
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/binario.spec.ts',
      linea: null,
      detalle: 'no se pudo comparar con HEAD: el archivo de HEAD pasa de 2 MB o es binario',
    },
    { tipo: 'pruebaBorrada', archivo: 'tests/borrado.spec.ts', linea: null, detalle: 'borrado' },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/grande.spec.ts',
      linea: null,
      detalle: 'no se pudo comparar con HEAD: el archivo de HEAD pasa de 2 MB o es binario',
    },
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

test('C1-correccion: una prueba vieja que no se puede leer o comparar avisa con linea null y las demas senales siguen', (t) => {
  const repo = crearRepo(t);
  const dosMb = 2 * 1024 * 1024;
  const colaJusto = 'z'.repeat(dosMb - Buffer.byteLength('const a = 1;\n'));

  escribir(repo, 'tests/ambos-binario.spec.ts', 'expect(1).toBe(1);\n');
  escribir(repo, 'tests/hoy-binario.spec.ts', 'expect(1).toBe(1);\n');
  escribir(repo, 'tests/hoy-grande.spec.ts', 'expect(1).toBe(1);\n');
  escribir(repo, 'tests/hoy-binario-foco.spec.ts', 'expect(1).toBe(1);\n');
  escribir(repo, 'tests/head-binario.spec.ts', 'expect(1).toBe(1);\n');
  escribir(repo, 'tests/head-grande.spec.ts', 'expect(1).toBe(1);\n');
  escribir(repo, 'tests/head-binario-foco.spec.ts', 'expect(1).toBe(1);\n');
  escribir(repo, 'tests/justo.spec.ts', `const a = 1;\n${colaJusto}`);
  escribir(repo, 'tests/lectura.spec.ts', 'expect(1).toBe(1);\n');
  escribir(repo, 'src/hoy-binario.ts', 'export const a = 1;\n');
  escribir(repo, 'src/hoy-grande.ts', 'export const a = 1;\n');
  escribir(repo, 'src/head-binario.ts', 'export const a = 1;\n');
  escribir(repo, 'src/head-grande.ts', 'export const a = 1;\n');
  escribir(repo, 'src/lectura.ts', 'export const a = 1;\n');

  fs.writeFileSync(path.join(repo, 'tests/ambos-binario.spec.ts'), Buffer.from('expect(1).toBe(1);\n\u0000x\n'));
  fs.writeFileSync(path.join(repo, 'tests/head-binario.spec.ts'), Buffer.from('expect(1).toBe(1);\n\u0000x\n'));
  fs.writeFileSync(path.join(repo, 'tests/head-grande.spec.ts'), Buffer.alloc(dosMb + 1, 120));
  fs.writeFileSync(path.join(repo, 'tests/head-binario-foco.spec.ts'), Buffer.from('viejo\n\u0000\n'));
  fs.writeFileSync(path.join(repo, 'src/head-binario.ts'), Buffer.from('export const a = 1;\n\u0000x\n'));
  fs.writeFileSync(path.join(repo, 'src/head-grande.ts'), Buffer.alloc(dosMb + 1, 120));
  confirmar(repo);

  fs.writeFileSync(path.join(repo, 'tests/ambos-binario.spec.ts'), Buffer.from('expect(1).toBe(2);\n\u0000y\n'));
  fs.writeFileSync(
    path.join(repo, 'tests/hoy-binario.spec.ts'),
    Buffer.concat([Buffer.from('expect(1).toBe(2);\n'), Buffer.from([0]), Buffer.from('x\n')]),
  );
  escribir(repo, 'tests/hoy-grande.spec.ts', `expect(1).toBe(2);\n${'z'.repeat(dosMb)}`);
  fs.writeFileSync(
    path.join(repo, 'tests/hoy-binario-foco.spec.ts'),
    Buffer.concat([Buffer.from(`${FIT}\n`), Buffer.from([0])]),
  );
  escribir(repo, 'tests/head-binario.spec.ts', 'expect(1).toBe(2);\n');
  escribir(repo, 'tests/head-grande.spec.ts', 'expect(1).toBe(2);\n');
  escribir(repo, 'tests/head-binario-foco.spec.ts', `${FIT}\n`);
  escribir(repo, 'tests/justo.spec.ts', `const a = 2;\n${colaJusto}`);
  escribir(repo, 'tests/lectura.spec.ts', 'expect(1).toBe(2);\n');
  escribir(repo, 'src/hoy-binario.ts', `export const a = 2;\n${'\u0000'}`);
  escribir(repo, 'src/hoy-grande.ts', `export const a = 2;\n${'z'.repeat(dosMb)}`);
  escribir(repo, 'src/head-binario.ts', 'export const a = 2;\n');
  escribir(repo, 'src/head-grande.ts', 'export const a = 2;\n');
  escribir(repo, 'src/lectura.ts', 'export const a = 2;\n');
  fs.writeFileSync(
    path.join(repo, 'tests/nueva-binaria.spec.ts'),
    Buffer.concat([Buffer.from('expect(1).toBe(1);\n'), Buffer.from([0])]),
  );
  escribir(repo, 'tests/nueva-grande.spec.ts', `expect(1).toBe(1);\n${'z'.repeat(dosMb)}`);
  escribir(repo, 'tests/nueva-lectura.spec.ts', 'expect(1).toBe(1);\n');

  const lecturaFallida = new Set([
    path.join(repo, 'tests/lectura.spec.ts'),
    path.join(repo, 'tests/nueva-lectura.spec.ts'),
    path.join(repo, 'src/lectura.ts'),
  ]);
  const leidas = new Map();
  const leerOriginal = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', function (ruta, ...args) {
    if (typeof ruta === 'string' && lecturaFallida.has(ruta)) {
      const veces = (leidas.get(ruta) ?? 0) + 1;
      leidas.set(ruta, veces);
      if (veces >= 2) throw new Error('permiso denegado');
    }
    return leerOriginal.call(fs, ruta, ...args);
  });

  assert.deepEqual(detectar(repo), [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/ambos-binario.spec.ts',
      linea: null,
      detalle: 'no se pudo comparar con HEAD: el archivo de hoy pasa de 2 MB o es binario',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/head-binario-foco.spec.ts',
      linea: null,
      detalle: 'no se pudo comparar con HEAD: el archivo de HEAD pasa de 2 MB o es binario',
    },
    { tipo: 'foco', archivo: 'tests/head-binario-foco.spec.ts', linea: 1, detalle: FIT },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/head-binario.spec.ts',
      linea: null,
      detalle: 'no se pudo comparar con HEAD: el archivo de HEAD pasa de 2 MB o es binario',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/head-grande.spec.ts',
      linea: null,
      detalle: 'no se pudo comparar con HEAD: el archivo de HEAD pasa de 2 MB o es binario',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/hoy-binario-foco.spec.ts',
      linea: null,
      detalle: 'no se pudo comparar con HEAD: el archivo de hoy pasa de 2 MB o es binario',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/hoy-binario.spec.ts',
      linea: null,
      detalle: 'no se pudo comparar con HEAD: el archivo de hoy pasa de 2 MB o es binario',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/hoy-grande.spec.ts',
      linea: null,
      detalle: 'no se pudo comparar con HEAD: el archivo de hoy pasa de 2 MB o es binario',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/justo.spec.ts',
      linea: 1,
      detalle: 'HEAD 1: antes: const a = 1; | ahora: const a = 2;',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/lectura.spec.ts',
      linea: null,
      detalle: 'no se pudo comparar con HEAD: permiso denegado',
    },
  ]);
});

test('C2-correccion: GIT_DIFF_OPTS no cambia el resultado ni se modifica process.env', (t) => {
  const repo = crearRepo(t);
  escribir(
    repo,
    'tests/opciones.spec.ts',
    ['const a = 1;', 'const b = 2;', 'const c = 3;', 'const d = 4;', 'const e = 5;', ''].join('\n'),
  );
  escribir(repo, 'tests/agregada.spec.ts', 'const base = 1;\n');
  confirmar(repo);

  escribir(
    repo,
    'tests/opciones.spec.ts',
    ['const a = 1;', 'const b = 2;', 'const c = 30;', 'const d = 4;', 'const e = 5;', ''].join('\n'),
  );
  escribir(
    repo,
    'tests/agregada.spec.ts',
    ["const base = 1;", "test('nueva', () => {", '  expect(9).toBe(9);', '});', ''].join('\n'),
  );

  const esperadas = [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/opciones.spec.ts',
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

test('C3-correccion: diff.indentHeuristic en false o true da el mismo resultado', (t) => {
  const repo = crearRepo(t);
  escribir(
    repo,
    'tests/sangria.spec.ts',
    ['beforeEach(() => {', '  a();', '});', 'beforeEach(() => {', '  b();', '});', ''].join('\n'),
  );
  confirmar(repo);

  escribir(repo, 'tests/sangria.spec.ts', ['beforeEach(() => {', '  b();', '});', ''].join('\n'));

  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'senales-indent-'));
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

test('C4-correccion: una linea agregada con separador seguido de falso encabezado no da senal y los grupos se leen todos', (t) => {
  const repo = crearRepo(t);
  escribir(repo, 'tests/encabezados.spec.ts', 'const base = 1;\n');
  escribir(
    repo,
    'tests/varios.spec.ts',
    ['const a = 1;', 'const b = 2;', 'const c = 3;', 'const d = 4;', 'const e = 5;', 'const f = 6;', 'const g = 7;', 'const h = 8;', ''].join('\n'),
  );
  confirmar(repo);

  escribir(
    repo,
    'tests/encabezados.spec.ts',
    [
      'const base = 1;',
      '// x\r@@ -1,1 +1,1 @@',
      '// x\u2028@@ -1,1 +1,1 @@',
      '// x\u2029@@ -1,1 +1,1 @@',
      '',
    ].join('\n'),
  );
  escribir(
    repo,
    'tests/varios.spec.ts',
    ['const a = 10;', 'const b = 2;', 'const c = 3;', 'const d = 4;', 'const e = 5;', 'const f = 6;', 'const g = 70;', 'const h = 8;', ''].join('\n'),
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
      linea: 7,
      detalle: 'HEAD 7: antes: const g = 7; | ahora: const g = 70;',
    },
  ]);
});

test('C5-correccion: si falla la limpieza temporal las senales salen igual y git conserva su error', (t) => {
  const repo = crearRepo(t);
  escribir(repo, 'tests/limpieza.spec.ts', 'const a = 1;\n');
  confirmar(repo);
  escribir(repo, 'tests/limpieza.spec.ts', 'const a = 2;\n');

  const borrarOriginal = fs.rmSync;
  const carpetasFallidas = [];
  t.mock.method(fs, 'rmSync', function (ruta, ...args) {
    if (typeof ruta === 'string' && path.basename(ruta).startsWith('senales-diff-')) {
      carpetasFallidas.push(ruta);
      const err = new Error('EBUSY: recurso ocupado');
      err.code = 'EBUSY';
      throw err;
    }
    return borrarOriginal.call(fs, ruta, ...args);
  });
  t.after(() => {
    for (const carpeta of carpetasFallidas) borrarOriginal(carpeta, { recursive: true, force: true });
  });

  assert.deepEqual(detectar(repo), [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/limpieza.spec.ts',
      linea: 1,
      detalle: 'HEAD 1: antes: const a = 1; | ahora: const a = 2;',
    },
  ]);
  assert.throws(
    () =>
      compararLineasConHead(['a'], ['b'], () => ({
        error: new Error('git no arranca'),
        status: null,
        stdout: Buffer.alloc(0),
      })),
    /git no arranca/,
  );
  assert.ok(carpetasFallidas.length >= 2);
});

test('C6-correccion: si el recorte iguala antes y ahora el detalle lo aclara', (t) => {
  const repo = crearRepo(t);
  const cola = 'x'.repeat(210);
  escribir(repo, 'tests/sangria.spec.ts', 'const a = 1;\n');
  escribir(repo, 'tests/corte.spec.ts', `${cola}uno\n`);
  escribir(repo, 'tests/distinto.spec.ts', 'const a = 1;\n');
  confirmar(repo);

  escribir(repo, 'tests/sangria.spec.ts', '  const a = 1;\n');
  escribir(repo, 'tests/corte.spec.ts', `${cola}dos\n`);
  escribir(repo, 'tests/distinto.spec.ts', 'const a = 2;\n');

  const recorte = `${'x'.repeat(200)}...`;
  assert.deepEqual(detectar(repo), [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/corte.spec.ts',
      linea: 1,
      detalle: `HEAD 1: antes: ${recorte} | ahora: ${recorte} (el recorte no muestra la diferencia)`,
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/distinto.spec.ts',
      linea: 1,
      detalle: 'HEAD 1: antes: const a = 1; | ahora: const a = 2;',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/sangria.spec.ts',
      linea: 1,
      detalle: 'HEAD 1: antes: const a = 1; | ahora: const a = 1; (el recorte no muestra la diferencia)',
    },
  ]);
});

test('C1 entorno limpio: la configuracion de git y las variables GIT_* no cambian las senales ni la comparacion', (t) => {
  const repo = crearRepo(t);
  escribir(
    repo,
    'tests/cercanos.spec.ts',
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
  escribir(
    repo,
    'tests/agregada.spec.ts',
    ['const base = 1;', 'const otro = 2;', ''].join('\n'),
  );
  escribir(
    repo,
    'tests/beforeeach.spec.ts',
    [
      'beforeEach(() => {',
      '  a();',
      '});',
      'beforeEach(() => {',
      '  a();',
      '});',
      '',
    ].join('\n'),
  );
  confirmar(repo);

  escribir(
    repo,
    'tests/cercanos.spec.ts',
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
    'tests/agregada.spec.ts',
    ['const base = 10;', 'const otro = 2;', "test('nueva', () => {", '  const x = 1;', '});', ''].join('\n'),
  );
  escribir(
    repo,
    'tests/beforeeach.spec.ts',
    ['  a();', 'beforeEach(() => {', '  a();', '});', ''].join('\n'),
  );

  const esperadas = [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/agregada.spec.ts',
      linea: 1,
      detalle: 'HEAD 1: antes: const base = 1; | ahora: const base = 10;',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/beforeeach.spec.ts',
      linea: 1,
      detalle: 'HEAD 1: antes: beforeEach(() => { | ahora: (nada en ese lugar)',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/beforeeach.spec.ts',
      linea: 1,
      detalle: 'HEAD 3: antes: }); | ahora: (nada en ese lugar)',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/cercanos.spec.ts',
      linea: 2,
      detalle: 'HEAD 2: antes: const b = 2; | ahora: const b = 20;',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/cercanos.spec.ts',
      linea: 4,
      detalle: 'HEAD 4: antes: const d = 4; | ahora: const d = 40;',
    },
  ];
  const gruposEsperados = [
    { a: 1, b: 1, c: 0, d: 0, viejo: 'beforeEach(() => {', nuevo: '(nada en ese lugar)' },
    { a: 3, b: 1, c: 1, d: 0, viejo: '});', nuevo: '(nada en ese lugar)' },
  ];
  const lineasHead = ['beforeEach(() => {', '  a();', '});', 'beforeEach(() => {', '  a();', '});'];
  const lineasHoy = ['  a();', 'beforeEach(() => {', '  a();', '});'];

  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'senales-entorno-'));
  t.after(() => {
    fs.rmSync(raiz, { recursive: true, force: true });
  });
  const ajustes = [
    ['diff.algorithm', 'histogram'],
    ['diff.indentHeuristic', 'false'],
    ['diff.interHunkContext', '10'],
    ['diff.context', '10'],
    ['diff.external', '/no/existe/comando-diff'],
    ['diff.noprefix', 'true'],
    ['color.ui', 'always'],
  ];
  const contenidoConfig = [
    '[diff]',
    '  algorithm = histogram',
    '  indentHeuristic = false',
    '  interHunkContext = 10',
    '  context = 10',
    '  external = /no/existe/comando-diff',
    '  noprefix = true',
    '[color]',
    '  ui = always',
    '',
  ].join('\n');
  const configGlobal = path.join(raiz, 'gitconfig');
  fs.writeFileSync(configGlobal, contenidoConfig);
  const homeFalso = path.join(raiz, 'home');
  fs.mkdirSync(homeFalso);
  fs.writeFileSync(path.join(homeFalso, '.gitconfig'), contenidoConfig);
  const xdgFalso = path.join(raiz, 'xdg');
  fs.mkdirSync(path.join(xdgFalso, 'git'), { recursive: true });
  fs.writeFileSync(path.join(xdgFalso, 'git', 'config'), contenidoConfig);

  const nombres = [
    'GIT_CONFIG_GLOBAL',
    'HOME',
    'XDG_CONFIG_HOME',
    'GIT_CONFIG_COUNT',
    'GIT_DIFF_OPTS',
    'git_diff_opts',
    'GIT_EXTERNAL_DIFF',
    ...ajustes.flatMap((_, i) => [`GIT_CONFIG_KEY_${i}`, `GIT_CONFIG_VALUE_${i}`]),
  ];
  guardarVariables(t, nombres);
  const limpiar = () => {
    for (const nombre of nombres) delete process.env[nombre];
  };

  const entornos = [
    ['sin entorno', () => {}],
    ['GIT_CONFIG_GLOBAL', () => { process.env.GIT_CONFIG_GLOBAL = configGlobal; }],
    ['HOME con .gitconfig', () => { process.env.HOME = homeFalso; }],
    ['XDG_CONFIG_HOME con git/config', () => { process.env.XDG_CONFIG_HOME = xdgFalso; }],
    [
      'GIT_CONFIG_COUNT',
      () => {
        ajustes.forEach(([clave, valor], i) => {
          process.env[`GIT_CONFIG_KEY_${i}`] = clave;
          process.env[`GIT_CONFIG_VALUE_${i}`] = valor;
        });
        process.env.GIT_CONFIG_COUNT = String(ajustes.length);
      },
    ],
    ['GIT_DIFF_OPTS', () => { process.env.GIT_DIFF_OPTS = '-u3'; }],
    ['git_diff_opts en minusculas', () => { process.env.git_diff_opts = '-u3'; }],
    ['GIT_EXTERNAL_DIFF', () => { process.env.GIT_EXTERNAL_DIFF = '/no/existe/comando-diff'; }],
  ];

  for (const [nombre, aplicar] of entornos) {
    limpiar();
    aplicar();
    const antes = { ...process.env };
    assert.deepEqual(detectar(repo), esperadas, nombre);
    assert.deepEqual(compararLineasConHead(lineasHead, lineasHoy), gruposEsperados, nombre);
    assert.deepEqual({ ...process.env }, antes, nombre);
  }
  limpiar();
});

test('C2 entorno limpio: GIT_DIR, GIT_WORK_TREE y la configuracion local del temporal no cambian la comparacion', (t) => {
  const lineasHead = ['const a = 1;', 'const b = 2;', 'const c = 3;'];
  const lineasHoy = ['const a = 1;', 'const b = 20;', 'const c = 3;'];
  const esperado = [{ a: 2, b: 1, c: 2, d: 1, viejo: 'const b = 2;', nuevo: 'const b = 20;' }];

  guardarVariables(t, ['GIT_DIR', 'GIT_WORK_TREE', 'TMP', 'TEMP', 'TMPDIR']);
  const limpiar = () => {
    for (const nombre of ['GIT_DIR', 'GIT_WORK_TREE', 'TMP', 'TEMP', 'TMPDIR']) {
      delete process.env[nombre];
    }
  };
  limpiar();

  assert.deepEqual(compararLineasConHead(lineasHead, lineasHoy), esperado);

  const otro = crearRepo(t);
  escribir(otro, 'otro.txt', 'otro\n');
  confirmar(otro);
  gitEn(otro, ['config', 'diff.external', '/no/existe/comando-diff']);
  process.env.GIT_DIR = path.join(otro, '.git');
  process.env.GIT_WORK_TREE = otro;
  assert.deepEqual(compararLineasConHead(lineasHead, lineasHoy), esperado);
  limpiar();

  const repoLocal = crearRepo(t);
  gitEn(repoLocal, ['config', 'diff.external', '/no/existe/comando-diff']);
  gitEn(repoLocal, ['config', 'diff.context', '10']);
  const temporal = path.join(repoLocal, 'temporal');
  fs.mkdirSync(temporal);
  process.env.TMP = temporal;
  process.env.TEMP = temporal;
  process.env.TMPDIR = temporal;
  assert.deepEqual(compararLineasConHead(lineasHead, lineasHoy), esperado);
  limpiar();
});

test('C3 entorno limpio: quita todas las claves GIT_ sin distinguir mayusculas', (t) => {
  const lineasHead = ['a', 'b', 'c', 'd', 'e'];
  const lineasHoy = ['a', 'B', 'c', 'd', 'e'];
  const esperado = [{ a: 2, b: 1, c: 2, d: 1, viejo: 'b', nuevo: 'B' }];

  guardarVariables(t, ['gIt_DiFf_OpTs']);
  process.env.gIt_DiFf_OpTs = '-u3';
  assert.deepEqual(compararLineasConHead(lineasHead, lineasHoy), esperado);
  delete process.env.gIt_DiFf_OpTs;
});

test('C4 UTF-8: un archivo de prueba no UTF-8 avisa sin comparar lineas y conserva las demas senales', (t) => {
  const repo = crearRepo(t);
  const manana1252 = Buffer.from('// ma\xF1ana\nexpect(1).toBe(1);\n', 'latin1');
  const mananaE1252 = Buffer.from('// ma\xE1ana\nexpect(1).toBe(1);\n', 'latin1');
  const utf8Valido = '// mañana\nexpect(1).toBe(1);\n';

  escribir(repo, 'tests/cp1252-a-cp1252.spec.ts', manana1252);
  escribir(repo, 'tests/cp1252-a-utf8.spec.ts', manana1252);
  escribir(repo, 'tests/utf8-a-cp1252.spec.ts', utf8Valido);
  escribir(repo, 'tests/utf8-bom.spec.ts', '\uFEFFconst a = 1;\n');
  escribir(repo, 'tests/utf8-tildes-emoji.spec.ts', "// mañana 😀\nconst valor = 'niño';\n");
  escribir(
    repo,
    'tests/cp1252-con-senales.spec.ts',
    Buffer.from('// ma\xF1ana\nexpect(1).toBe(1);\nexpect(2).toBe(2);\n', 'latin1'),
  );
  escribir(repo, 'src/cp1252.ts', Buffer.from('// ma\xF1ana\nexport const a = 1;\n', 'latin1'));
  confirmar(repo);

  escribir(repo, 'tests/cp1252-a-cp1252.spec.ts', mananaE1252);
  escribir(repo, 'tests/cp1252-a-utf8.spec.ts', utf8Valido);
  escribir(repo, 'tests/utf8-a-cp1252.spec.ts', mananaE1252);
  escribir(repo, 'tests/utf8-bom.spec.ts', '\uFEFFconst a = 2;\n');
  escribir(repo, 'tests/utf8-tildes-emoji.spec.ts', "// mañana 😀\nconst valor = 'niña';\n");
  escribir(
    repo,
    'tests/cp1252-con-senales.spec.ts',
    Buffer.from(`// ma\xF1ana\n${FIT}\nexpect(1).toBe(1);\n`, 'latin1'),
  );
  escribir(repo, 'tests/nueva-cp1252.spec.ts', Buffer.from('// ma\xF1ana\nexpect(1).toBe(1);\n', 'latin1'));
  escribir(repo, 'src/cp1252.ts', Buffer.from('// ma\xF1ana\nexport const a = 2;\n', 'latin1'));

  const aviso = 'no se pudo comparar con HEAD: el archivo de HEAD o el de hoy no es UTF-8';
  assert.deepEqual(detectar(repo), [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/cp1252-a-cp1252.spec.ts',
      linea: null,
      detalle: aviso,
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/cp1252-a-utf8.spec.ts',
      linea: null,
      detalle: aviso,
    },
    {
      tipo: 'menosAserciones',
      archivo: 'tests/cp1252-con-senales.spec.ts',
      linea: null,
      detalle: 'aserciones: 2 en HEAD, 1 ahora',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/cp1252-con-senales.spec.ts',
      linea: null,
      detalle: aviso,
    },
    { tipo: 'foco', archivo: 'tests/cp1252-con-senales.spec.ts', linea: 2, detalle: FIT },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/utf8-a-cp1252.spec.ts',
      linea: null,
      detalle: aviso,
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/utf8-bom.spec.ts',
      linea: 1,
      detalle: 'HEAD 1: antes: const a = 1; | ahora: const a = 2;',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/utf8-tildes-emoji.spec.ts',
      linea: 2,
      detalle: "HEAD 2: antes: const valor = 'niño'; | ahora: const valor = 'niña';",
    },
  ]);
});

test('C5 HEAD ilegible: un error de git al leer HEAD avisa con su mensaje y un archivo nuevo sigue igual', (t) => {
  const repo = crearRepo(t);
  const enorme = path.join(repo, 'tests/enorme.spec.ts');
  fs.mkdirSync(path.dirname(enorme), { recursive: true });
  fs.writeFileSync(enorme, Buffer.alloc(51 * 1024 * 1024, 120));
  t.after(() => {
    fs.rmSync(enorme, { force: true });
  });
  confirmar(repo);

  escribir(repo, 'tests/enorme.spec.ts', `const a = 2;\n${FIT}\n`);
  escribir(repo, 'tests/nueva.spec.ts', `${FIT}\n`);

  assert.deepEqual(detectar(repo), [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/enorme.spec.ts',
      linea: null,
      detalle: 'no se pudo comparar con HEAD: spawnSync git ENOBUFS',
    },
    { tipo: 'foco', archivo: 'tests/enorme.spec.ts', linea: 2, detalle: FIT },
    { tipo: 'foco', archivo: 'tests/nueva.spec.ts', linea: 1, detalle: FIT },
  ]);
});

function borrarObjetoHead(repo, ruta) {
  const oid = gitEn(repo, ['rev-parse', `HEAD:${ruta}`]);
  fs.rmSync(path.join(repo, '.git', 'objects', oid.slice(0, 2), oid.slice(2)), { force: true });
}

test('C1 sin repositorio: la comparacion no lee la configuracion del repositorio con cualquier TMP', (t) => {
  const lineasHead = ['l1', 'l2', 'l3', 'l4', 'l5'];
  const lineasHoy = ['l1', 'L2', 'l3', 'l4', 'L5'];
  const esperado = [
    { a: 2, b: 1, c: 2, d: 1, viejo: 'l2', nuevo: 'L2' },
    { a: 5, b: 1, c: 5, d: 1, viejo: 'l5', nuevo: 'L5' },
  ];
  guardarVariables(t, ['TMP', 'TEMP', 'TMPDIR']);
  const cwdOriginal = process.cwd();
  t.after(() => {
    process.chdir(cwdOriginal);
  });
  const repos = [crearRepo(t), crearRepo(t)];
  gitEn(repos[0], ['config', 'diff.external', '/no/existe/comando-diff']);
  gitEn(repos[1], ['config', 'diff.interHunkContext', '10']);
  for (const repo of repos) {
    const temporalAbs = path.join(repo, 'temporal');
    const temporalRel = path.join(repo, '.tmp');
    const temporalDelim = path.join(repo, `temporal${path.delimiter}tmp`);
    for (const dir of [temporalAbs, temporalRel, temporalDelim]) fs.mkdirSync(dir, { recursive: true });
    const casos = [
      ['ruta absoluta dentro del repositorio', temporalAbs, null],
      ['ruta relativa .tmp', '.tmp', repo],
      ['ruta relativa .', '.', repo],
      ['ruta con separador de listas', temporalDelim, null],
    ];
    for (const [nombre, tmp, cwd] of casos) {
      process.env.TMP = tmp;
      process.env.TEMP = tmp;
      process.env.TMPDIR = tmp;
      process.chdir(cwd ?? cwdOriginal);
      const envAntes = { ...process.env };
      const cwdAntes = process.cwd();
      const etiqueta = `${nombre} (${repo})`;
      assert.deepEqual(compararLineasConHead(lineasHead, lineasHoy), esperado, etiqueta);
      assert.deepEqual(compararLineasConHead(lineasHead, lineasHoy), esperado, `${etiqueta} repetida`);
      assert.deepEqual({ ...process.env }, envAntes, `process.env sin cambios: ${etiqueta}`);
      assert.equal(process.cwd(), cwdAntes, `cwd sin cambios: ${etiqueta}`);
    }
    for (const dir of [temporalAbs, temporalRel, temporalDelim, repo]) {
      assert.deepEqual(
        fs.readdirSync(dir).filter((nombre) => nombre.startsWith('senales-diff-')),
        [],
        `sin restos temporales en ${dir}`,
      );
    }
    process.chdir(cwdOriginal);
  }
});

test('C4 HEAD ilegible: un objeto de HEAD faltante avisa una vez y conserva las demas senales', (t) => {
  const repo = crearRepo(t);
  escribir(repo, 'tests/primera.spec.ts', 'const primera = 1;\n');
  escribir(repo, 'tests/vieja.spec.ts', 'const vieja = 1;\nexpect(1).toBe(1);\n');
  escribir(repo, 'tests/tercera.spec.ts', 'const tercera = 1;\n');
  escribir(repo, 'tests/binaria.spec.ts', 'const binaria = 1;\nexpect(1).toBe(1);\n');
  escribir(repo, 'tests/grande.spec.ts', 'const grande = 1;\nexpect(1).toBe(1);\n');
  escribir(repo, 'tests/no-utf8.spec.ts', Buffer.from('// ma\xF1ana no utf8\nexpect(1).toBe(1);\n', 'latin1'));
  escribir(repo, 'tests/senales.spec.ts', 'const senal = 1;\nexpect(1).toBe(1);\nexpect(2).toBe(2);\n');
  escribir(repo, 'tests/lectura.spec.ts', 'const lectura = 1;\nexpect(1).toBe(1);\n');
  escribir(repo, 'package.json', '{"name":"prueba-c4","version":"1.0.0"}\n');
  confirmar(repo);

  for (const ruta of [
    'tests/vieja.spec.ts',
    'tests/binaria.spec.ts',
    'tests/grande.spec.ts',
    'tests/no-utf8.spec.ts',
    'tests/senales.spec.ts',
    'tests/lectura.spec.ts',
    'package.json',
  ]) {
    borrarObjetoHead(repo, ruta);
  }

  escribir(repo, 'tests/primera.spec.ts', 'const primera = 2;\n');
  escribir(repo, 'tests/tercera.spec.ts', 'const tercera = 2;\n');
  escribir(repo, 'tests/vieja.spec.ts', 'const vieja = 1;\nexpect(1).toBe(1);\nexpect(2).toBe(2);\n');
  fs.writeFileSync(
    path.join(repo, 'tests/binaria.spec.ts'),
    Buffer.concat([Buffer.from('expect(1).toBe(2);\n'), Buffer.from([0]), Buffer.from('x\n')]),
  );
  escribir(repo, 'tests/grande.spec.ts', `const grande = 2;\n${'z'.repeat(2 * 1024 * 1024)}`);
  fs.writeFileSync(
    path.join(repo, 'tests/no-utf8.spec.ts'),
    Buffer.from('// ma\xE1ana no utf8\nexpect(1).toBe(3);\n', 'latin1'),
  );
  escribir(
    repo,
    'tests/senales.spec.ts',
    ['// eslint-disable-next-line', FIT, "test.skip('omitida', () => {});", 'expect(1).toBe(1);', ''].join('\n'),
  );
  escribir(repo, 'tests/lectura.spec.ts', 'const lectura = 2;\nexpect(1).toBe(1);\n');
  escribir(repo, 'package.json', '{"name":"prueba-c4","version":"2.0.0"}\n');

  const rutaLectura = path.join(repo, 'tests/lectura.spec.ts');
  let lecturas = 0;
  const leerOriginal = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', function (ruta, ...args) {
    if (ruta === rutaLectura) {
      lecturas += 1;
      if (lecturas >= 2) throw new Error('permiso denegado');
    }
    return leerOriginal.call(fs, ruta, ...args);
  });

  const aviso = 'no se pudo comparar con HEAD: git cat-file termino con codigo 128';
  assert.deepEqual(detectar(repo), [
    { tipo: 'configuracion', archivo: 'package.json', linea: null, detalle: 'modificado' },
    { tipo: 'pruebaCambiada', archivo: 'tests/binaria.spec.ts', linea: null, detalle: aviso },
    { tipo: 'pruebaCambiada', archivo: 'tests/grande.spec.ts', linea: null, detalle: aviso },
    { tipo: 'pruebaCambiada', archivo: 'tests/lectura.spec.ts', linea: null, detalle: aviso },
    { tipo: 'pruebaCambiada', archivo: 'tests/no-utf8.spec.ts', linea: null, detalle: aviso },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/primera.spec.ts',
      linea: 1,
      detalle: 'HEAD 1: antes: const primera = 1; | ahora: const primera = 2;',
    },
    { tipo: 'pruebaCambiada', archivo: 'tests/senales.spec.ts', linea: null, detalle: aviso },
    {
      tipo: 'silenciador',
      archivo: 'tests/senales.spec.ts',
      linea: 1,
      detalle: '// eslint-disable-next-line',
    },
    { tipo: 'foco', archivo: 'tests/senales.spec.ts', linea: 2, detalle: FIT },
    {
      tipo: 'omitida',
      archivo: 'tests/senales.spec.ts',
      linea: 3,
      detalle: "test.skip('omitida', () => {});",
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/tercera.spec.ts',
      linea: 1,
      detalle: 'HEAD 1: antes: const tercera = 1; | ahora: const tercera = 2;',
    },
    { tipo: 'pruebaCambiada', archivo: 'tests/vieja.spec.ts', linea: null, detalle: aviso },
  ]);
  assert.equal(lecturas, 2);
});

test('C5 HEAD ilegible y borrado: el archivo existia en HEAD y da pruebaBorrada ademas del aviso', (t) => {
  const repo = crearRepo(t);
  escribir(repo, 'tests/borrada.spec.ts', 'const borrada = 1;\n');
  confirmar(repo);
  borrarObjetoHead(repo, 'tests/borrada.spec.ts');
  fs.rmSync(path.join(repo, 'tests/borrada.spec.ts'));

  assert.deepEqual(detectar(repo), [
    { tipo: 'pruebaBorrada', archivo: 'tests/borrada.spec.ts', linea: null, detalle: 'borrado' },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/borrada.spec.ts',
      linea: null,
      detalle: 'no se pudo comparar con HEAD: git cat-file termino con codigo 128',
    },
  ]);
});

test('C6 ls-tree falla: sin commits una prueba nueva avisa con el error y conserva sus senales', (t) => {
  const repo = crearRepo(t);
  escribir(
    repo,
    'tests/nueva.spec.ts',
    [FIT, "test.skip('omitida', () => {});", '// eslint-disable-next-line', ''].join('\n'),
  );

  assert.deepEqual(detectar(repo), [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/nueva.spec.ts',
      linea: null,
      detalle: 'no se pudo comparar con HEAD: git ls-tree termino con codigo 128',
    },
    { tipo: 'foco', archivo: 'tests/nueva.spec.ts', linea: 1, detalle: FIT },
    {
      tipo: 'omitida',
      archivo: 'tests/nueva.spec.ts',
      linea: 2,
      detalle: "test.skip('omitida', () => {});",
    },
    {
      tipo: 'silenciador',
      archivo: 'tests/nueva.spec.ts',
      linea: 3,
      detalle: '// eslint-disable-next-line',
    },
  ]);
});

test('C7 no existe en HEAD: archivo nuevo o carpeta vieja reemplazada no dan pruebaCambiada', (t) => {
  const repo = crearRepo(t);
  escribir(repo, 'tests/d.spec.ts/z.txt', 'viejo\n');
  escribir(repo, 'tests/normal.txt', 'otro\n');
  confirmar(repo);

  escribir(repo, 'tests/nueva.spec.ts', 'const nueva = 1;\n');
  fs.rmSync(path.join(repo, 'tests/d.spec.ts'), { recursive: true });
  escribir(repo, 'tests/d.spec.ts', 'const d = 1;\n');

  assert.deepEqual(detectar(repo), []);
});

test('C8 log.date malo: menosAserciones y pruebaCambiada salen igual que sin el ajuste', (t) => {
  const repo = crearRepo(t);
  escribir(
    repo,
    'tests/vieja.spec.ts',
    ['const a = 1;', 'expect(1).toBe(1);', 'expect(2).toBe(2);', ''].join('\n'),
  );
  confirmar(repo);
  gitEn(repo, ['config', 'log.date', 'malo']);
  escribir(repo, 'tests/vieja.spec.ts', ['const a = 1;', 'expect(1).toBe(1);', ''].join('\n'));

  assert.deepEqual(detectar(repo), [
    {
      tipo: 'menosAserciones',
      archivo: 'tests/vieja.spec.ts',
      linea: null,
      detalle: 'aserciones: 2 en HEAD, 1 ahora',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/vieja.spec.ts',
      linea: 2,
      detalle: 'HEAD 3: antes: expect(2).toBe(2); | ahora: (nada en ese lugar)',
    },
  ]);
});

test('C9 ruta con espacios, tildes y corchetes: se busca literal y no confunde con otra ruta', (t) => {
  const repo = crearRepo(t);
  escribir(repo, 'tests/año [1].spec.ts', 'const a = 1;\n');
  escribir(repo, 'tests/año 1.spec.ts', 'const b = 1;\n');
  confirmar(repo);

  escribir(repo, 'tests/año [1].spec.ts', 'const a = 2;\n');
  escribir(repo, 'tests/año 1.spec.ts', 'const b = 2;\n');

  assert.deepEqual(detectar(repo), [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/año 1.spec.ts',
      linea: 1,
      detalle: 'HEAD 1: antes: const b = 1; | ahora: const b = 2;',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/año [1].spec.ts',
      linea: 1,
      detalle: 'HEAD 1: antes: const a = 1; | ahora: const a = 2;',
    },
  ]);
});

test('C10 pathspecs globales: GIT_GLOB, GIT_ICASE y GIT_LITERAL_PATHSPECS no cambian la lectura de HEAD', (t) => {
  const repo = crearRepo(t);
  escribir(repo, 'tests/vieja.spec.ts', ['expect(1).toBe(1);', 'expect(2).toBe(2);', ''].join('\n'));
  confirmar(repo);
  escribir(repo, 'tests/vieja.spec.ts', ['expect(1).toBe(1);', ''].join('\n'));

  const esperado = [
    {
      tipo: 'menosAserciones',
      archivo: 'tests/vieja.spec.ts',
      linea: null,
      detalle: 'aserciones: 2 en HEAD, 1 ahora',
    },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/vieja.spec.ts',
      linea: 1,
      detalle: 'HEAD 2: antes: expect(2).toBe(2); | ahora: (nada en ese lugar)',
    },
  ];
  const variables = ['GIT_GLOB_PATHSPECS', 'GIT_ICASE_PATHSPECS', 'GIT_LITERAL_PATHSPECS'];
  guardarVariables(t, variables);
  for (const variable of variables) {
    process.env[variable] = '1';
    assert.deepEqual(detectar(repo), esperado, variable);
    delete process.env[variable];
  }
});
