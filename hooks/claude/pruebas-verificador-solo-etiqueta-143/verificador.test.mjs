// Pruebas del verificador del bloque 143: intentan romper los repositorios de solo etiqueta.

import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { cerrarRevision, limpiarCerradas } from '../tablero.mjs';
import { ENV, RAIZ, antes, despues, estado, etiquetasQuitadas, ghFalso, git, issue, llamadas, notas, ponerConfig, ponerEstado, repoNuevo } from '../pruebas/entorno-tablero.mjs';

const NOTAS = 'Equipo/notas', EN_NOTAS = 'git@github.com:Equipo/notas.git';
const TABLERO = { url: 'https://github.com/users/Equipo/projects/1', repos: ['equipo/App'], personas: { yo: 'Miguel' } };
const PS = { tool_name: 'PowerShell' };
const suya = (n, extra = {}) => issue(n, { id: `N_${n}`, ...extra });
const cerrada = (n) => suya(n, { state: 'CLOSED', etiquetas: ['en proceso'], asignados: ['yo'] });
const configurar = (extra = {}) => ponerConfig({ tableros: [TABLERO], soloEtiqueta: [NOTAS], ...extra });
const conIssues = (issues, extra = {}) => ponerEstado({ otros: { 'equipo/notas': issues }, ...extra });
const aviso = (r) => r?.additionalContext ?? r?.permissionDecisionReason ?? null;

beforeEach(() => { configurar(); conIssues({ 39: suya(39), 24: suya(24) }); });
afterEach(() => { for (const q of llamadas()) assert.doesNotMatch(q, /ProjectV2/i); });

const sinNombrarTablero = (t) => { if (t !== null) assert.doesNotMatch(t, /tarjeta|columna|Revisa/i); };

test('todas las formas de crear la rama toman la issue', () => {
  for (const [c, args] of [
    ['git checkout -b fix/39-x', ['checkout', '-b', 'fix/39-x']],
    ['git branch fix/39-x', ['branch', 'fix/39-x']],
    [`git worktree add -b fix/39-x "${RAIZ}/wt-143"`, ['worktree', 'add', '-q', '-b', 'fix/39-x', `${RAIZ}/wt-143`]],
  ]) {
    conIssues({ 39: suya(39) });
    const cwd = repoNuevo(EN_NOTAS);
    assert.equal(antes(c, cwd), null, c);
    git(cwd, ...args);
    const t = aviso(despues(c, cwd));
    sinNombrarTablero(t);
    assert.match(t, /#39 tomada: etiqueta y asignación al día/, c);
    assert.deepEqual(estado().otros['equipo/notas'][39].asignados, ['yo'], c);
  }
});

test('GitHub sin responder antes de la rama: avisa sin nombrar el tablero', () => {
  conIssues({ 39: suya(39) }, { stderr: 'HTTP 502' });
  const t = aviso(antes('git switch -c fix/39-x', repoNuevo(EN_NOTAS)));
  assert.equal(t, 'Tablero: no se revisó si otra persona tiene #39 (HTTP 502). El comando sigue.');
});

test('fusión y cierre de solo etiqueta junto con uno con tablero', () => {
  conIssues({ 39: cerrada(39) }, { issues: { 24: issue(24, { state: 'CLOSED', etiquetas: ['en proceso'] }) } });
  const c = `gh issue close 39 -R ${NOTAS}; gh issue close 24 -R Equipo/app`;
  antes(c, RAIZ);
  const t = aviso(despues(c, RAIZ, '✓ Closed issue Equipo/notas#39 (a)\n✓ Closed issue Equipo/app#24 (b)\n'));
  assert.equal(t, 'Tablero: Etiqueta «en proceso» quitada de Equipo/notas#39, Equipo/app#24.');
  assert.deepEqual(etiquetasQuitadas().map((q) => q.id), ['N_39', 'I_24']);
});

test('repetir el cierre ya cerrado no vuelve a quitar ni dice nada', () => {
  conIssues({ 39: cerrada(39) });
  const c = `gh issue close 39 -R ${NOTAS}`;
  for (const salida of ['✓ Closed issue Equipo/notas#39 (a)\n', '! Issue Equipo/notas#39 (a) is already closed\n']) {
    antes(c, RAIZ);
    sinNombrarTablero(aviso(despues(c, RAIZ, salida)));
  }
  assert.equal(etiquetasQuitadas().length, 1);
});

test('--cerradas: un repositorio de solo etiqueta ilegible se nombra y sale con 1', () => {
  conIssues({ 39: cerrada(39) }, { ilegibles: ['equipo/notas'] });
  const r = limpiarCerradas([], ENV, ghFalso);
  assert.equal(r.codigo, 1);
  assert.deepEqual(r.lineas, ['Quedó sin hacer: leer Equipo/notas: sin acceso al repositorio.']);
});

test('«soloEtiqueta» mal escrita: --cerradas y --revision no tocan nada y salen con 1', () => {
  configurar({ soloEtiqueta: NOTAS });
  for (const r of [limpiarCerradas([], ENV, ghFalso), cerrarRevision(['aprobado', `${NOTAS}#1`], ENV, ghFalso)]) {
    assert.equal(r.codigo, 1);
    assert.match(r.lineas[0], /«soloEtiqueta» debe ser/);
  }
  assert.deepEqual(llamadas(), []);
});

test('con cualquier forma de -R, crear una issue o un PR no deja nota ni dice nada', () => {
  const cwd = repoNuevo(EN_NOTAS);
  for (const c of [`gh issue create -t a -R github.com/${NOTAS}`, `gh pr create --fill --repo=https://github.com/${NOTAS}`, `url=$(gh issue create -t a)`, `gh pr create --fill > pr.txt`]) {
    assert.equal(antes(c, cwd), null, c);
    assert.deepEqual(notas(), [], c);
    assert.equal(despues(c, cwd, ''), null, c);
  }
});

test('al fusionar o cerrar, el repositorio vale escrito de otras formas', () => {
  for (const c of [`gh issue close https://github.com/${NOTAS}/issues/39`, `gh issue close 39 --repo=${NOTAS}`, `gh issue close 39 -R github.com/${NOTAS}`, `gh pr merge 50 --repo=${NOTAS} --merge`]) {
    conIssues({ 39: cerrada(39) }, { prs: { 50: { state: 'MERGED', body: 'Closes #39' } } });
    antes(c, RAIZ);
    assert.equal(aviso(despues(c, RAIZ, '✓ Closed issue Equipo/notas#39 (a)\n')), 'Tablero: Etiqueta «en proceso» quitada de #39.', c);
    assert.deepEqual(estado().otros['equipo/notas'][39].etiquetas, [], c);
  }
});
