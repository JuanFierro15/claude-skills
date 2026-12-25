// Respuestas incompletas de GitHub: la revisión «En curso» de Juan no se pisa.

import test from 'node:test';
import assert from 'node:assert/strict';
import { cerrarRevision, procesar } from '../tablero.mjs';
import { ENV, RAIZ, antes, despues, estado, ghFalso, leer, llamadas, notas, ponerConfig, ponerEstado, repoNuevo } from '../pruebas/entorno-tablero.mjs';

const MAL = 'Something went wrong';
const AGY = 'agy -p x --mode plan';
const JUAN = { Revisa: 'Juan', 'Estado revisión': 'En curso' }, MIO = { Revisa: 'Miguel', 'Estado revisión': 'En curso' };
const RUTAS = [{}, { path: null }, { path: [] }];
const hace = () => new Date(Date.now() - 300000).toISOString();
const tarjeta = (revisa, va) => ({ enTablero: true, valores: { ...(revisa && { Revisa: { name: revisa, updatedAt: hace() } }), ...(va && { 'Estado revisión': { name: va, updatedAt: hace() } }) } });
const preparar = (prs, extra = {}, tablero = {}) => {
  ponerConfig({ tableros: [{ url: 'https://github.com/users/Equipo/projects/1', repos: ['equipo/App'], personas: { Yo: 'Miguel', ana: 'Juan' }, ...tablero }] });
  ponerEstado({ prs, ...extra });
};
const queda = (n) => Object.fromEntries(Object.entries(estado().prs[n].valores ?? {}).map(([c, v]) => [c, v.name]));
const alterar = (trozo, cambiar) => (cuerpo) => {
  const r = ghFalso(cuerpo);
  if (!JSON.parse(cuerpo).query.includes(trozo)) return r;
  const d = JSON.parse(r.stdout);
  d.errors ??= [];
  cambiar(d);
  if (!d.errors.length) delete d.errors;
  return { status: d.errors ? 1 : 0, stdout: JSON.stringify(d), stderr: '' };
};
const lanzar = (gh, dato = 'equipo/App#50', cwd = RAIZ, delante = '') => leer(procesar({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 't', cwd, tool_input: { command: `${delante}REVISA_PR=${dato} ${AGY}` } }, ENV, gh));
const escrituras = () => llamadas().filter((q) => q.includes('updateProjectV2ItemFieldValue')).length;
const sinAnotar = (n, m) => `Tablero: no se anotó la revisión de equipo/App#${n}: ${m}. El comando sigue.`;
const PV = ['tablero', 'projectV2'];

test('C1: dos tarjetas agregadas; con el error sin ruta ninguna, con la ruta de una la otra sí', () => {
  for (const ruta of RUTAS) {
    preparar({ 50: tarjeta('Juan', 'En curso'), 51: {} }, { relleno: 100 });
    const previas = escrituras();
    const r = lanzar(alterar('addProjectV2ItemById', (d) => { d.data.p0.item.estado = null; d.errors.push({ message: MAL, ...ruta }); }), 'equipo/App#50,equipo/App#51');
    assert.equal(r.permissionDecision, undefined);
    assert.equal(r.additionalContext, `${sinAnotar(50, MAL)}\n${sinAnotar(51, MAL)}`);
    assert.deepEqual([queda(50), queda(51), escrituras() - previas], [JUAN, {}, 0]);
  }
  for (const [alias, mala, buena] of [['p0', 50, 51], ['p1', 51, 50]]) {
    preparar({ [mala]: tarjeta('Juan', 'En curso'), [buena]: {} }, { relleno: 100 });
    const r = lanzar(alterar('addProjectV2ItemById', (d) => { d.data[alias].item.estado = null; d.errors.push({ message: MAL, path: [alias, 'item', 'estado'] }); }), 'equipo/App#50,equipo/App#51');
    assert.equal(r.permissionDecision, undefined);
    assert.equal(r.additionalContext, sinAnotar(mala, MAL));
    assert.deepEqual([queda(mala), queda(buena)], [JUAN, MIO]);
  }
});

