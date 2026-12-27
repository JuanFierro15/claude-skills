// Quién revisa cada PR: el bloqueo y la marca antes de lanzar al revisor, y
// `--revision` al terminar.

import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { LIMITE_REVISION_MS, cerrarRevision, procesar, validarConfig } from './tablero.mjs';
import { CONFIG, ENV, MODULO, RAIZ, antes, despues, estado, ghFalso, git, issue, leer, llamadas, notas, ponerConfig, ponerEstado, repoNuevo, tocar } from './pruebas/entorno-tablero.mjs';

const TABLERO = { url: 'https://github.com/users/Equipo/projects/1', repos: ['equipo/App', 'Equipo/web'], personas: { Yo: 'Miguel', ana: 'Juan' } };
const AGY = 'agy -p x --mode plan';
const PR = 'equipo/App#50';
const ESTADOS = ['Falta otro revisor', 'Correcciones', 'Aprobado'];

const hace = (minutos) => new Date(Date.now() - minutos * 60000).toISOString();
// Una tarjeta de PR en el tablero, con quién dice «Revisa» y en qué va.
const tarjeta = (revisa, va, minutos = 5) => ({
  enTablero: true,
  valores: { ...(revisa && { Revisa: { name: revisa, updatedAt: hace(9000) } }), ...(va && { 'Estado revisión': { name: va, updatedAt: hace(minutos) } }) },
});
function preparar(prs, extra = {}, tablero = {}) {
  ponerConfig({ tableros: [{ ...TABLERO, ...tablero }] });
  ponerEstado({ prs, ...extra });
}
const queda = (n) => Object.fromEntries(Object.entries(estado().prs[n].valores ?? {}).map(([campo, v]) => [campo, v.name]));
const escrituras = () => llamadas().filter((q) => q.includes('updateProjectV2ItemFieldValue'));
const lanzar = (dato = PR, extra = {}) => antes(`REVISA_PR=${dato} ${AGY}`, RAIZ, extra);
const bloqueado = (r) => {
  assert.equal(r?.permissionDecision, 'deny', JSON.stringify(r));
  return r.permissionDecisionReason;
};
const pasa = (r) => {
  assert.equal(r?.permissionDecision, undefined, JSON.stringify(r));
  return r?.additionalContext ?? null;
};
const MARCADO = { Revisa: 'Miguel', 'Estado revisión': 'En curso' };

