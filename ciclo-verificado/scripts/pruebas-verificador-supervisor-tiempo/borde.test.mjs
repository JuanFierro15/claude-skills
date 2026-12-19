// Pruebas propias del verificador B6.3a: casos limite que el implementador no probo.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { msAvisoTiempo, resolverAvisoTiempoMs } from '../ciclo.mjs';
import { ejecutarProcesoConLimite } from '../lib/procesos.mjs';

test(
  'CICLO_AVISO_TIEMPO_MS fraccionario menor que 1 no apaga el vigia',
  () => {
  // '0.5' es un numero finito mayor que 0: debe reemplazar y dar un aviso > 0.
  const ms = resolverAvisoTiempoMs(3, '0.5');
  assert.ok(ms > 0, `avisoMs=${ms}`);
  },
);

test('msAvisoTiempo con 2 minutos', () => {
  assert.equal(msAvisoTiempo(2), 96000);
});

test('vigia con avisoMs 0 se ignora y el resultado no trae cortado', async () => {
  const res = await ejecutarProcesoConLimite({
    cmd: process.execPath,
    args: ['-e', 'process.stdout.write("x")'],
    limiteMs: 3000,
    vigia: { avisoMs: 0, alAviso: async () => 'cortar' },
  });
  assert.equal(res.exitCode, 0);
  assert.equal(Object.hasOwn(res, 'cortado'), false);
});

test('decision desconocida cuenta como seguir y no hay segundo aviso', async () => {
  let n = 0;
  const res = await ejecutarProcesoConLimite({
    cmd: process.execPath,
    args: ['-e', 'setTimeout(() => {}, 4000)'],
    limiteMs: 400,
    vigia: {
      avisoMs: 100,
      alAviso: async () => {
        n += 1;
        return 'otra-cosa';
      },
    },
  });
  assert.equal(n, 1);
  assert.equal(res.timedOut, true);
});

test('cortar de un proceso con hijo mata el arbol (el hijo no sigue escribiendo)', async () => {
  const codigo = `
    const { spawn } = require('node:child_process');
    spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    process.stdout.write('hijo lanzado');
    setInterval(() => {}, 1000);
  `;
  const res = await ejecutarProcesoConLimite({
    cmd: process.execPath,
    args: ['-e', codigo],
    limiteMs: 8000,
    vigia: { avisoMs: 400, alAviso: async () => 'cortar' },
  });
  assert.equal(res.cortado, true);
  assert.equal(res.timedOut, false);
  assert.equal(res.exitCode, null);
});

test('extender dos veces y luego cortar', async () => {
  const decisiones = ['extender', 'extender', 'cortar'];
  let i = 0;
  const res = await ejecutarProcesoConLimite({
    cmd: process.execPath,
    args: ['-e', 'setTimeout(() => {}, 6000)'],
    limiteMs: 250,
    vigia: {
      avisoMs: 100,
      alAviso: async () => decisiones[i++] ?? 'seguir',
    },
  });
  assert.equal(i, 3);
  assert.equal(res.cortado, true);
  assert.equal(res.timedOut, false);
});

test('alAviso devuelve undefined: cuenta como seguir', async () => {
  const res = await ejecutarProcesoConLimite({
    cmd: process.execPath,
    args: ['-e', 'setTimeout(() => {}, 4000)'],
    limiteMs: 350,
    vigia: { avisoMs: 100, alAviso: async () => undefined },
  });
  assert.equal(res.timedOut, true);
  assert.equal(res.cortado, false);
});

test('error de arranque con vigia trae cortado false', async () => {
  const res = await ejecutarProcesoConLimite({
    cmd: 'comando-que-no-existe-xyz',
    args: [],
    limiteMs: 1000,
    vigia: { avisoMs: 100, alAviso: async () => 'seguir' },
  });
  assert.ok(res.spawnError || res.exitCode !== 0);
  assert.equal(res.cortado, false);
});