test('C2: segunda lectura; sin ruta toca a las dos, con la ruta de una solo a esa', () => {
  const dos = (errores) => {
    ponerEstado({ prs: { 50: {}, 51: {} } });
    const cwd = repoNuevo(), c = 'gh pr create --fill';
    antes(c, cwd);
    const gh = alterar(':node(id:', (d) => { d.data.t0.fieldValueByName = null; d.data.t1.fieldValueByName = null; d.errors.push(...errores); });
    const enlaces = 'https://github.com/equipo/App/pull/50\nhttps://github.com/equipo/App/pull/51\n';
    return leer(procesar({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'toolu_1', cwd, tool_input: { command: c }, tool_response: { stdout: enlaces, stderr: '' } }, ENV, gh, () => {}))?.additionalContext ?? null;
  };
  const falla = (n) => `tarjeta del PR #${n} (segunda lectura): ${MAL}`;
  const todo = (f) => `Tablero: Quedó sin hacer: ${f}. El trabajo sigue; hazlo a mano cuando se pueda.`;
  for (const ruta of RUTAS) assert.equal(dos([{ message: MAL, ...ruta }]), todo(`${falla(50)}; ${falla(51)}`));
  assert.equal(dos([{ message: MAL, path: ['t1', 'fieldValueByName'] }]), todo(falla(51)));
  assert.equal(dos([{ message: MAL, path: ['t0'] }]), todo(falla(50)));
  assert.equal(dos([]), null);
});

test('C3: error con path null, y la nota de la rama queda', () => {
  const gh = alterar('viewer{login}', (d) => { d.errors.push({ message: MAL, path: null }); });
  preparar({ 50: tarjeta('Juan', 'En curso') });
  const r = lanzar(gh, 'equipo/App#50', repoNuevo(), 'git switch -c fix/39-x && ');
  assert.deepEqual([r.permissionDecision, r.additionalContext], [undefined, sinAnotar(50, MAL)]);
  assert.deepEqual([notas(), escrituras(), queda(50)], [['t.json'], 0, JUAN]);
  preparar({ 50: tarjeta('Miguel', 'En curso') });
  assert.deepEqual(cerrarRevision(['aprobado', 'equipo/App#50'], ENV, gh), { codigo: 1, lineas: [`Tablero: no se anotó equipo/App#50: ${MAL}.`] });
  assert.deepEqual([escrituras(), queda(50)], [0, MIO]);
});

test('C4: el campo leído que falta en la lista, también al agregar la tarjeta y con --revision', () => {
  for (const [campo, alias] of [['Estado revisión', 'estado'], ['Revisa', 'revisa']]) {
    const quitar = (d) => { const p = d.data.tablero.projectV2; p.campos.nodes = p.campos.nodes.filter((f) => f.name !== campo); };
    const lista = alterar('viewer{login}', (d) => { quitar(d); d.data.tablero.projectV2.t0.nodes[0][alias] = null; d.errors.push({ message: MAL, path: [...PV, 't0', 'nodes', 0, alias] }); });
    preparar({ 50: tarjeta('Juan', 'En curso') });
    let r = lanzar(lista);
    assert.deepEqual([r.permissionDecision, r.additionalContext, queda(50), escrituras()], [undefined, sinAnotar(50, MAL), JUAN, 0]);
    preparar({ 50: tarjeta('Miguel', 'En curso') });
    assert.deepEqual(cerrarRevision(['aprobado', 'equipo/App#50'], ENV, lista), { codigo: 1, lineas: [`Tablero: no se anotó equipo/App#50: ${MAL}.`] });
    preparar({ 50: tarjeta('Juan', 'En curso') }, { relleno: 100 });
    const alta = alterar('addProjectV2ItemById', (d) => { d.data.p0.item[alias] = null; d.errors.push({ message: MAL, path: ['p0', 'item', alias] }); });
    r = lanzar((cuerpo) => (JSON.parse(cuerpo).query.includes('viewer{login}') ? alterar('viewer{login}', quitar)(cuerpo) : alta(cuerpo)));
    assert.deepEqual([r.permissionDecision, r.additionalContext, queda(50), escrituras()], [undefined, sinAnotar(50, MAL), JUAN, 0]);
  }
  // El campo que de verdad no está.
  preparar({ 50: tarjeta() }, { campos: { Revisa: ['Miguel', 'Juan'] } });
  assert.equal(lanzar(ghFalso).additionalContext, 'Tablero: quedó sin anotar «Estado revisión» de equipo/App#50: el tablero no tiene el campo «Estado revisión». El comando sigue.');
  assert.deepEqual(queda(50), { Revisa: 'Miguel' });
});

