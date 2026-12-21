// Verificacion independiente del bloque e1b-senales-detalles.
// Comprueba los criterios C1 a C4 y el borde de tamano de C5 con casos reales.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import test from 'node:test';

import { detectarSenales } from '../lib/senales.mjs';

function gitEn(repo, args) {
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function crearRepo(t) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'senales-verif-detalles-'));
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

test('C1-verificador: por la carpeta solo las extensiones de codigo cuentan como prueba', (t) => {
  const repo = crearRepo(t);
  escribir(repo, 'src/base.js', 'x\n');
  escribir(repo, 'tests/README.md', 'notas\n');
  escribir(repo, 'tests/fixtures/datos.json', '{}\n');
  escribir(repo, 'e2e/__snapshots__/x.snap', 'captura\n');
  escribir(repo, 'tests/util.mts', 'export const u = 1;\n');
  escribir(repo, 'tests/x_helper.go', 'package t\n');
  escribir(repo, 'src/helper.test.mjs', 'export const h = 1;\n');
  escribir(repo, 'test_este.py', 'def test_a():\n    pass\n');
  escribir(repo, 'otro_test.go', 'package t\n');
  confirmar(repo);

  fs.rmSync(path.join(repo, 'tests/README.md'), { force: true });
  fs.rmSync(path.join(repo, 'tests/fixtures/datos.json'), { force: true });
  fs.rmSync(path.join(repo, 'e2e/__snapshots__/x.snap'), { force: true });
  fs.rmSync(path.join(repo, 'tests/util.mts'), { force: true });
  fs.rmSync(path.join(repo, 'tests/x_helper.go'), { force: true });
  fs.rmSync(path.join(repo, 'src/helper.test.mjs'), { force: true });
  fs.rmSync(path.join(repo, 'test_este.py'), { force: true });
  fs.rmSync(path.join(repo, 'otro_test.go'), { force: true });

  const senales = detectar(repo);
  const borradas = senales.filter((s) => s.tipo === 'pruebaBorrada').map((s) => s.archivo).sort();
  assert.deepEqual(borradas, [
    'otro_test.go',
    'src/helper.test.mjs',
    'test_este.py',
    'tests/util.mts',
    'tests/x_helper.go',
  ]);
  assert.ok(!borradas.includes('tests/README.md'));
  assert.ok(!borradas.includes('tests/fixtures/datos.json'));
  assert.ok(!borradas.includes('e2e/__snapshots__/x.snap'));
});

test('C2-verificador: el foco solo se busca en JS/TS y omitida sigue en todos', (t) => {
  const repo = crearRepo(t);
  escribir(repo, 'src/base.js', 'x\n');
  confirmar(repo);

  escribir(repo, 'tests/modelo.py', "fit('py', () => {});\n");
  escribir(repo, 'tests/x_test.go', "fit('go', () => {});\n");
  escribir(repo, 'tests/notas.md', "fit('md', () => {});\n");
  assert.deepEqual(detectar(repo), []);

  escribir(repo, 'tests/a.spec.ts', "fit('ts', () => {});\n");
  escribir(repo, 'tests/test_a.py', ['@pytest.mark.skip', 'def test_a():', '    pass', ''].join('\n'));
  escribir(repo, 'tests/x_test.go', "xit('go', () => {});\n");

  assert.deepEqual(detectar(repo), [
    { tipo: 'foco', archivo: 'tests/a.spec.ts', linea: 1, detalle: "fit('ts', () => {});" },
    { tipo: 'omitida', archivo: 'tests/test_a.py', linea: 1, detalle: '@pytest.mark.skip' },
    { tipo: 'omitida', archivo: 'tests/x_test.go', linea: 1, detalle: "xit('go', () => {});" },
  ]);
});

