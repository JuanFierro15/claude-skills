// Prueba del verificador de la issue 27 (C4): al vencer el limite de
// ejecutarProcesoConLimite se sigue cerrando el arbol (el proceso y su hijo).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ejecutarProcesoConLimite } from '../lib/procesos.mjs';

const vivo = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error && error.code === 'EPERM';
  }
};

test('C4: al vencer el limite se cierra el arbol: timedOut true y proceso e hijo muertos', async () => {
  const inicio = Date.now();
  const res = await ejecutarProcesoConLimite({
    cmd: process.execPath,
    args: [
      '-e',
      [
        "const { spawn } = require('node:child_process');",
        // Si el cierre del arbol fallara, el hijo se cierra solo a los 30 s.
        "const hijo = spawn(process.execPath, ['-e', 'setTimeout(() => process.exit(0), 30000); setInterval(() => {}, 1000)'], {",
        '  detached: true,',
        "  stdio: ['ignore', 'inherit', 'inherit'],",
        '  windowsHide: true,',
        '});',
        'hijo.unref();',
        "console.log('PID_HIJO ' + hijo.pid);",
        'setInterval(() => {}, 1000);',
      ].join('\n'),
    ],
    limiteMs: 3000,
  });
  assert.equal(res.timedOut, true);
  assert.equal(res.exitCode, null);
  assert.ok(res.finMs >= inicio, `finMs=${res.finMs}`);
  const m = /PID_HIJO (\d+)/.exec(res.stdout);
  assert.ok(m, 'sin pid del hijo en la salida: ' + JSON.stringify(res.stdout));
  const pidHijo = Number(m[1]);
  assert.ok(Number.isInteger(res.pid), 'sin pid del proceso: ' + JSON.stringify(res));
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(vivo(res.pid), false, `el proceso del limite sigue vivo: ${res.pid}`);
  assert.equal(vivo(pidHijo), false, `el hijo sigue vivo: ${pidHijo}`);
});
