// Pruebas del verificador B6.3a (re-verificacion r1): comportamiento que las pruebas del implementador no fijan.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { armarFotoTiempo, leerLlamadasTurnoAgy, leerLlamadasTurnoClaude } from '../ciclo.mjs';
import { ejecutarProcesoConLimite } from '../lib/procesos.mjs';
import { agregarPasosAgy } from '../pruebas/agy-sqlite.mjs';

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const git = (repo, args) => execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe', windowsHide: true });

function tmp(t, pref) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), pref));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

test('armarFotoTiempo con lecturaLlamadas no disponible: llamadas vacias y detalleEvento con el motivo', (t) => {
  const raiz = tmp(t, 'rv-foto-');
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(repo);
  git(repo, ['init']);
  git(repo, ['config', 'user.name', 'T']);
  git(repo, ['config', 'user.email', 't@e.com']);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-m', 'i']);
  const r = armarFotoTiempo({
    bloqueDir: path.join(raiz, 'b'),
    bloque: 'b',
    repo,
    rol: 'implementador',
    motor: 'agy',
    modelo: 'm',
    ronda: 0,
    revision: 1,
    minutosTranscurridos: 3,
    timeoutMinutos: 60,
    extensiones: 0,
    prompt: 'PROMPT',
    lecturaLlamadas: { disponible: false, motivo: 'hay 2 conversaciones nuevas de agy', llamadas: [] },
  });
  assert.deepEqual(r.foto.llamadas, []);
  assert.equal(r.foto.detalleEvento, 'PROMPT\n\nLlamadas no disponibles: hay 2 conversaciones nuevas de agy');
  assert.equal(r.foto.turno.minutosTranscurridos, 3);
});

test('armarFotoTiempo en repo sin commits (git diff HEAD falla) lanza no se pudo ejecutar git diff HEAD', (t) => {
  const raiz = tmp(t, 'rv-nocommit-');
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(repo);
  git(repo, ['init']);
  assert.throws(
    () =>
      armarFotoTiempo({
        bloqueDir: path.join(raiz, 'b'),
        bloque: 'b',
        repo,
        rol: 'implementador',
        motor: 'agy',
        modelo: 'm',
        ronda: 0,
        revision: 1,
        minutosTranscurridos: 0,
        timeoutMinutos: 60,
        extensiones: 0,
        prompt: 'P',
        lecturaLlamadas: { disponible: true, llamadas: [] },
      }),
    { name: 'Error', message: 'no se pudo ejecutar git diff HEAD' },
  );
});

test('leerLlamadasTurnoAgy con dos .db nuevos: no disponible, sin llamadas, motivo con 2', async (t) => {
  const raiz = tmp(t, 'rv-agy2-');
  const inicio = Date.now() - 50;
  await new Promise((r) => setTimeout(r, 60));
  agregarPasosAgy(path.join(raiz, 'a.db'), [{ herramienta: 'read_file', argumentos: { Path: 'x' } }]);
  agregarPasosAgy(path.join(raiz, 'b.db'), [{ herramienta: 'read_file', argumentos: { Path: 'y' } }]);
  const r = leerLlamadasTurnoAgy({ inicioTurnoMs: inicio, raiz });
  assert.equal(r.disponible, false);
  assert.deepEqual(r.llamadas, []);
  assert.match(r.motivo, /2 conversaciones nuevas/);
});

test('leerLlamadasTurnoClaude con dos .jsonl nuevos: no disponible, sin llamadas, motivo con 2', async (t) => {
  const raiz = tmp(t, 'rv-cl2-');
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(repo);
  const carpeta = path.join(raiz, 'cfg', 'projects', path.resolve(repo).replace(/[^A-Za-z0-9]/g, '-'));
  fs.mkdirSync(carpeta, { recursive: true });
  const inicio = Date.now() - 50;
  await new Promise((r) => setTimeout(r, 60));
  fs.writeFileSync(path.join(carpeta, 'a.jsonl'), '{}\n');
  fs.writeFileSync(path.join(carpeta, 'b.jsonl'), '{}\n');
  const r = leerLlamadasTurnoClaude({ repo, inicioTurnoMs: inicio, raiz: path.join(raiz, 'cfg') });
  assert.equal(r.disponible, false);
  assert.deepEqual(r.llamadas, []);
  assert.match(r.motivo, /2 sesiones nuevas/);
});

test('cortar con nieto desprendido y limite duro dentro de los 500 ms de cierre: sigue siendo cortado, no timedOut', async (t) => {
  const raiz = tmp(t, 'rv-corte-');
  const pidArchivo = path.join(raiz, 'nieto.pid');
  t.after(() => {
    try {
      process.kill(Number(fs.readFileSync(pidArchivo, 'utf8')), 'SIGKILL');
    } catch {
      // ya termino
    }
  });
  const codigo = [
    "const { spawn } = require('node:child_process');",
    'const h = spawn(process.execPath, ["-e", "setTimeout(() => {}, 8000)"], { detached: true, stdio: ["ignore", 1, 2], windowsHide: true });',
    'h.unref();',
    `require('node:fs').writeFileSync(${JSON.stringify(pidArchivo)}, String(h.pid));`,
    'setTimeout(() => {}, 20000);',
  ].join(' ');
  const limiteMs = 4000;
  const inicio = Date.now();
  const res = await ejecutarProcesoConLimite({
    cmd: process.execPath,
    args: ['-e', codigo],
    limiteMs,
    vigia: {
      avisoMs: 120,
      alAviso: async () => {
        while (!fs.existsSync(pidArchivo) && Date.now() - inicio < limiteMs) {
          await new Promise((r) => setTimeout(r, 20));
        }
        // Corta 250 ms antes del limite: este cae dentro del cierre de 500 ms.
        // El temporizador de esta espera vence antes que el del limite duro.
        await new Promise((r) => setTimeout(r, Math.max(0, inicio + limiteMs - 250 - Date.now())));
        return 'cortar';
      },
    },
  });
  assert.equal(res.cortado, true);
  assert.equal(res.timedOut, false);
});
