// Pruebas del verificador: intentan romper el quitado de la etiqueta.
import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, utimesSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { LIMITE_TOTAL_MS, limpiarCerradas, procesar } from '../tablero.mjs';
import { ENV, NOTAS, RAIZ, antes, despues, esperadas, estado, etiquetasQuitadas, ghFalso, issue, leer, llamadas, mientrasEspera, notas, ponerConfig, ponerEstado, repoNuevo } from '../pruebas/entorno-tablero.mjs';

const F = 'gh pr merge 50 -R Equipo/app --merge';
const cerrada = (n, extra = {}) => issue(n, { state: 'CLOSED', etiquetas: ['bug', 'en proceso'], asignados: ['otra-persona'], columna: 'Hecho', ...extra });
const pr = (...n) => ({ state: 'MERGED', cierra: n.map((x) => ['Equipo/app', x]) });
const et = (n) => estado().issues[n].etiquetas;

let esperada;
beforeEach(() => { esperada = 'L_1'; });
afterEach(() => {
  for (const q of etiquetasQuitadas()) assert.deepEqual([q.leida, q.etiqueta], ['CLOSED', esperada]);
});

function correr(comando, { salida = '', stdout = '', falla = false, cwd = RAIZ, ps = false } = {}) {
  const h = ps ? { tool_name: 'PowerShell' } : {};
  antes(comando, cwd, h);
  const r = falla
    ? despues(comando, cwd, '', { hook_event_name: 'PostToolUseFailure', tool_response: undefined, error: `Exit code 1\n${salida}`, ...h })
    : despues(comando, cwd, '', { tool_response: { stdout, stderr: salida }, ...h });
  return r?.additionalContext ?? null;
}

