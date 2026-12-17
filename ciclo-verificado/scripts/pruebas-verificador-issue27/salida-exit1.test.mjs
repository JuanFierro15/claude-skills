// Prueba del verificador de la issue 27 (C1): el reporter TAP guarda el
// exitCode de cada archivo de prueba y la pantalla sigue en formato spec.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('C1: el .tap guarda exitCode 1 de un archivo sin pruebas y la pantalla sigue en spec', (t) => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-issue27-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const carpetaLogs = path.join(raiz, 'logs');
  fs.mkdirSync(carpetaLogs);
  const archivoMalo = path.join(raiz, 'sin-pruebas-exit1.mjs');
  // Termina con process.exit(1) antes de declarar pruebas.
  fs.writeFileSync(archivoMalo, 'process.exit(1);\n', 'utf8');

  const res = spawnSync(
    process.execPath,
    [
      '--test',
      '--test-reporter=spec',
      '--test-reporter-destination=stdout',
      '--test-reporter=tap',
      `--test-reporter-destination=${path.join(carpetaLogs, 'suite.tap')}`,
      archivoMalo,
    ],
    {
      encoding: 'utf8',
      cwd: raiz,
      timeout: 60000,
      windowsHide: true,
      env: (() => {
        const copia = { ...process.env };
        delete copia.NODE_TEST_CONTEXT;
        return copia;
      })(),
    },
  );

  assert.equal(res.status, 1, `status=${res.status} stdout=${res.stdout} stderr=${res.stderr}`);
  // La salida en pantalla es spec (simbolos ✖ / ℹ), no TAP.
  assert.equal(/^TAP version/m.test(res.stdout), false, res.stdout);
  assert.ok(/✖|ℹ/.test(res.stdout), 'la salida en pantalla no parece spec: ' + res.stdout);
  const tap = fs.readFileSync(path.join(carpetaLogs, 'suite.tap'), 'utf8');
  assert.match(tap, /^TAP version/m);
  assert.match(tap, /exitCode: 1/, tap);
  assert.match(tap, /signal: ~/, tap);
});
