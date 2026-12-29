// Repositorios de «soloEtiqueta»: se les cuida la etiqueta y la asignación, y nunca se
// consulta un tablero ni se nombra una tarjeta.

import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { cerrarRevision, limpiarCerradas, validarConfig } from './tablero.mjs';
import * as entorno from './pruebas/entorno-tablero.mjs';
import { ENV, RAIZ, estado, etiquetasQuitadas, ghFalso, git, issue, llamadas, notas, ponerConfig, ponerEstado, repoNuevo, tocar } from './pruebas/entorno-tablero.mjs';

const NOTAS = 'Equipo/notas', EN_NOTAS = 'git@github.com:Equipo/notas.git';
const TABLERO = { url: 'https://github.com/users/Equipo/projects/1', repos: ['equipo/App'], personas: { yo: 'Miguel' } };
const FUSIONAR = `gh pr merge 50 -R ${NOTAS} --merge`, CERRAR = `gh issue close 39 -R ${NOTAS}`;
const PS = { tool_name: 'PowerShell' };
const cerro = (...nombres) => nombres.map((n) => `✓ Closed issue ${n} (Un título)\n`).join('');
// Las issues de Equipo/notas llevan `id` N_<n>: así se ve si se tocó una de Equipo/app (I_<n>).
const suya = (n, extra = {}) => issue(n, { id: `N_${n}`, ...extra });
const cerrada = (n, extra = {}) => suya(n, { state: 'CLOSED', etiquetas: ['bug', 'en proceso'], asignados: ['yo'], ...extra });
const configurar = (soloEtiqueta = [NOTAS], tableros = [TABLERO]) => ponerConfig({ tableros, soloEtiqueta });
const conIssues = (issues, extra = {}, repo = 'equipo/notas') => ponerEstado({ otros: { [repo]: issues }, ...extra });
const deNotas = (n) => estado().otros['equipo/notas'][n];
const mutaciones = () => llamadas().filter((q) => /^mutation/.test(q));

// En todos los casos: ni una consulta a un tablero, ni un texto que nombre lo que no hay.
// Los que también usan un repositorio con tablero lo dicen con `conTablero`.
let conTablero, textos;
beforeEach(() => { conTablero = false; textos = []; configurar(); conIssues({ 39: suya(39), 24: suya(24), 25: suya(25) }); });
afterEach(() => {
  if (conTablero) return;
  for (const q of llamadas()) assert.doesNotMatch(q, /projectV2/i);
  for (const t of textos) assert.doesNotMatch(t, /tarjeta|columna|Revisa/i);
});
const anotar = (r) => {
  const texto = r?.permissionDecisionReason ?? r?.additionalContext ?? null;
  if (texto !== null) textos.push(texto);
  return r;
};
const antes = (...args) => anotar(entorno.antes(...args));
const despues = (...args) => anotar(entorno.despues(...args))?.additionalContext ?? null;

function tomar(rama, cwd = repoNuevo(EN_NOTAS)) {
  const c = `git switch -c ${rama}`, previo = antes(c, cwd);
  if (previo?.permissionDecision) return { previo, posterior: null };
  git(cwd, 'switch', '-c', rama);
  return { previo, posterior: despues(c, cwd) };
}
// Un comando que no crea ramas. gh escribe en stderr lo que cerró.
function correr(comando, { salida = '', falla = false, cwd = RAIZ, extra = {} } = {}) {
  assert.equal(antes(comando, cwd, extra), null, comando);
  return falla
    ? despues(comando, cwd, '', { hook_event_name: 'PostToolUseFailure', tool_response: undefined, error: `Exit code 1\n${salida}`, ...extra })
    : despues(comando, cwd, '', { tool_response: { stdout: '', stderr: salida }, ...extra });
}
const revision = (...args) => { const r = cerrarRevision(args, ENV, ghFalso); textos.push(...r.lineas); return r; };
const limpiar = (...args) => { const r = limpiarCerradas(args, ENV, ghFalso); textos.push(...r.lineas); return r; };

// ----------------------------------------------------------------- configuración

