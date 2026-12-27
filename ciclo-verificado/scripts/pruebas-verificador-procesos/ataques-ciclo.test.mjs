import assert from 'node:assert/strict';
import { test } from 'node:test';

import { elegirProcesosACerrar } from '../ciclo.mjs';
import { fijarPidPropio } from '../pruebas/pid-fijo.mjs';

fijarPidPropio();

const P = (pid, ppid, nombre, comando, inicioMs) => ({ pid, ppid, nombre, comando, inicioMs });
const AHORA = Date.now();

test('ataque: el motor (raiz) vivo con el script como padre no se cierra como huerfano', () => {
  const script = P(process.pid, 100, 'node.exe', 'node ciclo.mjs', 0);
  const raiz = P(500, process.pid, 'node.exe', 'agy -p cuidado con C:/repo/verificacion.md', AHORA - 5000);
  const r = elegirProcesosACerrar({ vistos: [], finales: [script, raiz], raizPid: 500, desdeMs: AHORA - 60000, repo: 'C:/repo' });
  assert.deepEqual(r, []);
});

test('ataque: hijo del motor ya muerto si se cierra como descendiente', () => {
  const raiz = P(500, process.pid, 'node.exe', 'agy', AHORA - 50000);
  const hijo = P(600, 500, 'node.exe', 'node server.js', AHORA - 2000);
  const r = elegirProcesosACerrar({ vistos: [raiz], finales: [hijo], raizPid: 500, desdeMs: AHORA - 60000, hastaMs: AHORA, repo: 'C:/repo' });
  assert.deepEqual(r.map((p) => [p.pid, p.regla]), [[600, 'descendiente']]);
});

test('ataque: pid con dos instancias y el hijo apunta a la nueva, nacida despues de su hijo', () => {
  const viejo = P(700, 500, 'node.exe', 'viejo', AHORA - 50000);
  const nuevo = P(700, 900, 'node.exe', 'nuevo', AHORA - 100);
  const nieto = P(800, 700, 'node.exe', 'nieto', AHORA - 50);
  const r = elegirProcesosACerrar({ vistos: [viejo], finales: [nuevo, nieto], raizPid: 500, desdeMs: AHORA - 60000, repo: 'C:/repo' });
  assert.deepEqual(r, []);
});
