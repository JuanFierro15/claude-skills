// Verificacion independiente del bloque B3-cwd-por-llamada.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';

import { auditarAccesosOpencode, eventosDesdeSesionClaude } from '../ciclo.mjs';

function carpeta(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-b3-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const repo = path.join(base, 'repo');
  const sub = path.join(repo, 'sub');
  fs.mkdirSync(sub, { recursive: true });
  return { base, repo, sub };
}

const j = (o) => JSON.stringify(o);
const tu = (id, name, input) => ({ type: 'tool_use', id, name, input });
const msg = (...items) => j({ type: 'assistant', message: { role: 'assistant', content: items } });
const tr = (id) => ({ type: 'tool_result', tool_use_id: id, is_error: false, content: 'ok' });
const res = (ids, extra = {}) => j({ type: 'user', ...extra, message: { role: 'user', content: ids.map(tr) } });
const auditar = (eventos, repo) => auditarAccesosOpencode(eventos, { repo, temporales: [] });
const workdirs = (r) => r.eventos.map((e) => e.part.state.input.workdir);

describe('verificador B3: workdir de cada Bash', () => {
  test('caso del revisor con JSONL literal: el cat sale fuera', (t) => {
    const { repo, sub } = carpeta(t);
    const lineas = [
      msg(tu('a', 'Bash', { command: 'cd sub' })),
      res(['a'], { cwd: sub }),
      msg(tu('b', 'Bash', { command: 'cd ..' }), tu('c', 'Bash', { command: 'cat ../otro/secreto.txt' })),
      res(['b'], { cwd: repo }),
      res(['c'], { cwd: repo }),
    ];
    const r = eventosDesdeSesionClaude(lineas, { repo });
    assert.equal(r.disponible, true);
    assert.deepEqual(workdirs(r), [repo, sub, repo]);
    assert.deepEqual(auditar(r.eventos, repo).map((a) => [a.detalle, a.clase]), [['cat ../otro/secreto.txt', 'fuera']]);
  });

  test('varios tool_result en una misma linea user se procesan en orden de aparicion', (t) => {
    const { base, repo, sub } = carpeta(t);
    // Una sola linea user con los tres resultados; la linea trae un unico cwd (sub).
    const lineas = [
      msg(tu('a', 'Bash', { command: 'cd sub' }), tu('b', 'Bash', { command: 'ls' }), tu('c', 'Bash', { command: 'pwd' })),
      res(['a', 'b', 'c'], { cwd: sub }),
    ];
    const r = eventosDesdeSesionClaude(lineas, { repo });
    assert.deepEqual(workdirs(r), [repo, sub, sub]);
    void base;
  });

  test('tool_result fuera de orden: manda el orden de los tool_result, los eventos siguen el de los tool_use', (t) => {
    const { base, repo } = carpeta(t);
    const lineas = [
      msg(tu('a', 'Bash', { command: 'cat a.txt' }), tu('b', 'Bash', { command: 'cd ..' })),
      res(['b'], { cwd: base }),
      res(['a'], { cwd: base }),
    ];
    const r = eventosDesdeSesionClaude(lineas, { repo });
    assert.deepEqual(r.eventos.map((e) => e.part.state.input.command), ['cat a.txt', 'cd ..']);
    assert.deepEqual(workdirs(r), [base, repo]);
  });

  test('ultimo de una cadena de tres con cwd distintos', (t) => {
    const { base, repo, sub } = carpeta(t);
    const lineas = [
      msg(tu('a', 'Bash', { command: 'cd sub' }), tu('b', 'Bash', { command: 'cd ../..' }), tu('c', 'Bash', { command: 'cat s.txt' })),
      res(['a'], { cwd: sub }),
      res(['b'], { cwd: base }),
      res(['c'], { cwd: base }),
    ];
    const r = eventosDesdeSesionClaude(lineas, { repo });
    assert.deepEqual(workdirs(r), [repo, sub, base]);
    assert.deepEqual(auditar(r.eventos, repo).map((a) => a.detalle), ['cd ../..', 'cat s.txt']);
  });

  test('Read en medio no cambia la carpeta ni recibe workdir; su ruta relativa se resuelve contra repo', (t) => {
    const { base, repo, sub } = carpeta(t);
    const lineas = [
      msg(tu('a', 'Bash', { command: 'cd sub' }), tu('r', 'Read', { file_path: 'x.txt' }), tu('c', 'Bash', { command: 'cat ../y.txt' })),
      res(['a'], { cwd: sub }),
      res(['r'], { cwd: base }),
      res(['c'], { cwd: sub }),
    ];
    const r = eventosDesdeSesionClaude(lineas, { repo });
    assert.deepEqual(r.eventos.map((e) => e.part.state.input), [
      { command: 'cd sub', workdir: repo },
      { filePath: 'x.txt' },
      { command: 'cat ../y.txt', workdir: sub },
    ]);
    assert.deepEqual(auditar(r.eventos, repo), []);
  });

  test('cwd vacio o no texto no cambia la carpeta', (t) => {
    const { repo, sub } = carpeta(t);
    const lineas = [
      msg(tu('a', 'Bash', { command: 'cd sub' }), tu('b', 'Bash', { command: 'ls' }), tu('c', 'Bash', { command: 'ls' })),
      res(['a'], { cwd: sub }),
      res(['b'], { cwd: '' }),
      res(['c'], { cwd: 42 }),
    ];
    const r = eventosDesdeSesionClaude(lineas, { repo });
    assert.deepEqual(workdirs(r), [repo, sub, sub]);
  });

  test('Bash rechazado: conserva el error y recibe la carpeta del anterior', (t) => {
    const { base, repo } = carpeta(t);
    const lineas = [
      msg(tu('a', 'Bash', { command: 'cd ..' }), tu('b', 'Bash', { command: 'rm x.txt' })),
      res(['a'], { cwd: base }),
      res(['b'], { cwd: base, permissionDecision: { decision: 'reject' } }),
    ];
    const r = eventosDesdeSesionClaude(lineas, { repo });
    assert.deepEqual(workdirs(r), [repo, base]);
    assert.equal(r.eventos[1].part.state.error, 'permission denied');
    assert.equal(r.eventos[0].part.state.error, undefined);
  });

  test('permissionDenials en el segundo de dos: error y workdir encadenado', (t) => {
    const { base, repo } = carpeta(t);
    const lineas = [
      msg(tu('a', 'Bash', { command: 'cd ..' }), tu('b', 'Bash', { command: 'cat x.txt' })),
      res(['a'], { cwd: base }),
      res(['b'], { cwd: base }),
    ];
    const r = eventosDesdeSesionClaude(lineas, { repo, permissionDenials: [{ tool_use_id: 'b' }] });
    assert.deepEqual(workdirs(r), [repo, base]);
    assert.equal(r.eventos[1].part.state.error, 'permission denied');
  });

  test('segundo Bash sin resultado deja el turno no disponible', (t) => {
    const { base, repo } = carpeta(t);
    const lineas = [
      msg(tu('a', 'Bash', { command: 'cd ..' }), tu('b', 'Bash', { command: 'cat x.txt' })),
      res(['a'], { cwd: base }),
    ];
    assert.deepEqual(eventosDesdeSesionClaude(lineas, { repo }), { disponible: false, motivo: 'llamada sin resultado: Bash' });
  });

  test('un tool_result de sidechain con cwd no cambia la carpeta', (t) => {
    const { base, repo } = carpeta(t);
    const lineas = [
      msg(tu('a', 'Bash', { command: 'ls' }), tu('b', 'Bash', { command: 'cat x.txt' })),
      j({ type: 'user', isSidechain: true, cwd: base, message: { role: 'user', content: [tr('a')] } }),
      res(['a'], { cwd: repo }),
      res(['b'], { cwd: repo }),
    ];
    const r = eventosDesdeSesionClaude(lineas, { repo });
    assert.deepEqual(workdirs(r), [repo, repo]);
    assert.deepEqual(auditar(r.eventos, repo), []);
  });

  test('repetir la traduccion da el mismo resultado (sin estado compartido entre llamadas)', (t) => {
    const { repo, sub } = carpeta(t);
    const lineas = [
      msg(tu('a', 'Bash', { command: 'cd sub' }), tu('b', 'Bash', { command: 'cat ../../x' })),
      res(['a'], { cwd: sub }),
      res(['b'], { cwd: sub }),
    ];
    const r1 = eventosDesdeSesionClaude(lineas, { repo });
    const r2 = eventosDesdeSesionClaude(lineas, { repo });
    assert.deepEqual(workdirs(r1), [repo, sub]);
    assert.deepEqual(r1, r2);
    assert.deepEqual(auditar(r2.eventos, repo).map((a) => [a.detalle, a.clase]), [['cat ../../x', 'fuera']]);
  });
});
