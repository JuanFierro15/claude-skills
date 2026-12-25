// Verificador, ronda 1: lecturas a medias de GitHub.

import test from 'node:test';
import assert from 'node:assert/strict';
import { cerrarRevision, procesar } from '../tablero.mjs';
import { ENV, RAIZ, antes, estado, ghFalso, leer, llamadas, ponerConfig, ponerEstado } from '../pruebas/entorno-tablero.mjs';

const TABLERO = { url: 'https://github.com/users/Equipo/projects/1', repos: ['equipo/App', 'Equipo/web'], personas: { yo: 'Miguel', ana: 'Juan' } };
const AGY = 'agy -p x --mode plan', MAL = 'Something went wrong';
const hace = new Date(Date.now() - 300000).toISOString();
const tarjeta = (revisa, va) => ({ enTablero: true, valores: { ...(revisa && { Revisa: { name: revisa, updatedAt: hace } }), ...(va && { 'Estado revisión': { name: va, updatedAt: hace } }) } });
const preparar = (prs, extra = {}) => { ponerConfig({ tableros: [TABLERO] }); ponerEstado({ prs, ...extra }); };
const alterar = (trozo, cambiar) => (cuerpo) => {
  const r = ghFalso(cuerpo);
  if (!cuerpo.includes(trozo)) return r;
  const d = JSON.parse(r.stdout);
  d.errors ??= [];
  cambiar(d);
  return { status: 1, stdout: JSON.stringify(d), stderr: '' };
};
const lanzar = (dato, gh = ghFalso) => leer(procesar({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 't', cwd: RAIZ, tool_input: { command: `REVISA_PR=${dato} ${AGY}` } }, ENV, gh));
const queda = (n) => Object.fromEntries(Object.entries(estado().prs[n].valores ?? {}).map(([c, v]) => [c, v.name]));
const PV = ['tablero', 'projectV2'];
const sinEscribir = (revisa) => {
  assert.deepEqual(llamadas().filter((q) => q.startsWith('mutation')), []);
  assert.deepEqual(queda(50), { Revisa: revisa, 'Estado revisión': 'En curso' });
};

