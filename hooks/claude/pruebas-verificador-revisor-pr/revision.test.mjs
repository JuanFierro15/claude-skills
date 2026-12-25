// Verificador: marcar, bloquear, cerrar y los fallos a medias.

import test from 'node:test';
import assert from 'node:assert/strict';
import { cerrarRevision, procesar } from '../tablero.mjs';
import { ENV, RAIZ, antes, estado, ghFalso, leer, llamadas, ponerConfig, ponerEstado, tocar } from '../pruebas/entorno-tablero.mjs';

const TABLERO = { url: 'https://github.com/users/Equipo/projects/1', repos: ['equipo/App', 'Equipo/web'], personas: { yo: 'Miguel', ana: 'Juan' } };
const AGY = 'agy -p x --mode plan';
const hace = (m) => new Date(Date.now() - m * 60000).toISOString();
const tarjeta = (revisa, va, m = 5) => ({ enTablero: true, valores: { ...(revisa && { Revisa: { name: revisa, updatedAt: hace(1) } }), ...(va && { 'Estado revisión': { name: va, updatedAt: hace(m) } }) } });
const preparar = (prs, extra = {}, t = {}) => { ponerConfig({ tableros: [{ ...TABLERO, ...t }] }); ponerEstado({ prs, ...extra }); };
const lanzar = (dato, gh = ghFalso) => leer(procesar({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 't', cwd: RAIZ, tool_input: { command: `REVISA_PR=${dato} ${AGY}` } }, ENV, gh));
const queda = (n) => Object.fromEntries(Object.entries(estado().prs[n].valores ?? {}).map(([c, v]) => [c, v.name]));
const escrituras = () => llamadas().filter((q) => q.includes('updateProjectV2ItemFieldValue')).length;
// Cambia la respuesta de una consulta de lectura.
const alterar = (cambiar) => (cuerpo) => {
  const r = ghFalso(cuerpo);
  if (!JSON.parse(cuerpo).query.startsWith('query')) return r;
  const datos = JSON.parse(r.stdout);
  datos.errors ??= [];
  cambiar(datos);
  return { status: 1, stdout: JSON.stringify(datos), stderr: '' };
};

