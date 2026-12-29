// Re-verificación (ronda 1): C4 y C7 de punta a punta.
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { procesar } from '../tablero.mjs';
import { ENV, MODULO, RAIZ, estado, etiquetasQuitadas, ghFalso, issue, leer, ponerConfig, ponerEstado, repoNuevo } from '../pruebas/entorno-tablero.mjs';

const F = 'gh pr merge 50 -R Equipo/app --merge';
const cerrada = (n, extra = {}) => issue(n, { state: 'CLOSED', etiquetas: ['bug', 'en proceso'], ...extra });
const salio = (n, repo = 'Equipo/app') => `✓ Closed issue ${repo}#${n} (Un título)`;

function correr(comando, salida = '', { gh = ghFalso, falla = false, cwd = RAIZ } = {}) {
  const e = { tool_name: 'Bash', tool_use_id: 'toolu_1', cwd, tool_input: { command: comando } };
  procesar({ ...e, hook_event_name: 'PreToolUse' }, ENV, gh);
  const despues = falla ? { hook_event_name: 'PostToolUseFailure', error: `Exit code 1\n${salida}` } : { hook_event_name: 'PostToolUse', tool_response: { stdout: '', stderr: salida } };
  return leer(procesar({ ...e, ...despues }, ENV, gh, () => {}))?.additionalContext ?? null;
}

