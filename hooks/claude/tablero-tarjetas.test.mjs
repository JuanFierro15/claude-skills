// La tarjeta al crear una issue y al abrir un PR.

import test from 'node:test';
import assert from 'node:assert/strict';
import { procesar } from './tablero.mjs';
import { ENV, RAIZ, antes, despues, estado, esperadas, ghFalso, issue, leer, llamadas, mientrasEspera, ponerEstado, repoNuevo } from './pruebas/entorno-tablero.mjs';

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

const COLUMNAS = ['Planteado', 'En proceso', 'En revisión', 'Hecho', 'Bloqueado', 'Listo para empezar'];
const enlace = (...numeros) => numeros.map((n) => `https://github.com/Equipo/app/pull/${n}\n`).join('');
function abrirPr(prs, extra = {}, salida = enlace(50)) {
  ponerEstado({ prs, columnas: COLUMNAS, ...extra });
  antes('gh pr create --fill', RAIZ);
  return despues('', RAIZ, salida)?.additionalContext ?? null;
}
const columnaDe = (n) => estado().prs[n].columna;
const enColumna = (columna, extra = {}) => ({ enTablero: true, columna, ...extra });
const CIERRA = { cierra: [['Equipo/app', 39]] };

test('la tarjeta del PR se mueve aunque no cierre issues, sin decir nada', () => {
  assert.equal(abrirPr({ 50: {} }), null);
  assert.equal(columnaDe(50), 'En revisión');
  assert.equal(abrirPr({ 50: CIERRA }), 'Tablero: Tarjeta de #39 en «En revisión».');
  assert.deepEqual([columnaDe(50), estado().issues[39].columna], ['En revisión', 'En revisión']);
  assert.equal(abrirPr({ 50: { isDraft: true } }), null);
  assert.equal(columnaDe(50), 'En proceso');
  assert.ok(!llamadas().some((q) => /Estado revisión|fieldId:"F_/.test(q)));
  assert.equal(abrirPr({ 50: { state: 'MERGED' } }), null);
  assert.equal(estado().prs[50].enTablero, undefined);
});

test('la tarjeta del PR solo sale de las columnas anteriores', () => {
  for (const [isDraft, desde, queda] of [
    [false, null, 'En revisión'], [false, 'Planteado', 'En revisión'], [false, 'EN PROCESO', 'En revisión'],
    [false, 'En revisión', 'En revisión'], [false, 'Hecho', 'Hecho'], [false, 'Bloqueado', 'Bloqueado'], [false, 'Listo para empezar', 'Listo para empezar'],
    [true, null, 'En proceso'], [true, 'Planteado', 'En proceso'], [true, 'En proceso', 'En proceso'], [true, 'En revisión', 'En revisión'], [true, 'Bloqueado', 'Bloqueado'],
  ]) {
    assert.equal(abrirPr({ 50: enColumna(desde, { isDraft }) }), null, desde);
    assert.equal(columnaDe(50), queda, `${isDraft} ${desde}`);
  }
  // Las que ya tenían columna no esperan.
  const previas = esperadas().length;
  abrirPr({ 50: enColumna('Planteado') });
  abrirPr({ 50: enColumna('En proceso') });
  assert.equal(esperadas().length, previas);
});

test('si falla la tarjeta del PR, la de la issue se mueve, y al revés', () => {
  // Falla la de la issue (no existe su columna) y la del PR, en borrador, se mueve.
  const soloIssue = abrirPr({ 50: { ...CIERRA, isDraft: true } }, { columnas: ['En proceso'] });
  assert.match(soloIssue, /^Tablero: Quedó sin hacer: tarjeta de #39: el tablero no tiene la columna «En revisión»/);
  assert.doesNotMatch(soloIssue, /del PR/);
  assert.equal(columnaDe(50), 'En proceso');
  const soloPr = abrirPr({ 50: { ...CIERRA, isDraft: true } }, { columnas: ['En revisión'] });
  assert.match(soloPr, /Tarjeta de #39 en «En revisión»[\s\S]*Quedó sin hacer: tarjeta del PR #50: el tablero no tiene la columna «En proceso»/);
  assert.equal(estado().issues[39].columna, 'En revisión');
  const ninguna = abrirPr({ 50: CIERRA }, { fallaMover: true });
  assert.match(ninguna, /tarjeta del PR #50 a «En revisión»: sin permiso para mover/);
  assert.match(ninguna, /tarjeta de #39 a «En revisión»/);
  assert.match(abrirPr({ 50: {} }, { sinPermiso: true }), /Quedó sin hacer: tarjeta del PR #50: no se encontró el tablero o falta el permiso/);
  assert.match(abrirPr({ 50: {} }, { sinTablero: true }), /tarjeta del PR #50: no se encontró el tablero/);
  assert.match(abrirPr({ 50: {} }, { fallaAlta: true }), /tarjeta del PR #50: sin permiso para agregar/);
  assert.match(abrirPr({}), /tarjeta del PR #50 y de la issue que cierra/);
});

test('GitHub caído para la tarjeta del PR: la nombra y la de la issue se mueve', () => {
  ponerEstado({ prs: { 50: CIERRA }, columnas: COLUMNAS });
  antes('gh pr create --fill', RAIZ);
  // Solo falla la primera consulta del tablero, la de la tarjeta del PR.
  let cortada = false;
  const gh = (cuerpo) => {
    const { query } = JSON.parse(cuerpo);
    if (!cortada && query.startsWith('query($duenoTablero')) { cortada = true; return { status: 1, stdout: '', stderr: 'HTTP 502' }; }
    return ghFalso(cuerpo);
  };
  const r = leer(procesar({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'toolu_1', cwd: RAIZ, tool_response: { stdout: enlace(50), stderr: '' } }, ENV, gh, () => {}));
  assert.match(r.additionalContext, /Tarjeta de #39 en «En revisión»[\s\S]*tarjeta del PR #50: HTTP 502/);
  assert.equal(estado().prs[50].enTablero, undefined);
});

const aPlanteado = (...numeros) => (e) => { for (const n of numeros) e.prs[n].columna = 'Planteado'; };

test('una tarjeta recién agregada que vuelve a «Planteado» se repone una vez', () => {
  mientrasEspera(aPlanteado(50));
  assert.equal(abrirPr({ 50: {} }), null);
  assert.deepEqual([esperadas(), columnaDe(50)], [[10000], 'En revisión']);
  assert.equal(llamadas().filter((q) => q.includes(':node(id:')).length, 1);
  abrirPr({ 50: { isDraft: true } });
  assert.equal(columnaDe(50), 'En proceso');
  mientrasEspera((e) => { e.prs[50].columna = 'PLANTEADO'; });
  abrirPr({ 50: {} });
  assert.equal(columnaDe(50), 'En revisión');
});

// Abre un PR y cambia la respuesta de las llamadas que lleven `trozo`.
function abrirAlterado(trozo, cambiar, prs = { 50: {} }, salida = enlace(50)) {
  ponerEstado({ prs, columnas: COLUMNAS });
  antes('gh pr create --fill', RAIZ);
  const gh = (cuerpo) => {
    const r = ghFalso(cuerpo);
    if (!cuerpo.includes(trozo)) return r;
    const respuesta = JSON.parse(r.stdout);
    respuesta.errors ??= [];
    cambiar(respuesta);
    return { status: 1, stdout: JSON.stringify(respuesta), stderr: '' };
  };
  return leer(procesar({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'toolu_1', cwd: RAIZ, tool_response: { stdout: salida, stderr: '' } }, ENV, gh, () => {}))?.additionalContext ?? null;
}
const MAL = 'Something went wrong';

test('una columna que no se pudo leer al agregar la tarjeta del PR no es «sin columna»', () => {
  const texto = abrirAlterado('addProjectV2ItemById', (r) => {
    r.data.i50.item.fieldValueByName = null;
    r.errors.push({ message: MAL, path: ['i50', 'item', 'fieldValueByName'] });
  }, { 50: enColumna('Bloqueado') });
  assert.equal(texto, 'Tablero: Quedó sin hacer: tarjeta del PR #50: Something went wrong. El trabajo sigue; hazlo a mano cuando se pueda.');
  assert.equal(columnaDe(50), 'Bloqueado');
  assert.match(abrirAlterado('addProjectV2ItemById', (r) => { r.data.i50.item = null; r.errors.push({ message: MAL }); }), /tarjeta del PR #50: Something/);
  // La llamada entera falla: también se dice.
  ponerEstado({ prs: { 50: {} }, columnas: COLUMNAS });
  antes('gh pr create --fill', RAIZ);
  const gh = (cuerpo) => (cuerpo.includes('addProjectV2ItemById') ? { status: 1, stdout: '', stderr: 'HTTP 502' } : ghFalso(cuerpo));
  const caida = leer(procesar({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'toolu_1', cwd: RAIZ, tool_response: { stdout: enlace(50), stderr: '' } }, ENV, gh, () => {}));
  assert.match(caida.additionalContext, /tarjeta del PR #50: HTTP 502/);
  // Con la columna leída, un error de otra cosa no la frena.
  assert.equal(abrirAlterado('addProjectV2ItemById', (r) => { r.errors.push({ message: MAL }); }, { 50: enColumna('Planteado') }), null);
  assert.equal(columnaDe(50), 'En revisión');
});

test('si la segunda lectura falla a medias, lo dice', () => {
  const vaciar = (path) => (r) => { r.data.t0.fieldValueByName = null; r.errors.push({ message: MAL, ...(path && { path }) }); };
  for (const path of [['t0', 'fieldValueByName'], null]) {
    assert.match(abrirAlterado(':node(id:', vaciar(path)), /Quedó sin hacer: tarjeta del PR #50 \(segunda lectura\): Something went wrong/);
  }
  // Con la columna leída no hay fallo, y el error de otra tarjeta no toca a una sin columna.
  assert.equal(abrirAlterado(':node(id:', (r) => { r.errors.push({ message: MAL, path: ['t0'] }); }), null);
  const texto = abrirAlterado(':node(id:', (r) => {
    r.data.t0.fieldValueByName = null;
    r.data.t1 = null;
    r.errors.push({ message: MAL, path: ['t1'] });
  }, { 50: {}, 51: {} }, enlace(50, 51));
  assert.match(texto, /^Tablero: Quedó sin hacer: tarjeta del PR #51 \(segunda lectura\): Something went wrong\./);
  assert.doesNotMatch(texto, /#50/);
});

test('el dueño del tablero en null, o una segunda lectura vacía sin motivo: lo dice', () => {
  const abrirCon = (trozo, data) => {
    ponerEstado({ prs: { 50: {} }, columnas: COLUMNAS });
    antes('gh pr create --fill', RAIZ);
    const gh = (cuerpo) => (cuerpo.includes(trozo) ? { status: 0, stdout: JSON.stringify({ data }), stderr: '' } : ghFalso(cuerpo));
    return leer(procesar({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'toolu_1', cwd: RAIZ, tool_response: { stdout: enlace(50), stderr: '' } }, ENV, gh, () => {})).additionalContext;
  };
  assert.match(abrirCon('duenoTablero', { tablero: null }), /tarjeta del PR #50: no se encontró el tablero/);
  assert.match(abrirCon(':node(id:', { t0: null }), /tarjeta del PR #50 \(segunda lectura\): GitHub no la devolvió/);
});

test('la segunda lectura no toca otra columna, y con dos tarjetas espera una vez', () => {
  mientrasEspera((e) => { e.prs[50].columna = 'Bloqueado'; });
  abrirPr({ 50: {} });
  assert.equal(columnaDe(50), 'Bloqueado');
  mientrasEspera((e) => { e.prs[50].columna = null; });
  assert.equal(abrirPr({ 50: {} }), null);
  assert.equal(columnaDe(50), null);
  mientrasEspera(aPlanteado(50, 51));
  const previas = esperadas().length;
  abrirPr({ 50: {}, 51: {} }, {}, enlace(50, 51));
  assert.equal(esperadas().length, previas + 1);
  assert.deepEqual([columnaDe(50), columnaDe(51)], ['En revisión', 'En revisión']);
});

test('si la segunda lectura o la segunda movida fallan, lo dice', () => {
  assert.match(abrirPr({ 50: {} }, { fallaRelectura: true }), /Quedó sin hacer: tarjeta del PR #50 \(segunda lectura\): no se pudo leer la tarjeta/);
  mientrasEspera((e) => { e.prs[50].columna = 'Planteado'; e.fallaMover = true; });
  assert.match(abrirPr({ 50: {} }), /Quedó sin hacer: tarjeta del PR #50 a «En revisión»: sin permiso para mover/);
  mientrasEspera((e) => { e.stderr = 'HTTP 502'; });
  assert.match(abrirPr({ 50: {} }), /tarjeta del PR #50 \(segunda lectura\): HTTP 502/);
  // Si la primera movida falló, no hay nada que reponer.
  mientrasEspera(null);
  const previas = esperadas().length;
  abrirPr({ 50: {} }, { fallaMover: true });
  assert.equal(esperadas().length, previas);
});

test('en la segunda lectura, un error sin ruta, con null o vacía se avisa', () => {
  for (const ruta of [{}, { path: null }, { path: [] }]) {
    const texto = abrirAlterado(':node(id:', (r) => { r.data.t0.fieldValueByName = null; r.errors.push({ message: MAL, ...ruta }); });
    assert.equal(texto, 'Tablero: Quedó sin hacer: tarjeta del PR #50 (segunda lectura): Something went wrong. El trabajo sigue; hazlo a mano cuando se pueda.', JSON.stringify(ruta));
  }
});

test('sin el enlace del PR, o en PowerShell, nombra la tarjeta del PR y la de la issue', () => {
  assert.equal(abrirPr({ 50: {} }, {}, ''), 'Tablero: Quedó sin hacer: tarjeta del PR y de la issue que cierra: el comando no mostró el enlace del PR. El trabajo sigue; hazlo a mano cuando se pueda.');
  const ps = { tool_name: 'PowerShell' };
  antes('gh pr create --fill', RAIZ, ps);
  assert.equal(despues('gh pr create --fill', RAIZ, enlace(50), ps).additionalContext, 'Tablero: en PowerShell no se actualiza solo. Pon a mano la tarjeta de la issue que cierra el PR y la del PR.');
});