test('«soloEtiqueta» mal escrita se rechaza por su nombre; sin ella, es una lista vacía', () => {
  for (const mala of [null, 'a/b', '', 5, { 0: 'a/b' }, ['notas'], ['a/b', 3], ['a/b', null], [['a/b']], ['a/b', ''], ['https://github.com/a/b']]) {
    assert.throws(() => validarConfig({ tableros: [TABLERO], soloEtiqueta: mala }), /«soloEtiqueta» debe ser una lista de <dueño>\/<repo>/, JSON.stringify(mala));
  }
  assert.deepEqual(validarConfig({ tableros: [TABLERO] }).soloEtiqueta, []);
  assert.deepEqual(validarConfig({ tableros: [TABLERO], soloEtiqueta: [NOTAS, 'mi-equipo.x/app-1.web'] }).soloEtiqueta, [NOTAS, 'mi-equipo.x/app-1.web']);
  // No reemplaza a «tableros».
  assert.throws(() => validarConfig({ soloEtiqueta: [NOTAS] }), /falta la lista «tableros»/);
  configurar(null);
  const { previo, posterior } = tomar('fix/39-x');
  assert.match(previo.additionalContext, /^Tablero: no se pudo leer tablero\.json \(«soloEtiqueta» debe ser .*\)\. No se actualiza nada\.$/);
  assert.deepEqual([previo.permissionDecision, posterior, llamadas()], [undefined, null, []]);
});

// ---------------------------------------------------------------- crear la rama

test('al crear la rama, la issue queda con la etiqueta y asignada, y se dice en una línea', () => {
  const { previo, posterior } = tomar('fix/39-x');
  assert.equal(previo, null);
  assert.equal(posterior, 'Tablero: Issue #39 tomada: etiqueta y asignación al día (repositorio de solo etiqueta).');
  assert.deepEqual(deNotas(39), suya(39, { etiquetas: ['en proceso'], asignados: ['yo'] }));
  assert.deepEqual([deNotas(24), estado().issues[39], notas()], [suya(24), issue(39), []]);
});

