// Tomar una issue al crear su rama.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { procesar } from './tablero.mjs';
import { ENV, RAIZ, antes, correr, despues, estado, ghFalso, git, issue, leer, llamadas, notas, ponerEstado, repoNuevo, tomar } from './pruebas/entorno-tablero.mjs';

test('tomar una issue: etiqueta, asignación y tarjeta', () => {
  const { previo, posterior } = tomar('fix/39-telefono');
  assert.equal(previo, null);
  assert.match(posterior, /Issue #39 tomada/);
  const i = estado().issues[39];
  assert.deepEqual([i.etiquetas, i.asignados, i.columna, i.altas], [['en proceso'], ['yo'], 'En proceso', 1]);
  assert.deepEqual(estado().issues[24], issue(24));
  assert.deepEqual(notas(), []);
});

test('varias issues en una rama: también la segunda', () => {
  const { posterior } = tomar('fix/24-25-dos');
  assert.match(posterior, /#24, #25 tomada/);
  for (const n of [24, 25]) assert.deepEqual([estado().issues[n].asignados, estado().issues[n].columna], [['yo'], 'En proceso']);
});

test('repetir no duplica nada ni avisa otra vez', () => {
  const repo = repoNuevo();
  tomar('fix/39-telefono', repo);
  const uno = estado().issues[39], hechas = llamadas().length;
  const { posterior } = tomar('fix/39-otra', repo);
  assert.equal(posterior, null);
  assert.deepEqual(estado().issues[39], uno);
  assert.ok(!llamadas().slice(hechas).some((q) => /addLabels|addAssignees|updateProject/.test(q)));
});

test('una issue de otra persona se bloquea antes de crear la rama', () => {
  const casos = [
    [{ asignados: ['ana'], etiquetas: ['en proceso'] }, 'ana'],
    [{ asignados: ['ana'] }, 'ana'],
    [{ asignados: ['ana', 'luis'] }, 'ana y luis'],
    [{ etiquetas: ['En Proceso'], eventos: [['yo', 'en proceso'], ['ana', 'en proceso'], ['yo', 'bug']] }, 'ana'],
  ];
  for (const [datos, quien] of casos) {
    ponerEstado({ issues: { 39: issue(39, datos), 24: issue(24) } });
    const inicial = estado();
    for (const rama of ['fix/39-x', 'fix/24-39-x']) {
      const r = antes(`git switch -c ${rama}`, repoNuevo());
      assert.equal(r.permissionDecision, 'deny');
      assert.ok(r.permissionDecisionReason.includes(`#39 la tiene ${quien}.`), r.permissionDecisionReason);
      assert.match(r.permissionDecisionReason, /hablar con quien la tiene.*reasignar/);
      assert.doesNotMatch(r.permissionDecisionReason, /nombre|renombr|#24/);
    }
    assert.deepEqual(estado(), inicial);
    assert.deepEqual(notas(), []);
  }
});

test('una issue propia, compartida o sin dueño pasa', () => {
  for (const datos of [{ asignados: ['yo'] }, { asignados: ['ana', 'YO'] }, { etiquetas: ['en proceso'], eventos: [['yo', 'en proceso']] },
    { etiquetas: ['en proceso'], eventos: [[null, 'en proceso']] }, { etiquetas: ['bug'], eventos: [['ana', 'bug']] }]) {
    ponerEstado({ issues: { 39: issue(39, datos) } });
    const { previo, posterior } = tomar('fix/39-x');
    assert.equal(previo, null);
    assert.match(posterior, /#39 tomada/);
    // Nadie pierde su asignación.
    for (const a of datos.asignados ?? []) assert.ok(estado().issues[39].asignados.includes(a));
  }
});

test('issue cerrada o que no existe: no toca nada y lo dice', () => {
  ponerEstado({ issues: { 39: issue(39, { state: 'CLOSED', asignados: ['ana'] }), 24: issue(24) } });
  const { previo, posterior } = tomar('fix/39-404-x');
  assert.equal(previo, null);
  assert.match(posterior, /#39 está cerrada/);
  assert.match(posterior, /#404 no es una issue/);
  assert.deepEqual(estado().issues[39].etiquetas, []);
  // La que sí sirve se toma aunque la otra no.
  assert.match(tomar('fix/24-39-x').posterior, /#39 está cerrada[\s\S]*#24 tomada/);
});

test('si otra persona la toma entre el antes y el después, no se la quita', () => {
  const repo = repoNuevo();
  assert.equal(antes('git switch -c fix/39-x', repo), null);
  git(repo, 'switch', '-c', 'fix/39-x');
  ponerEstado({ issues: { 39: issue(39, { asignados: ['ana'] }) } });
  assert.match(despues('', repo).additionalContext, /la tiene ana y la rama ya existe/);
  assert.deepEqual(estado().issues[39].asignados, ['ana']);
});

test('rama sin número: recuerda en una línea, sin bloquear ni llamar a GitHub', () => {
  for (const rama of ['fix/telefono', 'chore/2026-12-23-x', 'chore/23-12-x']) {
    const { previo, posterior } = tomar(rama);
    assert.equal(previo, null);
    assert.match(posterior, /no lleva número de issue/);
    assert.ok(!posterior.includes('\n'));
  }
  assert.deepEqual(llamadas(), []);
  // Renombrarla como dice el aviso la toma.
  const repo = repoNuevo();
  tomar('fix/telefono', repo);
  assert.match(correr('git branch -m fix/39-telefono', repo, 'branch', '-m', 'fix/39-telefono').posterior, /#39 tomada/);
});

test('la rama de un bloque que sale de la rama de la issue no recuerda nada', () => {
  const repo = repoNuevo();
  tomar('feat/39-x', repo);
  assert.equal(tomar('feat/bloque-a', repo).posterior, null);
  git(repo, 'switch', 'main');
  assert.equal(correr('git worktree add -b bloque-b ../w feat/39-x', repo, 'branch', 'bloque-b', 'feat/39-x').posterior, null);
  // Una que sale de main estando en la rama de otra issue sí es trabajo aparte.
  git(repo, 'switch', 'feat/39-x');
  assert.match(correr('git switch -c fix/aparte main', repo, 'switch', '-c', 'fix/aparte', 'main').posterior, /no lleva número/);
  // Las dos en el mismo comando, desde main.
  const otro = repoNuevo(), c = 'git switch -c feat/39-x && git switch -c feat/bloque-c';
  antes(c, otro);
  for (const r of ['feat/39-x', 'feat/bloque-c']) git(otro, 'switch', '-c', r);
  assert.doesNotMatch(despues(c, otro)?.additionalContext ?? '', /no lleva número/);
});

test('volver a main antes de crear la rama: el recordatorio sí sale', () => {
  const repo = repoNuevo(), c = 'git switch main && git pull && git switch -c chore/limpieza';
  git(repo, 'switch', '-c', 'fix/39-x');
  antes(c, repo);
  git(repo, 'switch', 'main');
  git(repo, 'switch', '-c', 'chore/limpieza');
  assert.match(despues(c, repo).additionalContext, /no lleva número/);
});

// Una rama que lleva ahí un día.
function ramaVieja(repo, rama) {
  git(repo, '-c', 'user.name=x', '-c', 'user.email=x@x', 'branch', rama);
  const historial = join(repo, '.git', 'logs', 'refs', 'heads', ...rama.split('/'));
  writeFileSync(historial, readFileSync(historial, 'utf8').replace(/> \d+ /, `> ${Math.floor(Date.now() / 1000) - 86400} `));
}

test('restaurar un archivo antes de crear la rama no cuenta como cambio de rama', () => {
  const repo = repoNuevo(), c = 'git checkout . && git switch -c feat/bloque-a';
  git(repo, 'switch', '-c', 'feat/39-x');
  antes(c, repo);
  git(repo, 'switch', '-c', 'feat/bloque-a');
  assert.equal(despues(c, repo), null);
});

test('borrar la rama de una issue que tiene otra persona no se frena', () => {
  const repo = repoNuevo();
  ramaVieja(repo, 'fix/39-x');
  ponerEstado({ issues: { 39: issue(39, { asignados: ['ana'] }) } });
  for (const o of ['-D', '-df', '-fd', '-qD', '--del']) assert.equal(antes(`git branch ${o} fix/39-x`, repo), null, o);
  assert.deepEqual([llamadas(), notas()], [[], []]);
});

test('borrar la rama y crearla otra vez toma la issue', () => {
  const repo = repoNuevo(), c = 'git branch -D fix/39-x; git switch -c fix/39-x';
  ramaVieja(repo, 'fix/39-x');
  antes(c, repo);
  assert.equal(despues(c, repo), null, 'sigue la vieja');
  antes(c, repo);
  git(repo, 'branch', '-D', 'fix/39-x');
  git(repo, '-c', 'user.name=x', '-c', 'user.email=x@x', 'switch', '-c', 'fix/39-x');
  assert.match(despues(c, repo).additionalContext, /#39 tomada/);
});

test('bajar una rama con FETCH_HEAD: solo avisa si es de una issue del tablero y no coincide', () => {
  const copia = repoNuevo(null), commit = ['-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-q', '--allow-empty', '-m'];
  for (const r of ['fix/39-x', 'fix/sin-numero']) git(copia, 'branch', r);
  const bajar = (rama, repo, { crear = true, despuesDe = () => {} } = {}) => {
    const c = `git fetch copia ${rama} && git switch -c ${rama} FETCH_HEAD`;
    assert.equal(antes(c, repo), null);
    git(repo, 'fetch', '-q', copia, rama);
    if (crear) git(repo, 'switch', '-q', '-c', rama, 'FETCH_HEAD');
    despuesDe(repo);
    return despues(c, repo)?.additionalContext ?? null;
  };
  const otroCommit = (repo) => git(repo, ...commit, 'b'), sinFetchHead = (repo) => rmSync(join(repo, '.git', 'FETCH_HEAD'));
  assert.equal(bajar('fix/39-x', repoNuevo()), null);
  for (const despuesDe of [otroCommit, sinFetchHead]) assert.match(bajar('fix/39-x', repoNuevo(), { despuesDe }), /No se comprobó que fix\/39-x .*No se tocó #39\./);
  // El mismo commit, pero traído de otra rama.
  assert.match(bajar('fix/39-x', repoNuevo(), { despuesDe: (repo) => git(repo, 'fetch', '-q', copia, 'main') }), /No se comprobó/);
  assert.equal(bajar('fix/39-x', repoNuevo(), { crear: false }), null, 'no se creó');
  assert.equal(bajar('fix/sin-numero', repoNuevo(), { despuesDe: otroCommit }), null);
  assert.equal(bajar('fix/39-x', repoNuevo('https://github.com/otros/cosa.git'), { despuesDe: otroCommit }), null);
  assert.equal(bajar('fix/39-x', repoNuevo(null), { despuesDe: otroCommit }), null, 'sin origin');
  const conRama = repoNuevo();
  ramaVieja(conRama, 'fix/39-x');
  git(copia, ...commit, 'c');
  git(copia, 'branch', '-f', 'fix/39-x', 'main');
  assert.equal(bajar('fix/39-x', conRama, { crear: false }), null, 'ya existía');
  const borrada = (repo) => { git(repo, 'branch', '-D', 'fix/39-x'); git(repo, ...commit, 'd'); git(repo, '-c', 'user.name=x', '-c', 'user.email=x@x', 'branch', 'fix/39-x'); };
  assert.match(bajar('fix/39-x', conRama, { crear: false, despuesDe: borrada }), /No se comprobó/, 'borrada y creada otra vez');
  assert.deepEqual([llamadas(), notas(), estado().issues[39]], [[], [], issue(39)]);
});

test('main y master no llevan número y no se recuerda', () => {
  const repo = repoNuevo();
  assert.equal(correr('git branch -m main master', repo, 'branch', '-m', 'main', 'master').posterior, null);
  assert.equal(correr('git branch -m master main', repo, 'branch', '-m', 'master', 'main').posterior, null);
});

test('una rama que ya existía no toma la issue', () => {
  const repo = repoNuevo();
  ramaVieja(repo, 'fix/39-x');
  antes('git switch -c fix/39-x', repo);
  assert.equal(leer(procesar({ hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_use_id: 'toolu_1', cwd: repo, error: 'Exit code 128\nfatal: already exists' }, ENV, ghFalso)), null);
  assert.deepEqual(estado().issues[39], issue(39));
});

test('una rama creada en el mismo segundo que el comando no es nueva', () => {
  const repo = repoNuevo(), c = 'git switch -c fix/39-x';
  git(repo, 'branch', 'fix/39-x');
  // Un poco después, para que no dependa de en qué momento del segundo corre la prueba.
  const historial = join(repo, '.git', 'logs', 'refs', 'heads', 'fix', '39-x');
  writeFileSync(historial, readFileSync(historial, 'utf8').replace(/> \d+ /, `> ${Math.floor(Date.now() / 1000) + 60} `));
  antes(c, repo);
  assert.equal(despues(c, repo), null);
  assert.deepEqual(estado().issues[39], issue(39));
});

test('si git poda el historial de una rama vieja mientras corre el comando, no es nueva', () => {
  const repo = repoNuevo(), c = 'git switch -C fix/39-x main';
  ramaVieja(repo, 'fix/39-x');
  const historial = join(repo, '.git', 'logs', 'refs', 'heads', 'fix', '39-x'), linea = readFileSync(historial, 'utf8');
  writeFileSync(historial, linea.replace(/> \d+ /, '> 1700000000 ') + linea);
  antes(c, repo);
  writeFileSync(historial, linea);
  assert.equal(despues(c, repo), null);
  assert.deepEqual(estado().issues[39], issue(39));
});

test('una rama que ya existía no frena, aunque la issue la tenga otra persona', () => {
  const repo = repoNuevo();
  ramaVieja(repo, 'fix/39-x');
  const tomadas = { 39: issue(39, { asignados: ['ana'] }), 24: issue(24, { asignados: ['ana'] }) };
  ponerEstado({ issues: tomadas });
  for (const c of ['git switch fix/39-x || git switch -c fix/39-x', 'git switch -C fix/39-x main', 'git checkout -B fix/39-x', 'git branch -f fix/39-x main', 'git worktree add -B fix/39-x ../w']) assert.equal(antes(c, repo), null, c);
  assert.deepEqual(llamadas(), []);
  // La nueva del mismo comando sí, y solo por su issue.
  const r = antes('git switch fix/39-x || git switch -c fix/39-x; git branch fix/24-x', repo);
  assert.equal(r.permissionDecision, 'deny');
  assert.match(r.permissionDecisionReason, /#24 la tiene ana/);
  assert.doesNotMatch(r.permissionDecisionReason, /#39/);
  // Lo mismo con otra rama de esa issue.
  assert.equal(antes('git switch -c fix/39-xy', repo).permissionDecision, 'deny');
});

test('borrar y crear otra vez la rama de una issue ajena no la toma, y lo dice', () => {
  const repo = repoNuevo(), c = 'git branch -D fix/39-x && git switch -c fix/39-x';
  ramaVieja(repo, 'fix/39-x');
  ponerEstado({ issues: { 39: issue(39, { asignados: ['ana'] }) } });
  assert.equal(antes(c, repo), null);
  git(repo, 'branch', '-D', 'fix/39-x');
  git(repo, '-c', 'user.name=x', '-c', 'user.email=x@x', 'switch', '-c', 'fix/39-x');
  assert.match(despues(c, repo).additionalContext, /la tiene ana y la rama ya existe: no se tocó nada/);
  assert.deepEqual(estado().issues[39], issue(39, { asignados: ['ana'] }));
});

test('la columna del tablero con otras mayúsculas es la misma', () => {
  ponerEstado({ columnas: ['EN PROCESO'], issues: { 39: issue(39, { enTablero: true, columna: 'EN PROCESO', etiquetas: ['en proceso'], asignados: ['yo'] }), 24: issue(24) } });
  tomar('fix/39-x');
  assert.ok(!JSON.stringify(llamadas()).includes('updateProjectV2ItemFieldValue'));
  tomar('fix/24-x');
  assert.equal(estado().issues[24].columna, 'EN PROCESO');
});

test('una segunda rama no saca la tarjeta de «En revisión», pero sí de las demás', () => {
  ponerEstado({ issues: { 39: issue(39, { enTablero: true, columna: 'En revisión' }), 24: issue(24, { enTablero: true, columna: 'Hecho' }) } });
  assert.match(tomar('fix/39-x').posterior, /sigue en «En revisión»/);
  assert.equal(estado().issues[39].columna, 'En revisión');
  tomar('fix/24-x');
  assert.equal(estado().issues[24].columna, 'En proceso');
});

test('worktree, -C y cd usan el repositorio del comando y no el de la sesión', () => {
  const repo = repoNuevo(), ajeno = repoNuevo('https://github.com/otros/cosa.git');
  const w = join(RAIZ, 'w');
  const c = `git -C "${repo}" worktree add -b fix/39-x "${w}" main`;
  assert.equal(antes(c, ajeno), null);
  git(repo, 'worktree', 'add', '-b', 'fix/39-x', w, 'main');
  assert.match(despues(c, ajeno).additionalContext, /#39 tomada/);
  // Al terminar, la sesión ya quedó en otra carpeta: vale la que se anotó antes.
  const d = `cd "${repo}" && git switch -c fix/24-x`;
  assert.equal(antes(d, ajeno), null);
  git(repo, 'switch', '-c', 'fix/24-x');
  assert.match(despues(d, repo).additionalContext, /#24 tomada/);
});