test('nodes de la lista en null con error: dice el motivo y no escribe', () => {
  const cambiar = (d) => { d.data.tablero.projectV2.t0.nodes = null; d.errors.push({ message: MAL, path: [...PV, 't0', 'nodes'] }); };
  preparar({ 50: tarjeta('Juan', 'En curso') });
  assert.match(lanzar('equipo/App#50', alterar('viewer{login}', cambiar))?.additionalContext ?? '', /equipo\/App#50: Something went wrong/);
  sinEscribir('Juan');
  preparar({ 50: tarjeta('Miguel', 'En curso') });
  const cierre = cerrarRevision(['aprobado', 'equipo/App#50'], ENV, alterar('viewer{login}', cambiar));
  assert.match(cierre.lineas.join(), /Something went wrong/);
  assert.equal(cierre.codigo, 1);
  sinEscribir('Miguel');
});

test('nodes de los campos en null con error: dice el motivo y no escribe', () => {
  preparar({ 50: tarjeta('Juan', 'En curso') });
  const r = lanzar('equipo/App#50', alterar('viewer{login}', (d) => { d.data.tablero.projectV2.campos.nodes = null; d.errors.push({ message: MAL, path: [...PV, 'campos', 'nodes'] }); }));
  assert.match(r?.additionalContext ?? '', /Something went wrong/);
  sinEscribir('Juan');
});

test('falta un campo de verdad y además falla otra lectura: gana la lectura', () => {
  preparar({ 50: tarjeta('Juan', 'Aprobado') }, { campos: { 'Estado revisión': ['En curso', 'Aprobado'] } });
  const r = lanzar('equipo/App#50', alterar('viewer{login}', (d) => { d.data.tablero.projectV2.t0.nodes[0].estado = null; d.errors.push({ message: MAL, path: [...PV, 't0', 'nodes', 0, 'estado'] }); }));
  assert.match(r?.additionalContext ?? '', /Something went wrong/);
  assert.equal(queda(50)['Estado revisión'], 'Aprobado');
});

test('al agregar dos tarjetas, la que se leyó mal no se marca y la otra sí', () => {
  preparar({ 50: {}, 51: {} });
  const r = lanzar('equipo/App#50,equipo/App#51', alterar('addProjectV2ItemById', (d) => { d.data.p1.item.estado = null; d.errors.push({ message: MAL, path: ['p1', 'item', 'estado'] }); }));
  assert.match(r.additionalContext, /equipo\/App#51: Something went wrong/);
  assert.doesNotMatch(r.additionalContext, /App#50/);
  assert.deepEqual([queda(50), queda(51)], [{ Revisa: 'Miguel', 'Estado revisión': 'En curso' }, {}]);
});

test('el tablero no existe: el aviso lo dice con el error de GitHub', () => {
  preparar({ 50: tarjeta() }, { sinTablero: true });
  const r = lanzar('equipo/App#50', alterar('viewer{login}', (d) => { d.errors.push({ type: 'NOT_FOUND', message: 'Could not resolve to a ProjectV2 with the number 1.', path: PV }); }));
  assert.match(r.additionalContext, /no se anotó la revisión de equipo\/App#50: .*ProjectV2/);
});

test('falla la lectura de otra tarjeta del mismo repositorio: no se pisa la revisión de Juan', () => {
  preparar({ 50: tarjeta('Juan', 'En curso'), 51: tarjeta() });
  const r = lanzar('equipo/App#50', alterar('viewer{login}', (d) => { d.errors.push({ message: MAL, path: [...PV, 't0', 'nodes', 1, 'estado'] }); }));
  assert.equal(queda(50).Revisa, 'Juan');
  assert.equal(r.permissionDecision, undefined);
  assert.equal(r.additionalContext, `Tablero: no se anotó la revisión de equipo/App#50: ${MAL}. El comando sigue.`);
});

const abrir = (columna, gh) => {
  ponerConfig({ tableros: [TABLERO] });
  ponerEstado({ prs: { 50: columna ? { enTablero: true, columna } : {} }, columnas: ['Planteado', 'En proceso', 'En revisión', 'Bloqueado'] });
  antes('gh pr create --fill', RAIZ);
  return leer(procesar({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'toolu_1', cwd: RAIZ, tool_response: { stdout: 'https://github.com/Equipo/app/pull/50\n', stderr: '' } }, ENV, gh, () => {}));
};
test('la columna de la tarjeta del PR llega en null con un error', () => {
  const alta = abrir('Bloqueado', alterar('addProjectV2ItemById', (d) => { d.data.i50.item.fieldValueByName = null; d.errors.push({ message: MAL, path: ['i50', 'item', 'fieldValueByName'] }); }));
  assert.equal(estado().prs[50].columna, 'Bloqueado', 'la sacó de «Bloqueado»');
  assert.match(alta?.additionalContext ?? '', /Something went wrong/);
});
test('la segunda lectura de la tarjeta del PR falla a medias: lo dice', () => {
  const segunda = abrir(null, alterar(':node(id:', (d) => { d.data.t0.fieldValueByName = null; d.errors.push({ message: MAL, path: ['t0', 'fieldValueByName'] }); }));
  assert.match(segunda?.additionalContext ?? '', /Something went wrong/);
});

test('miles de asignaciones, por el gancho entero, en menos de un segundo', () => {
  preparar({ 50: tarjeta() });
  const t = performance.now();
  const r = antes(`${Array.from({ length: 9000 }, (_, i) => `ASIGNADA${i}=1; `).join('')}${AGY}`, RAIZ);
  assert.ok(performance.now() - t < 1000);
  assert.equal(r.permissionDecision, 'deny');
  assert.match(r.permissionDecisionReason, /falta REVISA_PR en la orden que lanza a agy/);
  assert.deepEqual(llamadas(), []);
});
