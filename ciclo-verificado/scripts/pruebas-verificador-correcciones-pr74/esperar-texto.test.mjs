// Verificacion de `esperarTexto` en agy-falso.mjs: es optativa y nunca cuelga el turno.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const AGY_FALSO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'pruebas', 'agy-falso.mjs');

function preparar(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-texto-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, archivo: path.join(dir, 'avisos.md') };
}

function correr(dir, paso, alArrancar) {
  const escenario = path.join(dir, 'escenario.json');
  fs.writeFileSync(escenario, JSON.stringify([paso]), 'utf8');
  const inicio = Date.now();
  return new Promise((resolve, reject) => {
    const hijo = spawn(process.execPath, [AGY_FALSO], {
      cwd: dir,
      env: { ...process.env, AGY_FALSO_ESCENARIO: escenario, AGY_FALSO_RETRASO_MS: '' },
      windowsHide: true,
      timeout: 10000,
    });
    let stdout = '';
    let stderr = '';
    hijo.stdout.on('data', (d) => {
      stdout += d;
      if (alArrancar && stdout.includes('arranco')) {
        const f = alArrancar;
        alArrancar = null;
        f();
      }
    });
    hijo.stderr.on('data', (d) => { stderr += d; });
    hijo.on('error', reject);
    hijo.on('close', (codigo) => resolve({ codigo, stdout, stderr, ms: Date.now() - inicio }));
  });
}

test('el archivo no existe: sigue tras el tope, lo dice por stderr y entrega la salida', async (t) => {
  const { dir, archivo } = preparar(t);
  const r = await correr(dir, { esperarTexto: { archivo, texto: 'ext 3' }, esperarArchivoTimeoutMs: 300, salida: { ok: 1 } });
  assert.equal(r.codigo, 0);
  assert.equal(r.stdout, '{"ok":1}\n');
  assert.equal(r.stderr, `agy-falso: no llego el texto ext 3 en ${archivo}\n`);
  assert.ok(r.ms >= 300, `salio a los ${r.ms} ms`);
});

test('el archivo existe sin el texto: sigue tras el tope y lo dice por stderr', async (t) => {
  const { dir, archivo } = preparar(t);
  fs.writeFileSync(archivo, 'ext 2\n', 'utf8');
  const r = await correr(dir, { esperarTexto: { archivo, texto: 'ext 3' }, esperarArchivoTimeoutMs: 300, salida: { ok: 1 } });
  assert.equal(r.codigo, 0);
  assert.equal(r.stdout, '{"ok":1}\n');
  assert.equal(r.stderr, `agy-falso: no llego el texto ext 3 en ${archivo}\n`);
});

test('el texto llega tarde, agregado a un archivo que ya existia: espera hasta entonces y no avisa', async (t) => {
  const { dir, archivo } = preparar(t);
  fs.writeFileSync(archivo, 'ext 2\n', 'utf8');
  let escrito = 0;
  const r = await correr(
    dir,
    { stdoutParcial: 'arranco\n', esperarTexto: { archivo, texto: 'ext 3' }, salida: { ok: 1 } },
    () => setTimeout(() => {
      escrito = Date.now();
      fs.appendFileSync(archivo, 'ext 3\n', 'utf8');
    }, 400),
  );
  assert.notEqual(escrito, 0, 'salio antes de que se escribiera el texto');
  assert.equal(r.codigo, 0);
  assert.equal(r.stdout, 'arranco\n{"ok":1}\n');
  assert.equal(r.stderr, '');
});

test('tope 0 con el texto ya escrito: no avisa', async (t) => {
  const { dir, archivo } = preparar(t);
  fs.writeFileSync(archivo, 'ext 3\n', 'utf8');
  const r = await correr(dir, { esperarTexto: { archivo, texto: 'ext 3' }, esperarArchivoTimeoutMs: 0, salida: { ok: 1 } });
  assert.equal(r.codigo, 0);
  assert.equal(r.stderr, '');
});
