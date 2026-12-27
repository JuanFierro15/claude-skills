// Pruebas propias del verificador B6.3a: casos limite que el implementador no probo.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { msAvisoTiempo, resolverAvisoTiempoMs } from '../ciclo.mjs';
import { ejecutarProcesoConLimite } from '../lib/procesos.mjs';
import { cerrarAlTerminar, pidDeArchivo, pidsDeArchivo } from '../pruebas/cerrar-procesos.mjs';

async function esperarHasta(condicion) {
  for (let i = 0; i < 100 && !condicion(); i += 1) await new Promise((r) => setTimeout(r, 100));
}

function termino(pid) {
  try {
    process.kill(pid, 0);
    return false;
  } catch (err) {
    return err.code === 'ESRCH';
  }
}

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

test('cortar de un proceso con hijo mata el arbol', async (t) => {
  const cerrar = cerrarAlTerminar(t);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-borde-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const rutaPid = path.join(dir, 'hijo.pid');
  cerrar(pidsDeArchivo(rutaPid), 'hijo-de-borde');
  const codigo = `
    const { spawn } = require('node:child_process');
    const hijo = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'hijo-de-borde'], { stdio: 'ignore' });
    require('node:fs').writeFileSync(${JSON.stringify(rutaPid)}, String(hijo.pid));
    setInterval(() => {}, 1000);
  `;
  const res = await ejecutarProcesoConLimite({
    cmd: process.execPath,
    args: ['-e', codigo],
    limiteMs: 30000,
    vigia: {
      avisoMs: 100,
      alAviso: async () => {
        await esperarHasta(() => pidsDeArchivo(rutaPid)().some(Number.isInteger));
        return 'cortar';
      },
    },
  });
  cerrar(() => [res.pid], 'hijo-de-borde');
  assert.equal(res.cortado, true);
  assert.equal(res.timedOut, false);
  assert.equal(res.exitCode, null);
  const pidHijo = pidDeArchivo(rutaPid);
  await esperarHasta(() => termino(pidHijo));
  assert.equal(termino(pidHijo), true);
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