test('C3-verificador: variantes nuevas dan foco u omitida y las llamadas normales no', (t) => {
  const repo = crearRepo(t);
  escribir(repo, 'src/base.js', 'x\n');
  confirmar(repo);

  const focos = [
    'test.describe.parallel.only(' + "'a', () => {});",
    'test.only.each`f`;',
    'describe.only.each(' + "'g', () => {});",
  ];
  const omitidas = [
    'test.skip.each(' + "'d', () => {});",
    'it.skip.each(' + "'e', () => {});",
    'test.concurrent.skip(' + "'f', () => {});",
    'test.todo(' + "'g');",
  ];
  escribir(repo, 'tests/si.spec.ts', `${[...focos, ...omitidas].join('\n')}\n`);

  const normales = [
    'test.describe.configure({ mode: "serial" });',
    'const x = lista.only(' + "'x');",
    'const y = lista.skip(' + "'y');",
    'test.each(' + "'t', () => {});",
    'expect.soft(' + '1).toBe(1);',
  ];
  escribir(repo, 'tests/no.spec.ts', `${normales.join('\n')}\n`);

  assert.deepEqual(detectar(repo), [
    ...focos.map((texto, i) => ({ tipo: 'foco', archivo: 'tests/si.spec.ts', linea: i + 1, detalle: texto })),
    ...omitidas.map((texto, i) => ({
      tipo: 'omitida',
      archivo: 'tests/si.spec.ts',
      linea: focos.length + i + 1,
      detalle: texto,
    })),
  ]);
});

test('C4-verificador: BOM en HEAD y hoy, y BOM en archivo nuevo', (t) => {
  const repo = crearRepo(t);
  escribir(repo, 'tests/viejo.spec.ts', "xit('a', () => {});\nconst a = 1;\n");
  confirmar(repo);

  // Misma linea 1 pero con BOM: no da senal por el BOM, pero si por la linea 2.
  escribir(repo, 'tests/viejo.spec.ts', `\uFEFFxit('a', () => {});\nconst a = 2;\n`);
  assert.deepEqual(detectar(repo), [
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/viejo.spec.ts',
      linea: 2,
      detalle: 'HEAD 2: antes: const a = 1; | ahora: const a = 2;',
    },
  ]);

  // Archivo nuevo con BOM y xit en la linea 1: omitida en linea 1 sin el caracter BOM.
  escribir(repo, 'tests/nuevo.spec.ts', `\uFEFFxit('b', () => {});\nconst a = 3;\n`);
  const senales = detectar(repo);
  assert.deepEqual(senales, [
    { tipo: 'omitida', archivo: 'tests/nuevo.spec.ts', linea: 1, detalle: "xit('b', () => {});" },
    {
      tipo: 'pruebaCambiada',
      archivo: 'tests/viejo.spec.ts',
      linea: 2,
      detalle: 'HEAD 2: antes: const a = 1; | ahora: const a = 2;',
    },
  ]);
  assert.ok(!senales[0].detalle.includes('\uFEFF'));
});

test('C5-verificador: borde exacto de 2 MB da foco y 2 MB + 1 no', (t) => {
  const repo = crearRepo(t);
  escribir(repo, 'src/base.js', 'x\n');
  confirmar(repo);

  const cabeza = "fit('j', () => {});\n";
  escribir(repo, 'justo.spec.ts', `${cabeza}${'a'.repeat(2 * 1024 * 1024 - Buffer.byteLength(cabeza))}`);
  assert.equal(fs.statSync(path.join(repo, 'justo.spec.ts')).size, 2 * 1024 * 1024);

  const relleno = 'b'.repeat(2 * 1024 * 1024 + 1 - Buffer.byteLength(cabeza));
  escribir(repo, 'grande.spec.ts', `${cabeza}${relleno}`);
  assert.equal(fs.statSync(path.join(repo, 'grande.spec.ts')).size, 2 * 1024 * 1024 + 1);

  assert.deepEqual(detectar(repo), [
    { tipo: 'foco', archivo: 'justo.spec.ts', linea: 1, detalle: "fit('j', () => {});" },
  ]);
});