test('C4: una sola y tres en un bucle, en dos repositorios, con LF y con CRLF', () => {
  ponerConfig({ tableros: [{ url: 'https://github.com/users/Equipo/projects/1', repos: ['Equipo/app', 'mi-equipo/claude-skills.x'] }] });
  const otro = 'mi-equipo/claude-skills.x';
  const preparar = () => ponerEstado({ issues: { 39: cerrada(39), 24: cerrada(24), 25: cerrada(25) }, otros: { [otro]: { 7: { ...cerrada(7), id: 'W_7' }, 8: { ...cerrada(8), id: 'W_8' }, 9: { ...cerrada(9), id: 'W_9' } } } });
  for (const fin of ['\n', '\r\n']) {
    preparar();
    assert.equal(correr('gh issue close 39', salio(39) + fin, { cwd: repoNuevo() }), 'Tablero: Etiqueta «en proceso» quitada de #39.');
    preparar();
    assert.match(correr(`for n in 7 8 9; do gh issue close $n -R ${otro}; done`, [7, 8, 9].map((n) => salio(n, otro) + fin).join('')), /quitada de #7, #8, #9\./);
    preparar();
    const mezcla = [salio(39), `! Issue ${otro}#7 (t) is already closed`, salio(24), salio(1, 'ajeno/repo')].join(fin) + fin;
    const antes = etiquetasQuitadas().length;
    assert.match(correr('for u in $(cat urls); do gh issue close "$u"; done', mezcla), /quitada de Equipo\/app#39, Equipo\/app#24, mi-equipo\/claude-skills\.x#7\./);
    assert.equal(etiquetasQuitadas().length - antes, 3);
    assert.deepEqual(estado().issues[25].etiquetas, ['bug', 'en proceso']);
  }
});

test('C4: nombrada en un título o a mitad de línea, y sin ninguna línea', () => {
  ponerEstado({ issues: { 39: cerrada(39), 24: cerrada(24) } });
  const salida = `! Issue Equipo/app#24 (x is already closed) is already open\n  ${salio(24)}\nver: ${salio(24)}\n`;
  assert.match(correr('gh issue close 39 -R Equipo/app', salida), /el comando no mostró cuál es/);
  assert.equal(etiquetasQuitadas().length, 0);
});

test('C7: cada fallo de GitHub, sin excepción y con lo que quedó', () => {
  const preparar = () => ponerEstado({ prs: { 50: { state: 'MERGED', cierra: [['Equipo/app', 39], ['Equipo/app', 24]] } }, issues: { 39: cerrada(39), 24: cerrada(24) } });
  const responde = (data, errors) => () => ({ status: 1, stdout: JSON.stringify({ data, errors }), stderr: '' });
  const falla = (stderr) => () => ({ status: 1, stdout: '', stderr });
  const soloMutacion = (stderr) => (c) => (JSON.parse(c).query.startsWith('mutation') ? { status: 1, stdout: '', stderr } : ghFalso(c));
  const PR = 'etiqueta de las issues del PR Equipo\\/app#50: ';
  for (const [gh, si] of [
    [falla('error connecting to api.github.com'), new RegExp(`${PR}error connecting to api\\.github\\.com`)],
    [falla('HTTP 502: Bad Gateway'), new RegExp(`${PR}HTTP 502`)],
    [soloMutacion('HTTP 502'), /etiqueta de #39: HTTP 502; etiqueta de #24: HTTP 502/],
    [responde({ repository: null }, [{ type: 'NOT_FOUND', message: 'Could not resolve to a Repository', path: ['repository'] }]), new RegExp(`${PR}Could not resolve to a Repository`)],
    [responde({ repository: { pullRequest: null } }, [{ type: 'NOT_FOUND', message: 'Could not resolve to a PullRequest', path: ['repository', 'pullRequest'] }]), new RegExp(`${PR}Could not resolve to a PullRequest`)],
    [responde({ repository: null }, []), new RegExp(`${PR}GitHub no devolvió el PR`)],
  ]) {
    for (const conFallo of [false, true]) {
      preparar();
      const t = correr(F, '', { gh, falla: conFallo });
      assert.match(t, si);
      assert.doesNotMatch(t, /quitada de/);
      assert.deepEqual(estado().issues[39].etiquetas, ['bug', 'en proceso']);
    }
  }
  preparar();
  ponerEstado({ prs: { 50: { state: 'MERGED', cierra: [['Equipo/app', 39], ['Equipo/app', 24]] } }, issues: { 39: cerrada(39), 24: cerrada(24, { fallaQuitar: 'sin permiso' }) } });
  assert.match(correr(F), /quitada de #39\.\nQuedó sin hacer: etiqueta de #24: sin permiso\./);
  // La segunda lectura falla: lo ya quitado se dice y la otra queda nombrada.
  preparar();
  ponerEstado({ prs: { 50: { state: 'MERGED', cierra: [['Equipo/app', 39], ['Equipo/app', 24]] } }, issues: { 39: cerrada(39, { state: 'OPEN' }), 24: cerrada(24) } });
  let lecturas = 0;
  const segunda = (c) => (c.includes('i39:issue') && ++lecturas === 2 ? { status: 1, stdout: '', stderr: 'HTTP 502' } : ghFalso(c));
  assert.match(correr(F, '', { gh: segunda }), /quitada de #24\.\nQuedó sin hacer: etiqueta de #39: HTTP 502\./);
  for (const c of ['gh pr merge "$n" -R Equipo/app --merge', 'gh pr merge 50 -R "$r" --merge']) assert.match(correr(c), /Quedó sin hacer: etiqueta de las issues del PR fusionado: no se pudo leer/);
});

test('C7: como proceso sale con 0 aunque GitHub falle', () => {
  const malo = join(RAIZ, 'gh-malo.mjs');
  writeFileSync(malo, "process.stderr.write('HTTP 502'); process.exit(1);");
  const env = { ...ENV, GANCHO_GH: malo };
  for (const [comando, salida, si] of [[F, '', /PR Equipo\/app#50: HTTP 502/], ['gh issue close 39 -R Equipo/app', salio(39), /etiqueta de #39: HTTP 502/]]) {
    const lanzar = (entrada) => spawnSync(process.execPath, [MODULO], { input: JSON.stringify(entrada), encoding: 'utf8', env, windowsHide: true });
    const e = { tool_name: 'Bash', tool_use_id: 'toolu_1', cwd: RAIZ, tool_input: { command: comando } };
    assert.equal(lanzar({ ...e, hook_event_name: 'PreToolUse' }).status, 0);
    const r = lanzar({ ...e, hook_event_name: 'PostToolUse', tool_response: { stdout: '', stderr: salida } });
    assert.equal(r.status, 0);
    assert.match(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, si);
  }
});