test('C8: el último de tres tomado no marca ninguno, y con relevo se marcan los tres', () => {
  const prs = () => ({ 50: tarjeta(), 51: tarjeta('Juan', 'Aprobado'), 52: tarjeta('Juan', 'En curso', 180) });
  preparar(prs());
  const r = lanzar('equipo/App#50,equipo/App#51,equipo/App#52');
  assert.equal(r.permissionDecision, 'deny');
  assert.match(r.permissionDecisionReason, /Juan tiene la revisión de equipo\/App#52 «En curso» hace 3 h/);
  assert.deepEqual([escrituras(), queda(50), queda(51).Revisa], [0, {}, 'Juan']);
  const t = lanzar('relevo:equipo/App#50,equipo/App#51,equipo/App#52');
  assert.equal(t.permissionDecision, undefined);
  for (const n of [50, 51, 52]) assert.deepEqual(queda(n), { Revisa: 'Miguel', 'Estado revisión': 'En curso' });
});

test('C7: cerrar dos veces y volver a lanzar', () => {
  preparar({ 50: tarjeta() });
  lanzar('equipo/App#50');
  for (const como of ['falta-otro', 'aprobado', 'aprobado']) assert.equal(cerrarRevision([como, 'equipo/App#50'], ENV, ghFalso).codigo, 0);
  assert.equal(lanzar('equipo/App#50'), null);
  assert.equal(queda(50)['Estado revisión'], 'En curso');
  tocar((e) => { e.yo = 'ana'; });
  assert.deepEqual(cerrarRevision(['aprobado', 'equipo/App#50'], ENV, ghFalso), { codigo: 1, lineas: ['Tablero: no se anotó equipo/App#50: la revisión no es tuya: «Revisa» dice Miguel.'] });
  assert.equal(queda(50)['Estado revisión'], 'En curso');
});

test('fallo a medias: el valor del estado llega null con un error; no afirma que nadie lo revisa', () => {
  preparar({ 50: tarjeta('Juan', 'En curso') });
  const r = lanzar('equipo/App#50', alterar((d) => {
    d.data.tablero.projectV2.t0.nodes[0].estado = null;
    d.errors.push({ type: 'SERVICE_UNAVAILABLE', message: 'Something went wrong', path: ['tablero', 'projectV2', 't0', 'nodes', 0, 'estado'] });
  }));
  assert.equal(r.permissionDecision, undefined);
  assert.match(r.additionalContext, /no se anotó la revisión de equipo\/App#50: Something went wrong/);
  assert.deepEqual(queda(50), { Revisa: 'Juan', 'Estado revisión': 'En curso' });
});

test('fallo a medias: el PR no se pudo leer (no es que no exista)', () => {
  preparar({ 50: tarjeta() });
  const r = lanzar('equipo/App#50', alterar((d) => { d.data.r0.p0 = null; d.errors.push({ type: 'FORBIDDEN', message: 'Resource protected by organization SAML', path: ['r0', 'p0'] }); }));
  assert.match(r?.additionalContext ?? '', /SAML/);
});

test('fallo a medias en --revision: la lista de tarjetas no se pudo leer', () => {
  preparar({ 50: tarjeta('Miguel', 'En curso') });
  const r = cerrarRevision(['aprobado', 'equipo/App#50'], ENV, alterar((d) => { d.data.tablero.projectV2.t0 = null; d.errors.push({ message: 'Something went wrong', path: ['tablero', 'projectV2', 't0'] }); }));
  assert.equal(r.codigo, 1);
  assert.match(r.lineas.join('\n'), /Something went wrong/);
});

test('un nodo null en la lista no tumba el gancho', () => {
  preparar({ 50: tarjeta('Juan', 'En curso') });
  const r = lanzar('equipo/App#50', alterar((d) => { d.data.tablero.projectV2.t0.nodes.unshift(null); }));
  assert.equal(r?.permissionDecision, 'deny');
  assert.match(r.permissionDecisionReason, /Juan tiene la revisión de equipo\/App#50 «En curso»/);
});

test('C6: la tarjeta 101 tomada se bloquea con PR libres delante', () => {
  preparar({ 50: tarjeta(), 51: tarjeta('Juan', 'En curso') }, { relleno: 99 });
  const r = lanzar('equipo/App#50,equipo/App#51');
  assert.equal(r?.permissionDecision, 'deny');
  assert.match(r.permissionDecisionReason, /: Juan tiene la revisión de equipo\/App#51 «En curso»/);
  assert.equal(escrituras(), 0);
});

test('C17: estadosRevision con un solo nombre conserva los demás y se usa en el bloqueo', () => {
  preparar({ 50: tarjeta('Juan', 'Revisando') }, { campos: { Revisa: ['Miguel', 'Juan'], 'Estado revisión': ['Revisando', 'Falta otro revisor', 'Correcciones', 'Aprobado'] } }, { estadosRevision: { enCurso: 'Revisando' } });
  const r = lanzar('equipo/App#50');
  assert.equal(r.permissionDecision, 'deny');
  assert.match(r.permissionDecisionReason, /Juan tiene la revisión de equipo\/App#50 «Revisando»/);
  tocar((e) => { e.yo = 'ana'; });
  assert.equal(cerrarRevision(['falta-otro', 'equipo/App#50'], ENV, ghFalso).codigo, 0);
  assert.equal(queda(50)['Estado revisión'], 'Falta otro revisor');
});

test('C12: en PowerShell, una línea y sin GitHub', () => {
  preparar({ 50: tarjeta('Juan', 'En curso') });
  const r = antes('agy -p x --mode plan; claude -p x --model opus --tools Read', RAIZ, { tool_name: 'PowerShell' });
  assert.equal(r.permissionDecision, undefined);
  assert.equal(r.additionalContext.split('\n').length, 1);
  assert.deepEqual(llamadas(), []);
});
