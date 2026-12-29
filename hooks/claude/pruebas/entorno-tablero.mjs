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

// Nada de la configuración ni del entorno de quien corre las pruebas: un GIT_DIR
// heredado llevaría los commits a su repositorio.
for (const nombre of Object.keys(process.env)) if (/^(?:GIT_|CDPATH$|BASH_ENV$)/i.test(nombre)) delete process.env[nombre];
writeFileSync(join(RAIZ, 'gitconfig'), '');
Object.assign(process.env, { GIT_CONFIG_GLOBAL: join(RAIZ, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' });

// GitHub de mentira: aplica sobre `e` las consultas del gancho.
const CAMPOS = { Revisa: ['Miguel', 'Juan'], 'Estado revisión': ['En curso', 'Falta otro revisor', 'Correcciones', 'Aprobado'] };
let e, hechas = [], esperas = [], alEsperar = null;
// Cada etiqueta tiene su identificador. Las issues de `e.issues` son de Equipo/app; las de
// otro repositorio van en `e.otros`, por su nombre en minúsculas y con un `id` propio.
const idEtiqueta = (name) => (/^en proceso$/i.test(name) ? 'L_1' : 'L_' + name);
// Como el de verdad, el identificador solo llega si la consulta lo pide.
const etiquetaLeida = (query) => (name) => ({ ...(query.includes('labels(first:100){nodes{id name}}') && { id: idEtiqueta(name) }), name });
const issuesDe = (v) => e.otros?.[`${v.dueno}/${v.nombre}`.toLowerCase()] ?? e.issues;
// Cada etiqueta quitada, con el estado de su issue en la última lectura.
let quitadas = [], leidas = {};
export function ghFalso(cuerpo) {
  const { query, variables: v } = JSON.parse(cuerpo);
  hechas.push(query);
  const stderr = e.stderr ?? (/^mutation/.test(query) ? e.stderrMutacion : undefined);
  if (stderr !== undefined) return { status: 1, stdout: '', stderr };
  if (e.sinPermiso && /ProjectV2/.test(query)) return { status: 1, stdout: '{"errors":[{"message":"Your token has not been granted the required scopes to execute this query."}]}', stderr: '' };
  const data = {}, errors = [];
  // Las tarjetas de PR viven en el propio PR, con `id` PR_<n>.
  const porId = (id) => [e.issues, ...Object.values(e.otros ?? {})].flatMap((r) => Object.values(r)).find((i) => i.id === id) ?? e.prs[id.replace('PR_', '')];
  const nodos = (l) => ({ nodes: l });
  const mal = (clave, message) => { data[clave] = null; errors.push({ message, path: [clave] }); };
  const campos = e.campos ?? CAMPOS;
  const repoDe = (pr) => (pr.repo ?? 'Equipo/app').toLowerCase();
  // Como el de verdad: un campo que no existe da null más un error.
  const sinCampo = (nombre, path) => errors.push({ message: `Could not resolve to a field with the name ${nombre}`, path });
  const valor = (pr, campo, path) => {
    if (!campos[campo]) { sinCampo(campo, path); return null; }
    return pr.valores?.[campo] ?? null;
  };
  const valores = (pr, ...path) => ({ revisa: valor(pr, v.revisa, [...path, 'revisa']), estado: valor(pr, v.estado, [...path, 'estado']) });
  const esRevision = query.includes('revisa:fieldValueByName');
  if (/^query/.test(query) && esRevision) {
    data.viewer = { id: 'U_yo', login: e.yo ?? 'yo' };
    for (const [, alias, dueno, nombre, pedidos] of query.matchAll(/(r\d+):repository\(owner:"([^"]+)",name:"([^"]+)"\)\{((?:[^{}]|\{[^{}]*\})*)\}/g)) {
      data[alias] = {};
      for (const [, p, n] of pedidos.matchAll(/(p\d+):pullRequest\(number:(\d+)\)/g)) {
        const pr = e.prs[n];
        if (pr && repoDe(pr) === `${dueno}/${nombre}`.toLowerCase()) data[alias][p] = { id: 'PR_' + n, state: pr.state ?? 'OPEN' };
        else { data[alias][p] = null; errors.push({ type: 'NOT_FOUND', message: 'Could not resolve to a PullRequest', path: [alias, p] }); }
      }
    }
    const campo = (nombre, clave) => {
      if (!campos[nombre]) { sinCampo(nombre, ['tablero', 'projectV2', clave]); return null; }
      // Un campo que no es de selección única sale vacío.
      if (!Array.isArray(campos[nombre])) return {};
      return { id: 'F_' + nombre, options: campos[nombre].map((name) => ({ id: 'O_' + name, name })) };
    };
    // Como el de verdad, la lista trae solo los que pide la consulta.
    const pedidos = Number(/campos:fields\(first:(\d+)\)/.exec(query)?.[1] ?? 0);
    const proyecto = { id: 'P_' + v.numero, campos: nodos(Object.keys(campos).slice(0, pedidos).map((name) => ({ name }))), revisa: campo(v.revisa, 'revisa'), estado: campo(v.estado, 'estado') };
    for (const [, alias, repo] of query.matchAll(/(t\d+):items\(first:100,query:"repo:([^ "]+) is:pr is:open"\)/g)) {
      const otras = Array.from({ length: e.relleno ?? 0 }, (_, i) => ({ id: 'IT_otra' + i, content: null, revisa: null, estado: null }));
      const suyas = Object.entries(e.prs).filter(([, pr]) => pr.enTablero && repoDe(pr) === repo.toLowerCase() && (pr.state ?? 'OPEN') === 'OPEN')
        .map(([n, pr], i) => ({ id: 'IT_PR_' + n, content: { id: 'PR_' + n }, ...valores(pr, 'tablero', 'projectV2', alias, 'nodes', otras.length + i) }));
      proyecto[alias] = nodos([...otras, ...suyas].slice(0, 100));
    }
    data.tablero = { projectV2: e.sinTablero ? null : proyecto };
  } else if (query.includes(':node(id:')) {
    for (const [, alias, id, nombre] of query.matchAll(/(t\d+):node\(id:"IT_(\w+)"\)\{\.\.\. on ProjectV2Item\{fieldValueByName\(name:"([^"]+)"/g)) {
      const pr = porId(id);
      assert.equal(nombre, 'Status');
      if (e.fallaRelectura) mal(alias, 'no se pudo leer la tarjeta');
      else data[alias] = { fieldValueByName: pr.columna ? { name: pr.columna } : null };
    }
  } else if (query.includes('pullRequest(')) {
    const pr = e.prs[v.n];
    data.repository = { pullRequest: pr ? { id: 'PR_' + v.n, isDraft: false, state: 'OPEN', body: '', headRefName: 'fix/x', ...pr, closingIssuesReferences: nodos((pr.cierra ?? []).map(([repo, number]) => ({ number, repository: { nameWithOwner: repo } }))) } : null };
    if (pr?.fallaEnlaces) { data.repository.pullRequest.closingIssuesReferences = null; errors.push({ message: 'no se pudieron leer las issues', path: ['repository', 'pullRequest', 'closingIssuesReferences'] }); }
  } else if (query.includes('issues(first:100,states:CLOSED,labels:[$etiqueta])')) {
    const repo = `${v.dueno}/${v.nombre}`.toLowerCase();
    if (e.ilegibles?.includes(repo)) mal('repository', 'sin acceso al repositorio');
    else {
      // Con `listaTodo` devuelve también las que no se pidieron.
      const todas = Object.entries(issuesDe(v)).filter(([, i]) => e.listaTodo || (i.state === 'CLOSED' && i.etiquetas.some((l) => l.toLowerCase() === v.etiqueta.toLowerCase())));
      for (const [, i] of todas) leidas[i.id] = i.state;
      data.repository = { issues: { pageInfo: { hasNextPage: todas.length > 100 }, nodes: todas.slice(0, 100).map(([n, i]) => ({ id: i.id, number: Number(n), state: i.state, labels: nodos(i.etiquetas.map(etiquetaLeida(query))) })) } };
      if (e.listaAMedias) errors.push({ message: 'faltan issues', path: ['repository', 'issues', 'nodes', 0] });
    }
  } else if (/^query/.test(query)) {
    data.viewer = { id: 'U_yo', login: 'yo' };
    data.repository = e.sinRepo ? null : { id: 'R_1', label: e.sinEtiqueta ? null : { id: 'L_1' } };
    for (const m of query.matchAll(/i(\d+):issue/g)) {
      const i = issuesDe(v)[m[1]];
      if (!data.repository) break;
      if (i?.fallaLeer) { data.repository['i' + m[1]] = null; errors.push({ message: i.fallaLeer, path: ['repository', 'i' + m[1]] }); continue; }
      if (!i) { data.repository['i' + m[1]] = null; errors.push({ type: 'NOT_FOUND', message: 'Could not resolve to an Issue' }); continue; }
      data.repository['i' + m[1]] = { id: i.id, number: Number(m[1]), state: i.state, assignees: nodos(i.asignados.map((login) => ({ login }))),
        labels: nodos(i.etiquetas.map(etiquetaLeida(query))), timelineItems: nodos((i.eventos ?? []).map(([login, name]) => ({ actor: login && { login }, label: { name } }))) };
      leidas[i.id] = i.state;
    }
    if (v.duenoTablero) data.tablero = { projectV2: e.sinTablero ? null : { id: 'P_1', field: { id: 'F_1', options: e.columnas.map((name) => ({ id: 'O_' + name, name })) } } };
  }
  if (/^mutation/.test(query)) {
    for (const m of query.matchAll(/(\w+):addLabelsToLabelable\(input:\{labelableId:"(\w+)"/g)) {
      if (e.fallaEtiqueta) { mal(m[1], 'sin permiso para etiquetar'); continue; }
      porId(m[2]).etiquetas.push('en proceso'); data[m[1]] = { clientMutationId: null };
    }
    for (const [, alias, id, etiqueta] of query.matchAll(/(\w+):removeLabelsFromLabelable\(input:\{labelableId:"(\w+)",labelIds:\["([^"]+)"\]\}\)/g)) {
      const i = porId(id);
      quitadas.push({ id, etiqueta, leida: leidas[id] });
      if (i.fallaQuitar) { mal(alias, i.fallaQuitar); continue; }
      i.etiquetas = i.etiquetas.filter((name) => idEtiqueta(name) !== etiqueta);
      data[alias] = { clientMutationId: null };
    }
    for (const m of query.matchAll(/(\w+):addAssigneesToAssignable\(input:\{assignableId:"(\w+)"/g)) {
      const i = porId(m[2]);
      if (!e.noAsignable) i.asignados.push('yo');
      data[m[1]] = { assignable: { assignees: nodos(i.asignados.map((login) => ({ login }))) } };
    }
    for (const m of query.matchAll(/(\w+):addProjectV2ItemById\(input:\{projectId:\$p,contentId:"(\w+)"/g)) {
      const i = porId(m[2]);
      if (e.fallaAlta) { mal(m[1], 'sin permiso para agregar'); continue; }
      if (!i.enTablero) { i.enTablero = true; i.altas = (i.altas ?? 0) + 1; i.columna ??= null; }
      data[m[1]] = { item: { id: 'IT_' + m[2], ...(esRevision ? valores(i, m[1], 'item') : { fieldValueByName: i.columna ? { name: i.columna } : null }) } };
    }
    for (const m of query.matchAll(/(w\d+):updateProjectV2ItemFieldValue\(input:\{projectId:\$p,fieldId:"F_([^"]+)",itemId:"IT_(\w+)",value:\{singleSelectOptionId:"O_([^"]+)"/g)) {
      const [, alias, campo, id, name] = m;
      if (e.fallaCampo === campo) { mal(alias, `sin permiso para escribir ${campo}`); continue; }
      (porId(id).valores ??= {})[campo] = { name, updatedAt: new Date().toISOString() };
      data[alias] = { projectV2Item: { id: 'x' } };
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
export const ponerConfig = (datos) => writeFileSync(CONFIG, JSON.stringify(datos ?? { tableros: [{ url: 'https://github.com/users/Equipo/projects/1', repos: ['equipo/App'], personas: { yo: 'Miguel' } }] }));
export const ponerEstado = (extra = {}) => { e = structuredClone({ issues: { 39: issue(39), 24: issue(24), 25: issue(25) }, prs: {}, columnas: ['Planteado', 'En proceso', 'En revisión', 'Hecho'], ...extra }); };
export const estado = () => structuredClone(e);
// Cambia el estado sin empezar de cero, p. ej. quién tiene la sesión de gh.
export const tocar = (cambiar) => cambiar(e);
export const llamadas = () => [...hechas];
export const etiquetasQuitadas = () => [...quitadas];
export const notas = () => (existsSync(NOTAS) ? readdirSync(NOTAS) : []);
beforeEach(() => { ponerConfig(); ponerEstado(); hechas = []; esperas = []; alEsperar = null; quitadas = []; leidas = {}; rmSync(NOTAS, { recursive: true, force: true }); });

// La espera del gancho no espera: se anota y puede cambiar el estado, como lo
// haría una automatización del tablero mientras tanto.
export const esperadas = () => [...esperas];
export const mientrasEspera = (cambiar) => { alEsperar = cambiar; };
const esperar = (ms) => { esperas.push(ms); alEsperar?.(e); };

export const leer = (salida) => (salida ? JSON.parse(salida).hookSpecificOutput : null);
export const antes = (comando, cwd, extra = {}, env = ENV) => leer(procesar({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_use_id: 'toolu_1', cwd, tool_input: { command: comando }, ...extra }, env, ghFalso));
export const despues = (comando, cwd, stdout = '', extra = {}, env = ENV) => leer(procesar({ hook_event_name: 'PostToolUse', tool_name: 'Bash', tool_use_id: 'toolu_1', cwd, tool_input: { command: comando }, tool_response: { stdout, stderr: '' }, ...extra }, env, ghFalso, esperar));
// Antes, el comando de git de verdad, y después.
export function correr(comando, cwd, ...args) {
  const previo = antes(comando, cwd);
  if (previo?.permissionDecision) return { previo, posterior: null };
  git(cwd, ...args);
  return { previo, posterior: despues(comando, cwd)?.additionalContext ?? null };
}
export const tomar = (rama, cwd = repoNuevo()) => correr(`git switch -c ${rama}`, cwd, 'switch', '-c', rama);
