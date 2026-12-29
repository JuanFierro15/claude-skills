// Quitar la etiqueta de las issues que se cierran: al fusionar un PR, con
// `gh issue close` y a mano con `--cerradas`.

import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { LIMITE_TOTAL_MS, limpiarCerradas, procesar } from './tablero.mjs';
import { CONFIG, ENV, MODULO, NOTAS, RAIZ, antes, despues, esperadas, estado, etiquetasQuitadas, ghFalso, issue, leer, llamadas, mientrasEspera, notas, ponerConfig, ponerEstado, repoNuevo, tocar } from './pruebas/entorno-tablero.mjs';

const FUSIONAR = 'gh pr merge 50 -R Equipo/app --merge';
const CERRAR = 'gh issue close 39 -R Equipo/app';
const cerrada = (n, extra = {}) => issue(n, { state: 'CLOSED', etiquetas: ['bug', 'en proceso'], asignados: ['yo'], columna: 'Hecho', ...extra });
// Las de los demás repositorios llevan otro `id`: W_ el que está en la configuración, X_ el que no.
const conId = (id, i) => ({ ...i, id });
const cerro = (...nombres) => nombres.map((n) => `✓ Closed issue ${n} (Un título)\n`).join('');
const enlaza = (...numeros) => ({ state: 'MERGED', cierra: numeros.map((n) => ['Equipo/app', n]) });
const etiquetas = (n) => estado().issues[n].etiquetas;
const mutaciones = () => llamadas().filter((q) => /^mutation/.test(q));
const dosRepos = () => ponerConfig({ tableros: [{ url: 'https://github.com/users/Equipo/projects/1', repos: ['equipo/App', 'Equipo/web'] }] });

// En todos los casos: solo se quita la etiqueta de la configuración, a una issue que
// se leyó cerrada y de un repositorio de la configuración, y no se cambia nada más.
let hayOtras;
beforeEach(() => { hayOtras = false; });
afterEach(() => {
  for (const q of etiquetasQuitadas()) {
    assert.equal(q.leida, 'CLOSED', q.id);
    assert.equal(q.etiqueta, 'L_1', q.id);
    assert.match(q.id, /^[IW]_/);
  }
  if (!hayOtras) for (const m of mutaciones()) assert.match(m, /^mutation\{(?:q\d:removeLabelsFromLabelable\(input:\{labelableId:"\w+",labelIds:\["L_1"\]\}\)\{clientMutationId\} ?)+\}$/);
});

// El comando antes y después. gh escribe en stderr lo que cerró.
function correr(comando, { salida = '', falla = false, cwd = RAIZ, ps = false } = {}) {
  const herramienta = ps && { tool_name: 'PowerShell' };
  assert.equal(antes(comando, cwd, { ...herramienta }), null, comando);
  const r = falla
    ? despues(comando, cwd, '', { hook_event_name: 'PostToolUseFailure', tool_response: undefined, error: `Exit code 1\n${salida}`, ...herramienta })
    : despues(comando, cwd, '', { tool_response: { stdout: '', stderr: salida }, ...herramienta });
  assert.deepEqual(notas(), []);
  return r?.additionalContext ?? null;
}
// Lo mismo con otro gh u otra espera.
function correrCon(comando, salida, gh, esperar = () => {}) {
  const entrada = { tool_name: 'Bash', tool_use_id: 'toolu_1', cwd: RAIZ, tool_input: { command: comando } };
  assert.equal(procesar({ ...entrada, hook_event_name: 'PreToolUse' }, ENV, gh), '');
  return leer(procesar({ ...entrada, hook_event_name: 'PostToolUse', tool_response: { stdout: '', stderr: salida } }, ENV, gh, esperar))?.additionalContext ?? null;
}
// Cambia la respuesta a las consultas que llevan `parte`.
const alterado = (parte, cambiar) => (cuerpo) => {
  const r = ghFalso(cuerpo);
  if (!JSON.parse(cuerpo).query.includes(parte)) return r;
  const x = JSON.parse(r.stdout);
  cambiar(x);
  return { ...r, stdout: JSON.stringify(x) };
};

// ------------------------------------------------------------------ al fusionar