test('fusión seguida de otras órdenes habituales', () => {
  for (const c of [`${F} && git switch main && git pull`, `${F} --delete-branch; gh pr view 50 -R Equipo/app`, `${F} 2>&1 | tail -n 3`]) {
    ponerEstado({ prs: { 50: pr(39) }, issues: { 39: cerrada(39) } });
    assert.match(correr(c, { cwd: repoNuevo() }) ?? '', /quitada de #39\./, c);
    assert.deepEqual(et(39), ['bug'], c);
  }
});

test('la salida de gh con CRLF, en stdout (2>&1) y con varias líneas alrededor', () => {
  for (const [stdout, salida] of [['✓ Closed issue Equipo/app#39 (T)\r\n', ''], ['! Issue Equipo/app#39 (T) is already closed\r\n', ''], ['', 'aviso\r\n✓ Closed issue Equipo/app#39 (T (con paréntesis) y «comillas»)\r\n'], ['otra cosa\n', '✓ Closed issue Equipo/app#39 (T)']]) {
    ponerEstado({ issues: { 39: cerrada(39) } });
    assert.match(correr('gh issue close 39 -R Equipo/app 2>&1', { stdout, salida }) ?? '', /quitada de #39\./);
  }
});

test('gh issue close con las opciones habituales, en cualquier orden', () => {
  for (const c of ['gh issue close 39', 'gh issue close 39 --reason "not planned"', 'gh issue close --reason completed 39', 'gh issue close -c "Listo, ver #24" 39', 'gh issue close 39 --duplicate-of 24', 'gh issue close 39 --comment "$(cat <<\'EOF\'\nhecho\nEOF\n)"', 'cd . && gh issue close 39', 'for n in $(cat lista); do gh issue close "$n"; done', 'echo 39 | while read n; do gh issue close $n; done']) {
    ponerEstado({ issues: { 39: cerrada(39), 24: cerrada(24) } });
    assert.match(correr(c, { cwd: repoNuevo(), salida: '✓ Closed issue Equipo/app#39 (T)\n' }) ?? '', /^Tablero: Etiqueta «en proceso» quitada de #39\.$/, c);
    assert.deepEqual(et(24), ['bug', 'en proceso']);
  }
});

test('fusión y cierre de la misma issue en un comando: una sola mutación', () => {
  ponerEstado({ prs: { 50: pr(39) }, issues: { 39: cerrada(39) } });
  assert.match(correr(`${F} && gh issue close 39 -R Equipo/app`, { salida: '! Issue Equipo/app#39 (T) is already closed\n' }), /quitada de #39\.$/);
  assert.equal(etiquetasQuitadas().length, 1);
});

test('la primera, la segunda y la última de doce: todas, en dos tandas', () => {
  const ns = Array.from({ length: 12 }, (_, i) => i + 1);
  ponerEstado({ prs: { 50: pr(...ns) }, issues: Object.fromEntries(ns.map((n) => [n, cerrada(n)])) });
  const t = correr(F);
  for (const n of ns) assert.deepEqual(et(n), ['bug']);
  assert.ok(t.includes('#1, #2') && t.includes('#12.'), t);
  assert.equal(llamadas().filter((q) => q.startsWith('mutation')).length, 2);
});

test('gh colgado al fusionar: se avisa y no se lanza', () => {
  ponerEstado({ prs: { 50: pr(39) }, issues: { 39: cerrada(39) } });
  const entrada = { tool_name: 'Bash', tool_use_id: 'toolu_1', cwd: RAIZ, tool_input: { command: F } };
  procesar({ ...entrada, hook_event_name: 'PreToolUse' }, ENV, ghFalso);
  const r = leer(procesar({ ...entrada, hook_event_name: 'PostToolUse', tool_response: { stdout: '', stderr: '' } }, ENV, () => ({ signal: 'SIGTERM', stdout: '', stderr: '' }), () => {}));
  assert.match(r.additionalContext, /Quedó sin hacer: etiqueta de las issues del PR Equipo\/app#50: GitHub no respondió a tiempo/);
});

test('con gh de verdad colgado el total no pasa del límite', () => {
  ponerEstado({ prs: { 50: pr(39) }, issues: { 39: cerrada(39) } });
  const entrada = { tool_name: 'Bash', tool_use_id: 'toolu_1', cwd: RAIZ, tool_input: { command: F } };
  const env = { ...ENV, FALSO_DORMIR: '1' };
  procesar({ ...entrada, hook_event_name: 'PreToolUse' }, env);
  const inicio = Date.now();
  const r = leer(procesar({ ...entrada, hook_event_name: 'PostToolUse', tool_response: { stdout: '', stderr: '' } }, env));
  assert.ok(Date.now() - inicio < LIMITE_TOTAL_MS);
  assert.match(r.additionalContext, /GitHub no respondió a tiempo/);
});

test('etiqueta configurada distinta: solo se quita esa', () => {
  ponerConfig({ etiqueta: 'bug', tableros: [{ url: 'https://github.com/users/Equipo/projects/1', repos: ['Equipo/app'] }] });
  ponerEstado({ prs: { 50: pr(39) }, issues: { 39: cerrada(39) } });
  const gh = (c) => ghFalso(c);
  const e = { tool_name: 'Bash', tool_use_id: 'toolu_1', cwd: RAIZ, tool_input: { command: F } };
  procesar({ ...e, hook_event_name: 'PreToolUse' }, ENV, gh);
  procesar({ ...e, hook_event_name: 'PostToolUse', tool_response: { stdout: '', stderr: '' } }, ENV, gh, () => {});
  assert.deepEqual(et(39), ['en proceso']);
  esperada = 'L_bug';
  assert.equal(etiquetasQuitadas().length, 1);
});

test('notas de otra sesión: en el límite de una hora', () => {
  mkdirSync(NOTAS, { recursive: true });
  for (const [n, seg] of [['menos', 3590], ['mas', 3610]]) {
    const ruta = join(NOTAS, `${n}.json`), cuando = Date.now() / 1000 - seg;
    writeFileSync(ruta, JSON.stringify({ acciones: [{ tipo: 'cierre' }] }));
    utimesSync(ruta, cuando, cuando);
  }
  despues('ls', RAIZ);
  assert.deepEqual(readdirSync(NOTAS), ['menos.json']);
});

test('PowerShell: ni una llamada a GitHub', () => {
  ponerEstado({ prs: { 50: pr(39) }, issues: { 39: cerrada(39) } });
  assert.match(correr(`${F}; gh issue close 39`, { ps: true }), /Quita a mano/);
  assert.deepEqual(llamadas(), []);
  assert.deepEqual(notas(), []);
});

test('--cerradas --quitar dos veces seguidas y sin tocar la asignación ni la columna', () => {
  ponerEstado({ issues: { 39: cerrada(39), 24: cerrada(24) } });
  assert.equal(limpiarCerradas(['--quitar', '--todos'], ENV, ghFalso).codigo, 0);
  assert.equal(limpiarCerradas(['--quitar', '--todos'], ENV, ghFalso).codigo, 0);
  assert.deepEqual(estado().issues[39], cerrada(39, { etiquetas: ['bug'] }));
});

test('el número de la rama no es de una issue: no se nombra ni se espera', () => {
  ponerEstado({ prs: { 50: { ...pr(39), headRefName: 'fix/404-x' } }, issues: { 39: cerrada(39) } });
  const gh = (c) => {
    const r = ghFalso(c), x = JSON.parse(r.stdout);
    for (const e of x.errors ?? []) if (e.type === 'NOT_FOUND') e.path = ['repository', 'i404'];
    return { ...r, stdout: JSON.stringify(x) };
  };
  const e = { tool_name: 'Bash', tool_use_id: 'toolu_1', cwd: RAIZ, tool_input: { command: F } };
  procesar({ ...e, hook_event_name: 'PreToolUse' }, ENV, gh);
  const r = leer(procesar({ ...e, hook_event_name: 'PostToolUse', tool_response: { stdout: '', stderr: '' } }, ENV, gh, () => {}));
  assert.equal(r.additionalContext, 'Tablero: Etiqueta «en proceso» quitada de #39.');
  assert.deepEqual(esperadas(), []);
});
