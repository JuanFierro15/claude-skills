// La tarjeta al crear una issue y al abrir un PR.

import test from 'node:test';
import assert from 'node:assert/strict';
import { procesar } from './tablero.mjs';
import { ENV, RAIZ, antes, despues, estado, ghFalso, issue, leer, ponerEstado, repoNuevo } from './pruebas/entorno-tablero.mjs';

test('crear una issue la agrega en «Planteado» sin mover las que ya tienen columna', () => {
  const crear = (salida) => { antes('gh issue create -t a', RAIZ); return despues('', RAIZ, salida)?.additionalContext ?? null; };
  assert.match(crear('Creating issue\n\nhttps://github.com/Equipo/app/issues/39\n'), /#39 agregada al tablero en «Planteado»/);
  assert.equal(estado().issues[39].columna, 'Planteado');
  assert.deepEqual([estado().issues[39].asignados, estado().issues[39].etiquetas], [[], []]);
  assert.match(crear('https://github.com/Equipo/app/issues/24\nhttps://github.com/Equipo/app/issues/25\n'), /#24, #25/);
  ponerEstado({ issues: { 39: issue(39, { enTablero: true, columna: 'En revisión' }) } });
  assert.equal(crear('https://github.com/Equipo/app/issues/39\n'), null);
  assert.equal(estado().issues[39].columna, 'En revisión');
  assert.equal(crear('https://github.com/otros/app/issues/39\n'), null);
  // En un repo que no está en la lista no se queja de que falte el enlace.
  for (const c of ['gh issue create -R otros/app', 'gh issue create --repo=otros/app']) {
    antes(c, repoNuevo());
    assert.equal(despues('', RAIZ), null, c);
  }
  antes('gh issue create -t a', repoNuevo('https://github.com/otros/app'));
  assert.equal(despues('', RAIZ), null);
  assert.match(crear(''), /Quedó sin hacer: tarjeta de la issue nueva/);
  assert.match(crear('ver https://github.com/Equipo/app/issues/39 y ya'), /no mostró su enlace/);
});

test('abrir un PR pasa a «En revisión» las issues que cierra', () => {
  const abrir = (pr, salida = 'https://github.com/Equipo/app/pull/50\n') => {
    ponerEstado({ prs: { 50: pr } });
    antes('gh pr create --fill', RAIZ);
    return despues('', RAIZ, salida)?.additionalContext ?? null;
  };
  assert.match(abrir({ cierra: [['Equipo/app', 39], ['Equipo/app', 24]] }), /Tarjeta de #39, #24 en «En revisión»/);
  assert.equal(estado().issues[24].columna, 'En revisión');
  assert.match(abrir({ body: 'Texto\n\nCloses #39' }), /#39 en «En revisión»/, 'PR encadenado');
  // Sin Closes.
  assert.equal(abrir({ body: 'Ver #39' }), null);
  assert.equal(estado().issues[39].columna, undefined);
  assert.match(abrir({ headRefName: 'fix/39-x' }), /no dice «Closes #39»/);
  // Citar o cerrar la issue de otro repositorio no toca la que tiene ese número aquí.
  assert.equal(abrir({ body: 'Ver otros/cosa#39. Closes otros/cosa#39', cierra: [['otros/cosa', 39]] }), null);
  assert.equal(estado().issues[39].enTablero, undefined);
  assert.equal(abrir({ state: 'MERGED', cierra: [['Equipo/app', 39]] }), null);
  assert.equal(abrir({ body: 'Closes #404' }), null);
  assert.match(abrir({}, ''), /no mostró el enlace del PR/);
  // Falló porque ya había un PR: gh dice cuál es.
  ponerEstado({ prs: { 50: { cierra: [['Equipo/app', 39]] } } });
  antes('gh pr create --fill', RAIZ);
  const r = procesar({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_use_id: 'toolu_1', cwd: RAIZ, error: 'Exit code 1\nalready exists:\nhttps://github.com/Equipo/app/pull/50' }, ENV, ghFalso);
  assert.match(leer(r).additionalContext, /#39 en «En revisión»/);
  antes('gh pr create --fill', RAIZ);
  assert.equal(procesar({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_use_id: 'toolu_1', cwd: RAIZ, error: 'Exit code 1\nno commits' }, ENV, ghFalso), '');
});