test('fusionar un PR quita la etiqueta de las issues que cierra, y nada más', () => {
  for (const [pr, numeros] of [[enlaza(39), [39]], [enlaza(39, 24), [39, 24]], [enlaza(39, 24, 25), [39, 24, 25]], [{ state: 'MERGED', body: 'Texto\n\nCloses #39\nCloses #24' }, [39, 24]],
    [{ ...enlaza(39), body: 'Closes #39', headRefName: 'fix/24-39-x' }, [39, 24]]]) {
    ponerEstado({ prs: { 50: pr }, issues: { 39: cerrada(39), 24: cerrada(24), 25: cerrada(25) } });
    assert.equal(correr(FUSIONAR), `Tablero: Etiqueta «en proceso» quitada de ${numeros.map((n) => `#${n}`).join(', ')}.`);
    for (const n of [39, 24, 25]) assert.deepEqual(estado().issues[n], cerrada(n, numeros.includes(n) ? { etiquetas: ['bug'] } : {}));
  }
  assert.deepEqual(esperadas(), []);
});

test('la etiqueta se reconoce sin distinguir mayúsculas', () => {
  ponerEstado({ prs: { 50: enlaza(39) }, issues: { 39: cerrada(39, { etiquetas: ['En Proceso', 'proceso'] }) } });
  assert.match(correr(FUSIONAR), /quitada de #39\./);
  assert.deepEqual(etiquetas(39), ['proceso']);
});

test('una issue que sigue abierta no se toca y se dice; las cerradas del mismo PR sí', () => {
  const abierta = cerrada(25, { state: 'OPEN' });
  ponerEstado({ prs: { 50: { ...enlaza(39), body: 'Closes #24, closes #25' } }, issues: { 39: cerrada(39), 24: cerrada(24), 25: abierta } });
  assert.equal(correr(FUSIONAR), 'Tablero: Etiqueta «en proceso» quitada de #39, #24.\n#25 sigue abierta: no se tocó.');
  assert.deepEqual(estado().issues[25], abierta);
  // Solo por el nombre de la rama.
  ponerEstado({ prs: { 50: { state: 'MERGED', headRefName: 'fix/39-x' } }, issues: { 39: cerrada(39, { state: 'OPEN' }) } });
  assert.equal(correr(FUSIONAR), 'Tablero: #39 sigue abierta: no se tocó.');
  // GitHub no la va a cerrar: no hay nada que esperar.
  assert.deepEqual(esperadas(), []);
});

test('una issue de otro repositorio no se toca, aunque aquí haya una con su número', () => {
  dosRepos();
  ponerEstado({
    prs: { 50: { state: 'MERGED', cierra: [['otros/cosa', 39], ['Equipo/web', 24], ['Equipo/app', 25]] } },
    issues: { 39: cerrada(39), 24: cerrada(24), 25: cerrada(25) }, otros: { 'equipo/web': { 24: conId('W_24', cerrada(24)) } },
  });
  const texto = correr(FUSIONAR);
  for (const linea of ['quitada de #25.', 'otros/cosa#39 es de otro repositorio: no se tocó.', 'Equipo/web#24 es de otro repositorio: no se tocó.']) assert.ok(texto.includes(linea), texto);
  assert.deepEqual(etiquetasQuitadas().map((q) => q.id), ['I_25']);
});

test('un PR que no cierra nada no dice nada', () => {
  for (const pr of [{ state: 'MERGED' }, { state: 'MERGED', body: 'Ver #39', headRefName: 'docs/notas' }, { state: 'MERGED', headRefName: 'fix/404-pagina' }]) {
    ponerEstado({ prs: { 50: pr }, issues: { 39: cerrada(39) } });
    assert.equal(correr(FUSIONAR), null);
  }
  assert.deepEqual(etiquetasQuitadas(), []);
});

test('si GitHub tarda en cerrar la issue, espera hasta tres veces', () => {
  for (const vuelta of [1, 2, 3]) {
    ponerEstado({ prs: { 50: { ...enlaza(39, 24), body: 'Closes #39' } }, issues: { 39: cerrada(39, { state: 'OPEN' }), 24: cerrada(24, { state: 'OPEN' }) } });
    const previas = esperadas().length;
    // La segunda cierra una vuelta antes que la primera.
    mientrasEspera((e) => {
      const van = esperadas().length - previas;
      if (van >= vuelta - 1) e.issues[24].state = 'CLOSED';
      if (van === vuelta) e.issues[39].state = 'CLOSED';
    });
    const texto = correr(FUSIONAR);
    assert.match(texto, /^Tablero: Etiqueta «en proceso» quitada de [^\n]*\.$/);
    for (const n of [39, 24]) assert.deepEqual([texto.includes(`#${n}`), etiquetas(n)], [true, ['bug']]);
    assert.deepEqual(esperadas().slice(previas), Array(vuelta).fill(1500));
  }
});

test('con las tres esperas agotadas dice que sigue abierta, y limpia las demás', () => {
  ponerEstado({ prs: { 50: enlaza(39, 24) }, issues: { 39: cerrada(39, { state: 'OPEN' }), 24: cerrada(24) } });
  assert.equal(correr(FUSIONAR), 'Tablero: Etiqueta «en proceso» quitada de #24.\n#39 sigue abierta: no se tocó.');
  assert.deepEqual(esperadas(), [1500, 1500, 1500]);
  assert.deepEqual(etiquetas(39), ['bug', 'en proceso']);
});

// `tarda` es lo que se lleva la lectura del PR. Devuelve el texto, las esperas y el
// tiempo que se le dio a cada llamada.
function conReloj(t, tarda) {
  let reloj = Date.now();
  const inicio = reloj, esperas = [], limites = [];
  t.mock.method(Date, 'now', () => reloj);
  const gh = (cuerpo, env, limite) => { limites.push(limite); if (cuerpo.includes('pullRequest(')) reloj += tarda; return ghFalso(cuerpo); };
  const texto = correrCon(FUSIONAR, '', gh, (ms) => { esperas.push(ms); reloj += ms; });
  assert.ok(reloj - inicio <= Math.max(LIMITE_TOTAL_MS, tarda), `${reloj - inicio} ms`);
  t.mock.restoreAll();
  return { texto, esperas, limites };
}

test('sin tiempo para esperar no espera, y dice qué issue quedó pendiente', (t) => {
  const preparar = () => ponerEstado({ prs: { 50: enlaza(39, 24) }, issues: { 39: cerrada(39, { state: 'OPEN' }), 24: cerrada(24) } });
  preparar();
  const justo = conReloj(t, LIMITE_TOTAL_MS - 1500);
  assert.match(justo.texto, /quitada de #24\.\nQuedó sin hacer: etiqueta de #39: sigue abierta y no quedaba tiempo para esperar a que se cierre\./);
  assert.doesNotMatch(justo.texto, /no se tocó/);
  assert.deepEqual([justo.esperas, justo.limites], [[], [10000, 1500, 1500]]);
  preparar();
  assert.deepEqual(conReloj(t, LIMITE_TOTAL_MS - 1501).esperas, [1500]);
  preparar();
  const agotado = conReloj(t, LIMITE_TOTAL_MS);
  assert.match(agotado.texto, /Quedó sin hacer: etiqueta de #39, #24: GitHub no respondió a tiempo/);
  assert.equal(agotado.limites.length, 1);
});

test('repetir no cambia nada ni dice nada', () => {
  ponerEstado({ prs: { 50: enlaza(39, 24) }, issues: { 39: cerrada(39), 24: cerrada(24) } });
  correr(FUSIONAR);
  const previas = mutaciones().length;
  assert.equal(correr(FUSIONAR), null);
  assert.equal(correr(CERRAR, { salida: '! Issue Equipo/app#39 (Un título) is already closed\n' }), null);
  assert.equal(mutaciones().length, previas);
});

test('un PR que no quedó fusionado: no se toca nada y se dice, salvo que el comando fallara', () => {
  for (const state of ['OPEN', 'CLOSED']) {
    ponerEstado({ prs: { 50: { ...enlaza(39), state } }, issues: { 39: cerrada(39) } });
    assert.equal(correr(`${FUSIONAR} --auto`), 'Tablero: El PR Equipo/app#50 no está fusionado: no se tocó ninguna etiqueta.');
    assert.equal(correr(FUSIONAR, { falla: true }), null);
  }
  assert.deepEqual([mutaciones(), esperadas()], [[], []]);
});

test('si el comando falló después de fusionar o de cerrar, limpia lo que quedó hecho', () => {
  ponerEstado({ prs: { 50: enlaza(39) }, issues: { 39: cerrada(39), 24: cerrada(24) } });
  // Sin un cierre en el comando, una línea como las de gh no cuenta.
  assert.match(correr(`${FUSIONAR} && npm test`, { salida: cerro('Equipo/app#24'), falla: true }), /quitada de #39\./);
  assert.deepEqual(etiquetas(24), ['bug', 'en proceso']);
  assert.match(correr('gh issue close 24 && npm test', { salida: cerro('Equipo/app#24'), falla: true }), /quitada de #24\./);
  assert.equal(correr('gh issue close 24', { salida: 'GraphQL: Could not resolve to an issue\n', falla: true }), null);
});

// ------------------------------------------------------------- al cerrar la issue

test('gh issue close quita la etiqueta de las que gh dijo que cerró', () => {
  dosRepos();
  const preparar = () => ponerEstado({ issues: { 39: cerrada(39), 24: cerrada(24), 25: cerrada(25) }, otros: { 'equipo/web': { 39: conId('W_39', cerrada(39)) }, 'otros/cosa': { 7: conId('X_7', cerrada(7)) } } });
  const ajeno = repoNuevo('https://github.com/otros/cosa.git'), propio = repoNuevo();
  for (const [comando, cwd, salida, quitadas] of [
    ['gh issue close 39', propio, cerro('Equipo/app#39'), ['I_39']],
    ['for n in 39 24 25; do gh issue close "$n"; done', propio, cerro('Equipo/app#39', 'Equipo/app#24', 'Equipo/app#25'), ['I_39', 'I_24', 'I_25']],
    ['gh issue close "$n" -R "$r"', ajeno, cerro('Equipo/app#24'), ['I_24']],
    ['gh issue close https://github.com/Equipo/web/issues/39', ajeno, cerro('Equipo/web#39'), ['W_39']],
    ['gh issue close "$url"', ajeno, cerro('Equipo/web#39'), ['W_39']],
    ['gh issue close 39 -R Equipo/web -c "Listo"', ajeno, cerro('Equipo/web#39'), ['W_39']],
    ['gh issue close 39 -R https://github.com/Equipo/app', ajeno, cerro('Equipo/app#39'), ['I_39']],
    [CERRAR, RAIZ, '! Issue Equipo/app#39 (Un título) is already closed\n', ['I_39']],
    [`${CERRAR}; gh issue close 39 -R Equipo/web; gh issue close 7 -R otros/cosa`, RAIZ, cerro('Equipo/app#39', 'Equipo/web#39', 'otros/cosa#7'), ['I_39', 'W_39']],
  ]) {
    preparar();
    const previas = etiquetasQuitadas().length, texto = correr(comando, { cwd, salida });
    assert.deepEqual(etiquetasQuitadas().slice(previas).map((q) => q.id), quitadas, comando);
    assert.match(texto, /^Tablero: Etiqueta «en proceso» quitada de [^\n]+\.$/, comando);
  }
  // Con dos repositorios, cada número lleva el suyo; el mismo con otras mayúsculas es uno solo.
  preparar();
  assert.match(correr(CERRAR, { salida: cerro('Equipo/app#39', 'Equipo/web#39') }), /quitada de Equipo\/app#39, Equipo\/web#39\./);
  preparar();
  assert.match(correr(CERRAR, { salida: cerro('Equipo/app#39', 'equipo/APP#24') }), /quitada de #39, #24\./);
});

test('el dueño y el repositorio pueden llevar guiones y puntos', () => {
  const repo = 'mi-equipo.x/app-1.web';
  ponerConfig({ tableros: [{ url: 'https://github.com/users/Equipo/projects/1', repos: [repo] }] });
  for (const salida of [cerro(`${repo}#39`), `! Issue ${repo}#39 (Un título) is already closed\r\n`]) {
    ponerEstado({ otros: { [repo]: { 39: conId('W_39', cerrada(39)) } } });
    assert.equal(correr(`gh issue close 39 -R ${repo}`, { salida }), 'Tablero: Etiqueta «en proceso» quitada de #39.');
    assert.deepEqual(estado().otros[repo][39].etiquetas, ['bug']);
  }
});

test('solo valen las issues que gh nombra al principio de su línea', () => {
  ponerEstado({ issues: { 39: cerrada(39), 24: cerrada(24), 25: cerrada(25) } });
  const salida = '✓ Closed issue Equipo/app#39 (Igual que ✓ Closed issue Equipo/app#24 (x))\nlog: ✓ Closed issue Equipo/app#25 (x)\n! Issue Equipo/app#24 (x) is already open\n! Issue Equipo/app#24 (x is already closed) is already open\n✓ Closed issue Equipo/app#25 y otras\n! Issue otros/cosa#25 (! Issue Equipo/app#25 (x) is already closed) is already closed\n';
  assert.equal(correr(CERRAR, { salida }), 'Tablero: Etiqueta «en proceso» quitada de #39.');
  assert.deepEqual(etiquetasQuitadas().map((q) => q.id), ['I_39']);
});

test('una issue que se acaba de cerrar y todavía se lee abierta también se espera', () => {
  ponerEstado({ issues: { 39: cerrada(39, { state: 'OPEN' }) } });
  mientrasEspera((e) => { e.issues[39].state = 'CLOSED'; });
  assert.match(correr(CERRAR, { salida: cerro('Equipo/app#39') }), /quitada de #39\.$/);
  assert.deepEqual(esperadas(), [1500]);
});

test('si el comando no mostró qué cerró, lo dice; de otro repositorio, no', () => {
  const FALTA = /^Tablero: Quedó sin hacer: etiqueta de la issue que se cerró: el comando no mostró cuál es\./;
  const ajeno = repoNuevo('https://github.com/otros/cosa.git'), propio = repoNuevo();
  for (const [c, cwd] of [[`${CERRAR} 2>/dev/null`, ajeno], ['gh issue close 39 &>/dev/null', propio], ['gh issue close 39 -R "$r" 2>/dev/null', ajeno], ['gh issue close https://github.com/Equipo/app/issues/39 2>/dev/null', ajeno]]) assert.match(correr(c, { cwd }), FALTA, c);
  // Un gh anterior a marzo de 2024 no escribe el repositorio.
  assert.match(correr(CERRAR, { salida: '✓ Closed issue #39 (Un título)\n' }), FALTA);
  assert.equal(correr(CERRAR, { falla: true }), null);
  for (const [c, cwd] of [['gh issue close 3', ajeno], ['gh issue close https://github.com/otros/cosa/issues/3', propio]]) {
    assert.equal(correr(c, { cwd }), null, c);
    assert.equal(correr(c, { cwd, salida: cerro('otros/cosa#3') }), null, c);
  }
  assert.deepEqual(llamadas(), []);
});

test('en un repositorio que no está en la configuración no queda nota ni se consulta', () => {
  const ajeno = repoNuevo('https://github.com/otros/cosa.git');
  for (const [c, cwd] of [['gh pr merge 50 -R otros/cosa --merge', RAIZ], ['gh pr merge 50 --merge', ajeno], ['gh issue close 3 -R otros/cosa', repoNuevo()], ['gh issue close https://github.com/otros/cosa/issues/3', RAIZ]]) {
    antes(c, cwd);
    assert.deepEqual(notas(), [], c);
    assert.equal(despues(c, cwd), null, c);
  }
  rmSync(CONFIG);
  antes(FUSIONAR, RAIZ);
  assert.deepEqual([notas(), llamadas()], [[], []]);
});

test('los demás comandos no dejan nota, no consultan y no dicen nada', () => {
  const cwd = repoNuevo();
  for (const c of ['ls', 'git status', 'git merge fix/39-x', 'gh pr view 3', 'gh pr checks 3', 'gh pr close 3', 'gh issue view 3', 'gh issue comment 3', 'gh issue comment 3 -b close', 'gh pr merge --help', 'echo "gh issue close 3"', `echo "${FUSIONAR}"`,
    `cat > nota.md <<'EOF'\ngh issue close 3\n${FUSIONAR}\nEOF`]) {
    assert.equal(antes(c, cwd), null, c);
    assert.deepEqual(notas(), [], c);
    assert.equal(despues(c, cwd, cerro('Equipo/app#39')), null, c);
  }
  assert.deepEqual(llamadas(), []);
});

// ------------------------------------------------------------- si GitHub falla

test('si GitHub falla, dice qué quedó sin hacer y qué sí se quitó', () => {
  const issues = { 39: cerrada(39), 24: cerrada(24) }, prs = { 50: enlaza(39, 24) };
  for (const [extra, si, quitada] of [
    [{ stderr: 'HTTP 502' }, /Quedó sin hacer: etiqueta de las issues del PR Equipo\/app#50: HTTP 502\./, false],
    [{ prs: {} }, /Quedó sin hacer: etiqueta de las issues del PR Equipo\/app#50: GitHub no devolvió el PR\./, false],
    [{ sinRepo: true }, /Quedó sin hacer: etiqueta de #39, #24: respuesta inesperada de GitHub\./, false],
    [{ stderrMutacion: 'HTTP 502' }, /Quedó sin hacer: etiqueta de #39: HTTP 502; etiqueta de #24: HTTP 502\./, false],
    [{ issues: { 39: cerrada(39), 24: cerrada(24, { fallaQuitar: 'sin permiso' }) } }, /quitada de #39\.\nQuedó sin hacer: etiqueta de #24: sin permiso\./, true],
    [{ issues: { 39: cerrada(39), 24: cerrada(24, { fallaLeer: 'no se pudo leer' }) } }, /quitada de #39\.\nQuedó sin hacer: etiqueta de #24: no se pudo leer\./, true],
    // GitHub enlaza la 39 y la 24, y no las deja leer: queda la del texto.
    [{ prs: { 50: { ...enlaza(24), body: 'Closes #39', fallaEnlaces: true } } }, /quitada de #39\.\nQuedó sin hacer: etiqueta de alguna issue del PR Equipo\/app#50: no se pudieron leer las issues\./, true],
  ]) {
    ponerEstado({ issues, prs, ...extra });
    const texto = correr(FUSIONAR);
    assert.match(texto, si);
    assert.equal(/quitada/.test(texto), quitada, texto);
  }
  // Sin acceso al repositorio del PR: el motivo es el de GitHub.
  ponerEstado({ issues, prs });
  const sinAcceso = alterado('pullRequest(', (x) => { x.data.repository = null; x.errors = [{ type: 'NOT_FOUND', message: 'Could not resolve to a Repository', path: ['repository'] }]; });
  assert.match(correrCon(FUSIONAR, '', sinAcceso), /^Tablero: Quedó sin hacer: etiqueta de las issues del PR Equipo\/app#50: Could not resolve to a Repository\./);
  // El PR que no se pudo leer se dice aunque el comando haya fallado.
  ponerEstado({ stderr: 'HTTP 502' });
  assert.match(correr(FUSIONAR, { falla: true }), /etiqueta de las issues del PR Equipo\/app#50: HTTP 502/);
  assert.match(correr(CERRAR, { salida: cerro('Equipo/app#39') }), /Quedó sin hacer: etiqueta de #39: HTTP 502/);
});

test('si falla la segunda lectura, dice cuál quedó y no pierde la que ya se quitó', () => {
  ponerEstado({ prs: { 50: enlaza(39, 24) }, issues: { 39: cerrada(39, { state: 'OPEN' }), 24: cerrada(24) } });
  mientrasEspera((e) => { e.stderr = 'HTTP 502'; });
  const texto = correr(FUSIONAR);
  assert.match(texto, /quitada de #24\.\nQuedó sin hacer: etiqueta de #39: HTTP 502\./);
  assert.doesNotMatch(texto, /sigue abierta/);
  assert.deepEqual(esperadas(), [1500]);
});

test('una respuesta a medias no tumba el gancho ni se da por buena', () => {
  const preparar = () => ponerEstado({ prs: { 50: { ...enlaza(39, 24), body: 'Closes #404' } }, issues: { 39: cerrada(39), 24: cerrada(24, { fallaLeer: 'no se pudo leer' }) } });
  preparar();
  assert.match(correrCon(FUSIONAR, '', alterado('pullRequest(', (x) => { x.data.repository.pullRequest.closingIssuesReferences.nodes.unshift(null); })), /quitada de #39\./);
  // La que no existe no se nombra, y a la otra le toca su propio motivo.
  preparar();
  const texto = correrCon(FUSIONAR, '', alterado('i24:issue', (x) => { x.errors.reverse(); }));
  assert.match(texto, /etiqueta de #24: no se pudo leer\./);
  assert.doesNotMatch(texto, /404/);
  preparar();
  tocar((e) => { delete e.issues[24].fallaLeer; });
  // Sin motivo propio, el de otra issue no vale por el suyo.
  const sinEtiquetas = alterado('i24:issue', (x) => { x.data.repository.i24.labels = null; x.errors[0].path = ['repository', 'i404']; });
  assert.match(correrCon(FUSIONAR, '', sinEtiquetas), /quitada de #39\.\nQuedó sin hacer: etiqueta de #24: GitHub no la devolvió\./);
  preparar();
  tocar((e) => { e.prs[50] = enlaza(39); });
  assert.match(correrCon(FUSIONAR, '', alterado('removeLabels', (x) => { x.data.q0 = null; })), /^Tablero: Quedó sin hacer: etiqueta de #39: GitHub no la quitó\./);
});

test('un PR o un -R que no se leen en el comando van a lo que quedó sin hacer', () => {
  for (const c of ['gh pr merge "$n" -R Equipo/app --merge', 'gh pr merge fix/39-x -R Equipo/app --merge', 'gh pr merge 50 -R "$r" --merge']) {
    assert.match(correr(c), /^Tablero: Quedó sin hacer: etiqueta de las issues del PR fusionado: no se pudo leer en el comando cuál es\./, c);
    assert.equal(correr(c, { falla: true }), null, c);
  }
  assert.match(correr('gh pr merge 50 --merge', { cwd: repoNuevo() }), /no se pudo leer en el comando cuál es/);
  assert.deepEqual(llamadas(), []);
});

// --------------------------------------------------------- con lo demás del gancho

test('lo demás del gancho va primero, y la etiqueta de último', () => {
  hayOtras = true;
  ponerEstado({ issues: { 39: cerrada(39), 24: issue(24) } });
  const texto = correr(`${CERRAR} && gh issue create -R Equipo/app -t a`, { salida: `${cerro('Equipo/app#39')}https://github.com/Equipo/app/issues/24\n` });
  assert.match(texto, /#24 agregada al tablero en «Planteado»\.\nEtiqueta «en proceso» quitada de #39\./);
  assert.ok(mutaciones().findIndex((q) => q.includes('removeLabels')) > mutaciones().findIndex((q) => q.includes('updateProjectV2ItemFieldValue')));

  // También después de la segunda lectura de la tarjeta de un PR nuevo.
  const previas = esperadas().length;
  ponerEstado({ prs: { 51: {} }, issues: { 39: cerrada(39, { state: 'OPEN' }) } });
  mientrasEspera((e) => { if (esperadas().length - previas === 2) e.issues[39].state = 'CLOSED'; });
  assert.match(correr(`${CERRAR} && gh pr create -R Equipo/app --fill`, { salida: `${cerro('Equipo/app#39')}https://github.com/Equipo/app/pull/51\n` }), /quitada de #39\./);
  assert.deepEqual(esperadas().slice(previas), [10000, 1500]);
});

test('si lo demás gastó el tiempo, la etiqueta queda sin hacer y se dice', (t) => {
  hayOtras = true;
  ponerEstado({ issues: { 39: cerrada(39), 24: issue(24) } });
  let reloj = Date.now();
  t.mock.method(Date, 'now', () => reloj);
  const gh = (cuerpo) => { const r = ghFalso(cuerpo); if (cuerpo.includes('updateProjectV2ItemFieldValue')) reloj += LIMITE_TOTAL_MS; return r; };
  const texto = correrCon(`${CERRAR} && gh issue create -R Equipo/app -t a`, `${cerro('Equipo/app#39')}https://github.com/Equipo/app/issues/24\n`, gh);
  assert.match(texto, /#24 agregada[^\n]*\nQuedó sin hacer: etiqueta de #39: GitHub no respondió a tiempo/);
  assert.deepEqual(etiquetasQuitadas(), []);
});

test('PowerShell: solo recuerda quitarla a mano', () => {
  const RECUERDA = 'Tablero: en PowerShell no se actualiza solo. Quita a mano la etiqueta «en proceso» de las issues que se cerraron.';
  for (const [c, salida] of [[FUSIONAR, ''], [CERRAR, ''], [CERRAR, cerro('Equipo/app#39')], ['gh issue close 39', ''], ['gh issue close 39', cerro('otros/cosa#3', 'Equipo/app#39')], [`${FUSIONAR}; ${CERRAR}`, '']]) {
    assert.equal(correr(c, { ps: true, salida }), RECUERDA, c);
    assert.equal(correr(c, { ps: true, salida, falla: true }), null, c);
  }
  assert.equal(correr('gh issue close 3', { ps: true, salida: cerro('otros/cosa#3') }), null);
  assert.equal(correr('gh issue close 3 -R otros/cosa', { ps: true }), null);
  assert.equal(correr('gh issue view 3', { ps: true }), null);
  assert.deepEqual(llamadas(), []);
});

test('una nota que solo tiene fusiones o cierres vale una hora; las demás, un día', () => {
  const HORA = 3600, fusion = { tipo: 'fusion' }, cierre = { tipo: 'cierre' };
  const preparar = () => {
    rmSync(NOTAS, { recursive: true, force: true });
    mkdirSync(NOTAS, { recursive: true });
    for (const [nombre, contenido, edad] of [['fusion', { acciones: [fusion] }, 1.1], ['ambas', { acciones: [cierre, fusion] }, 1.1], ['reciente', { acciones: [fusion] }, 0.9], ['mixta', { acciones: [fusion, { tipo: 'rama' }] }, 23.9],
      ['issue', { acciones: [{ tipo: 'issue' }] }, 1.1], ['vieja', { acciones: [{ tipo: 'pr' }] }, 24.1], ['danada', null, 2], ['danada-vieja', null, 25]]) {
      const ruta = join(NOTAS, `${nombre}.json`), cuando = Date.now() / 1000 - edad * HORA;
      writeFileSync(ruta, contenido ? JSON.stringify(contenido) : '{"acc');
      utimesSync(ruta, cuando, cuando);
    }
  };
  const QUEDAN = ['danada.json', 'issue.json', 'mixta.json', 'reciente.json'];
  preparar();
  assert.equal(despues('ls', RAIZ), null);
  assert.deepEqual(notas().sort(), QUEDAN);
  preparar();
  assert.equal(despues('ls', RAIZ, '', { hook_event_name: 'PostToolUseFailure' }), null);
  assert.deepEqual(notas().sort(), QUEDAN);
  preparar();
  antes(FUSIONAR, RAIZ);
  assert.deepEqual(notas().sort(), [...QUEDAN, 'toolu_1.json']);
  // Sin la carpeta tampoco falla.
  rmSync(NOTAS, { recursive: true, force: true });
  assert.equal(despues('ls', RAIZ), null);
});

// --------------------------------------------------------------------- a mano

const limpiar = (...args) => limpiarCerradas(args, ENV, ghFalso);

test('--cerradas muestra las issues cerradas con la etiqueta y no cambia nada', () => {
  // El mismo repositorio en dos tableros se mira una vez.
  ponerConfig({ tableros: [{ url: 'https://github.com/users/Equipo/projects/1', repos: ['Equipo/app', 'Equipo/web'] }, { url: 'https://github.com/users/Equipo/projects/2', repos: ['equipo/APP'] }] });
  ponerEstado({ issues: { 39: cerrada(39), 24: cerrada(24, { etiquetas: ['En Proceso'] }), 25: cerrada(25, { state: 'OPEN' }), 26: cerrada(26, { etiquetas: ['bug'] }) }, otros: { 'equipo/web': { 39: conId('W_39', cerrada(39)) } } });
  const { codigo, lineas } = limpiar();
  assert.equal(codigo, 0);
  assert.deepEqual(lineas.slice(0, -1), ['Issues cerradas con la etiqueta «en proceso»:', 'Equipo/app#24', 'Equipo/app#39', 'Equipo/web#39']);
  assert.match(lineas.at(-1), /^Se quita con: .*--cerradas --quitar <dueño>\/<repo> .*--cerradas --quitar --todos$/);
  assert.deepEqual(mutaciones(), []);
  ponerEstado();
  assert.deepEqual(limpiar(), { codigo: 0, lineas: ['No hay issues cerradas con la etiqueta «en proceso».'] });
});

const muchas = (cuantas) => Object.fromEntries(Array.from({ length: cuantas }, (_, i) => [i + 1, cerrada(i + 1)]));

test('--cerradas lee hasta 100 por repositorio y dice si hay más', () => {
  const HAY_MAS = 'En equipo/App hay más de 100: estas son las primeras.';
  ponerEstado({ issues: muchas(100) });
  assert.ok(!limpiar().lineas.includes(HAY_MAS));
  ponerEstado({ issues: muchas(101) });
  assert.deepEqual([limpiar().codigo, limpiar().lineas.includes(HAY_MAS)], [0, true]);
  const r = limpiar('--quitar', '--todos');
  assert.deepEqual([r.codigo, r.lineas.at(-1)], [0, 'En equipo/App hay más de 100: corre la orden otra vez para seguir.']);
  // De a 10 por llamada.
  assert.deepEqual(mutaciones().map((q) => q.match(/removeLabels/g).length), Array(10).fill(10));
  assert.deepEqual(limpiar('--quitar', '--todos'), { codigo: 0, lineas: ['Etiqueta «en proceso» quitada de equipo/App#101.'] });
});

test('--cerradas --quitar limpia los repositorios que se le dicen, o todos', () => {
  const preparar = () => ponerEstado({ issues: { 39: cerrada(39), 24: cerrada(24) }, otros: { 'equipo/web': { 39: conId('W_39', cerrada(39)) } } });
  dosRepos();
  for (const [args, ids] of [[['Equipo/web'], ['W_39']], [['Equipo/APP'], ['I_24', 'I_39']], [['equipo/App', 'Equipo/web', 'equipo/app'], ['I_24', 'I_39', 'W_39']], [['--todos'], ['I_24', 'I_39', 'W_39']]]) {
    preparar();
    const previas = etiquetasQuitadas().length, r = limpiar('--quitar', ...args);
    assert.equal(r.codigo, 0);
    assert.deepEqual(etiquetasQuitadas().slice(previas).map((q) => q.id), ids);
    assert.equal(r.lineas.length, 1);
    assert.match(r.lineas[0], ids.includes('W_39') ? /quitada de .*Equipo\/web#39\.$/ : /quitada de equipo\/App#24, equipo\/App#39\.$/);
    // Repetirlo no falla.
    assert.deepEqual(limpiar('--quitar', ...args), { codigo: 0, lineas: ['No hay issues cerradas con la etiqueta «en proceso».'] });
  }
});

test('--quitar no toca una abierta, ni una sin la etiqueta, aunque GitHub las devuelva', () => {
  ponerEstado({ listaTodo: true, issues: { 24: cerrada(24, { state: 'OPEN' }), 25: cerrada(25, { etiquetas: ['bug'] }), 39: cerrada(39) } });
  assert.deepEqual(limpiar().lineas.slice(1, -1), ['equipo/App#39']);
  assert.deepEqual(limpiar('--quitar', '--todos'), { codigo: 0, lineas: ['Etiqueta «en proceso» quitada de equipo/App#39.'] });
});

test('si un repositorio o una issue fallan, sigue con las demás y sale con 1', () => {
  dosRepos();
  ponerEstado({ ilegibles: ['equipo/app'], otros: { 'equipo/web': { 7: conId('W_7', cerrada(7, { fallaQuitar: 'sin permiso' })), 39: conId('W_39', cerrada(39)) } } });
  assert.deepEqual(limpiar('--quitar', '--todos'), { codigo: 1, lineas: ['Etiqueta «en proceso» quitada de Equipo/web#39.', 'Quedó sin hacer: leer equipo/App: sin acceso al repositorio; etiqueta de Equipo/web#7: sin permiso.'] });
  const lista = limpiar();
  assert.deepEqual([lista.codigo, lista.lineas[1], lista.lineas[2]], [1, 'Equipo/web#7', 'Quedó sin hacer: leer equipo/App: sin acceso al repositorio.']);
  // Una lista a medias no se da por completa, y sin red no se dice que no hay ninguna.
  ponerEstado({ listaAMedias: true, issues: { 39: cerrada(39) } });
  assert.deepEqual(limpiar('--quitar', 'equipo/App'), { codigo: 1, lineas: ['Etiqueta «en proceso» quitada de equipo/App#39.', 'Quedó sin hacer: leer equipo/App: faltan issues.'] });
  ponerEstado({ stderr: 'HTTP 502' });
  assert.deepEqual(limpiar('--quitar', 'equipo/App'), { codigo: 1, lineas: ['Quedó sin hacer: leer equipo/App: HTTP 502.'] });
  ponerEstado({ issues: { 39: cerrada(39) } });
  const aMedias = alterado('issues(first:100', (x) => { x.data.repository.issues.nodes.push(null, { ...x.data.repository.issues.nodes[0], id: 'X_1', number: 1, labels: null }); });
  assert.deepEqual(limpiarCerradas(['--quitar', 'equipo/App'], ENV, aMedias), { codigo: 0, lineas: ['Etiqueta «en proceso» quitada de equipo/App#39.'] });
  const sinNada = alterado('issues(first:100', (x) => { x.data.repository = null; });
  assert.deepEqual(limpiarCerradas([], ENV, sinNada).lineas.at(-1), 'Quedó sin hacer: leer equipo/App: respuesta inesperada de GitHub; leer Equipo/web: respuesta inesperada de GitHub.');
});

test('--cerradas tiene un límite total de 60 s', (t) => {
  ponerEstado({ issues: muchas(100) });
  let reloj = Date.now();
  t.mock.method(Date, 'now', () => reloj);
  const limites = [];
  const r = limpiarCerradas(['--quitar', '--todos'], ENV, (cuerpo, env, limite) => { limites.push(limite); reloj += 9000; return ghFalso(cuerpo); });
  assert.deepEqual(limites, [10000, 10000, 10000, 10000, 10000, 10000, 6000]);
  assert.equal(r.codigo, 1);
  assert.match(r.lineas.at(-1), /etiqueta de equipo\/App#100: GitHub no respondió a tiempo\.$/);
});

test('--cerradas mal escrito, o sin configuración que sirva, no consulta nada', () => {
  ponerEstado({ issues: { 39: cerrada(39) } });
  for (const args of [['--quitar'], ['--quitar', '--todos', 'equipo/App'], ['--quitar', 'equipo/App', '--todos'], ['--quitar', 'equipo/App', 'otros/cosa'], ['--quitar', 'app'], ['--todos'], ['equipo/App'], ['--otra', 'equipo/App'], [''], ['--quitar', 'equipo/App', '--otra']]) {
    const r = limpiar(...args);
    assert.equal(r.codigo, 2, args.join(' '));
    assert.match(r.lineas.at(-1), /^uso: .*--cerradas --quitar <dueño>\/<repo> .*--quitar --todos$/);
    // Solo un repositorio de verdad se nombra como el que falta en la configuración.
    assert.equal(r.lineas.length, args.includes('otros/cosa') ? 2 : 1, args.join(' '));
  }
  assert.equal(limpiar('--quitar', 'otros/cosa').lineas[0], 'otros/cosa no está en tablero.json.');
  writeFileSync(CONFIG, '{');
  assert.match(limpiar().lineas[0], /no se pudo leer tablero\.json/);
  assert.equal(limpiar().codigo, 1);
  rmSync(CONFIG);
  for (const args of [[], ['--quitar', '--todos'], ['--quitar', 'equipo/App']]) {
    const r = limpiar(...args);
    assert.deepEqual([r.codigo, /no existe .*tablero\.json/.test(r.lineas[0])], [1, true]);
  }
  assert.deepEqual(llamadas(), []);
});

test('como proceso: --cerradas sale con su código, y si el gancho falla nombra la etiqueta', () => {
  const lanzar = (args, extra = {}, input = '') => spawnSync(process.execPath, [MODULO, ...args], { input, encoding: 'utf8', env: { ...ENV, ...extra }, windowsHide: true });
  const FALSO_RESPUESTA = JSON.stringify({ data: { repository: { issues: { pageInfo: { hasNextPage: false }, nodes: [{ id: 'I_39', number: 39, state: 'CLOSED', labels: { nodes: [{ id: 'L_1', name: 'en proceso' }] } }] } } } });
  const lista = lanzar(['--cerradas'], { FALSO_RESPUESTA });
  assert.deepEqual([lista.status, lista.stderr], [0, '']);
  assert.match(lista.stdout, /equipo\/App#39/);
  const mal = lanzar(['--cerradas', '--quitar']);
  assert.deepEqual([mal.status, mal.stdout], [2, '']);
  assert.match(mal.stderr, /^uso: /);
  mkdirSync(NOTAS, { recursive: true });
  writeFileSync(join(NOTAS, 'toolu_1.json'), '{');
  const r = lanzar([], {}, JSON.stringify({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'toolu_1' }));
  assert.equal(r.status, 0);
  assert.match(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, /el gancho falló.*Si fusionó un PR o cerró una issue, quita a mano la etiqueta/);
});
