// Pruebas del verificador B6.3a (re-verificacion r2): comportamiento que las pruebas del implementador no fijan.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { armarFotoTiempo, leerLlamadasTurnoAgy } from '../ciclo.mjs';
import { agregarPasosAgy } from '../pruebas/agy-sqlite.mjs';

const git = (repo, args) => execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe', windowsHide: true });

function tmp(t, pref) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), pref));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

function repoConCommit(raiz) {
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(repo);
  git(repo, ['init']);
  git(repo, ['config', 'user.name', 'T']);
  git(repo, ['config', 'user.email', 't@e.com']);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-m', 'i']);
  return repo;
}

const base = (raiz, repo, extra) => ({
  bloqueDir: path.join(raiz, 'b'),
  bloque: 'b',
  repo,
  rol: 'implementador',
  motor: 'agy',
  modelo: 'm',
  ronda: 0,
  timeoutMinutos: 60,
  extensiones: 0,
  prompt: 'P',
  lecturaLlamadas: { disponible: true, llamadas: [] },
  ...extra,
});

test('armarFotoTiempo: diff.txt incluye un cambio ya agregado al indice (git diff HEAD, no git diff)', (t) => {
  const raiz = tmp(t, 'rv2-idx-');
  const repo = repoConCommit(raiz);
  fs.writeFileSync(path.join(repo, 'nuevo.txt'), 'contenido-indexado\n');
  git(repo, ['add', 'nuevo.txt']);
  const r = armarFotoTiempo(base(raiz, repo, { revision: 1, minutosTranscurridos: 1 }));
  const diff = fs.readFileSync(path.join(r.fotoDir, 'diff.txt'), 'utf8');
  assert.match(diff, /contenido-indexado/);
});

test('armarFotoTiempo: diff-desde-revision.txt trae el resumen --stat de ahora, no el diff completo', (t) => {
  const raiz = tmp(t, 'rv2-stat-');
  const repo = repoConCommit(raiz);
  fs.appendFileSync(path.join(repo, 'a.txt'), 'linea-nueva-unica\n');
  const r = armarFotoTiempo(
    base(raiz, repo, { revision: 2, minutosTranscurridos: 1, statAnterior: ' a.txt | 9 +++\n' }),
  );
  const texto = fs.readFileSync(path.join(r.fotoDir, 'diff-desde-revision.txt'), 'utf8');
  assert.match(texto, /a\.txt \| 1 \+/);
  assert.doesNotMatch(texto, /linea-nueva-unica/);
  assert.doesNotMatch(r.statActual, /linea-nueva-unica/);
});

test('leerLlamadasTurnoAgy con conversacion conocida devuelve su id en conversacionId', (t) => {
  const raiz = tmp(t, 'rv2-agyid-');
  const id = '11111111-2222-3333-4444-555555555555';
  agregarPasosAgy(path.join(raiz, `${id}.db`), [{ herramienta: 'read_file', argumentos: { Path: 'x' } }]);
  const r = leerLlamadasTurnoAgy({ conversacionId: id, pasosAntes: 0, raiz });
  assert.equal(r.disponible, true);
  assert.equal(r.conversacionId, id);
  assert.equal(r.llamadas.length, 1);
});