test('C6: sin esos campos, o con un solo nombre, todo sigue igual', () => {
  for (const extra of [{}, { estadosRevision: {} }, { estadosRevision: { aprobado: 'Aprobado' } }]) {
    preparar({ 50: tarjeta() }, {}, extra);
    assert.equal(lanzar(ghFalso), null);
    assert.deepEqual(queda(50), MIO);
  }
});

// Cada parte de la respuesta vacía, con cada forma de error: si se pisa a Juan, tiene que decirlo.
test('ninguna parte vacía de la respuesta deja pisar a Juan sin decirlo', () => {
  const rutas = (o, base = []) => (o === null || typeof o !== 'object' ? [] : Object.entries(o).flatMap(([k, v]) => {
    const aqui = [...base, Array.isArray(o) ? Number(k) : k];
    return [aqui, ...rutas(v, aqui)];
  }));
  const poner = (raiz, ruta, v) => { const o = ruta.slice(0, -1).reduce((x, k) => x?.[k], raiz); if (o && typeof o === 'object') { if (v === undefined) delete o[ruta.at(-1)]; else o[ruta.at(-1)] = v; } };
  const pisadas = [], excepciones = [];
  let casos = 0;
  for (const [trozo, relleno, prs] of [['viewer{login}', 0, { 50: tarjeta('Juan', 'En curso') }], ['viewer{login}', 1, { 50: tarjeta('Juan', 'En curso'), 51: tarjeta() }], ['addProjectV2ItemById', 100, { 50: tarjeta('Juan', 'En curso') }]]) {
    let forma = null;
    preparar(prs, { relleno });
    lanzar(alterar(trozo, (d) => { forma = structuredClone(d.data); }));
    for (const ruta of rutas(forma).filter((r) => !(r[2] === 't0' && r[4] > 1))) {
      for (const valor of [null]) {
        const errores = [null, {}, { path: null }, { path: [] }, { path: ruta }, { path: ruta.slice(0, -1) }, { type: 'NOT_FOUND', path: ruta }, { type: 'NOT_FOUND' }];
        for (const err of errores) {
          preparar(prs, { relleno });
          casos++;
          let r;
          try { r = lanzar(alterar(trozo, (d) => { poner(d.data, ruta, valor); if (err) d.errors.push({ message: MAL, ...err }); })); }
          catch (error) { excepciones.push(`${trozo} ${ruta.join('.')}=${JSON.stringify(valor)} ${JSON.stringify(err)}: ${error.message}`); continue; }
          if (queda(50).Revisa !== 'Juan') pisadas.push({ ruta: `${trozo} ${ruta.join('.')}=${JSON.stringify(valor)}`, err: JSON.stringify(err), dice: r?.additionalContext ?? null });
        }
      }
    }
  }
  assert.ok(casos > 500, String(casos));
  assert.deepEqual(excepciones, []);
  // Con un error de GitHub, nunca. Sin él no hay cómo saber que falta algo, pero lo dice.
  assert.deepEqual(pisadas.filter((p) => p.err !== 'null'), []);
  assert.deepEqual(pisadas.filter((p) => !p.dice?.includes('«Revisa» decía Juan')), []);
});