test('sin REVISA_PR, o con uno que no vale: bloquea con las formas y sin llamar a GitHub', () => {
  preparar({ 50: tarjeta() });
  const falta = bloqueado(antes(AGY, RAIZ));
  assert.match(falta, /falta REVISA_PR en la orden que lanza a agy\./);
  assert.match(falta, /REVISA_PR=<dueño>\/<repo>#<n> agy -p \.\.\./);
  assert.match(falta, /REVISA_PR=ninguno/);
  assert.match(falta, /tal cual, sin variables, pegado a la orden que lanza al revisor \(dentro de la función/);
  assert.match(bloqueado(antes('AGY.EXE -p x --mode plan', RAIZ)), /lanza a agy/);
  assert.match(bloqueado(antes('claude --print x --model opus --tools Read', RAIZ)), /lanza a claude/);
  assert.match(bloqueado(lanzar('$PR')), /el REVISA_PR de la orden que lanza a agy no vale/);
  assert.match(bloqueado(antes(`REVISA_PR=${PR} ${AGY} & ${AGY}`, RAIZ)), /falta REVISA_PR/);
  assert.deepEqual([llamadas(), notas()], [[], []]);
});

test('ninguno, otro repositorio y lo que no es un revisor: sin salida y sin llamar a GitHub', () => {
  preparar({ 50: tarjeta('Juan', 'En curso') });
  for (const c of [`REVISA_PR=ninguno ${AGY}`, `REVISA_PR=otros/app#50 ${AGY}`, 'agy -p x --mode accept-edits', 'claude -p x --model haiku --tools Read', `echo "${AGY}"`, `# ${AGY}`]) {
    assert.equal(antes(c, RAIZ), null, c);
  }
  assert.deepEqual(llamadas(), []);
});

test('sin tablero.json no frena nada; dañado, avisa y no bloquea', () => {
  rmSync(CONFIG);
  assert.equal(antes(AGY, RAIZ), null);
  writeFileSync(CONFIG, '{');
  assert.match(pasa(antes(AGY, RAIZ)), /no se pudo leer tablero\.json/);
  for (const personas of [['Miguel'], 'Miguel', 5, null, { yo: '' }, { yo: 3 }]) {
    preparar({ 50: tarjeta() }, {}, { personas });
    assert.match(pasa(antes(AGY, RAIZ)), /no se pudo leer tablero\.json \(«personas» debe ser/, JSON.stringify(personas));
  }
  assert.deepEqual(llamadas(), []);
});

test('un PR que nadie revisa queda marcado antes de que corra', () => {
  preparar({ 50: tarjeta() });
  assert.equal(lanzar(), null);
  assert.deepEqual(queda(50), MARCADO);
  assert.equal(escrituras().length, 1);
  for (const va of [null, ...ESTADOS]) {
    preparar({ 50: tarjeta('Juan', va) });
    assert.equal(pasa(lanzar()), 'Tablero: en equipo/App#50 «Revisa» decía Juan: quedó en Miguel.', String(va));
    assert.deepEqual(queda(50), MARCADO);
  }
  preparar({ 50: tarjeta('MIGUEL', 'Aprobado') });
  assert.equal(lanzar(), null);
  // Sin tarjeta, la agrega.
  preparar({ 50: {} });
  assert.equal(lanzar(), null);
  assert.deepEqual([estado().prs[50].altas, queda(50)], [1, MARCADO]);
  assert.deepEqual(notas(), []);
});

test('«En curso» de otra persona, o sin nombre: bloquea y no escribe', () => {
  preparar({ 50: tarjeta('Juan', 'EN CURSO') });
  const r = bloqueado(lanzar());
  assert.match(r, /Juan tiene la revisión de equipo\/App#50 «EN CURSO» hace 5 min\./);
  assert.match(r, /Si ya lo acordaron, se toma con REVISA_PR=relevo:equipo\/App#50\./);
  preparar({ 50: tarjeta(null, 'En curso') });
  assert.match(bloqueado(lanzar()), /la revisión de equipo\/App#50 está «En curso» hace 5 min y no se sabe quién la hace/);
  // La tarjeta no salió en la lista, pero al agregarla viene tomada.
  preparar({ 50: tarjeta('Juan', 'En curso') }, { relleno: 150 });
  assert.match(bloqueado(lanzar()), /Juan tiene la revisión/);
  assert.deepEqual([escrituras(), queda(50).Revisa, notas()], [[], 'Juan', []]);
});

test('con relevo: se toma y dice a quién se relevó', () => {
  preparar({ 50: tarjeta('Juan', 'En curso') });
  assert.equal(pasa(lanzar(`relevo:${PR}`)), 'Tablero: relevaste a Juan en la revisión de equipo/App#50.');
  assert.deepEqual(queda(50), MARCADO);
  preparar({ 50: tarjeta(null, 'En curso') });
  assert.match(pasa(lanzar(`relevo:${PR}`)), /relevaste a quien la tenía \(no se sabe quién\)/);
  assert.deepEqual(queda(50), MARCADO);
});

test('«En curso» propio: no escribe y dice hace cuánto', (t) => {
  // Con el reloj quieto, el límite entre horas y días no depende de lo que tarde.
  const reloj = Date.now();
  t.mock.method(Date, 'now', () => reloj);
  preparar({ 50: tarjeta('miguel', 'En curso', 125) }, { yo: 'YO' });
  assert.match(pasa(lanzar()), /ya tienes la revisión de equipo\/App#50 «En curso» hace 2 h: no se anotó nada\./);
  assert.match(pasa(lanzar(`relevo:${PR}`)), /ya tienes/);
  assert.deepEqual(escrituras(), []);
  for (const [minutos, texto] of [[-10, '0 min'], [0, '0 min'], [59.5, '59 min'], [60.5, '1 h'], [47 * 60 + 59.5, '47 h'], [47 * 60 + 59, '47 h'], [48 * 60, '2 días'], [48 * 60 + 1, '2 días']]) {
    preparar({ 50: tarjeta('Miguel', 'En curso', minutos) });
    assert.ok(pasa(lanzar()).includes(`hace ${texto}:`), texto);
  }
});

test('sin «updatedAt» no dice cuánto hace, ni al avisar ni al bloquear', () => {
  const sinFecha = (revisa) => ({ enTablero: true, valores: { ...(revisa && { Revisa: { name: revisa } }), 'Estado revisión': { name: 'En curso' } } });
  preparar({ 50: sinFecha('Miguel') });
  assert.equal(pasa(lanzar()), 'Tablero: ya tienes la revisión de equipo/App#50 «En curso»: no se anotó nada. Lanzarla otra vez solo es un problema si es el mismo revisor.');
  preparar({ 50: sinFecha('Juan') });
  assert.match(bloqueado(lanzar()), /Juan tiene la revisión de equipo\/App#50 «En curso»\. Díselo/);
  preparar({ 50: sinFecha() });
  assert.match(bloqueado(lanzar()), /la revisión de equipo\/App#50 está «En curso» y no se sabe quién la hace\./);
  preparar({ 50: sinFecha('Juan') }, { yo: 'luis' });
  assert.match(pasa(lanzar()), /la revisión de equipo\/App#50, «En curso», es tuya/);
  assert.deepEqual(escrituras(), []);
});

const general = (motivo, ...prs) => `Tablero: no se anotó la revisión de ${(prs.length ? prs : [PR]).join(', ')}: ${motivo}. El comando sigue.`;
const SIN_EN_CURSO = { campos: { Revisa: ['Miguel', 'Juan'], 'Estado revisión': ['Aprobado'] } };
const SIN_OPCION = '«Estado revisión» no tiene la opción «En curso»';

test('el motivo es el primero que falla: quién lanza, «Revisa», «Estado revisión»', () => {
  for (const [extra, motivo] of [
    [{ yo: 'luis', campos: {} }, '«luis» no está en «personas» de tablero.json'],
    [{ campos: {} }, 'el tablero no tiene el campo «Revisa»'],
    [{ campos: { Revisa: ['Juan'] } }, '«Revisa» no tiene la opción «Miguel»'],
    [{ campos: { Revisa: ['Miguel'] } }, 'el tablero no tiene el campo «Estado revisión»'],
  ]) {
    for (const prs of [{ 50: tarjeta() }, { 50: {} }]) {
      preparar(prs, extra);
      const previas = mutaciones().length;
      assert.equal(pasa(lanzar()), general(motivo), motivo);
      // Ni escribe ni agrega la tarjeta.
      assert.deepEqual([mutaciones().length - previas, queda(50), estado().prs[50].enTablero], [0, {}, prs[50].enTablero], motivo);
    }
  }
});

test('un tablero incompleto: un solo aviso con sus PR, y el que no se puede anotar lleva el suyo', () => {
  preparar({ 50: tarjeta(), 60: { repo: 'Equipo/web' }, 51: { ...tarjeta(), state: 'CLOSED' } }, SIN_EN_CURSO);
  const texto = pasa(lanzar(`${PR},Equipo/web#60,equipo/App#51`));
  assert.equal(texto, `Tablero: no se anotó la revisión de equipo/App#51: el PR está cerrado. El comando sigue.\n${general(SIN_OPCION, PR, 'Equipo/web#60')}`);
  assert.deepEqual([mutaciones(), estado().prs[60].enTablero], [[], undefined]);
});

test('un tablero incompleto no quita el bloqueo, y cada PR lleva un solo aviso', () => {
  // Dos operaciones seguidas: bloquea, y con relevo pasa sin escribir ni decir que relevó.
  for (const campos of [SIN_EN_CURSO.campos, { Revisa: ['Juan'], 'Estado revisión': ['En curso'] }, { Revisa: ['Miguel', 'Juan'] }]) {
    preparar({ 50: tarjeta('Juan', 'En curso') }, { campos });
    if (campos['Estado revisión']) assert.match(bloqueado(lanzar()), /Juan tiene la revisión/, JSON.stringify(campos));
    assert.match(pasa(lanzar(`relevo:${PR}`)), /^Tablero: no se anotó la revisión de equipo\/App#50: [^\n]*El comando sigue\.$/);
    assert.deepEqual([mutaciones(), queda(50).Revisa], [[], 'Juan']);
  }
  preparar({ 50: tarjeta('Miguel', 'En curso'), 51: tarjeta() }, SIN_EN_CURSO);
  const propia = pasa(lanzar(`${PR},equipo/App#51`)).split('\n');
  assert.equal(propia.length, 2, propia.join('\n'));
  assert.match(propia[0], /ya tienes la revisión de equipo\/App#50/);
  assert.equal(propia[1], general(SIN_OPCION, 'equipo/App#51'));
  assert.doesNotMatch(pasa(lanzar()), /no se anotó la revisión/);
  // Sin saber quién lanza, o sin «Revisa»: el aviso de no haberlo podido comprobar, y nada más.
  for (const extra of [{ yo: 'luis' }, { campos: { 'Estado revisión': ['En curso'] } }]) {
    preparar({ 50: tarjeta('Juan', 'En curso') }, extra);
    assert.match(pasa(lanzar()), /^Tablero: no se pudo comprobar si la revisión de equipo\/App#50[^\n]*No se anotó nada\.$/);
  }
  assert.deepEqual(mutaciones(), []);
});

test('tablero.json incompleto: no escribe; corregido, la siguiente marca los dos campos', () => {
  preparar({ 50: {} }, {}, { personas: { ana: 'Juan' } });
  assert.equal(pasa(lanzar()), general('«yo» no está en «personas» de tablero.json'));
  assert.equal(estado().prs[50].enTablero, undefined);
  ponerConfig({ tableros: [TABLERO] });
  assert.equal(lanzar(), null);
  assert.deepEqual(queda(50), MARCADO);
});

test('con un tablero completo y otro no, el completo se marca y el otro solo avisa', () => {
  const otro = { ...TABLERO, url: 'https://github.com/orgs/Equipo/projects/2', repos: ['equipo/web'] };
  for (const [primero, segundo] of [[{ personas: { ana: 'Juan' } }, {}], [{}, { personas: { ana: 'Juan' } }]]) {
    ponerConfig({ tableros: [{ ...TABLERO, repos: ['equipo/App'], ...primero }, { ...otro, ...segundo }] });
    ponerEstado({ prs: { 50: {}, 60: { repo: 'Equipo/web' } } });
    const mal = primero.personas ? PR : 'Equipo/web#60';
    assert.equal(pasa(lanzar(`${PR},Equipo/web#60`)), general('«yo» no está en «personas» de tablero.json', mal));
    assert.deepEqual([queda(50), queda(60)], primero.personas ? [{}, MARCADO] : [MARCADO, {}]);
    assert.equal(estado().prs[primero.personas ? 50 : 60].enTablero, undefined);
  }
});

test('sin «personas» en ningún tablero, lanzar un revisor no hace nada', () => {
  preparar({ 50: tarjeta('Juan', 'En curso') }, {}, { personas: undefined });
  for (const c of [`REVISA_PR=${PR} ${AGY}`, `REVISA_PR=$PR ${AGY}`, AGY]) {
    for (const tool_name of ['Bash', 'PowerShell']) assert.equal(antes(c, RAIZ, { tool_name }), null, `${tool_name} ${c}`);
  }
  assert.deepEqual([llamadas(), notas()], [[], []]);
  // La rama del mismo comando se sigue tomando.
  const repo = repoNuevo();
  assert.equal(antes(`git switch -c fix/39-x && ${AGY}`, repo), null);
  git(repo, 'switch', '-c', 'fix/39-x');
  assert.match(despues('', repo).additionalContext, /#39 tomada/);
});

test('«personas» vacío cuenta como activado: avisa que quien lanza no está', () => {
  preparar({ 50: tarjeta() }, {}, { personas: {} });
  assert.match(bloqueado(antes(AGY, RAIZ)), /falta REVISA_PR/);
  assert.equal(pasa(lanzar()), general('«yo» no está en «personas» de tablero.json'));
  assert.deepEqual(mutaciones(), []);
});

test('con «personas» en un solo tablero: se pide REVISA_PR y los PR del otro pasan sin salida', () => {
  const sin = { ...TABLERO, url: 'https://github.com/users/Equipo/projects/2', repos: ['equipo/web'], personas: undefined };
  ponerConfig({ tableros: [sin, { ...TABLERO, repos: ['equipo/App'] }] });
  ponerEstado({ prs: { 50: tarjeta(), 60: { ...tarjeta('Juan', 'En curso'), repo: 'Equipo/web' } } });
  assert.match(bloqueado(antes(AGY, RAIZ)), /falta REVISA_PR/);
  assert.match(pasa(antes(AGY, RAIZ, { tool_name: 'PowerShell' })), /en PowerShell no se anota la revisión/);
  assert.equal(lanzar('Equipo/web#60'), null);
  assert.deepEqual(llamadas(), []);
  assert.equal(lanzar(`${PR},Equipo/web#60`), null);
  assert.ok(llamadas().every((q) => !q.includes('web')));
  assert.deepEqual([queda(50), queda(60)], [MARCADO, { Revisa: 'Juan', 'Estado revisión': 'En curso' }]);
});

test('el filtro rápido deja llegar un nombre con escapes, comillas o continuaciones de línea', () => {
  preparar({ 50: tarjeta() });
  for (const [c, programa] of [
    ["bash -c 'ag\\y -p x --mode plan'", 'agy'], ['a"g"y -p x --mode plan', 'agy'], ['agy -"p" x --mode plan', 'agy'],
    ['ag\\\ny -p x --mode plan', 'agy'], ['ag\\\r\ny -p x --mode plan', 'agy'], ['agy -\\\np x --mode plan', 'agy'],
    ["cl'au'de --pri\\nt x --model opus --tools Read", 'claude'],
  ]) {
    assert.match(bloqueado(antes(c, RAIZ)), new RegExp(`lanza a ${programa}\\.`), JSON.stringify(c));
  }
  // En PowerShell el escape es el acento grave.
  for (const c of ['ag`\ny -p x --mode plan', 'ag`\r\ny -p x --mode plan', 'a`gy -p x --mode plan']) {
    assert.match(pasa(antes(c, RAIZ, { tool_name: 'PowerShell' })), /en PowerShell no se anota/, JSON.stringify(c));
  }
  assert.deepEqual(llamadas(), []);
});

test('un comando que no nombra a un revisor sale sin leer la configuración', () => {
  writeFileSync(CONFIG, '{');
  for (const c of ['ls -p', 'echo "a g" -p', 'agy --version', 'flag yes -print', 'ag\\y --mode plan']) assert.equal(antes(c, RAIZ), null, c);
});

test('dos operaciones seguidas', () => {
  preparar({ 50: tarjeta() });
  assert.equal(lanzar(), null);
  assert.match(pasa(lanzar()), /ya tienes/);
  assert.equal(escrituras().length, 1);
  tocar((e) => { e.yo = 'ana'; });
  assert.match(bloqueado(lanzar()), /Miguel tiene la revisión/);
  for (const como of ['falta-otro', 'correcciones', 'aprobado']) {
    preparar({ 50: tarjeta() });
    assert.equal(lanzar(), null);
    assert.equal(cerrarRevision([como, PR], ENV, ghFalso).codigo, 0);
    tocar((e) => { e.yo = 'ana'; });
    assert.equal(pasa(lanzar()), 'Tablero: en equipo/App#50 «Revisa» decía Miguel: quedó en Juan.', como);
    assert.deepEqual(queda(50), { Revisa: 'Juan', 'Estado revisión': 'En curso' });
  }
  preparar({ 50: tarjeta() });
  lanzar();
  tocar((e) => { e.yo = 'ana'; });
  lanzar(`relevo:${PR}`);
  tocar((e) => { e.yo = 'yo'; });
  const antesDeCerrar = escrituras().length;
  const r = cerrarRevision(['aprobado', PR], ENV, ghFalso);
  assert.equal(r.codigo, 1);
  assert.match(r.lineas.join('\n'), /no es tuya: «Revisa» dice Juan/);
  assert.equal(escrituras().length, antesDeCerrar);
});

const DOS = `REVISA_PR=${PR},Equipo/web#60,EQUIPO/APP#50 ${AGY}`;

test('varios PR y varios revisores: una consulta por tablero y cada uno se marca una vez', () => {
  preparar({ 50: tarjeta(), 60: { ...tarjeta(), repo: 'Equipo/web' } });
  assert.equal(antes(`${DOS} & REVISA_PR=${PR} ${AGY}`, RAIZ), null);
  assert.equal(llamadas().filter((q) => q.startsWith('query')).length, 1);
  assert.equal(llamadas().length, 2);
  assert.equal(escrituras()[0].match(/updateProjectV2ItemFieldValue/g).length, 4);
  assert.deepEqual([queda(50), queda(60)], [MARCADO, MARCADO]);
  // Dos tableros, dos consultas.
  ponerConfig({ tableros: [{ ...TABLERO, repos: ['equipo/App'] }, { ...TABLERO, url: 'https://github.com/orgs/Equipo/projects/2', repos: ['equipo/web'] }] });
  ponerEstado({ prs: { 50: tarjeta(), 60: { ...tarjeta(), repo: 'Equipo/web' } } });
  const previas = llamadas().length;
  assert.equal(antes(DOS, RAIZ), null);
  assert.equal(llamadas().slice(previas).filter((q) => q.startsWith('query')).length, 2);
  assert.deepEqual([queda(50), queda(60)], [MARCADO, MARCADO]);
  // El relevo de un revisor vale para el PR, lo nombre antes o después.
  for (const c of [`REVISA_PR=relevo:${PR} ${AGY} & REVISA_PR=${PR} ${AGY}`, `REVISA_PR=${PR} ${AGY} & REVISA_PR=relevo:${PR} ${AGY}`]) {
    preparar({ 50: tarjeta('Juan', 'En curso') });
    assert.match(pasa(antes(c, RAIZ)), /relevaste a Juan/, c);
  }
});

test('si uno de varios está tomado, no se marca ninguno', () => {
  const tomado = { ...tarjeta('Juan', 'En curso'), repo: 'Equipo/web' };
  preparar({ 50: {}, 60: tomado });
  assert.match(bloqueado(antes(DOS, RAIZ)), /Juan tiene la revisión de Equipo\/web#60/);
  // Ni siquiera se agrega la tarjeta del que no la tenía.
  assert.deepEqual([llamadas().length, estado().prs[50].enTablero], [1, undefined]);
  // El tomado solo se ve al agregar su tarjeta.
  preparar({ 50: {}, 60: { ...tomado, enTablero: false } });
  assert.match(bloqueado(antes(DOS, RAIZ)), /Equipo\/web#60/);
  assert.deepEqual(escrituras(), []);
  preparar({ 50: tarjeta('Juan', 'En curso'), 60: { ...tarjeta(), repo: 'Equipo/web' } });
  assert.match(bloqueado(antes(DOS, RAIZ)), /equipo\/App#50\b|EQUIPO\/APP#50/);
  assert.deepEqual(escrituras(), []);
  preparar({ 50: tarjeta('Juan', 'En curso'), 60: tomado });
  const r = bloqueado(antes(DOS, RAIZ));
  assert.match(r, /relevo:EQUIPO\/APP#50,Equipo\/web#60\./);
});

test('no usa projectItems y con más de 100 tarjetas comprueba al agregar', () => {
  preparar({ 50: tarjeta('Juan', 'Aprobado') }, { relleno: 100 });
  assert.match(pasa(lanzar()), /decía Juan/);
  assert.deepEqual(queda(50), MARCADO);
  assert.ok(llamadas().some((q) => q.includes('addProjectV2ItemById')));
  assert.ok(!llamadas().join(' ').includes('projectItems'));
});

test('si algo falla, el comando pasa y el aviso dice qué quedó sin anotar', () => {
  const general = (motivo) => new RegExp(`no se anotó la revisión de equipo/App#50: ${motivo}.*El comando sigue`);
  // Falla la escritura de un campo: los dos se podían escribir.
  const de = (campo, motivo) => new RegExp(`quedó sin anotar «${campo}» de equipo/App#50: ${motivo}`);
  const casos = [
    [{ stderr: 'error connecting to api.github.com' }, {}, general('error connecting'), {}],
    [{ stderr: 'To get started, please run: gh auth login' }, {}, general('gh no tiene la sesión iniciada'), {}],
    [{ sinPermiso: true }, {}, general('no se encontró el tablero o falta el permiso'), {}],
    [{ sinTablero: true }, {}, general('no se encontró el tablero'), {}],
    [{ fallaAlta: true }, {}, general('sin permiso para agregar'), {}],
    [{ campos: { Revisa: ['Miguel'] } }, {}, general('el tablero no tiene el campo «Estado revisión»'), {}],
    [{ campos: { 'Estado revisión': ['En curso'] } }, {}, general('el tablero no tiene el campo «Revisa»'), {}],
    [{ campos: { Revisa: ['Miguel'], 'Estado revisión': ['Aprobado'] } }, {}, general('«Estado revisión» no tiene la opción «En curso»'), {}],
    [{ campos: { Revisa: ['Juan'], 'Estado revisión': ['En curso'] } }, {}, general('«Revisa» no tiene la opción «Miguel»'), {}],
    [{ yo: 'luis' }, {}, general('«luis» no está en «personas»'), {}],
    [{ campos: { Revisa: 'texto', 'Estado revisión': ['En curso'] } }, {}, general('el tablero no tiene el campo «Revisa»'), {}],
    [{ campos: { Revisa: ['Miguel'], 'Estado revisión': 'texto' } }, {}, general('el tablero no tiene el campo «Estado revisión»'), {}],
    [{ fallaCampo: 'Revisa' }, {}, de('Revisa', 'sin permiso para escribir Revisa'), { 'Estado revisión': 'En curso' }],
    [{ fallaCampo: 'Estado revisión' }, {}, de('Estado revisión', 'sin permiso para escribir'), { Revisa: 'Miguel' }],
    [{ stderrMutacion: 'HTTP 502' }, {}, /«Revisa» de equipo\/App#50: HTTP 502[\s\S]*«Estado revisión» de equipo\/App#50: HTTP 502/, {}],
  ];
  for (const [extra, tablero, aviso, escrito] of casos) {
    preparar({ 50: extra.fallaAlta ? {} : { enTablero: true } }, extra, tablero);
    const texto = pasa(lanzar());
    assert.match(texto ?? '', aviso);
    assert.deepEqual(queda(50), escrito, texto);
    assert.doesNotMatch(texto, /relevaste|quedó en/);
  }
  preparar({ 50: tarjeta() });
  const entrada = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'toolu_1', cwd: RAIZ, tool_input: { command: `REVISA_PR=${PR} ${AGY}` } };
  const con = (respuesta) => leer(procesar(entrada, ENV, () => respuesta)).additionalContext;
  assert.match(con({ status: 0, stdout: '{"data":{},"errors":[{"message":"algo raro"}]}', stderr: '' }), general('algo raro'));
  assert.match(con({ status: 0, stdout: '{"data":{}}', stderr: '' }), general('respuesta inesperada'));
  // El repositorio no se pudo leer.
  const sinRepo = { viewer: { login: 'yo' }, r0: null, tablero: { projectV2: { id: 'P', t0: { nodes: [] } } } };
  assert.match(con({ status: 0, stdout: JSON.stringify({ data: sinRepo }), stderr: '' }), general('no se encontró el PR'));
  // La tarjeta no se agrega: falla la llamada, o GitHub no la devuelve sin decir por qué.
  preparar({ 50: {} }, { stderrMutacion: 'HTTP 502' });
  assert.match(pasa(lanzar()), general('HTTP 502'));
  preparar({ 50: {} });
  const sinTarjeta = (cuerpo) => (cuerpo.includes('addProjectV2ItemById') ? { status: 0, stdout: '{"data":{}}', stderr: '' } : ghFalso(cuerpo));
  assert.match(leer(procesar(entrada, ENV, sinTarjeta)).additionalContext, general('GitHub no agregó su tarjeta'));
});

test('si la escritura de «Revisa» falla, no dice que se relevó ni que quedó', () => {
  for (const [va, dato] of [['En curso', `relevo:${PR}`], ['Aprobado', PR]]) {
    preparar({ 50: tarjeta('Juan', va) }, { fallaCampo: 'Revisa' });
    const texto = pasa(lanzar(dato));
    assert.match(texto, /quedó sin anotar «Revisa»/);
    assert.doesNotMatch(texto, /relevaste|quedó en/);
  }
});

test('«En curso» y no se puede saber si es propia: pasa, dice qué dice «Revisa» y no escribe', () => {
  for (const [extra, tablero, motivo] of [[{ yo: 'luis' }, {}, /«luis» no está en «personas»/], [{}, { personas: {} }, /no está en «personas»/]]) {
    preparar({ 50: tarjeta('Juan', 'En curso') }, extra, tablero);
    const texto = pasa(lanzar());
    assert.match(texto, /no se pudo comprobar si la revisión de equipo\/App#50, «En curso» hace 5 min, es tuya/);
    assert.match(texto, motivo);
    assert.match(texto, /«Revisa» dice Juan\./);
  }
  preparar({ 50: tarjeta(null, 'En curso') }, { campos: { 'Estado revisión': ['En curso'] } });
  assert.match(pasa(lanzar()), /el tablero no tiene el campo «Revisa».*«Revisa» dice nada/);
  preparar({ 50: tarjeta(null, 'En curso') }, { campos: { Revisa: 'texto', 'Estado revisión': ['En curso'] } });
  assert.match(pasa(lanzar()), /el tablero no tiene el campo «Revisa»/);
  assert.deepEqual(escrituras(), []);
  // El valor de un campo que no es de selección única llega vacío: no es «En curso».
  preparar({ 50: { enTablero: true, valores: { 'Estado revisión': {} } } }, { campos: { Revisa: ['Miguel'], 'Estado revisión': 'texto' } });
  assert.match(pasa(lanzar()), /no se anotó la revisión de equipo\/App#50: el tablero no tiene el campo «Estado revisión»/);
});

test('las consultas de la revisión tienen un límite total de 10 s', () => {
  assert.equal(LIMITE_REVISION_MS, 10000);
  ponerConfig({ tableros: [{ ...TABLERO, repos: ['equipo/App'] }, { ...TABLERO, url: 'https://github.com/users/Equipo/projects/2', repos: ['equipo/web'] }] });
  const limites = [];
  const lento = (cuerpo, env, limite) => {
    limites.push(limite);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
    return { error: { code: 'ETIMEDOUT' } };
  };
  const r = leer(procesar({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'toolu_1', cwd: RAIZ, tool_input: { command: DOS } }, ENV, lento));
  assert.match(r.additionalContext, /EQUIPO\/APP#50: GitHub no respondió a tiempo/);
  assert.match(r.additionalContext, /Equipo\/web#60: GitHub no respondió a tiempo/);
  assert.ok(limites[0] > 9000 && limites[0] <= 10000, String(limites));
  assert.ok(limites[1] < limites[0] - 150, String(limites));
});

test('un PR cerrado, fusionado o que no existe: pasa, no escribe y lo dice', () => {
  for (const [prs, motivo] of [[{ 50: { ...tarjeta('Juan', 'En curso'), state: 'CLOSED' } }, 'el PR está cerrado'], [{ 50: { ...tarjeta(), state: 'MERGED' } }, 'el PR está fusionado'],
    [{}, 'no se encontró el PR'], [{ 50: { ...tarjeta(), repo: 'Equipo/web' } }, 'no se encontró el PR']]) {
    // Con tarjetas ajenas en la lista, algunas sin contenido legible.
    preparar(prs, { relleno: 2 });
    assert.match(pasa(lanzar()), new RegExp(`no se anotó la revisión de equipo/App#50: ${motivo}`));
  }
  assert.ok(llamadas().every((q) => q.startsWith('query')));
});

// El GitHub falso, cambiando la respuesta de las llamadas que lleven `trozo`.
const alterado = (trozo, cambiar) => (cuerpo) => {
  const r = ghFalso(cuerpo);
  if (!cuerpo.includes(trozo)) return r;
  const respuesta = JSON.parse(r.stdout);
  respuesta.errors ??= [];
  cambiar(respuesta);
  return { status: 1, stdout: JSON.stringify(respuesta), stderr: '' };
};
const lanzarCon = (gh, dato = PR) => leer(procesar({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'toolu_1', cwd: RAIZ, tool_input: { command: `REVISA_PR=${dato} ${AGY}` } }, ENV, gh));
const EN_LISTA = ['tablero', 'projectV2', 't0', 'nodes', 0, 'estado'];

test('una lectura que falló no es un campo vacío: no marca y dice el motivo de GitHub', () => {
  const casos = [
    // El valor de la tarjeta.
    (r) => { r.data.tablero.projectV2.t0.nodes[0].estado = null; r.errors.push({ message: 'Something went wrong', path: EN_LISTA }); },
    // La lista entera, sus nodos, la definición del campo y la de todos los campos.
    (r) => { r.data.tablero.projectV2.t0.nodes = null; r.errors.push({ message: 'Something went wrong', path: ['tablero', 'projectV2', 't0', 'nodes'] }); },
    (r) => { r.data.tablero.projectV2.t0 = null; r.errors.push({ message: 'Something went wrong', path: ['tablero', 'projectV2', 't0'] }); },
    (r) => { r.data.tablero.projectV2.estado = null; r.data.tablero.projectV2.t0.nodes[0].estado = null; r.errors.push({ message: 'Something went wrong', path: ['tablero', 'projectV2', 'estado'] }); },
    (r) => { r.data.tablero.projectV2.campos = null; r.data.tablero.projectV2.estado = null; r.data.tablero.projectV2.t0 = { nodes: [] }; r.errors.push({ message: 'Something went wrong', path: ['tablero', 'projectV2', 'estado'] }); },
    // El dueño del tablero, el PR y su repositorio.
    (r) => { r.data.tablero = null; r.errors.push({ message: 'Something went wrong', path: ['tablero'] }); },
    (r) => { r.data.r0.p0 = null; r.errors.push({ type: 'FORBIDDEN', message: 'Something went wrong', path: ['r0', 'p0'] }); },
    (r) => { r.data.r0 = null; r.errors.push({ type: 'FORBIDDEN', message: 'Something went wrong', path: ['r0'] }); },
    // Sin ruta toca a todos, aunque diga que no encontró algo.
    (r) => { r.errors.push({ type: 'NOT_FOUND', message: 'Something went wrong' }); },
  ];
  for (const [i, cambiar] of casos.entries()) {
    preparar({ 50: tarjeta('Juan', 'En curso') });
    const texto = pasa(lanzarCon(alterado('viewer{login}', cambiar)));
    assert.equal(texto, 'Tablero: no se anotó la revisión de equipo/App#50: Something went wrong. El comando sigue.', `caso ${i}`);
    assert.deepEqual(queda(50), { Revisa: 'Juan', 'Estado revisión': 'En curso' }, `caso ${i}`);
    preparar({ 50: tarjeta('Miguel', 'En curso') });
    const r = cerrarRevision(['aprobado', PR], ENV, alterado('viewer{login}', cambiar));
    assert.deepEqual(r, { codigo: 1, lineas: ['Tablero: no se anotó equipo/App#50: Something went wrong.'] }, `caso ${i}`);
    assert.equal(queda(50)['Estado revisión'], 'En curso');
  }
  assert.deepEqual(escrituras(), []);
  preparar({ 50: tarjeta('Juan', 'En curso') });
  assert.match(pasa(lanzarCon(alterado('viewer{login}', (r) => { r.errors.push({ path: EN_LISTA }); }))), /GitHub no dejó leerlo/);
});

test('el fallo de la lista o del repositorio de otro PR no frena el bloqueo ni la marca', () => {
  const DOS_REPOS = `${PR},Equipo/web#60`;
  for (const path of [['tablero', 'projectV2', 't1', 'nodes', 0, 'estado'], ['r1', 'p1'], ['r1']]) {
    preparar({ 50: tarjeta(), 60: { ...tarjeta(), repo: 'Equipo/web' } });
    const texto = pasa(lanzarCon(alterado('viewer{login}', (r) => { r.errors.push({ message: 'Something went wrong', path }); }), DOS_REPOS));
    assert.equal(texto, 'Tablero: no se anotó la revisión de Equipo/web#60: Something went wrong. El comando sigue.', String(path));
    assert.deepEqual([queda(50), queda(60)], [MARCADO, {}], String(path));
  }
  // Dos PR del mismo repositorio: el error de uno no toca al otro.
  preparar({ 50: tarjeta(), 51: tarjeta() });
  assert.match(pasa(lanzarCon(alterado('viewer{login}', (r) => { r.errors.push({ message: 'Something went wrong', path: ['r0', 'p1'] }); }), `${PR},equipo/App#51`)), /equipo\/App#51: Something/);
  assert.deepEqual([queda(50), queda(51)], [MARCADO, {}]);
  // Con el PR 50 tomado, el mismo fallo en el otro PR tampoco frena su bloqueo.
  const otroRepo = { dos: DOS_REPOS, n: 60, repo: 'Equipo/web' }, mismoRepo = { dos: `${PR},equipo/App#51`, n: 51, repo: 'Equipo/app' };
  for (const [path, { dos, n, repo }] of [[['tablero', 'projectV2', 't1', 'nodes', 0, 'estado'], otroRepo], [['r1', 'p1'], otroRepo], [['r1'], otroRepo], [['r0', 'p1'], mismoRepo]]) {
    preparar({ 50: tarjeta('Juan', 'En curso'), [n]: { ...tarjeta(), repo } });
    const previas = llamadas().length;
    const r = lanzarCon(alterado('viewer{login}', (x) => { x.errors.push({ message: 'Something went wrong', path }); }), dos);
    assert.equal(bloqueado(r), 'No se corrió el comando: Juan tiene la revisión de equipo/App#50 «En curso» hace 5 min. Díselo a la persona con la que trabajas. Si ya lo acordaron, se toma con REVISA_PR=relevo:equipo/App#50.', String(path));
    assert.deepEqual(llamadas().slice(previas).filter((q) => q.startsWith('mutation')), [], String(path));
    assert.deepEqual([queda(50), queda(n)], [{ Revisa: 'Juan', 'Estado revisión': 'En curso' }, {}], String(path));
  }
});

test('si alguna tarjeta de la lista no se pudo leer, no se marca nada del repositorio y lo dice', () => {
  const MAL = 'Something went wrong';
  const casos = [
    // La de otro PR, con su contenido, sin él y vacía.
    (p) => { p.t0.nodes[1].estado = null; return [['t0', 'nodes', 1, 'estado']]; },
    (p) => { p.t0.nodes[1].content = null; return [['t0', 'nodes', 1, 'content']]; },
    (p) => { p.t0.nodes[1] = null; return [['t0', 'nodes', 1]]; },
    // El nombre de un campo y, a la vez, el estado de esta: sin el nombre, el campo parece no existir.
    (p) => { p.campos.nodes[1] = null; p.t0.nodes[0].estado = null; return [['campos', 'nodes', 1], ['t0', 'nodes', 0, 'estado']]; },
  ];
  for (const [i, cambiar] of casos.entries()) {
    preparar({ 50: tarjeta('Juan', 'En curso'), 51: tarjeta() });
    const gh = alterado('viewer{login}', (r) => { for (const path of cambiar(r.data.tablero.projectV2)) r.errors.push({ message: MAL, path: ['tablero', 'projectV2', ...path] }); });
    assert.equal(pasa(lanzarCon(gh)), 'Tablero: no se anotó la revisión de equipo/App#50: Something went wrong. El comando sigue.', `caso ${i}`);
    assert.deepEqual(queda(50), { Revisa: 'Juan', 'Estado revisión': 'En curso' }, `caso ${i}`);
  }
  assert.deepEqual(escrituras(), []);
});

test('un nodo null en las listas no tumba el gancho', () => {
  preparar({ 50: tarjeta('Juan', 'En curso') });
  const r = lanzarCon(alterado('viewer{login}', (x) => { x.data.tablero.projectV2.t0.nodes.unshift(null); x.data.tablero.projectV2.campos.nodes.unshift(null); }));
  assert.match(bloqueado(r), /Juan tiene la revisión/);
});

test('al agregar la tarjeta, una lectura que falló tampoco marca encima', () => {
  const fallar = (path) => alterado('addProjectV2ItemById', (r) => { r.data.p0.item.estado = null; r.errors.push({ message: 'Something went wrong', ...(path && { path }) }); });
  for (const path of [['p0', 'item', 'estado'], null]) {
    preparar({ 50: tarjeta('Juan', 'En curso') }, { relleno: 100 });
    assert.equal(pasa(lanzarCon(fallar(path))), 'Tablero: no se anotó la revisión de equipo/App#50: Something went wrong. El comando sigue.');
    assert.deepEqual([queda(50).Revisa, escrituras()], ['Juan', []]);
  }
  preparar({ 50: {}, 51: {} });
  const otro = alterado('addProjectV2ItemById', (r) => { r.errors.push({ message: 'Something went wrong', path: ['p1', 'item', 'estado'] }); });
  assert.match(pasa(lanzarCon(otro, `${PR},equipo/App#51`)), /equipo\/App#51: Something/);
  assert.deepEqual([queda(50), queda(51)], [MARCADO, {}]);
});

test('un campo que no existe no es una lectura que falló, tenga o no tarjeta el PR', () => {
  for (const enTablero of [true, false]) {
    preparar({ 50: { enTablero } }, { campos: { Revisa: ['Miguel'] } });
    assert.match(pasa(lanzar()), /^Tablero: no se anotó la revisión de equipo\/App#50: el tablero no tiene el campo «Estado revisión»\. El comando sigue\.$/);
    // Ni escribe ni agrega la tarjeta.
    assert.deepEqual([queda(50), estado().prs[50].enTablero, escrituras()], [{}, enTablero, []]);
  }
  // Si el campo está en la lista, con otras mayúsculas, su error sí es un fallo.
  preparar({ 50: tarjeta() }, {}, { campoRevisa: 'revisa' });
  assert.match(pasa(lanzar()), /no se anotó la revisión de equipo\/App#50: Could not resolve to a field with the name revisa/);
  assert.deepEqual(queda(50), {});
});

test('con varios fallos en una mutación, cada uno dice su motivo', () => {
  const dosFallos = (clave) => (x) => { for (const [i, message] of [[1, 'motivo dos'], [0, 'motivo uno']]) { x.data[clave + i] = null; x.errors.push({ message, path: [clave + i] }); } };
  preparar({ 50: tarjeta() });
  const alEscribir = pasa(lanzarCon(alterado('updateProjectV2ItemFieldValue', dosFallos('w'))));
  assert.match(alEscribir, /«Revisa» de equipo\/App#50: motivo uno\.[\s\S]*«Estado revisión» de equipo\/App#50: motivo dos\./);
  preparar({ 50: {}, 51: {} });
  const alAgregar = pasa(lanzarCon(alterado('addProjectV2ItemById', dosFallos('p')), `${PR},equipo/App#51`));
  assert.match(alAgregar, /App#50: motivo uno\.[\s\S]*App#51: motivo dos\./);
});

test('un error con la ruta vacía no tumba el gancho: no marca y lo dice', () => {
  preparar({ 50: tarjeta('Juan', 'En curso') });
  const texto = pasa(lanzarCon(alterado('viewer{login}', (x) => { x.errors.push({ type: 'NOT_FOUND', message: 'Something went wrong', path: [] }); })));
  assert.match(texto, /no se anotó la revisión de equipo\/App#50: Something went wrong/);
  assert.equal(queda(50).Revisa, 'Juan');
});

test('respuestas a medias sin motivo: no se dan por buenas y el aviso dice algo', () => {
  const conTarjeta = tarjeta('Miguel', 'En curso');
  preparar({ 50: conTarjeta });
  const r = cerrarRevision(['aprobado', PR], ENV, alterado('updateProjectV2ItemFieldValue', (x) => { x.data.w0 = null; }));
  assert.deepEqual(r, { codigo: 1, lineas: ['Tablero: no se anotó equipo/App#50: GitHub no lo anotó.'] });
  // El dueño del tablero no existe.
  const sinDueno = alterado('viewer{login}', (x) => { x.data.tablero = null; });
  assert.match(pasa(lanzarCon(sinDueno)), /no se encontró el tablero/);
  assert.match(cerrarRevision(['aprobado', PR], ENV, sinDueno).lineas[0], /no se encontró el tablero/);
  preparar({ 50: tarjeta(null, 'En curso') }, {}, { personas: undefined });
  assert.match(cerrarRevision(['aprobado', PR], ENV, ghFalso).lineas[0], /«Revisa» dice nada\.$/);
});

test('--revision tiene un límite total de 25 s', (t) => {
  ponerConfig({ tableros: [{ ...TABLERO, repos: ['equipo/App'] }, { ...TABLERO, url: 'https://github.com/users/Equipo/projects/2', repos: ['equipo/web'] }] });
  ponerEstado({ prs: { 50: tarjeta('Miguel'), 60: { ...tarjeta('Miguel'), repo: 'Equipo/web' } } });
  let reloj = Date.now();
  t.mock.method(Date, 'now', () => reloj);
  const limites = [];
  const lento = (cuerpo, env, limite) => { limites.push(limite); reloj += 9000; return ghFalso(cuerpo); };
  const r = cerrarRevision(['aprobado', PR, 'Equipo/web#60'], ENV, lento);
  assert.deepEqual(limites, [10000, 10000, 7000]);
  assert.match(r.lineas.at(-1), /Equipo\/web#60: GitHub no respondió a tiempo/);
});

test('un comando que no lanza un revisor no mira la configuración', () => {
  writeFileSync(CONFIG, '{');
  assert.equal(antes('agy -p x --mode accept-edits', RAIZ), null);
});

test('miles de asignaciones delante de un revisor responden en menos de un segundo', () => {
  const comando = `${Array.from({ length: 6000 }, (_, i) => `v${i}=1;`).join(' ')} REVISA_PR=ninguno ${AGY}`;
  const inicio = Date.now();
  assert.equal(antes(comando, RAIZ), null);
  assert.ok(Date.now() - inicio < 1000, `${Date.now() - inicio} ms`);
});

test('en PowerShell solo recuerda, y los agentes del ciclo no ven nada', () => {
  preparar({ 50: tarjeta('Juan', 'En curso') });
  const texto = pasa(antes(AGY, RAIZ, { tool_name: 'PowerShell' }));
  assert.match(texto, /en PowerShell no se anota la revisión: marca a mano/);
  assert.ok(!texto.includes('\n'));
  for (const clave of ['CICLO_TURNO', 'ISSUES_AUTOMATICAS']) assert.equal(antes(AGY, RAIZ, {}, { ...ENV, [clave]: '1' }), null);
  assert.deepEqual([llamadas(), notas()], [[], []]);
});

const RAMA = `git switch -c fix/39-x && REVISA_PR=${PR} ${AGY}`;

test('con una rama en el mismo comando: el bloqueo por la issue ajena no marca la revisión', () => {
  preparar({ 50: tarjeta() }, { issues: { 39: issue(39, { asignados: ['ana'] }) } });
  assert.match(bloqueado(antes(RAMA, repoNuevo())), /la issue #39 la tiene ana/);
  assert.deepEqual([escrituras(), queda(50), llamadas().length], [[], {}, 1]);
  preparar({ 50: tarjeta('Juan', 'En curso') });
  assert.match(bloqueado(antes(RAMA, repoNuevo())), /Juan tiene la revisión/);
  assert.deepEqual(notas(), []);
});

test('con una rama en el mismo comando: los avisos salen juntos y la rama se anota', () => {
  preparar({ 50: tarjeta('Juan') });
  const repo = repoNuevo();
  const r = antes(RAMA, repo, { tool_use_id: undefined });
  assert.match(pasa(r), /decía Juan[\s\S]*\nTablero: no se va a actualizar/);
  preparar({ 50: tarjeta() }, { stderr: 'HTTP 502' });
  assert.match(pasa(antes(RAMA, repo)), /no se revisó si otra persona tiene #39[\s\S]*no se anotó la revisión/);
  preparar({ 50: tarjeta() });
  assert.equal(antes(RAMA, repo), null);
  git(repo, 'switch', '-c', 'fix/39-x');
  assert.match(despues(RAMA, repo).additionalContext, /#39 tomada/);
  // Si la rama no es de ningún tablero, la revisión se marca igual.
  preparar({ 50: tarjeta() });
  assert.equal(antes(RAMA, repoNuevo('https://github.com/otros/cosa.git')), null);
  assert.deepEqual(queda(50), MARCADO);
});

test('--revision anota los tres estados sin tocar «Revisa»', () => {
  for (const [como, va] of [['falta-otro', 'Falta otro revisor'], ['correcciones', 'Correcciones'], ['aprobado', 'Aprobado']]) {
    preparar({ 50: tarjeta('Miguel', 'En curso'), 60: { ...tarjeta('MIGUEL'), repo: 'Equipo/web' } });
    const r = cerrarRevision([como, PR, 'Equipo/web#60', 'EQUIPO/app#50'], ENV, ghFalso);
    assert.deepEqual(r, { codigo: 0, lineas: [`Tablero: EQUIPO/app#50 quedó en «${va}».`, `Tablero: Equipo/web#60 quedó en «${va}».`] });
    assert.deepEqual([queda(50), queda(60)], [{ Revisa: 'Miguel', 'Estado revisión': va }, { Revisa: 'MIGUEL', 'Estado revisión': va }]);
  }
  assert.ok(!escrituras().join(' ').includes('F_Revisa'));
});

test('--revision: lo que no se puede anotar sale con 1 y lo demás se anota', () => {
  const cerrar = (extra, tarjetaDe50, tablero = {}) => {
    preparar({ 50: tarjetaDe50, 60: { ...tarjeta('Miguel'), repo: 'Equipo/web' } }, extra, tablero);
    const r = cerrarRevision(['aprobado', PR, 'Equipo/web#60'], ENV, ghFalso);
    assert.equal(r.codigo, 1);
    return r.lineas.join('\n');
  };
  for (const [datos, motivo] of [[tarjeta('Juan', 'En curso'), /no es tuya: «Revisa» dice Juan/], [tarjeta(null, 'En curso'), /«Revisa» está vacío/],
    [{ ...tarjeta('Miguel'), state: 'CLOSED' }, /el PR está cerrado/], [{}, /no está en el tablero/], [{ ...tarjeta('Miguel'), repo: 'Equipo/web' }, /no se encontró el PR/]]) {
    const texto = cerrar({}, datos);
    assert.match(texto, motivo);
    assert.match(texto, /no se anotó equipo\/App#50/);
    assert.match(texto, /Equipo\/web#60 quedó en «Aprobado»/);
    assert.equal(queda(60)['Estado revisión'], 'Aprobado');
    assert.equal(estado().prs[50].enTablero, datos.enTablero);
    assert.notEqual(queda(50)['Estado revisión'], 'Aprobado');
  }
  for (const [extra, tablero, motivo] of [
    [{ campos: { Revisa: ['Miguel'] } }, {}, /el tablero no tiene el campo «Estado revisión»/],
    [{ campos: { Revisa: ['Miguel'], 'Estado revisión': ['En curso'] } }, {}, /no tiene la opción «Aprobado»/],
    [{ campos: { 'Estado revisión': ['Aprobado'] } }, {}, /no se pudo comprobar si la revisión es tuya \(el tablero no tiene el campo «Revisa»\)/],
    [{}, { personas: undefined }, /es tuya \(tablero\.json no tiene «personas»\); «Revisa» dice Miguel/],
    [{ yo: 'luis' }, {}, /«luis» no está en «personas»/],
    [{ sinPermiso: true }, {}, /falta el permiso/],
    [{ sinTablero: true }, {}, /no se encontró el tablero/],
    [{ stderr: 'HTTP 502' }, {}, /equipo\/App#50: HTTP 502[\s\S]*Equipo\/web#60: HTTP 502/],
    [{ stderrMutacion: 'HTTP 503' }, {}, /equipo\/App#50: HTTP 503/],
    [{ fallaCampo: 'Estado revisión' }, {}, /sin permiso para escribir/],
  ]) {
    const texto = cerrar(extra, tarjeta('Miguel'), tablero);
    assert.match(texto, motivo);
    assert.doesNotMatch(texto, /quedó en/);
    assert.equal(queda(50)['Estado revisión'], undefined);
  }
  preparar({ 50: tarjeta('Miguel') });
  const r = cerrarRevision(['aprobado', 'otros/app#3', PR], ENV, ghFalso);
  assert.equal(r.codigo, 1);
  assert.match(r.lineas.join('\n'), /quedó en «Aprobado»[\s\S]*otros\/app#3: el repositorio no está en tablero\.json/);
});

test('--revision mal escrito: 2, con el uso y sin llamar a GitHub; sin configuración: 1', () => {
  preparar({ 50: tarjeta('Miguel') });
  for (const args of [[], ['aprobado'], ['aprobada', PR], ['Aprobado', PR], ['toString', PR], ['en-curso', PR], [PR, 'aprobado'], ['aprobado', 'a/b'], ['aprobado', `relevo:${PR}`], ['aprobado', `${PR},${PR}`], ['aprobado', PR, 'x']]) {
    const r = cerrarRevision(args, ENV, ghFalso);
    assert.equal(r.codigo, 2, args.join(' '));
    assert.match(r.lineas[0], /uso: node tablero\.mjs --revision <falta-otro\|correcciones\|aprobado>/);
  }
  writeFileSync(CONFIG, '{');
  assert.match(cerrarRevision(['aprobado', PR], ENV, ghFalso).lineas[0], /no se pudo leer tablero\.json.*No se anotó nada/);
  assert.equal(cerrarRevision(['aprobado', PR], ENV, ghFalso).codigo, 1);
  rmSync(CONFIG);
  const sin = cerrarRevision(['aprobado', PR], ENV, ghFalso);
  assert.equal(sin.codigo, 1);
  assert.match(sin.lineas[0], /no existe .*tablero\.json/);
  assert.deepEqual(llamadas(), []);
});

test('--revision como proceso: salida y código', () => {
  preparar({});
  const campo = (opcion) => ({ id: 'F', options: [{ id: 'O', name: opcion }] });
  const respuesta = { data: {
    viewer: { login: 'yo' }, r0: { p0: { id: 'PR_50', state: 'OPEN' } },
    tablero: { projectV2: { id: 'P', revisa: campo('Miguel'), estado: campo('Aprobado'), t0: { nodes: [{ id: 'IT', content: { id: 'PR_50' }, revisa: { name: 'Miguel' }, estado: null }] } } },
    w0: { projectV2Item: { id: 'x' } },
  } };
  const correr = (...args) => spawnSync(process.execPath, [MODULO, '--revision', ...args], { encoding: 'utf8', env: { ...ENV, FALSO_RESPUESTA: JSON.stringify(respuesta) }, windowsHide: true, timeout: 20000 });
  const bien = correr('aprobado', PR);
  assert.deepEqual([bien.status, bien.stdout, bien.stderr], [0, 'Tablero: equipo/App#50 quedó en «Aprobado».\n', '']);
  const mal = correr('aprobado', 'otros/app#1');
  assert.deepEqual([mal.status, mal.stdout], [1, '']);
  assert.match(mal.stderr, /no está en tablero\.json/);
  const uso = correr('aprobado');
  assert.equal(uso.status, 2);
  assert.match(uso.stderr, /uso:/);
});

test('los nombres de campos, opciones y personas se pueden cambiar', () => {
  const t = validarConfig({ tableros: [{ url: TABLERO.url, repos: ['a/b'] }] }).tableros[0];
  assert.deepEqual([t.campoRevisa, t.campoEstadoRevision, t.estadosRevision, t.personas],
    ['Revisa', 'Estado revisión', { enCurso: 'En curso', faltaOtro: 'Falta otro revisor', correcciones: 'Correcciones', aprobado: 'Aprobado' }, undefined]);
  preparar({ 50: { enTablero: true } }, { campos: { Quien: ['Miguel'], Va: ['Revisando', 'Aprobado'] } },
    { campoRevisa: 'Quien', campoEstadoRevision: 'Va', estadosRevision: { enCurso: 'revisando' } });
  assert.equal(lanzar(), null);
  assert.deepEqual(queda(50), { Quien: 'Miguel', Va: 'Revisando' });
  assert.match(pasa(lanzar()), /ya tienes/);
  assert.equal(cerrarRevision(['aprobado', PR], ENV, ghFalso).codigo, 0);
  assert.equal(queda(50).Va, 'Aprobado');
});

const DE_JUAN = { Revisa: 'Juan', 'Estado revisión': 'En curso' };
const MAL = 'Something went wrong';
const SIN_ANOTAR = (motivo) => `Tablero: no se anotó la revisión de equipo/App#50: ${motivo}. El comando sigue.`;
const SIN_RUTA = [{}, { path: null }, { path: [] }];
const mutaciones = () => llamadas().filter((q) => q.startsWith('mutation'));

test('al agregar la tarjeta, un error sin ruta, con null o vacía no deja pisar la de Juan', () => {
  for (const ruta of SIN_RUTA) {
    preparar({ 50: tarjeta('Juan', 'En curso') }, { relleno: 100 });
    const gh = alterado('addProjectV2ItemById', (r) => { r.data.p0.item.estado = null; r.errors.push({ message: MAL, ...ruta }); });
    const previas = mutaciones().length;
    assert.equal(pasa(lanzarCon(gh)), SIN_ANOTAR(MAL), JSON.stringify(ruta));
    assert.deepEqual([queda(50), mutaciones().length - previas, escrituras()], [DE_JUAN, 1, []], JSON.stringify(ruta));
  }
});

test('un error con la ruta en null en la primera consulta: lo dice, al lanzar y con --revision', () => {
  for (const type of [undefined, 'NOT_FOUND']) {
    const gh = alterado('viewer{login}', (r) => { r.errors.push({ type, message: MAL, path: null }); });
    preparar({ 50: tarjeta('Juan', 'En curso') });
    assert.equal(pasa(lanzarCon(gh)), SIN_ANOTAR(MAL));
    assert.deepEqual([queda(50), mutaciones()], [DE_JUAN, []]);
    preparar({ 50: tarjeta('Miguel', 'En curso') });
    assert.deepEqual(cerrarRevision(['aprobado', PR], ENV, gh), { codigo: 1, lineas: [`Tablero: no se anotó equipo/App#50: ${MAL}.`] });
    assert.deepEqual([queda(50)['Estado revisión'], mutaciones()], ['En curso', []]);
  }
  // La nota de la rama que crea el mismo comando no se pierde.
  preparar({ 50: tarjeta() });
  const gh = alterado('viewer{login}', (r) => { r.errors.push({ message: MAL, path: null }); });
  const r = leer(procesar({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'toolu_1', cwd: repoNuevo(), tool_input: { command: RAMA } }, ENV, gh));
  assert.equal(pasa(r), SIN_ANOTAR(MAL));
  assert.deepEqual(notas(), ['toolu_1.json']);
});

test('un campo que llegó leído no falta aunque la lista de campos no lo traiga', () => {
  for (const [campo, alias] of [['Estado revisión', 'estado'], ['Revisa', 'revisa']]) {
    const gh = alterado('viewer{login}', (r) => {
      const p = r.data.tablero.projectV2;
      p.campos.nodes = p.campos.nodes.filter((f) => f.name !== campo);
      p.t0.nodes[0][alias] = null;
      r.errors.push({ message: MAL, path: ['tablero', 'projectV2', 't0', 'nodes', 0, alias] });
    });
    preparar({ 50: tarjeta('Juan', 'En curso') });
    assert.equal(pasa(lanzarCon(gh)), SIN_ANOTAR(MAL), campo);
    assert.deepEqual([queda(50), mutaciones()], [DE_JUAN, []], campo);
  }
  // Los dos campos van al final de un tablero de más de 50: si la lista no los
  // trae, una lectura que falló pasa por un campo que no existe.
  const otros = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`Campo ${i}`, []]));
  for (const [campo, alias] of [['Estado revisión', 'estado'], ['Revisa', 'revisa']]) {
    const gh = alterado('viewer{login}', (r) => {
      r.data.tablero.projectV2[alias] = null;
      r.errors.push({ message: MAL, path: ['tablero', 'projectV2', alias] });
    });
    preparar({ 50: tarjeta() }, { campos: { ...otros, Revisa: ['Miguel'], 'Estado revisión': ['En curso'] } });
    assert.equal(pasa(lanzarCon(gh)), SIN_ANOTAR(MAL), campo);
    assert.deepEqual(queda(50), {}, campo);
  }
});

test('viewer en null o sin login: no anota, dice el motivo y no lanza', () => {
  for (const viewer of [null, {}, { login: null }]) {
    for (const [errores, motivo] of [[[], 'respuesta inesperada de GitHub'], [[{ message: MAL, path: ['viewer', 'login'] }], MAL]]) {
      const gh = alterado('viewer{login}', (r) => { r.data.viewer = viewer; r.errors.push(...errores); });
      preparar({ 50: tarjeta('Juan', 'En curso') });
      assert.equal(pasa(lanzarCon(gh)), SIN_ANOTAR(motivo), JSON.stringify(viewer));
      assert.deepEqual(cerrarRevision(['aprobado', PR], ENV, gh), { codigo: 1, lineas: [`Tablero: no se anotó equipo/App#50: ${motivo}.`] });
      assert.deepEqual([queda(50), mutaciones()], [DE_JUAN, []]);
    }
  }
});

test('nombres de campos u opciones que no son textos: aviso de archivo dañado, sin bloquear', () => {
  const noTextos = [5, null, '', ['Revisa'], { a: 'b' }];
  const casos = [
    ...['campoRevisa', 'campoEstadoRevision'].flatMap((clave) => noTextos.map((v) => [{ [clave]: v }, `«${clave}» debe ser un texto no vacío`])),
    ...[5, null, 'En curso', [], ['En curso'], ...['enCurso', 'aprobado'].flatMap((k) => noTextos.map((v) => ({ [k]: v })))]
      .map((v) => [{ estadosRevision: v }, '«estadosRevision» debe ser { "<estado>": "<opción de «Estado revisión»>" }']),
  ];
  for (const [tablero, motivo] of casos) {
    preparar({ 50: tarjeta() }, {}, tablero);
    assert.equal(pasa(antes(AGY, RAIZ)), `Tablero: no se pudo leer tablero.json (${motivo}). No se actualiza nada.`, JSON.stringify(tablero));
  }
  assert.deepEqual(llamadas(), []);
});

const OCULTOS = [
  `bash -c "agy -p 'Lee e.md' --mode plan > $SALIDA"`, `bash -c "agy -p '$(cat p.md)' --mode plan"`, 'bash -c "cd $HOME/r && agy -p x --mode plan"',
  `bash -ce '${AGY}'`, `bash -c -e '${AGY}'`, `bash -lce '${AGY}'`, `bash -co pipefail '${AGY}'`, `bash -c -o pipefail '${AGY}'`, `bash -c -e -- '${AGY}'`,
  `bash -c "agy -p x --mode '$MODO'"`, `eval "${AGY}"`, `eval ${AGY}`, `bash -c "eval '${AGY}'"`, `X=1 eval "${AGY}"`,
  `bash script.sh -c '${AGY}'`,
];

test('bash -c con variables u otras opciones y eval: piden REVISA_PR', () => {
  preparar({ 50: tarjeta('Juan', 'En curso') });
  for (const c of OCULTOS) {
    assert.equal(bloqueado(antes(c, RAIZ)).split('. Va así:')[0], 'No se corrió el comando: falta REVISA_PR en la orden que lanza a agy', c);
    assert.equal(antes(`REVISA_PR=ninguno ${c}`, RAIZ), null, c);
  }
  assert.equal(antes(`bash -c "REVISA_PR=ninguno ${AGY} > $S"`, RAIZ), null);
  assert.equal(bloqueado(antes(`bash -c "REVISA_PR=$PR ${AGY} > $S"`, RAIZ)).split('. Va así:')[0], 'No se corrió el comando: el REVISA_PR de la orden que lanza a agy no vale');
  // Lo que casi lo es.
  for (const c of ['bash -c "$ORDEN"', 'bash -c "$AGY -p x --mode plan"', `bash -c "echo '${AGY}' > $S"`, 'bash -c "agy -p x --mode accept-edits > $S"',
    'eval "$ORDEN"', `echo eval "${AGY}"`, 'git commit -m "eval agy -p x --mode plan"']) {
    assert.equal(antes(c, RAIZ), null, c);
  }
  assert.deepEqual([llamadas(), notas()], [[], []]);
});

test('entradas enormes con eval y bash -c, por el gancho entero, en menos de un segundo', () => {
  preparar({ 50: tarjeta() });
  const anidado = Array.from({ length: 12 }).reduce((c) => `eval ${JSON.stringify(c)}`, AGY);
  const entradas = {
    'eval en fila': `${'eval '.repeat(25000)}agy -p x`,
    'eval anidado': `${anidado} ${'x'.repeat(100000)}`,
    'miles de opciones': `bash -c ${'-e '.repeat(40000)}'agy -p x'`,
    'miles de -o': `bash -c ${'-o a '.repeat(25000)}'agy -p x'`,
    'un grupo enorme que no es opción': `bash -${'c'.repeat(150000)}1 agy -p`,
    'miles de variables': `bash -c "${'echo $A; '.repeat(14000)}agy -p x --mode accept-edits"`,
    'miles de variables en eval': `eval "${'$A '.repeat(40000)}agy -p x --mode accept-edits"`,
  };
  for (const [nombre, c] of Object.entries(entradas)) {
    assert.ok(c.length > 100000, `${nombre} ${c.length}`);
    const inicio = Date.now();
    antes(c, RAIZ);
    assert.ok(Date.now() - inicio < 1000, `${nombre}: ${Date.now() - inicio} ms`);
  }
});
