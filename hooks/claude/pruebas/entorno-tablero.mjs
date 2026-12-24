// Lo que comparten las pruebas del gancho del tablero. Un gh de mentira guarda en
// memoria el estado de GitHub y repos temporales hacen de checkout: ninguna
// prueba llama a GitHub.

import { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { procesar } from '../tablero.mjs';

export const MODULO = join(dirname(fileURLToPath(import.meta.url)), '..', 'tablero.mjs');
export const RAIZ = mkdtempSync(join(tmpdir(), 'tablero-'));
after(() => rmSync(RAIZ, { recursive: true, force: true }));

// GitHub de mentira: aplica sobre `e` las consultas del gancho.
let e, hechas = [];
export function ghFalso(cuerpo) {
  const { query, variables: v } = JSON.parse(cuerpo);
  hechas.push(query);
  const stderr = e.stderr ?? (/^mutation/.test(query) ? e.stderrMutacion : undefined);
  if (stderr !== undefined) return { status: 1, stdout: '', stderr };
  if (e.sinPermiso && /ProjectV2/.test(query)) return { status: 1, stdout: '{"errors":[{"message":"Your token has not been granted the required scopes to execute this query."}]}', stderr: '' };
  const data = {}, errors = [];
  const porId = (id) => Object.values(e.issues).find((i) => i.id === id);
  const nodos = (l) => ({ nodes: l });
  const mal = (clave, message) => { data[clave] = null; errors.push({ message, path: [clave] }); };
  if (query.includes('pullRequest(')) {
    const pr = e.prs[v.n];
    data.repository = { pullRequest: pr ? { state: 'OPEN', body: '', headRefName: 'fix/x', ...pr, closingIssuesReferences: nodos((pr.cierra ?? []).map(([repo, number]) => ({ number, repository: { nameWithOwner: repo } }))) } : null };
  } else if (/^query/.test(query)) {
    data.viewer = { id: 'U_yo', login: 'yo' };
    data.repository = e.sinRepo ? null : { id: 'R_1', label: e.sinEtiqueta ? null : { id: 'L_1' } };
    for (const m of query.matchAll(/i(\d+):issue/g)) {
      const i = e.issues[m[1]];
      if (!data.repository) break;
      if (!i) { data.repository['i' + m[1]] = null; errors.push({ type: 'NOT_FOUND', message: 'Could not resolve to an Issue' }); continue; }
      data.repository['i' + m[1]] = { id: i.id, number: Number(m[1]), state: i.state, assignees: nodos(i.asignados.map((login) => ({ login }))),
        labels: nodos(i.etiquetas.map((name) => ({ name }))), timelineItems: nodos((i.eventos ?? []).map(([login, name]) => ({ actor: login && { login }, label: { name } }))) };
    }
    if (v.duenoTablero) data.tablero = { projectV2: e.sinTablero ? null : { id: 'P_1', field: { id: 'F_1', options: e.columnas.map((name) => ({ id: 'O_' + name, name })) } } };
  }
  if (/^mutation/.test(query)) {
    for (const m of query.matchAll(/(\w+):addLabelsToLabelable\(input:\{labelableId:"(\w+)"/g)) {
      if (e.fallaEtiqueta) { mal(m[1], 'sin permiso para etiquetar'); continue; }
      porId(m[2]).etiquetas.push('en proceso'); data[m[1]] = { clientMutationId: null };
    }
    for (const m of query.matchAll(/(\w+):addAssigneesToAssignable\(input:\{assignableId:"(\w+)"/g)) {
      const i = porId(m[2]);
      if (!e.noAsignable) i.asignados.push('yo');
      data[m[1]] = { assignable: { assignees: nodos(i.asignados.map((login) => ({ login }))) } };
    }
    for (const m of query.matchAll(/(\w+):addProjectV2ItemById\(input:\{projectId:\$p,contentId:"(\w+)"/g)) {
      const i = porId(m[2]);
      if (!i.enTablero) { i.enTablero = true; i.altas = (i.altas ?? 0) + 1; i.columna ??= null; }
      data[m[1]] = { item: { id: 'IT_' + m[2], fieldValueByName: i.columna ? { name: i.columna } : null } };
    }
    for (const m of query.matchAll(/(\w+):updateProjectV2ItemFieldValue\(input:\{projectId:\$p,fieldId:\$f,itemId:"IT_(\w+)",value:\{singleSelectOptionId:"O_([^"]+)"/g)) {
      if (e.fallaMover) { mal(m[1], 'sin permiso para mover'); continue; }
      porId(m[2]).columna = m[3]; data[m[1]] = { projectV2Item: { id: 'x' } };
    }
    if (query.includes('createLabel')) { e.sinEtiqueta = false; data.createLabel = { label: { id: 'L_1' } }; }
  }
  return { status: errors.length ? 1 : 0, stdout: JSON.stringify({ data, ...(errors.length && { errors }) }), stderr: '' };
}

// Un gh aparte, para las pruebas que necesitan un proceso de verdad.
const GH = join(RAIZ, 'gh.mjs');
writeFileSync(GH, "if (process.env.FALSO_DORMIR) setTimeout(() => {}, 30000); else process.stdout.write(process.env.FALSO_RESPUESTA ?? '');");
export const CONFIG = join(RAIZ, 'tablero.json'), NOTAS = join(RAIZ, 'notas');
export const ENV = { ...process.env, GANCHO_GH: GH, TABLERO_CONFIG: CONFIG, TABLERO_NOTAS: NOTAS };
delete ENV.CICLO_TURNO;
delete ENV.ISSUES_AUTOMATICAS;

export const git = (carpeta, ...args) => {
  const r = spawnSync('git', ['-C', carpeta, ...args], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};
// Un solo repo de verdad; los demás son copias, que cuestan mucho menos.
const PLANTILLA = join(RAIZ, 'plantilla');
mkdirSync(PLANTILLA);
git(PLANTILLA, 'init', '-q', '-b', 'main');
// Sin los ganchos de git de quien corre las pruebas.
git(PLANTILLA, 'config', 'core.hooksPath', join(RAIZ, 'sin-ganchos'));
git(PLANTILLA, '-c', 'user.name=x', '-c', 'user.email=x@x', 'commit', '-q', '--allow-empty', '-m', 'a');
let cuenta = 0;
export function repoNuevo(origen = 'git@github.com:Equipo/app.git') {
  const carpeta = join(RAIZ, `repo ${++cuenta}`);
  cpSync(PLANTILLA, carpeta, { recursive: true });
  if (origen) appendFileSync(join(carpeta, '.git', 'config'), `[remote "origin"]\n\turl = ${origen}\n`);
  return carpeta;
}
export const issue = (n, extra = {}) => ({ id: `I_${n}`, state: 'OPEN', asignados: [], etiquetas: [], ...extra });
const ponerConfig = (datos) => writeFileSync(CONFIG, JSON.stringify(datos ?? { tableros: [{ url: 'https://github.com/users/Equipo/projects/1', repos: ['equipo/App'] }] }));
export const ponerEstado = (extra = {}) => { e = structuredClone({ issues: { 39: issue(39), 24: issue(24), 25: issue(25) }, prs: {}, columnas: ['Planteado', 'En proceso', 'En revisión', 'Hecho'], ...extra }); };
export const estado = () => structuredClone(e);
export const llamadas = () => [...hechas];
export const notas = () => (existsSync(NOTAS) ? readdirSync(NOTAS) : []);
beforeEach(() => { ponerConfig(); ponerEstado(); hechas = []; rmSync(NOTAS, { recursive: true, force: true }); });

export const leer = (salida) => (salida ? JSON.parse(salida).hookSpecificOutput : null);
export const antes = (comando, cwd, extra = {}, env = ENV) => leer(procesar({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'toolu_1', cwd, tool_input: { command: comando }, ...extra }, env, ghFalso));
export const despues = (comando, cwd, stdout = '', extra = {}, env = ENV) => leer(procesar({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'toolu_1', cwd, tool_input: { command: comando }, tool_response: { stdout, stderr: '' }, ...extra }, env, ghFalso));
// Antes, el comando de git de verdad, y después.
export function correr(comando, cwd, ...args) {
  const previo = antes(comando, cwd);
  if (previo?.permissionDecision) return { previo, posterior: null };
  git(cwd, ...args);
  return { previo, posterior: despues(comando, cwd)?.additionalContext ?? null };
}
export const tomar = (rama, cwd = repoNuevo()) => correr(`git switch -c ${rama}`, cwd, 'switch', '-c', rama);
