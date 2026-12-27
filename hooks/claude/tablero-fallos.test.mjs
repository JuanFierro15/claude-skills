// Fallos a medias, entradas raras y funciones sueltas.

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { issuesQueCierra, otraPersona, procesar, repoDeUrl, validarConfig } from './tablero.mjs';
import { CONFIG, ENV, MODULO, NOTAS, antes, estado, ghFalso, issue, llamadas, notas, ponerEstado, repoNuevo, tomar } from './pruebas/entorno-tablero.mjs';

test('un fallo a medias dice solo lo que faltó', () => {
  const casos = [
    [{ fallaEtiqueta: true }, /etiqueta de #39: sin permiso para etiquetar/, /asignación|tarjeta/],
    [{ noAsignable: true }, /asignación de #39/, /etiqueta|tarjeta/],
    [{ fallaMover: true }, /tarjeta de #39 a «En proceso»: sin permiso para mover/, /etiqueta|asignación/],
    [{ sinTablero: true }, /tarjeta de #39: no se encontró el tablero/, /etiqueta|asignación/],
    [{ sinPermiso: true }, /tarjeta de #39: .*falta el permiso/, /etiqueta|asignación/],
    [{ columnas: ['Todo'] }, /no tiene la columna «En proceso»/, /etiqueta|asignación/],
    [{ stderrMutacion: 'HTTP 502' }, /etiqueta de #39: HTTP 502; asignación de #39: HTTP 502; tarjeta de #39: HTTP 502/, /tomada/],
    [{ sinRepo: true }, /etiqueta, asignación y tarjeta de #39/, /tomada/],
  ];
  for (const [extra, si, no] of casos) {
    ponerEstado(extra);
    const { posterior } = tomar('fix/39-x');
    assert.match(posterior, si);
    assert.doesNotMatch(posterior, no);
    assert.doesNotMatch(posterior, /tomada/);
  }
});

test('si el repositorio no tiene la etiqueta, la crea', () => {
  ponerEstado({ sinEtiqueta: true });
  assert.match(tomar('fix/39-x').posterior, /#39 tomada/);
  assert.deepEqual(estado().issues[39].etiquetas, ['en proceso']);
});

test('issues que cierra el texto de un PR', () => {
  const de = (body) => issuesQueCierra({ body, closingIssuesReferences: { nodes: [] } }, 'a/b');
  assert.deepEqual(de('Closes #1\nfixes: #2, resolved #3 y closes #1'), [1, 2, 3]);
  assert.deepEqual(de('`Closes #1` <!-- Closes #2 -->\n```\nCloses #3\n```\nforecloses #4, closes a/b#5, #6, close # 7'), []);
});

test('los agentes del ciclo y de issues-automaticas no toman issues', () => {
  for (const clave of ['CICLO_TURNO', 'ISSUES_AUTOMATICAS']) assert.equal(antes('git switch -c fix/39-x', repoNuevo(), {}, { ...ENV, [clave]: '1' }), null);
  assert.deepEqual([llamadas(), notas()], [[], []]);
});

test('entradas que no sirven', () => {
  // Una nota de verdad fuera de la carpeta: un identificador con ruta no la alcanza.
  const fuera = join(NOTAS, '..', 'x.json');
  mkdirSync(NOTAS, { recursive: true });
  writeFileSync(fuera, JSON.stringify({ cwd: NOTAS, acciones: [{ tipo: 'issue' }] }));
  for (const e of [null, {}, 'x', { tool_name: 'Edit' }, { tool_name: 'Bash', hook_event_name: 'PreToolUse' }, { tool_name: 'Bash', hook_event_name: 'PreToolUse', tool_input: { command: 3 } },
    { tool_name: 'Bash', hook_event_name: 'PostToolUse', tool_use_id: '../x' }, { tool_name: 'Bash', hook_event_name: 'Stop' }]) assert.equal(procesar(e, ENV, ghFalso), '');
  assert.ok(existsSync(fuera));
  assert.match(antes('git switch -c fix/39-x', repoNuevo(), { tool_use_id: undefined }).additionalContext, /no se va a actualizar/);
});

test('las notas de comandos que nunca corrieron se borran al día', () => {
  mkdirSync(NOTAS, { recursive: true });
  for (const n of ['vieja', 'reciente']) writeFileSync(join(NOTAS, `${n}.json`), '{}');
  const ayer = Date.now() / 1000 - 25 * 3600;
  utimesSync(join(NOTAS, 'vieja.json'), ayer, ayer);
  antes('git switch -c fix/39-x', repoNuevo());
  assert.deepEqual(notas().sort(), ['reciente.json', 'toolu_1.json']);
});

test('dueño y repositorio de un remoto', () => {
  for (const u of ['git@github.com:a/b.git', 'https://github.com/a/b', 'https://github.com/a/b.git/', 'https://x:y@github.com/a/b.git', 'ssh://git@github.com/a/b.git', 'ssh://git@ssh.github.com:443/a/b.git', 'git@github.com-trabajo:a/b.git']) assert.equal(repoDeUrl(u), 'a/b', u);
  for (const u of ['https://gitlab.com/a/b', 'https://notgithub.com/a/b', 'C:/github.com/a/b', 'https://github.com/a', '', null]) assert.equal(repoDeUrl(u), null, String(u));
});

test('quién tiene la issue', () => {
  const de = (asignados, etiquetas = [], eventos = []) => otraPersona({ assignees: { nodes: asignados.map((login) => ({ login })) }, labels: { nodes: etiquetas.map((name) => ({ name })) }, timelineItems: { nodes: eventos.map(([a, l]) => ({ actor: { login: a }, label: { name: l } })) } }, 'yo', 'en proceso');
  assert.equal(de([]), null);
  assert.equal(de(['ana']), 'ana');
  assert.equal(de(['ana', 'yo']), null);
  assert.equal(de([], [], [['ana', 'en proceso']]), null, 'ya se la quitaron');
  assert.equal(de([], ['en proceso'], [['ana', 'en proceso']]), 'ana');
});

test('una nota dañada no se calla: avisa y la borra', () => {
  const input = JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'toolu_1', cwd: repoNuevo(), tool_input: { command: 'git switch -c fix/39-x' } });
  for (const [nota, motivo] of [['{"inicio":', '.*JSON.*'], ['null', 'la nota está dañada'], ['0', 'la nota está dañada'], ['{}', 'la nota está dañada']]) {
    mkdirSync(NOTAS, { recursive: true });
    writeFileSync(join(NOTAS, 'toolu_1.json'), nota);
    const r = spawnSync(process.execPath, [MODULO], { input, encoding: 'utf8', env: ENV, windowsHide: true });
    assert.equal(r.status, 0, nota);
    assert.match(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, new RegExp(`^Tablero: el gancho falló \\(${motivo}\\)\\. .*revisa a mano`), nota);
    assert.deepEqual(notas(), [], nota);
  }
});

test('como proceso: lee stdin, sale con 0 y escribe una sola línea', () => {
  const lanzar = (input, args = [], env = ENV) => spawnSync(process.execPath, [MODULO, ...args], { input, encoding: 'utf8', env, windowsHide: true });
  for (const input of ['', 'no es json', 'null', '{}', JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } })]) {
    const r = lanzar(input);
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', '']);
  }
  const deAna = { id: 'I_39', number: 39, state: 'OPEN', assignees: { nodes: [{ login: 'ana' }] }, labels: { nodes: [] }, timelineItems: { nodes: [] } };
  const conRespuesta = { ...ENV, FALSO_RESPUESTA: JSON.stringify({ data: { viewer: { id: 'U_yo', login: 'yo' }, repository: { id: 'R_1', label: null, i39: deAna } } }) };
  const r = lanzar(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'toolu_2', cwd: repoNuevo(), tool_input: { command: 'git switch -c fix/39-x' } }), [], conRespuesta);
  assert.equal(r.status, 0);
  assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'deny');
});

test('--configurar crea el archivo y no pisa uno que ya existe', () => {
  const lanzar = (...args) => spawnSync(process.execPath, [MODULO, '--configurar', ...args], { encoding: 'utf8', env: ENV, windowsHide: true });
  assert.equal(lanzar('https://github.com/users/a/projects/1', 'a/b').status, 1);
  rmSync(CONFIG);
  assert.equal(lanzar('https://github.com/users/a/projects/1').status, 1);
  assert.equal(lanzar('https://github.com/a', 'a/b').status, 1);
  assert.ok(!existsSync(CONFIG));
  assert.equal(lanzar('https://github.com/users/a/projects/1', 'a/b', 'a/c').status, 0);
  assert.deepEqual(validarConfig(JSON.parse(readFileSync(CONFIG, 'utf8'))).tableros[0].repos, ['a/b', 'a/c']);
});