test('vale con dos issues, sin distinguir mayúsculas, en cualquier lugar de la lista y con guiones o puntos', () => {
  for (const lista of [[NOTAS, 'Equipo/otro'], ['Equipo/otro', NOTAS], ['Equipo/otro', 'EQUIPO/Notas', 'Equipo/mas']]) {
    configurar(lista);
    conIssues({ 24: suya(24), 25: suya(25) });
    assert.equal(tomar('fix/24-25-x').posterior, 'Tablero: Issue #24, #25 tomada: etiqueta y asignación al día (repositorio de solo etiqueta).');
    for (const n of [24, 25]) assert.deepEqual([deNotas(n).etiquetas, deNotas(n).asignados], [['en proceso'], ['yo']]);
  }
  // De un dueño que no está en ningún tablero.
  const repo = 'mi-equipo.x/app-1.web';
  configurar([NOTAS, repo]);
  conIssues({ 39: suya(39) }, {}, repo);
  assert.match(tomar('fix/39-x', repoNuevo(`https://github.com/${repo}.git`)).posterior, /#39 tomada: etiqueta y asignación al día/);
  assert.deepEqual(estado().otros[repo][39].asignados, ['yo']);
  // Los puntos no son comodines.
  assert.equal(tomar('fix/39-x', repoNuevo('https://github.com/mi-equipo-x/app-1-web.git')).posterior, null);
});

test('si la etiqueta no existe en el repositorio, la crea', () => {
  conIssues({ 39: suya(39) }, { sinEtiqueta: true });
  assert.match(tomar('fix/39-x').posterior, /#39 tomada/);
  assert.deepEqual([deNotas(39).etiquetas, mutaciones().filter((q) => q.includes('createLabel')).length], [['en proceso'], 1]);
});

test('otra rama de la misma issue no cambia ni dice nada', () => {
  const cwd = repoNuevo(EN_NOTAS);
  tomar('fix/39-x', cwd);
  const previas = mutaciones().length;
  assert.deepEqual(tomar('fix/39-otra', cwd), { previo: null, posterior: null });
  assert.equal(mutaciones().length, previas);
});

test('con la etiqueta y la asignación ya puestas, solo habla el que tiene tarjeta que mover', () => {
  const lista = { etiquetas: ['en proceso'], asignados: ['yo'] };
  conIssues({ 39: suya(39, lista) }, { issues: { 39: issue(39, lista) } });
  assert.deepEqual([tomar('fix/39-x').posterior, mutaciones()], [null, []]);
  conTablero = true;
  assert.equal(tomar('fix/39-x', repoNuevo()).posterior, 'Tablero: Issue #39 tomada: etiqueta, asignación y tarjeta al día.');
  assert.equal(estado().issues[39].columna, 'En proceso');
});

test('una issue de otra persona frena el comando y dice quién la tiene', () => {
  for (const datos of [{ asignados: ['ana'] }, { etiquetas: ['en proceso'], eventos: [['ana', 'en proceso']] }]) {
    conIssues({ 39: suya(39, datos), 24: suya(24) });
    for (const rama of ['fix/39-x', 'fix/24-39-x']) {
      const { previo } = tomar(rama);
      assert.equal(previo?.permissionDecision, 'deny');
      assert.match(previo.permissionDecisionReason, /^No se corrió el comando: la issue #39 la tiene ana\./);
    }
    assert.deepEqual([deNotas(39), deNotas(24), notas()], [suya(39, datos), suya(24), []]);
  }
  // Si la toma mientras corre el comando, no se la quita.
  conIssues({ 39: suya(39) });
  const cwd = repoNuevo(EN_NOTAS), c = 'git switch -c fix/39-x';
  assert.equal(antes(c, cwd), null);
  git(cwd, 'switch', '-c', 'fix/39-x');
  tocar((e) => { e.otros['equipo/notas'][39].asignados = ['ana']; });
  assert.match(despues(c, cwd), /la tiene ana y la rama ya existe: no se tocó nada/);
  assert.deepEqual(mutaciones(), []);
});

test('una rama sin número lo recuerda; una issue cerrada o que no existe no se toca y se dice', () => {
  assert.equal(tomar('fix/telefono').posterior, 'Tablero: La rama fix/telefono no lleva número de issue. Si es de una, su nombre es <tipo>/<número>-texto (git branch -m).');
  assert.deepEqual(llamadas(), []);
  conIssues({ 39: suya(39, { state: 'CLOSED' }) });
  assert.equal(tomar('fix/39-404-x').posterior, `Tablero: #39 está cerrada: no se tocó nada.\n#404 no es una issue de ${NOTAS}: no se tocó nada.`);
  assert.deepEqual([deNotas(39), mutaciones()], [suya(39, { state: 'CLOSED' }), []]);
});

test('si GitHub falla al tomarla, dice qué quedó sin hacer y por qué', () => {
  const SIGUE = 'El trabajo sigue; hazlo a mano cuando se pueda.';
  for (const [extra, falta] of [
    [{ stderr: 'HTTP 502' }, 'etiqueta y asignación de #39: HTTP 502'],
    [{ sinRepo: true }, 'etiqueta y asignación de #39: respuesta inesperada de GitHub'],
    [{ stderrMutacion: 'HTTP 502' }, 'etiqueta de #39: HTTP 502; asignación de #39: HTTP 502'],
    [{ fallaEtiqueta: true }, 'etiqueta de #39: sin permiso para etiquetar'],
    [{ noAsignable: true }, 'asignación de #39: GitHub no lo aplicó'],
  ]) {
    conIssues({ 39: suya(39) }, extra);
    assert.equal(tomar('fix/39-x').posterior, `Tablero: Quedó sin hacer: ${falta}. ${SIGUE}`);
  }
});

// Baja fix/39-x de `copia` y deja otro commit en ella: ya no coincide con FETCH_HEAD.
const copia = repoNuevo(null), COMMIT = ['-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-q', '--allow-empty', '-m', 'b'];
git(copia, 'branch', 'fix/39-x');
function bajar(cwd, coincide = false) {
  const c = 'git fetch copia fix/39-x && git switch -c fix/39-x FETCH_HEAD';
  assert.equal(antes(c, cwd), null);
  git(cwd, 'fetch', '-q', copia, 'fix/39-x');
  git(cwd, 'switch', '-q', '-c', 'fix/39-x', 'FETCH_HEAD');
  if (!coincide) git(cwd, ...COMMIT);
  return despues(c, cwd);
}
const NO_COINCIDE = 'Tablero: No se comprobó que fix/39-x sea la rama que bajaste: no coincide con FETCH_HEAD. No se tocó #39. Si la estás empezando, mira quién la tiene y pon a mano ';

test('una rama bajada que no coincide con FETCH_HEAD también se avisa', () => {
  assert.equal(bajar(repoNuevo(EN_NOTAS)), `${NO_COINCIDE}la etiqueta y la asignación (repositorio de solo etiqueta).`);
  assert.equal(bajar(repoNuevo(EN_NOTAS), true), null);
  assert.deepEqual(llamadas(), []);
  conTablero = true;
  assert.equal(bajar(repoNuevo()), `${NO_COINCIDE}la etiqueta, la asignación y la tarjeta.`);
});

// ------------------------------------------------------------- fusionar y cerrar

test('al fusionar un PR se quita la etiqueta de las que quedaron cerradas', () => {
  conIssues({ 39: cerrada(39), 24: cerrada(24, { state: 'OPEN' }) }, { prs: { 50: { state: 'MERGED', cierra: [[NOTAS, 39]], body: 'Closes #24' } } });
  antes(FUSIONAR, RAIZ);
  assert.deepEqual(notas(), ['toolu_1.json']);
  assert.equal(despues(FUSIONAR, RAIZ), 'Tablero: Etiqueta «en proceso» quitada de #39.\n#24 sigue abierta: no se tocó.');
  assert.deepEqual([deNotas(39).etiquetas, deNotas(24).etiquetas, notas()], [['bug'], ['bug', 'en proceso'], []]);
});

test('al cerrar una issue se quita la etiqueta de las que gh dijo que cerró', () => {
  const cwd = repoNuevo(EN_NOTAS), ajeno = repoNuevo('https://github.com/otros/cosa.git');
  for (const [c, donde] of [[CERRAR, RAIZ], ['gh issue close 39', cwd], ['gh issue close 39 -R "$r"', ajeno], [`gh issue close https://github.com/${NOTAS}/issues/39`, ajeno]]) {
    conIssues({ 39: cerrada(39) });
    assert.equal(correr(c, { cwd: donde, salida: cerro('equipo/Notas#39') }), 'Tablero: Etiqueta «en proceso» quitada de #39.', c);
    assert.deepEqual(deNotas(39).etiquetas, ['bug'], c);
  }
  for (const [c, donde] of [[CERRAR, ajeno], ['gh issue close 39', cwd]]) {
    assert.match(correr(`${c} 2>/dev/null`, { cwd: donde }), /^Tablero: Quedó sin hacer: etiqueta de la issue que se cerró: el comando no mostró cuál es\./, c);
    assert.equal(correr(c, { cwd: donde, falla: true }), null, c);
  }
});

test('una issue de un repositorio que no está en ninguna lista no se toca', () => {
  conIssues({ 39: cerrada(39) }, { otros: { 'equipo/notas': { 39: cerrada(39) }, 'otros/cosa': { 39: cerrada(39, { id: 'X_39' }) } } });
  for (const c of ['gh issue close 39 -R otros/cosa', 'gh pr merge 50 -R otros/cosa --merge']) {
    assert.equal(correr(c, { salida: cerro('otros/cosa#39') }), null, c);
    assert.deepEqual(llamadas(), [], c);
  }
  assert.equal(correr(`${CERRAR}; gh issue close 39 -R otros/cosa`, { salida: cerro('Equipo/notas#39', 'otros/cosa#39') }), 'Tablero: Etiqueta «en proceso» quitada de #39.');
  assert.deepEqual(etiquetasQuitadas().map((q) => q.id), ['N_39']);
  // Del mismo dueño: lo de siempre.
  assert.match(tomar('fix/39-x', repoNuevo('git@github.com:Equipo/nuevo.git')).posterior, /^Tablero: Equipo\/nuevo no está en tablero\.json: no se tocó #39\./);
});

// Los mismos casos con Equipo/notas en un tablero sin «personas» y en «soloEtiqueta».
const ABIERTAS = { 39: suya(39), 24: suya(24) }, CERRADAS = { 39: cerrada(39), 24: cerrada(24) };
const enRama = (rama) => () => { const { previo, posterior } = tomar(rama); return [previo, posterior]; };
const conPr = (pr) => ({ prs: { 50: { state: 'MERGED', ...pr } } });
const ESCENARIOS = [
  ['toma una', ABIERTAS, {}, enRama('fix/39-x')],
  ['toma dos', ABIERTAS, {}, enRama('fix/24-39-x')],
  ['crea la etiqueta', ABIERTAS, { sinEtiqueta: true }, enRama('fix/39-x')],
  ['otra vez', ABIERTAS, {}, () => { const cwd = repoNuevo(EN_NOTAS); return [tomar('fix/39-x', cwd), tomar('fix/39-y', cwd)].map((r) => r.posterior); }],
  ['de otra persona', { 39: suya(39, { asignados: ['ana'] }) }, {}, enRama('fix/39-x')],
  ['sin número', ABIERTAS, {}, enRama('fix/x')],
  ['una cerrada, una que no existe y una libre', { 39: cerrada(39), 24: suya(24) }, {}, enRama('fix/24-39-404-x')],
  ['sin permiso para etiquetar', ABIERTAS, { fallaEtiqueta: true }, enRama('fix/39-x')],
  ['no se puede asignar', ABIERTAS, { noAsignable: true }, enRama('fix/24-39-x')],
  ['GitHub caído', ABIERTAS, { stderr: 'HTTP 502' }, enRama('fix/39-x')],
  ['no deja escribir', ABIERTAS, { stderrMutacion: 'HTTP 502' }, enRama('fix/39-x')],
  ['bajada', ABIERTAS, {}, () => [bajar(repoNuevo(EN_NOTAS))]],
  ['fusión', CERRADAS, conPr({ cierra: [[NOTAS, 39], ['otros/cosa', 24]], headRefName: 'fix/24-x' }), () => [correr(FUSIONAR)]],
  ['fusión con una abierta', { 39: cerrada(39), 24: suya(24, { etiquetas: ['en proceso'] }) }, conPr({ body: 'Closes #39, closes #24' }), () => [correr(FUSIONAR)]],
  ['sin fusionar', CERRADAS, conPr({ state: 'OPEN', cierra: [[NOTAS, 39]] }), () => [correr(FUSIONAR)]],
  ['fusión que no se lee', CERRADAS, {}, () => [correr(`gh pr merge "$n" -R ${NOTAS} --merge`)]],
  ['fusión con GitHub caído', CERRADAS, { stderr: 'HTTP 502' }, () => [correr(FUSIONAR)]],
  ['cierre', CERRADAS, {}, () => [correr(CERRAR, { salida: cerro('Equipo/notas#39', 'Equipo/notas#24') })]],
  ['cierre repetido', CERRADAS, {}, () => [1, 2].map(() => correr(CERRAR, { salida: cerro('Equipo/notas#39') }))],
  ['cierre que no se ve', CERRADAS, {}, () => [correr(CERRAR)]],
  ['cierre que falla', CERRADAS, {}, () => [correr(CERRAR, { falla: true })]],
  ['cierre en PowerShell', CERRADAS, {}, () => [correr(CERRAR, { salida: cerro('Equipo/notas#39'), extra: PS })]],
];
// Lo de la tarjeta, que solo sale con tablero, y la nota de que es de solo etiqueta.
const sinTarjeta = (r) => JSON.stringify(r)
  .replace(/etiqueta, asignación y tarjeta/g, 'etiqueta y asignación').replace('la etiqueta, la asignación y la tarjeta', 'la etiqueta y la asignación')
  .replace(/; tarjeta de [^;]*?(?=\. El trabajo)/, '').replace(' (repositorio de solo etiqueta)', '');

for (const [nombre, issues, extra, correrlo] of ESCENARIOS) {
  test(`lo mismo que con tablero, sin la tarjeta: ${nombre}`, () => {
    const resultado = () => {
      conIssues(issues, extra);
      const previas = llamadas().length, avisos = sinTarjeta(correrlo());
      const cambios = llamadas().slice(previas).filter((q) => /^mutation/.test(q) && !/projectV2/i.test(q));
      const quedan = Object.values(estado().otros['equipo/notas']).map((i) => [i.id, i.etiquetas, i.asignados]);
      return { avisos, cambios, quedan, notas: notas() };
    };
    const solo = resultado(), consultas = llamadas();
    assert.ok(!consultas.some((q) => /projectV2/i.test(q)));
    for (const t of textos) assert.doesNotMatch(t, /tarjeta|columna|Revisa/i);
    conTablero = true;
    configurar([], [{ url: TABLERO.url, repos: ['equipo/App', NOTAS] }]);
    assert.deepEqual(solo, resultado());
    assert.doesNotMatch(solo.avisos, /tarjeta/);
  });
}

// ------------------------------------------------------- crear una issue o un PR

test('crear una issue o un PR no deja nota, no consulta y no dice nada', () => {
  const cwd = repoNuevo(EN_NOTAS);
  for (const [c, enlace] of [['gh issue create -t a', 'issues/39'], ['gh pr create --fill', 'pull/50']]) {
    // En PowerShell no se lee la carpeta: el repositorio solo se sabe con -R o por el enlace.
    for (const [comando, donde, extra] of [[c, cwd, {}], [`${c} -R ${NOTAS}`, RAIZ, {}], [`${c} -R ${NOTAS}`, RAIZ, PS]]) {
      for (const salida of [`https://github.com/${NOTAS}/${enlace}\n`, '']) {
        assert.equal(antes(comando, donde, extra), null, comando);
        assert.deepEqual(notas(), [], comando);
        assert.equal(despues(comando, donde, salida, extra), null, comando);
      }
    }
  }
  // Aunque el repositorio solo se sepa por el enlace.
  for (const extra of [{}, PS]) {
    assert.equal(antes('gh issue create -t a -R "$r"', RAIZ, extra), null);
    assert.equal(despues('', RAIZ, `https://github.com/${NOTAS}/issues/39\n`, extra), null);
    assert.equal(antes('gh pr create --fill -R "$r"', RAIZ, extra), null);
    assert.equal(despues('', RAIZ, `https://github.com/${NOTAS}/pull/50\n`, extra), null);
  }
  assert.deepEqual(llamadas(), []);
});

test('si el comando también crea una issue en un repositorio con tablero, esa se agrega', () => {
  conTablero = true;
  const c = `gh issue create -t a -R ${NOTAS}; gh issue create -t b -R Equipo/app`;
  assert.equal(antes(c, RAIZ), null);
  assert.equal(despues(c, RAIZ, `https://github.com/${NOTAS}/issues/24\nhttps://github.com/Equipo/app/issues/39\n`), 'Tablero: Issue #39 agregada al tablero en «Planteado».');
  assert.deepEqual([estado().issues[39].columna, estado().issues[24], deNotas(24)], ['Planteado', issue(24), suya(24)]);
});

// -------------------------------------------------------------------- revisiones

const AGY = 'agy -p x --mode plan';
const MARCADO = { Revisa: 'Miguel', 'Estado revisión': 'En curso' };
const queda = (n) => Object.fromEntries(Object.entries(estado().prs[n].valores ?? {}).map(([campo, v]) => [campo, v.name]));

test('lanzar un revisor no frena, no consulta y no dice nada; REVISA_PR se pide igual', () => {
  conIssues({}, { prs: { 50: { repo: NOTAS } } });
  for (const dato of [`${NOTAS}#50`, `relevo:${NOTAS}#50`]) assert.equal(antes(`REVISA_PR=${dato} ${AGY}`, RAIZ), null);
  assert.deepEqual([llamadas(), notas()], [[], []]);
  // Todavía no se sabe de qué PR es: el texto es el de siempre.
  const r = entorno.antes(AGY, repoNuevo(EN_NOTAS));
  assert.equal(r.permissionDecision, 'deny');
  assert.match(r.permissionDecisionReason, /falta REVISA_PR en la orden que lanza a agy/);
});

test('en el mismo REVISA_PR, el PR que sí tiene tablero se marca', () => {
  conTablero = true;
  for (const dato of [`${NOTAS}#51,Equipo/app#50`, `Equipo/app#50,${NOTAS}#51`]) {
    conIssues({}, { prs: { 50: { enTablero: true }, 51: { repo: NOTAS } } });
    assert.equal(antes(`REVISA_PR=${dato} ${AGY}`, RAIZ), null);
    assert.deepEqual([queda(50), queda(51)], [MARCADO, {}]);
  }
  assert.ok(!llamadas().some((q) => /notas/i.test(q)));
});

const NADA = (n) => `Tablero: no hay nada que anotar en ${NOTAS}#${n}: es de un repositorio de solo etiqueta, donde no se anotan revisiones.`;

test('--revision dice que ahí no se anotan y sale con 0, sin consultar', () => {
  assert.deepEqual(revision('aprobado', `${NOTAS}#50`), { codigo: 0, lineas: [NADA(50)] });
  assert.deepEqual(revision('correcciones', `${NOTAS}#50`, `${NOTAS}#51`), { codigo: 0, lineas: [NADA(50), NADA(51)] });
  assert.deepEqual(revision('aprobado', `${NOTAS}#50`, 'otros/cosa#3'), { codigo: 1, lineas: [NADA(50), 'Tablero: no se anotó otros/cosa#3: el repositorio no está en tablero.json.'] });
  assert.deepEqual(llamadas(), []);
});

test('--revision junto con uno con tablero: ese se anota y, si falla, sale con 1', () => {
  conTablero = true;
  const enCurso = { repo: 'Equipo/app', enTablero: true, valores: { Revisa: { name: 'Miguel' }, 'Estado revisión': { name: 'En curso' } } };
  for (const prs of [[`${NOTAS}#51`, 'Equipo/app#50'], ['Equipo/app#50', `${NOTAS}#51`]]) {
    conIssues({}, { prs: { 50: enCurso } });
    assert.deepEqual(revision('aprobado', ...prs), { codigo: 0, lineas: [NADA(51), 'Tablero: Equipo/app#50 quedó en «Aprobado».'] });
    assert.equal(queda(50)['Estado revisión'], 'Aprobado');
    conIssues({}, { prs: { 50: enCurso }, stderr: 'HTTP 502' });
    assert.deepEqual(revision('aprobado', ...prs), { codigo: 1, lineas: [NADA(51), 'Tablero: no se anotó Equipo/app#50: HTTP 502.'] });
  }
});

// -------------------------------------------------------------------- --cerradas

test('--cerradas también mira los de solo etiqueta, y --quitar se la quita', () => {
  const preparar = () => conIssues({ 39: cerrada(39), 24: cerrada(24, { state: 'OPEN' }) }, { issues: { 7: cerrada(7, { id: 'I_7' }) } });
  preparar();
  const vistas = limpiar();
  assert.deepEqual([vistas.codigo, vistas.lineas.slice(0, -1)], [0, ['Issues cerradas con la etiqueta «en proceso»:', 'equipo/App#7', 'Equipo/notas#39']]);
  assert.deepEqual(mutaciones(), []);
  assert.deepEqual(limpiar('--quitar', 'equipo/NOTAS'), { codigo: 0, lineas: ['Etiqueta «en proceso» quitada de Equipo/notas#39.'] });
  assert.deepEqual(etiquetasQuitadas().map((q) => q.id), ['N_39']);
  preparar();
  assert.deepEqual(limpiar('--quitar', '--todos'), { codigo: 0, lineas: ['Etiqueta «en proceso» quitada de equipo/App#7, Equipo/notas#39.'] });
  assert.deepEqual(limpiar('--quitar', NOTAS, 'otros/cosa').lineas[0], 'otros/cosa no está en tablero.json.');
});

// ------------------------------------------------------------ en las dos listas

test('un repositorio que está en un tablero y en «soloEtiqueta» es del tablero, una sola vez', () => {
  conTablero = true;
  configurar(['Equipo/APP', NOTAS]);
  ponerEstado({ prs: { 50: { enTablero: true } }, otros: { 'equipo/notas': {} } });
  assert.equal(tomar('fix/39-x', repoNuevo()).posterior, 'Tablero: Issue #39 tomada: etiqueta, asignación y tarjeta al día.');
  assert.deepEqual(estado().issues[39], issue(39, { etiquetas: ['en proceso'], asignados: ['yo'], columna: 'En proceso', enTablero: true, altas: 1 }));
  assert.equal(mutaciones().filter((q) => q.includes('addLabelsToLabelable')).length, 1);
  assert.equal(antes(`REVISA_PR=Equipo/app#50 ${AGY}`, RAIZ), null);
  assert.deepEqual(queda(50), MARCADO);
  assert.deepEqual(revision('aprobado', 'Equipo/app#50'), { codigo: 0, lineas: ['Tablero: Equipo/app#50 quedó en «Aprobado».'] });
  assert.equal(correr('gh issue create -t a -R Equipo/app', { salida: 'https://github.com/Equipo/app/issues/24\n' }), 'Tablero: Issue #24 agregada al tablero en «Planteado».');

  tocar((e) => { e.issues[39].state = 'CLOSED'; });
  const previas = llamadas().length;
  assert.deepEqual(limpiar().lineas.slice(1, -1), ['equipo/App#39']);
  assert.equal(llamadas().length - previas, 2, 'una consulta por repositorio');
  assert.equal(correr('gh issue close 39 -R Equipo/app', { salida: cerro('Equipo/app#39') }), 'Tablero: Etiqueta «en proceso» quitada de #39.');
  assert.equal(etiquetasQuitadas().length, 1);
  tocar((e) => { e.issues[39].etiquetas = ['en proceso']; });
  assert.deepEqual(limpiar('--quitar', '--todos'), { codigo: 0, lineas: ['Etiqueta «en proceso» quitada de equipo/App#39.'] });
  assert.equal(etiquetasQuitadas().length, 2);
});

// -------------------------------------------------------------------- PowerShell

test('en PowerShell recuerda quitar la etiqueta al cerrar o fusionar', () => {
  const RECUERDA = 'Tablero: en PowerShell no se actualiza solo. Quita a mano la etiqueta «en proceso» de las issues que se cerraron.';
  for (const [c, salida] of [[FUSIONAR, ''], [CERRAR, ''], [CERRAR, cerro('Equipo/notas#39')], ['gh issue close 39', cerro('otros/cosa#3', 'equipo/Notas#39')]]) {
    assert.equal(correr(c, { salida, extra: PS }), RECUERDA, c);
    assert.equal(correr(c, { salida, falla: true, extra: PS }), null, c);
  }
  assert.equal(correr('gh issue close 3', { salida: cerro('otros/cosa#3'), extra: PS }), null);
  assert.deepEqual(llamadas(), []);
});

test('en PowerShell el recordatorio de las ramas es el de siempre: no se sabe el repositorio', () => {
  const cwd = repoNuevo(EN_NOTAS), c = 'git switch -c fix/39-x';
  assert.equal(antes(c, cwd, PS), null);
  assert.equal(entorno.despues(c, cwd, '', PS).additionalContext, 'Tablero: en PowerShell no se actualiza solo. Si fix/39-x es de una issue del tablero, mira quién la tiene y pon a mano la etiqueta, la asignación y la tarjeta.');
});
