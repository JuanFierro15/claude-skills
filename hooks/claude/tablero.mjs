// Gancho de Claude Code: mantiene al día el tablero de GitHub cuando se toma una
// issue, se crea una, se abre un PR o se lanza su revisión, y quita la etiqueta de
// las issues que se cierran. Qué hace y cómo se activa: ../README.md.
//
// Corre dos veces por comando. Antes (PreToolUse) lee el comando, detiene la rama
// de una issue que tiene otra persona y la revisión de un PR que ya lleva otra,
// marca quién revisa y anota lo que encontró. Después (PostToolUse y
// PostToolUseFailure) busca esa nota y, si la hay, comprueba qué se creó de
// verdad y actualiza GitHub. Así el segundo paso no vuelve a leer el comando ni
// depende de la carpeta en la que quedó la sesión.
//
// `--revision` anota a mano cómo terminó una revisión, y `--cerradas` muestra las
// issues cerradas que siguen con la etiqueta, o se la quita.

import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { analizar, issuesDeRama } from './lib/ordenes.mjs';
import { leerPr, revisores } from './lib/revisores.mjs';

export const LIMITE_ANTES_MS = 4000;
export const LIMITE_REVISION_MS = 10000;
// El gancho tiene 40 s en settings.json: después del comando son 25 s para lo
// primero, 10 s de espera antes de la segunda lectura y 38 s en total, contados
// desde que empieza `procesar`.
export const LIMITE_DESPUES_MS = 25000;
export const ESPERA_TARJETA_MS = 10000;
export const LIMITE_TOTAL_MS = 38000;
// La segunda lectura y lo que repone: su propio límite, y lo menos que vale la pena.
const LIMITE_REPONER_MS = 10000;
const MINIMO_REPONER_MS = 2000;
// GitHub cierra las issues de un PR hasta 2 s después de fusionarlo.
const ESPERA_CIERRE_MS = 1500;
const ESPERAS_CIERRE = 3;
const LIMITE_CERRADAS_MS = 60000;
const LIMITE_LLAMADA_MS = 10000;
const NOTA_VIEJA_MS = 24 * 60 * 60 * 1000;
// Una fusión que el CI rechaza deja su nota sin recoger, y mientras haya una, cada
// comando arranca node. Una hora alcanza para esperar una aprobación.
const NOTA_DE_CIERRE_VIEJA_MS = 60 * 60 * 1000;
const COLUMNAS = { planteado: 'Planteado', enProceso: 'En proceso', enRevision: 'En revisión' };
const ESTADOS_REVISION = { enCurso: 'En curso', faltaOtro: 'Falta otro revisor', correcciones: 'Correcciones', aprobado: 'Aprobado' };
const REPO = /^[\w.-]+\/[\w.-]+$/;
const TABLERO = /^https:\/\/github\.com\/(?:users|orgs)\/([\w-]+)\/projects\/(\d+)(?:\/.*)?$/;

// Lo primero que se mira: casi todos los comandos salen aquí.
const deRamas = (comando) => (/\bgit\b/i.test(comando) && /\b(?:switch|checkout|branch|worktree)\b/.test(comando))
  || (/\bgh\b/i.test(comando) && /\b(?:issue|pr)\b/.test(comando) && /\b(?:create|new|merge|close)\b/.test(comando));
// Sin nada que no sea letra o guion, para no perder un nombre escrito con comillas,
// escapes o continuaciones de línea: si de verdad es un revisor lo decide
// `revisores`. `--print` y `--prompt` también llevan `-p`.
const deRevisores = (letras) => /agy|claude/i.test(letras) && letras.includes('-p');
const interesa = (comando) => deRamas(comando) || deRevisores(comando.replace(/[^a-z-]/gi, ''));

// ---------------------------------------------------------------- configuración

export const rutaConfig = (env = process.env) => env.TABLERO_CONFIG || join(homedir(), '.claude', 'tablero.json');

// null sin archivo; { error } si no se puede usar.
export function leerConfig(env = process.env) {
  const ruta = rutaConfig(env);
  if (!existsSync(ruta)) return null;
  try { return validarConfig(JSON.parse(readFileSync(ruta, 'utf8').replace(/^\uFEFF/, ''))); }
  catch (error) { return { error: `no se pudo leer tablero.json (${error.message})` }; }
}
const esTexto = (v) => typeof v === 'string' && v !== '';
const sonTextos = (o) => o !== null && typeof o === 'object' && !Array.isArray(o) && Object.values(o).every(esTexto);
export function validarConfig(datos) {
  if (!Array.isArray(datos?.tableros) || !datos.tableros.length) throw new Error('falta la lista «tableros»');
  const tableros = datos.tableros.map((t) => {
    const m = TABLERO.exec(t?.url ?? '');
    if (!m) throw new Error('«url» debe ser https://github.com/users/<dueño>/projects/<n>, o con orgs');
    if (!Array.isArray(t.repos) || !t.repos.every((r) => REPO.test(r))) throw new Error('«repos» debe ser una lista de <dueño>/<repo>');
    if (t.personas !== undefined && !sonTextos(t.personas)) throw new Error('«personas» debe ser { "<usuario de GitHub>": "<nombre en «Revisa»>" }');
    if (t.columnas !== undefined && !sonTextos(t.columnas)) throw new Error('«columnas» debe ser { "<paso>": "<columna del tablero>" }');
    for (const clave of ['campo', 'campoRevisa', 'campoEstadoRevision']) if (t[clave] !== undefined && !esTexto(t[clave])) throw new Error(`«${clave}» debe ser un texto no vacío`);
    if (t.estadosRevision !== undefined && !sonTextos(t.estadosRevision)) throw new Error('«estadosRevision» debe ser { "<estado>": "<opción de «Estado revisión»>" }');
    return {
      dueno: m[1], numero: Number(m[2]), repos: t.repos, campo: t.campo ?? 'Status', columnas: { ...COLUMNAS, ...t.columnas },
      campoRevisa: t.campoRevisa ?? 'Revisa', campoEstadoRevision: t.campoEstadoRevision ?? 'Estado revisión',
      estadosRevision: { ...ESTADOS_REVISION, ...t.estadosRevision }, personas: t.personas,
    };
  });
  if (datos.etiqueta !== undefined && !esTexto(datos.etiqueta)) throw new Error('«etiqueta» debe ser un texto no vacío');
  const { soloEtiqueta = [] } = datos;
  // Una lista dentro de la lista también pasaría por REPO, que la convierte en texto.
  if (!Array.isArray(soloEtiqueta) || !soloEtiqueta.every((r) => esTexto(r) && REPO.test(r))) throw new Error('«soloEtiqueta» debe ser una lista de <dueño>/<repo>');
  return { etiqueta: datos.etiqueta ?? 'en proceso', tableros, soloEtiqueta };
}
const igual = (a, b) => a.toLowerCase() === b.toLowerCase();
const tableroDe = (config, repo) => config.tableros.find((t) => t.repos.some((r) => igual(r, repo)));
// Los de «soloEtiqueta» no tienen tablero, pero sí se les cuida la etiqueta y la asignación.
const atendido = (config, repo) => Boolean(tableroDe(config, repo)) || config.soloEtiqueta.some((r) => igual(r, repo));
const duenoConocido = (config, repo) => config.tableros.some((t) => [t.dueno, ...t.repos.map((r) => r.split('/')[0])].some((d) => igual(d, repo.split('/')[0])));
// Sin «personas», un tablero tiene apagado todo lo de las revisiones.
const conRevisiones = (tablero) => Boolean(tablero?.personas);

function configurar([url, ...repos], env) {
  const ruta = rutaConfig(env);
  if (existsSync(ruta)) throw new Error(`ya existe ${ruta}: edítalo a mano`);
  if (!repos.length) throw new Error('uso: node tablero.mjs --configurar <url del tablero> <dueño>/<repo> [<dueño>/<repo> ...]');
  const datos = { etiqueta: 'en proceso', tableros: [{ url, repos, columnas: COLUMNAS }] };
  validarConfig(datos);
  writeFileSync(ruta, `${JSON.stringify(datos, null, 2)}\n`);
  return `Quedó en ${ruta}`;
}

// ------------------------------------------------------------------- git y gh

function gitEn(carpeta, ...args) {
  if (!carpeta || !existsSync(carpeta)) return null;
  const r = spawnSync('git', ['-C', carpeta, ...args], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
  return r.status === 0 ? r.stdout.trim() : null;
}
export function repoDeUrl(url) {
  const m = /^(?:https?:\/\/(?:[^@/]+@)?|ssh:\/\/git@|git@)(?:www\.|ssh\.)?github\.com[^:/]*(?::\d+)?[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(url ?? '');
  return m ? `${m[1]}/${m[2]}` : null;
}
const repoEn = (carpeta) => repoDeUrl(gitEn(carpeta, 'remote', 'get-url', 'origin'));
const ramaActual = (carpeta) => gitEn(carpeta, 'branch', '--show-current') || null;
const existeRama = (carpeta, rama) => gitEn(carpeta, 'rev-parse', '--verify', '--quiet', `refs/heads/${rama}`) !== null;

const enUnaLinea = (t) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);

function ejecutarGh(cuerpo, env, limite) {
  const ruta = env.GANCHO_GH || 'gh';
  const [programa, previos] = /\.(?:mjs|js)$/i.test(ruta) ? [process.execPath, [ruta]] : [ruta, []];
  return spawnSync(programa, [...previos, 'api', 'graphql', '--input', '-'], {
    input: cuerpo, encoding: 'utf8', windowsHide: true, env, timeout: limite, maxBuffer: 10 * 1024 * 1024,
  });
}
// Devuelve una función que consulta la API: { data, errores } o { fallo }. Una
// respuesta con errores puede traer también datos, y gh sale con 1: se leen los dos.
function crearConsulta({ env, gh }, limiteTotal) {
  const inicio = Date.now();
  return (query, variables = {}) => {
    const resta = limiteTotal - (Date.now() - inicio);
    if (resta <= 0) return { fallo: 'GitHub no respondió a tiempo' };
    const r = gh(JSON.stringify({ query, variables }), env, Math.min(LIMITE_LLAMADA_MS, resta));
    if (r.error?.code === 'ETIMEDOUT' || r.signal) return { fallo: 'GitHub no respondió a tiempo' };
    if (r.error) return { fallo: r.error.code === 'ENOENT' ? 'no se encontró gh' : enUnaLinea(r.error.message) };
    let cuerpo = null;
    try { cuerpo = JSON.parse(r.stdout); } catch { /* sin respuesta de la API */ }
    if (cuerpo?.data) return { data: cuerpo.data, errores: cuerpo.errors ?? [] };
    if (/gh auth login|HTTP 401|Bad credentials/i.test(r.stderr)) return { fallo: 'gh no tiene la sesión iniciada' };
    return { fallo: enUnaLinea(cuerpo?.errors?.[0]?.message ?? r.stderr) || 'gh no devolvió nada' };
  };
}

// --------------------------------------------------------------------- issues

const lista = (numeros) => numeros.map((n) => `#${n}`).join(', ');

// El tablero de una respuesta. Si no llegó su campo de columnas, `fallo` dice por qué.
function proyectoDe({ data, errores }) {
  const proyecto = data?.tablero?.projectV2 ?? null;
  const error = proyecto && !proyecto.field && errores.find((e) => tocaA(e, 'tablero'));
  return error ? { ...proyecto, fallo: enUnaLinea(error.message) || 'GitHub no devolvió sus columnas' } : proyecto;
}

function consultarIssues(consultar, repo, numeros, etiqueta, tablero = null) {
  const [dueno, nombre] = repo.split('/');
  const pedidas = numeros.map((n) => `i${n}:issue(number:${n}){id number state assignees(first:20){nodes{login}} labels(first:100){nodes{id name}} timelineItems(last:50,itemTypes:LABELED_EVENT){nodes{... on LabeledEvent{actor{login} label{name}}}}}`);
  const proyecto = tablero ? ' tablero:repositoryOwner(login:$duenoTablero){... on ProjectV2Owner{projectV2(number:$numero){id field(name:$campo){... on ProjectV2SingleSelectField{id options{id name}}}}}}' : '';
  const r = consultar(
    `query($dueno:String!,$nombre:String!,$etiqueta:String!${tablero ? ',$duenoTablero:String!,$numero:Int!,$campo:String!' : ''}){viewer{id login} repository(owner:$dueno,name:$nombre){id label(name:$etiqueta){id} ${pedidas.join(' ')}}${proyecto}}`,
    { dueno, nombre, etiqueta, ...(tablero && { duenoTablero: tablero.dueno, numero: tablero.numero, campo: tablero.campo }) },
  );
  // Sin el permiso de los tableros, GitHub rechaza la consulta entera.
  if (r.fallo && tablero && /required scopes/i.test(r.fallo)) return consultarIssues(consultar, repo, numeros, etiqueta);
  if (r.fallo) return r;
  if (!r.data.viewer || !r.data.repository) return { fallo: enUnaLinea(r.errores[0]?.message) || 'respuesta inesperada de GitHub' };
  const issues = new Map(numeros.map((n) => [n, r.data.repository[`i${n}`] ?? null]));
  return { yo: r.data.viewer, repositorio: r.data.repository, issues, proyecto: proyectoDe(r), errores: r.errores };
}

function consultarPr(consultar, repo, n) {
  const [dueno, nombre] = repo.split('/');
  const r = consultar('query($dueno:String!,$nombre:String!,$n:Int!){repository(owner:$dueno,name:$nombre){pullRequest(number:$n){id state isDraft body headRefName closingIssuesReferences(first:20){nodes{number repository{nameWithOwner}}}}}}', { dueno, nombre, n });
  const pr = r.data?.repository?.pullRequest;
  return pr ? { pr, errores: r.errores } : { fallo: r.fallo ?? (enUnaLinea(r.errores[0]?.message) || 'GitHub no devolvió el PR') };
}

// Quién tiene la issue, si es otra persona: los asignados sin contar conmigo o,
// si nadie está asignado, quien le puso la etiqueta por última vez.
export function otraPersona(issue, yo, etiqueta) {
  const asignados = issue.assignees.nodes.map((a) => a.login);
  if (asignados.some((a) => igual(a, yo))) return null;
  if (asignados.length) return asignados.join(' y ');
  if (!issue.labels.nodes.some((l) => igual(l.name, etiqueta))) return null;
  const autor = issue.timelineItems.nodes.filter((e) => igual(e?.label?.name ?? '', etiqueta)).at(-1)?.actor?.login;
  return autor && !igual(autor, yo) ? autor : null;
}

const SIN_TABLERO = 'no se encontró el tablero o falta el permiso (gh auth refresh -s project)';
const deIssues = (...numeros) => `de ${lista(numeros)}`;

// Pone cada tarjeta en su columna, en una sola mutación.
function ponerColumnas(consultar, proyecto, cambios, rotulo) {
  const hechas = [], fallas = [];
  const r = consultar(
    `mutation($p:ID!,$f:ID!){${cambios.map((c) => `i${c.n}:updateProjectV2ItemFieldValue(input:{projectId:$p,fieldId:$f,itemId:${JSON.stringify(c.item)},value:{singleSelectOptionId:${JSON.stringify(c.opcion)}}}){projectV2Item{id}}`).join(' ')}}`,
    { p: proyecto.id, f: proyecto.field.id },
  );
  for (const c of cambios) {
    if (!r.fallo && r.data[`i${c.n}`]) hechas.push(c);
    else fallas.push(`tarjeta ${rotulo(c.n)} a «${c.columna}»: ${r.fallo ?? (enUnaLinea(r.errores[0]?.message) || 'GitHub no la movió')}`);
  }
  return { hechas, fallas };
}

// Agrega las issues o los PR al tablero (si ya están, GitHub devuelve la misma
// tarjeta) y los pasa a la columna que diga `elegir` según la actual; null los
// deja igual. `rotulo` los nombra en los mensajes.
function moverTarjetas(consultar, tablero, proyecto, issues, elegir, rotulo = deIssues) {
  let hechas = [];
  const quietas = [], fallas = [];
  const todas = rotulo(...issues.map((i) => i.number));
  if (!proyecto || proyecto.fallo) return { hechas, quietas, fallas: [`tarjeta ${todas}: ${proyecto?.fallo ?? SIN_TABLERO}`] };
  const alta = consultar(
    `mutation($p:ID!,$campo:String!){${issues.map((i) => `i${i.number}:addProjectV2ItemById(input:{projectId:$p,contentId:${JSON.stringify(i.id)}}){item{id fieldValueByName(name:$campo){... on ProjectV2ItemFieldSingleSelectValue{name}}}}`).join(' ')}}`,
    { p: proyecto.id, campo: tablero.campo },
  );
  if (alta.fallo) return { hechas, quietas, fallas: [`tarjeta ${todas}: ${alta.fallo}`] };
  const cambios = [];
  for (const { number: n } of issues) {
    const item = alta.data[`i${n}`]?.item;
    if (!item) { fallas.push(`tarjeta ${rotulo(n)}: ${enUnaLinea(alta.errores[0]?.message) || 'GitHub no la devolvió'}`); continue; }
    const actual = item.fieldValueByName?.name ?? null, columna = elegir(actual);
    if (columna === null || (actual !== null && igual(columna, actual))) { quietas.push({ n, columna: actual }); continue; }
    const opcion = proyecto.field?.options?.find((o) => igual(o.name, columna));
    if (opcion) cambios.push({ n, columna, item: item.id, opcion: opcion.id, previa: actual });
    else fallas.push(`tarjeta ${rotulo(n)}: el tablero no tiene la columna «${columna}» en «${tablero.campo}»`);
  }
  if (cambios.length) {
    const r = ponerColumnas(consultar, proyecto, cambios, rotulo);
    hechas = r.hechas;
    fallas.push(...r.fallas);
  }
  return { hechas, quietas, fallas };
}

// Sin `tablero` (un repositorio de solo etiqueta) no hay tarjeta que mover ni que nombrar.
function tomar(consultar, config, tablero, repo, numeros) {
  const { etiqueta } = config, lineas = [], fallas = [];
  const c = consultarIssues(consultar, repo, numeros, etiqueta, tablero);
  if (c.fallo) return { lineas, fallas: [`${tablero ? 'etiqueta, asignación y tarjeta' : 'etiqueta y asignación'} de ${lista(numeros)}: ${c.fallo}`] };
  const mias = [];
  for (const [n, issue] of c.issues) {
    if (!issue) { lineas.push(`#${n} no es una issue de ${repo}: no se tocó nada.`); continue; }
    if (issue.state !== 'OPEN') { lineas.push(`#${n} está cerrada: no se tocó nada.`); continue; }
    const otra = otraPersona(issue, c.yo.login, etiqueta);
    if (otra) lineas.push(`La issue #${n} la tiene ${otra} y la rama ya existe: no se tocó nada. ${QUE_HACER}`);
    else mias.push(issue);
  }
  if (!mias.length) return { lineas, fallas };

  const sinEtiqueta = mias.filter((i) => !i.labels.nodes.some((l) => igual(l.name, etiqueta)));
  const sinAsignar = mias.filter((i) => !i.assignees.nodes.some((a) => igual(a.login, c.yo.login)));
  let idEtiqueta = c.repositorio.label?.id;
  if (sinEtiqueta.length && !idEtiqueta) {
    const r = consultar('mutation($r:ID!,$n:String!){createLabel(input:{repositoryId:$r,name:$n,color:"FBCA04"}){label{id}}}', { r: c.repositorio.id, n: etiqueta });
    idEtiqueta = r.data?.createLabel?.label?.id;
    if (!idEtiqueta) fallas.push(`etiqueta «${etiqueta}» en ${lista(sinEtiqueta.map((i) => i.number))}: ${r.fallo ?? (enUnaLinea(r.errores[0]?.message) || 'no se pudo crear')}`);
  }
  const partes = [];
  if (idEtiqueta) for (const i of sinEtiqueta) partes.push(`e${i.number}:addLabelsToLabelable(input:{labelableId:${JSON.stringify(i.id)},labelIds:[${JSON.stringify(idEtiqueta)}]}){clientMutationId}`);
  for (const i of sinAsignar) partes.push(`a${i.number}:addAssigneesToAssignable(input:{assignableId:${JSON.stringify(i.id)},assigneeIds:[${JSON.stringify(c.yo.id)}]}){assignable{... on Issue{assignees(first:20){nodes{login}}}}}`);
  if (partes.length) {
    const r = consultar(`mutation{${partes.join(' ')}}`);
    const motivo = r.fallo ?? (enUnaLinea(r.errores[0]?.message) || 'GitHub no lo aplicó');
    const mal = (clave) => Boolean(r.fallo) || !r.data[clave];
    // Sin permiso para asignarse, GitHub no da error: devuelve la issue como estaba.
    const quedo = (n) => r.data[`a${n}`]?.assignable?.assignees?.nodes.some((a) => igual(a.login, c.yo.login));
    if (idEtiqueta) for (const { number: n } of sinEtiqueta) if (mal(`e${n}`)) fallas.push(`etiqueta de #${n}: ${motivo}`);
    for (const { number: n } of sinAsignar) if (mal(`a${n}`) || !quedo(n)) fallas.push(`asignación de #${n}: ${motivo}`);
  }

  let movidas = 0;
  if (tablero) {
    const { enProceso, enRevision } = tablero.columnas;
    // Una segunda rama de una issue que ya tiene su PR no la devuelve.
    const t = moverTarjetas(consultar, tablero, c.proyecto, mias, (actual) => (actual !== null && igual(actual, enRevision) ? null : enProceso));
    fallas.push(...t.fallas);
    for (const q of t.quietas) if (!igual(q.columna, enProceso)) lineas.push(`La tarjeta de #${q.n} sigue en «${q.columna}».`);
    movidas = t.hechas.length;
  }
  if (!fallas.length && (partes.length || movidas)) lineas.push(`Issue ${lista(mias.map((i) => i.number))} tomada: ${tablero ? 'etiqueta, asignación y tarjeta al día' : 'etiqueta y asignación al día (repositorio de solo etiqueta)'}.`);
  return { lineas, fallas };
}

// ------------------------------------------------------------------ revisiones

const CAMPO_UNICO = '... on ProjectV2SingleSelectField{id options{id name}}';
const VALOR = '... on ProjectV2ItemFieldSingleSelectValue{name updatedAt}';
const VALORES = `revisa:fieldValueByName(name:$revisa){${VALOR}} estado:fieldValueByName(name:$estado){${VALOR}}`;

const nombrePr = (pr) => `${pr.repo}#${pr.numero}`;
const opcionDe = (campo, nombre) => campo?.options?.find((o) => igual(o.name, nombre));

// Los PR de cada tablero, cada uno una vez: basta con que un `relevo` lo traiga.
function porTablero(prs, config) {
  const unicos = new Map();
  for (const pr of prs) {
    const clave = nombrePr(pr).toLowerCase();
    unicos.set(clave, { ...pr, relevo: pr.relevo || unicos.get(clave)?.relevo });
  }
  const grupos = new Map();
  for (const pr of unicos.values()) {
    const tablero = tableroDe(config, pr.repo);
    if (!grupos.has(tablero)) grupos.set(tablero, []);
    grupos.get(tablero).push(pr);
  }
  grupos.delete(undefined);
  return grupos;
}

// Los errores que son una lectura que falló. No lo son el PR que no existe ni el
// de un campo que de verdad no está en el tablero.
const lecturasFalladas = (errores, sinCampo) => errores.filter((e) => !sinCampo.includes(e.path?.at(-1)) && !(e.type === 'NOT_FOUND' && e.path?.[0]?.startsWith('r')));
const motivoDe = (error) => error && (enUnaLinea(error.message) || 'GitHub no dejó leerlo');
// Un error es de otro alias solo si su ruta empieza por él; sin ruta, toca a todos.
const tocaA = (error, alias) => (error.path?.[0] ?? alias) === alias;

// Si un error de la consulta toca al PR `p` del repositorio `r`. Los de un
// repositorio o su lista de tarjetas solo tocan a los suyos; el resto, a todos.
function leAfecta(ruta, r, p) {
  const [raiz, hijo, nieto] = ruta ?? [];
  if (raiz?.startsWith('r')) return raiz === `r${r}` && (hijo === undefined || hijo === `p${p}`);
  return !nieto?.startsWith('t') || nieto === `t${r}`;
}

// Una sola consulta por tablero: quién soy, los PR, los dos campos y las tarjetas
// de sus repositorios. No usa `projectItems` del PR: GitHub lo devuelve vacío
// cuando el repositorio y el tablero son de dueños distintos.
function consultarRevision(consultar, tablero, prs) {
  const repos = [...new Set(prs.map((pr) => pr.repo.toLowerCase()))];
  const repositorios = repos.map((repo, r) => {
    const [dueno, nombre] = repo.split('/');
    const pedidos = prs.map((pr, p) => (pr.repo.toLowerCase() === repo ? `p${p}:pullRequest(number:${pr.numero}){id state}` : ''));
    return `r${r}:repository(owner:${JSON.stringify(dueno)},name:${JSON.stringify(nombre)}){${pedidos.join(' ')}}`;
  });
  const tarjetas = repos.map((repo, r) => `t${r}:items(first:100,query:${JSON.stringify(`repo:${repo} is:pr is:open`)}){nodes{id content{... on PullRequest{id}} ${VALORES}}}`);
  const c = consultar(
    `query($duenoTablero:String!,$numero:Int!,$revisa:String!,$estado:String!){viewer{login} ${repositorios.join(' ')} tablero:repositoryOwner(login:$duenoTablero){... on ProjectV2Owner{projectV2(number:$numero){id campos:fields(first:100){nodes{... on ProjectV2FieldCommon{name}}} revisa:field(name:$revisa){${CAMPO_UNICO}} estado:field(name:$estado){${CAMPO_UNICO}} ${tarjetas.join(' ')}}}}}`,
    { duenoTablero: tablero.dueno, numero: tablero.numero, revisa: tablero.campoRevisa, estado: tablero.campoEstadoRevision },
  );
  // Sin el permiso de los tableros, GitHub rechaza la consulta entera.
  if (c.fallo) return { fallo: /required scopes/i.test(c.fallo) ? SIN_TABLERO : c.fallo };
  if (!c.data.viewer?.login) return { fallo: enUnaLinea(c.errores[0]?.message) || 'respuesta inesperada de GitHub' };

  const proyecto = c.data.tablero?.projectV2 ?? null;
  // Un campo que no existe llega en null con un error, como una lectura que
  // falló: se distinguen porque no está en la lista de campos.
  const hay = proyecto?.campos?.nodes;
  const sinCampo = Object.entries({ revisa: tablero.campoRevisa, estado: tablero.campoEstadoRevision })
    .filter(([alias, nombre]) => hay && !proyecto[alias] && !hay.some((f) => igual(f?.name ?? '', nombre))).map(([alias]) => alias);
  const fallos = lecturasFalladas(c.errores, sinCampo);
  const leidos = prs.map((pr, p) => {
    const r = repos.indexOf(pr.repo.toLowerCase()), datos = c.data[`r${r}`]?.[`p${p}`] ?? null;
    const lista = proyecto?.[`t${r}`]?.nodes;
    // Una tarjeta que no se pudo leer frena la lista entera, aunque parezca de otro PR.
    const fallo = motivoDe(fallos.find((e) => leAfecta(e.path, r, p)));
    return { ...pr, datos, fallo, tarjeta: (datos && lista?.find((n) => n?.content?.id === datos.id)) || null };
  });
  const { login } = c.data.viewer;
  const persona = Object.entries(tablero.personas ?? {}).find(([usuario]) => igual(usuario, login))?.[1] ?? null;
  const sinPersona = persona === null ? `«${login}» no está en «personas» de tablero.json` : null;
  // Por qué no se puede saber o escribir quién revisa, o null.
  let motivoRevisa = null;
  if (!proyecto?.revisa?.options) motivoRevisa = `el tablero no tiene el campo «${tablero.campoRevisa}»`;
  else if (!tablero.personas) motivoRevisa = 'tablero.json no tiene «personas»';
  else motivoRevisa = sinPersona;
  return { persona, sinPersona, motivoRevisa, proyecto, sinCampo, prs: leidos };
}

// Por qué no se puede anotar nada de un PR, o null.
function impedimento(pr, proyecto) {
  if (pr.fallo) return pr.fallo;
  if (!pr.datos) return 'no se encontró el PR';
  if (pr.datos.state !== 'OPEN') return `el PR está ${pr.datos.state === 'MERGED' ? 'fusionado' : 'cerrado'}`;
  return proyecto ? null : SIN_TABLERO;
}

// La escritura de un campo de una tarjeta, o por qué no se puede.
function planear(campo, nombre, valor, item) {
  if (!campo?.options) return { nombre, fallo: `el tablero no tiene el campo «${nombre}»` };
  const opcion = opcionDe(campo, valor);
  return opcion ? { nombre, campo: campo.id, opcion: opcion.id, item } : { nombre, fallo: `«${nombre}» no tiene la opción «${valor}»` };
}

// El motivo de lo que falló en `alias`: su propio error o, si no trae ruta, el primero.
const motivoEn = (r, alias) => r.fallo ?? enUnaLinea((r.errores.find((e) => e.path?.[0] === alias) ?? r.errores[0])?.message);

// Una mutación con un alias por escritura; a cada una le deja su `fallo` o null.
function escribir(consultar, proyecto, escrituras) {
  const pendientes = escrituras.filter((w) => !w.fallo);
  if (!pendientes.length) return;
  const r = consultar(
    `mutation($p:ID!){${pendientes.map((w, i) => `w${i}:updateProjectV2ItemFieldValue(input:{projectId:$p,fieldId:${JSON.stringify(w.campo)},itemId:${JSON.stringify(w.item)},value:{singleSelectOptionId:${JSON.stringify(w.opcion)}}}){projectV2Item{id}}`).join(' ')}}`,
    { p: proyecto.id },
  );
  pendientes.forEach((w, i) => {
    w.fallo = !r.fallo && r.data[`w${i}`] ? null : motivoEn(r, `w${i}`) || 'GitHub no lo anotó';
  });
}

// Por qué no se pueden escribir los dos campos en un tablero, o null: quién lanza,
// «Revisa» y «Estado revisión», en ese orden.
function porQueNoSeMarca(tablero, c) {
  return c.sinPersona
    ?? planear(c.proyecto.revisa, tablero.campoRevisa, c.persona).fallo
    ?? planear(c.proyecto.estado, tablero.campoEstadoRevision, tablero.estadosRevision.enCurso).fallo
    ?? null;
}

// « hace 2 h», o nada si la tarjeta no dice desde cuándo.
function haceCuanto(fecha) {
  const pasado = Date.now() - Date.parse(fecha);
  if (Number.isNaN(pasado)) return '';
  const minutos = Math.max(0, Math.floor(pasado / 60000));
  if (minutos < 60) return ` hace ${minutos} min`;
  return minutos < 48 * 60 ? ` hace ${Math.floor(minutos / 60)} h` : ` hace ${Math.floor(minutos / (24 * 60))} días`;
}

// Qué se hace con un PR según su tarjeta: { tomada } bloquea, { aviso } no
// escribe nada y sin ninguno de los dos se marca.
function juzgar(tablero, c, pr) {
  const dice = pr.tarjeta.revisa?.name ?? null, estado = pr.tarjeta.estado;
  if (!estado?.name || !igual(estado.name, tablero.estadosRevision.enCurso)) return {};
  const cual = nombrePr(pr), desde = `«${estado.name}»${haceCuanto(estado.updatedAt)}`;
  if (c.motivoRevisa) return { aviso: `no se pudo comprobar si la revisión de ${cual}, ${desde}, es tuya (${c.motivoRevisa}). «Revisa» dice ${dice ?? 'nada'}. No se anotó nada.` };
  if (dice !== null && igual(dice, c.persona)) return { aviso: `ya tienes la revisión de ${cual} ${desde}: no se anotó nada. Lanzarla otra vez solo es un problema si es el mismo revisor.` };
  if (pr.relevo) return { relevada: true };
  return { tomada: dice ? `${dice} tiene la revisión de ${cual} ${desde}` : `la revisión de ${cual} está ${desde} y no se sabe quién la hace` };
}

// Marca los PR como revisados por quien lanza. Todo bloqueo se decide antes de
// escribir; solo agregar al tablero la tarjeta que no salió puede ir antes. Donde
// no se pueden escribir los dos campos, no se agrega ni se escribe nada.
function marcarRevision(lanzados, config, medio) {
  const prs = lanzados.flatMap((l) => l.dato.prs.map((pr) => ({ ...pr, relevo: l.dato.relevo })));
  const consultar = crearConsulta(medio, LIMITE_REVISION_MS), avisos = [], tomadas = [], consultas = [];
  const decir = (texto) => avisos.push(`Tablero: ${texto}`);
  const sinAnotar = (grupo, motivo) => decir(`no se anotó la revisión de ${grupo.map(nombrePr).join(', ')}: ${motivo}. El comando sigue.`);
  const juzgarCon = (tablero, c, pr) => {
    pr.juicio = juzgar(tablero, c, pr);
    if (pr.juicio.tomada) tomadas.push({ pr, texto: pr.juicio.tomada });
  };
  const bloqueo = () => ({ bloqueo: `No se corrió el comando: ${tomadas.map((t) => t.texto).join('; ')}. Díselo a la persona con la que trabajas. Si ya lo acordaron, se toma con REVISA_PR=relevo:${tomadas.map((t) => nombrePr(t.pr)).join(',')}.`, avisos: [] });

  for (const [tablero, grupo] of porTablero(prs, config)) {
    if (!conRevisiones(tablero)) continue;
    const c = consultarRevision(consultar, tablero, grupo);
    if (c.fallo) { sinAnotar(grupo, c.fallo); continue; }
    const abiertos = c.prs.filter((pr) => {
      const motivo = impedimento(pr, c.proyecto);
      if (motivo) sinAnotar([pr], motivo);
      return !motivo;
    });
    for (const pr of abiertos) if (pr.tarjeta) juzgarCon(tablero, c, pr);
    consultas.push({ tablero, c, abiertos });
  }
  if (tomadas.length) return bloqueo();

  for (const consulta of consultas) {
    const { tablero, c, abiertos } = consulta;
    consulta.motivo = abiertos.length ? porQueNoSeMarca(tablero, c) : null;
    const nuevos = consulta.motivo ? [] : abiertos.filter((pr) => !pr.tarjeta);
    if (!nuevos.length) continue;
    const r = consultar(
      `mutation($p:ID!,$revisa:String!,$estado:String!){${nuevos.map((pr, i) => `p${i}:addProjectV2ItemById(input:{projectId:$p,contentId:${JSON.stringify(pr.datos.id)}}){item{id ${VALORES}}}`).join(' ')}}`,
      { p: c.proyecto.id, revisa: tablero.campoRevisa, estado: tablero.campoEstadoRevision },
    );
    const fallos = lecturasFalladas(r.errores ?? [], c.sinCampo);
    nuevos.forEach((pr, i) => {
      const tarjeta = r.data?.[`p${i}`]?.item;
      const fallo = tarjeta
        ? motivoDe(fallos.find((e) => tocaA(e, `p${i}`)))
        : motivoEn(r, `p${i}`) || 'GitHub no agregó su tarjeta';
      if (fallo) { sinAnotar([pr], fallo); return; }
      pr.tarjeta = tarjeta;
      juzgarCon(tablero, c, pr);
    });
  }
  if (tomadas.length) return bloqueo();

  for (const { tablero, c, abiertos, motivo } of consultas) {
    for (const pr of abiertos) if (pr.juicio?.aviso) decir(pr.juicio.aviso);
    if (motivo) {
      // El PR que ya tiene su aviso no lleva otro.
      const sinMarcar = abiertos.filter((pr) => !pr.juicio?.aviso);
      if (sinMarcar.length) sinAnotar(sinMarcar, motivo);
      continue;
    }
    const marcados = abiertos.filter((pr) => pr.tarjeta && !pr.juicio.aviso).map((pr) => ({
      pr,
      revisa: planear(c.proyecto.revisa, tablero.campoRevisa, c.persona, pr.tarjeta.id),
      estado: planear(c.proyecto.estado, tablero.campoEstadoRevision, tablero.estadosRevision.enCurso, pr.tarjeta.id),
    }));
    escribir(consultar, c.proyecto, marcados.flatMap((m) => [m.revisa, m.estado]));
    for (const { pr, revisa, estado } of marcados) {
      for (const w of [revisa, estado]) if (w.fallo) decir(`quedó sin anotar «${w.nombre}» de ${nombrePr(pr)}: ${w.fallo}. El comando sigue.`);
      if (revisa.fallo) continue;
      const dice = pr.tarjeta.revisa?.name ?? null;
      if (pr.juicio.relevada) decir(`relevaste a ${dice ?? 'quien la tenía (no se sabe quién)'} en la revisión de ${nombrePr(pr)}.`);
      else if (dice !== null && !igual(dice, c.persona)) decir(`en ${nombrePr(pr)} «${tablero.campoRevisa}» decía ${dice}: quedó en ${c.persona}.`);
    }
  }
  return { avisos };
}

const CIERRES = { 'falta-otro': 'faltaOtro', correcciones: 'correcciones', aprobado: 'aprobado' };
const USO = 'uso: node tablero.mjs --revision <falta-otro|correcciones|aprobado> <dueño>/<repo>#<n> [<dueño>/<repo>#<n> ...]';

// Anota en «Estado revisión» cómo terminó la revisión de quien lo corre.
// Devuelve { codigo, lineas }: 0 todo anotado, 1 algo no, 2 mal escrito.
export function cerrarRevision([como, ...textos], env = process.env, gh = ejecutarGh) {
  const prs = textos.map(leerPr);
  if (!Object.hasOwn(CIERRES, como) || !prs.length || prs.includes(null)) return { codigo: 2, lineas: [USO] };
  const config = leerConfig(env);
  if (!config || config.error) return { codigo: 1, lineas: [`Tablero: ${config?.error ?? `no existe ${rutaConfig(env)}`}. No se anotó nada.`] };

  const consultar = crearConsulta({ env, gh }, LIMITE_DESPUES_MS), hechas = [], fallas = [];
  const falla = (pr, motivo) => fallas.push(`Tablero: no se anotó ${nombrePr(pr)}: ${motivo}.`);
  for (const pr of prs) {
    if (!atendido(config, pr.repo)) falla(pr, 'el repositorio no está en tablero.json');
    else if (!tableroDe(config, pr.repo)) hechas.push(`Tablero: no hay nada que anotar en ${nombrePr(pr)}: es de un repositorio de solo etiqueta, donde no se anotan revisiones.`);
  }
  for (const [tablero, grupo] of porTablero(prs, config)) {
    const c = consultarRevision(consultar, tablero, grupo);
    if (c.fallo) { for (const pr of grupo) falla(pr, c.fallo); continue; }
    const escrituras = [];
    for (const pr of c.prs) {
      const motivo = impedimento(pr, c.proyecto);
      if (motivo) { falla(pr, motivo); continue; }
      if (!pr.tarjeta) { falla(pr, 'no está en el tablero (se miran sus primeras 100 tarjetas del repositorio)'); continue; }
      const dice = pr.tarjeta.revisa?.name ?? null;
      if (c.motivoRevisa) { falla(pr, `no se pudo comprobar si la revisión es tuya (${c.motivoRevisa}); «Revisa» dice ${dice ?? 'nada'}`); continue; }
      if (dice === null || !igual(dice, c.persona)) { falla(pr, `la revisión no es tuya: «${tablero.campoRevisa}» ${dice === null ? 'está vacío' : `dice ${dice}`}`); continue; }
      const valor = tablero.estadosRevision[CIERRES[como]];
      escrituras.push({ pr, valor, ...planear(c.proyecto.estado, tablero.campoEstadoRevision, valor, pr.tarjeta.id) });
    }
    escribir(consultar, c.proyecto, escrituras);
    for (const w of escrituras) {
      if (w.fallo) falla(w.pr, w.fallo);
      else hechas.push(`Tablero: ${nombrePr(w.pr)} quedó en «${w.valor}».`);
    }
  }
  return { codigo: fallas.length ? 1 : 0, lineas: [...hechas, ...fallas] };
}

// ----------------------------------------------------------- antes del comando

const QUE_HACER = 'Díselo a la persona con la que trabajas: hay que hablar con quien la tiene o, si ya lo acordaron, reasignar la issue en GitHub antes de seguir.';

// La configuración del gancho mira esta carpeta: sin notas, ni arranca node.
const carpetaNotas = (env) => env.TABLERO_NOTAS || join(homedir(), '.claude', 'tablero-notas');
const rutaNota = (env, id) => (typeof id === 'string' && /^[\w-]{1,200}$/.test(id) ? join(carpetaNotas(env), `${id}.json`) : null);

const esDeCierre = (a) => a.tipo === 'fusion' || a.tipo === 'cierre';

// Las de comandos que no llegaron a correr no las recoge nadie.
function borrarNotasViejas(carpeta) {
  if (!existsSync(carpeta)) return;
  for (const f of readdirSync(carpeta)) {
    const nota = join(carpeta, f);
    try {
      const edad = Date.now() - statSync(nota).mtimeMs;
      if (edad > NOTA_VIEJA_MS || (edad > NOTA_DE_CIERRE_VIEJA_MS && JSON.parse(readFileSync(nota, 'utf8')).acciones.every(esDeCierre))) rmSync(nota);
    } catch { /* la borró otra sesión, o está dañada y espera las 24 h */ }
  }
}
function guardarNota(env, id, nota) {
  const ruta = rutaNota(env, id);
  if (!ruta) throw new Error('el comando no trae identificador');
  mkdirSync(dirname(ruta), { recursive: true });
  borrarNotasViejas(dirname(ruta));
  writeFileSync(ruta, JSON.stringify(nota));
}
function sacarNota(env, id) {
  const ruta = rutaNota(env, id);
  if (!ruta || !existsSync(ruta)) return null;
  // Si está dañada, falla: se avisa que el gancho no terminó.
  try {
    const nota = JSON.parse(readFileSync(ruta, 'utf8'));
    if (!nota?.acciones) throw new Error('la nota está dañada');
    return nota;
  } finally { rmSync(ruta, { force: true }); }
}

const FORMAS_DATO = 'Va así: REVISA_PR=<dueño>/<repo>#<n> agy -p ... (varios PR, separados por comas), o REVISA_PR=ninguno si no es la revisión de un PR. Se escribe tal cual, sin variables, pegado a la orden que lanza al revisor (dentro de la función, si va en una).';

function antes(entrada, medio) {
  const { env } = medio;
  const comando = entrada.tool_input?.command;
  if (typeof comando !== 'string' || !interesa(comando)) return null;
  const ps = entrada.tool_name === 'PowerShell';
  // Sin git ni gh no hay ramas que leer, y leerlas de un comando enorme es lento.
  const acciones = deRamas(comando) ? analizar(comando, entrada.cwd, { ps }) : [], lanzados = revisores(comando, { ps });
  if (!lanzados.length && !acciones.some((a) => a.tipo !== 'cambio')) return null;
  const config = leerConfig(env);
  if (!config) return null;
  if (config.error) return { aviso: `Tablero: ${config.error}. No se actualiza nada.` };

  // Sin «personas» en ningún tablero no hay revisiones que pedir ni que anotar.
  const revisiones = config.tableros.some(conRevisiones);
  const sinDato = ps || !revisiones ? undefined : lanzados.find((l) => l.dato === null || l.dato === 'mal');
  if (sinDato) {
    const falta = sinDato.dato === null ? `falta REVISA_PR en la orden que lanza a ${sinDato.programa}` : `el REVISA_PR de la orden que lanza a ${sinDato.programa} no vale`;
    return { bloqueo: `No se corrió el comando: ${falta}. ${FORMAS_DATO}` };
  }
  const ramas = antesDeRamas(acciones, config, medio);
  if (ramas.bloqueo) return ramas;
  let revision = { avisos: [] };
  if (revisiones && !ps) revision = marcarRevision(lanzados, config, medio);
  else if (revisiones && lanzados.length) revision.avisos.push('Tablero: en PowerShell no se anota la revisión: marca a mano «Revisa» y «Estado revisión».');
  if (revision.bloqueo) return revision;

  const avisos = [...ramas.avisos, ...revision.avisos];
  if (ramas.utiles.length) {
    try { guardarNota(env, entrada.tool_use_id, { inicio: Date.now(), acciones: ramas.utiles, ps }); }
    catch (error) { avisos.push(`Tablero: no se va a actualizar con este comando (${enUnaLinea(error.message)}). Hazlo a mano.`); }
  }
  return avisos.length ? { aviso: avisos.join('\n') } : null;
}

// Si la rama ya existía y cuándo nació, para saber después si es otra.
function comoEstaba({ carpeta, rama }) {
  const existia = rama !== null && existeRama(carpeta, rama);
  return { existia, nacio: existia ? inicioDe(carpeta, rama) : null };
}

// Lo que el comando hará con ramas, issues y PR: { bloqueo } o { utiles, avisos }.
function antesDeRamas(acciones, config, medio) {
  const porRepo = new Map(), utiles = [], enCarpeta = new Map();
  for (const a of acciones) {
    // `git checkout <archivo>` se escribe igual que un cambio de rama.
    const cambia = a.tipo === 'cambio' ? a.rama === null || a.creada || existeRama(a.carpeta, a.rama) : a.tipo === 'bajada' && a.actual;
    if (cambia) enCarpeta.set(a.carpeta, a.rama);
    if (a.tipo === 'cambio' || (a.tipo === 'bajada' && !issuesDeRama(a.rama).length)) continue;
    if (a.tipo !== 'rama') {
      const repo = a.repo ?? repoEn(a.carpeta);
      // Crear una issue o un PR solo mueve tarjetas: sin tablero no hay nada que hacer.
      const sirve = a.tipo === 'issue' || a.tipo === 'pr' ? tableroDe : atendido;
      // Al cerrar una issue sin decir el repositorio, manda el que imprima gh.
      if (!repo || sirve(config, repo) || (a.tipo === 'cierre' && a.repo === null)) utiles.push({ ...a, repo, ...(a.tipo === 'bajada' && comoEstaba(a)) });
      continue;
    }
    const repo = repoEn(a.carpeta);
    if (!repo) {
      // Sin certeza de la carpeta no se frena ni se toca nada: solo se avisa después.
      const sinRepo = a.carpeta === null || gitEn(a.carpeta, 'rev-parse', '--git-dir') === null;
      if (sinRepo && (a.rama === null || issuesDeRama(a.rama).length)) utiles.push({ tipo: 'rama', carpeta: null, rama: a.rama });
      continue;
    }
    if (!atendido(config, repo) && !duenoConocido(config, repo)) continue;
    // La rama en la que estará la carpeta cuando le toque a esta orden.
    const previa = enCarpeta.has(a.carpeta) ? enCarpeta.get(a.carpeta) : ramaActual(a.carpeta);
    if (a.actual) enCarpeta.set(a.carpeta, a.rama);
    const estaba = comoEstaba(a);
    utiles.push({ ...a, antes: previa, ...estaba });
    // Una que ya existía no empieza la issue. Si el comando la borra y la crea otra vez,
    // se mira después.
    if (!estaba.existia && atendido(config, repo)) porRepo.set(repo, [...(porRepo.get(repo) ?? []), ...issuesDeRama(a.rama)]);
  }

  const consultar = crearConsulta(medio, LIMITE_ANTES_MS), avisos = [];
  for (const [repo, repetidas] of porRepo) {
    const numeros = [...new Set(repetidas)];
    if (!numeros.length) continue;
    const c = consultarIssues(consultar, repo, numeros, config.etiqueta);
    if (c.fallo) { avisos.push(`Tablero: no se revisó si otra persona tiene ${lista(numeros)} (${c.fallo}). El comando sigue.`); continue; }
    const ajenas = [...c.issues].filter(([, i]) => i?.state === 'OPEN').map(([n, i]) => [n, otraPersona(i, c.yo.login, config.etiqueta)]).filter(([, otra]) => otra);
    if (ajenas.length) return { bloqueo: `No se corrió el comando: ${ajenas.map(([n, otra]) => `la issue #${n} la tiene ${otra}`).join('; ')}. ${QUE_HACER}` };
  }
  return { utiles, avisos };
}

// --------------------------------------------------------- después del comando

function salidaDelComando(entrada) {
  const r = entrada.tool_response;
  return typeof r === 'string' ? r : [r?.stdout, r?.stderr, entrada.error].filter((t) => typeof t === 'string').join('\n');
}
// Los enlaces que gh imprime solos en su línea al crear una issue o un PR.
function enlaces(texto, ruta) {
  const forma = new RegExp(`^\\s*https://github\\.com/([\\w.-]+/[\\w.-]+)/${ruta}/(\\d+)\\s*$`, 'gm'), porRepo = new Map();
  for (const m of texto.matchAll(forma)) porRepo.set(m[1], [...new Set([...(porRepo.get(m[1]) ?? []), Number(m[2])])]);
  return porRepo;
}

// Una rama que ya existía se pudo borrar y crear otra vez en el mismo comando: su
// historial (reflog) empieza entonces después de la nota. La hora va en segundos: una
// creada justo antes del comando tiene la misma, y se distingue porque no cambió.
function esNueva({ carpeta, rama, nacio }, inicio) {
  const ahora = inicioDe(carpeta, rama);
  return ahora !== nacio && ahora >= Math.floor(inicio / 1000);
}
function inicioDe(carpeta, rama) {
  const primera = /@\{(\d+)\}$/.exec(gitEn(carpeta, 'log', '-g', '--format=%gd', '--date=unix', `refs/heads/${rama}`, '--') ?? '');
  return primera && Number(primera[1]);
}

function despuesDeRamas(acciones, inicio, config, consultar) {
  const lineas = [], fallas = [], porRepo = new Map();
  for (const a of acciones) {
    const { carpeta } = a;
    if (carpeta === null) {
      lineas.push(`No se supo en qué carpeta se crea ${a.rama ?? 'la rama'}: no se revisó ni se tocó nada. Si es de una issue del tablero, mira quién la tiene y pon a mano la etiqueta, la asignación y la tarjeta.`);
      continue;
    }
    const repo = repoEn(carpeta), rama = a.rama ?? (a.actual ? ramaActual(carpeta) : null);
    if (!repo || !rama || (a.rama === null && rama === a.antes) || !existeRama(carpeta, rama)) continue;
    // Sin saber su nombre, la rama en la que quedó puede ser una de antes.
    if ((a.existia || a.rama === null) && !esNueva({ ...a, rama }, inicio)) continue;
    const numeros = issuesDeRama(rama);
    if (!atendido(config, repo)) {
      if (numeros.length && duenoConocido(config, repo)) lineas.push(`${repo} no está en tablero.json: no se tocó ${lista(numeros)}. Si va en el tablero, agrégalo ahí.`);
      continue;
    }
    if (numeros.length) porRepo.set(repo, new Set([...(porRepo.get(repo) ?? []), ...numeros]));
    // Las ramas de los bloques salen de la rama de la issue, que ya lleva el número.
    else if (!/^(?:main|master)$/.test(rama) && !issuesDeRama(a.desde && a.desde !== 'HEAD' ? a.desde.replace(/^origin\//, '') : a.antes).length) {
      lineas.push(`La rama ${rama} no lleva número de issue. Si es de una, su nombre es <tipo>/<número>-texto (git branch -m).`);
    }
  }
  for (const [repo, numeros] of porRepo) {
    const r = tomar(consultar, config, tableroDe(config, repo), repo, [...numeros]);
    lineas.push(...r.lineas);
    fallas.push(...r.fallas);
  }
  return { lineas, fallas };
}

// FETCH_HEAD dice de qué rama es cada commit que trajo el último fetch. Si no es la que se
// creó, el fetch falló y la rama salió de lo que había antes.
function despuesDeBajar(acciones, inicio, config) {
  const lineas = [];
  for (const a of acciones) {
    const { carpeta, rama, repo } = a;
    const punta = gitEn(carpeta, 'rev-parse', '-q', '--verify', `refs/heads/${rama}`);
    if (!repo || !punta || (a.existia && !esNueva(a, inicio))) continue;
    let traidas = '';
    try { traidas = readFileSync(resolve(carpeta, gitEn(carpeta, 'rev-parse', '--git-path', 'FETCH_HEAD')), 'utf8'); } catch { /* sin él no se comprueba */ }
    if (traidas.split('\n').some((l) => l.startsWith(punta) && l.includes(`\tbranch '${rama}' of `))) continue;
    const que = tableroDe(config, repo) ? 'la etiqueta, la asignación y la tarjeta' : 'la etiqueta y la asignación (repositorio de solo etiqueta)';
    lineas.push(`No se comprobó que ${rama} sea la rama que bajaste: no coincide con FETCH_HEAD. No se tocó ${lista(issuesDeRama(rama))}. Si la estás empezando, mira quién la tiene y pon a mano ${que}.`);
  }
  return { lineas, fallas: [] };
}

function despuesDeIssues(texto, config, consultar) {
  const lineas = [], fallas = [], creadas = enlaces(texto, 'issues');
  if (!creadas.size) return { lineas, fallas: ['tarjeta de la issue nueva: el comando no mostró su enlace'] };
  for (const [repo, numeros] of creadas) {
    const tablero = tableroDe(config, repo);
    if (!tablero) continue;
    const c = consultarIssues(consultar, repo, numeros, config.etiqueta, tablero);
    if (c.fallo) { fallas.push(`tarjeta de ${lista(numeros)}: ${c.fallo}`); continue; }
    const abiertas = [...c.issues.values()].filter((i) => i?.state === 'OPEN');
    if (!abiertas.length) continue;
    const t = moverTarjetas(consultar, tablero, c.proyecto, abiertas, (actual) => (actual === null ? tablero.columnas.planteado : null));
    fallas.push(...t.fallas);
    if (t.hechas.length) lineas.push(`Issue ${lista(t.hechas.map((h) => h.n))} agregada al tablero en «${tablero.columnas.planteado}».`);
  }
  return { lineas, fallas };
}

// Las que GitHub enlaza y las del texto: si el PR no va a la rama principal
// (PR encadenados), GitHub no enlaza ninguna.
export function issuesQueCierra(pr, repo) {
  const enlazadas = pr.closingIssuesReferences.nodes.filter((i) => igual(i.repository.nameWithOwner, repo)).map((i) => i.number);
  const texto = pr.body.replace(/<!--[\s\S]*?-->/g, '').replace(/(```|~~~)[\s\S]*?(?:\1|$)/g, '').replace(/`[^`\n]*`/g, '');
  const escritas = [...texto.matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?[ \t]+#(\d{1,6})\b/gi)].map((m) => Number(m[1]));
  return [...new Set([...enlazadas, ...escritas])];
}
// La tarjeta del propio PR: a «En revisión», o a «En proceso» si es borrador,
// solo desde las columnas anteriores. `nuevas` son las que no tenían columna.
function moverTarjetaDePr(consultar, tablero, pr, n) {
  const delPr = () => `del PR #${n}`;
  const r = consultar(
    'query($duenoTablero:String!,$numero:Int!,$campo:String!){tablero:repositoryOwner(login:$duenoTablero){... on ProjectV2Owner{projectV2(number:$numero){id field(name:$campo){... on ProjectV2SingleSelectField{id options{id name}}}}}}}',
    { duenoTablero: tablero.dueno, numero: tablero.numero, campo: tablero.campo },
  );
  if (r.fallo && !/required scopes/i.test(r.fallo)) return { fallas: [`tarjeta ${delPr()}: ${r.fallo}`], nuevas: [] };
  const proyecto = proyectoDe(r);
  const { planteado, enProceso, enRevision } = tablero.columnas;
  const destino = pr.isDraft ? enProceso : enRevision;
  // Una columna que no se pudo leer no es «sin columna»: la tarjeta se da por no
  // devuelta, y así no se mueve y se dice el motivo.
  const leida = (query, variables) => {
    const alta = consultar(query, variables);
    if (alta.errores?.length && alta.data[`i${n}`]?.item?.fieldValueByName === null) alta.data[`i${n}`] = null;
    return alta;
  };
  const t = moverTarjetas(leida, tablero, proyecto, [{ id: pr.id, number: n }],
    (actual) => (actual === null || [planteado, enProceso].some((c) => igual(c, actual)) ? destino : null), delPr);
  return { fallas: t.fallas, nuevas: t.hechas.filter((h) => h.previa === null).map((h) => ({ ...h, tablero, proyecto })) };
}

// Una automatización del tablero puede poner «Planteado» a una tarjeta recién
// agregada, segundos después de moverla: se mira una vez y se repone.
function reponerTarjetas(medio, nuevas) {
  const resta = () => LIMITE_TOTAL_MS - (Date.now() - medio.inicio);
  if (resta() - ESPERA_TARJETA_MS < MINIMO_REPONER_MS) {
    return { lineas: [], fallas: nuevas.map((t) => `tarjeta del PR #${t.n} (segunda lectura): no quedaba tiempo`) };
  }
  medio.esperar(ESPERA_TARJETA_MS);
  const consultar = crearConsulta(medio, Math.min(LIMITE_REPONER_MS, resta()));
  const fallas = [];
  const r = consultar(`query{${nuevas.map((t, i) => `t${i}:node(id:${JSON.stringify(t.item)}){... on ProjectV2Item{fieldValueByName(name:${JSON.stringify(t.tablero.campo)}){... on ProjectV2ItemFieldSingleSelectValue{name}}}}`).join(' ')}}`);
  nuevas.forEach((t, i) => {
    const delPr = () => `del PR #${t.n}`, tarjeta = r.data?.[`t${i}`];
    const error = r.errores?.find((e) => tocaA(e, `t${i}`));
    // Sin columna y sin error es que no tiene; con error es que no se pudo leer.
    if (!tarjeta || (tarjeta.fieldValueByName === null && error)) {
      fallas.push(`tarjeta ${delPr()} (segunda lectura): ${r.fallo ?? (enUnaLinea(error?.message) || 'GitHub no la devolvió')}`);
      return;
    }
    const actual = tarjeta.fieldValueByName?.name;
    if (actual && igual(actual, t.tablero.columnas.planteado)) fallas.push(...ponerColumnas(consultar, t.proyecto, [t], delPr).fallas);
  });
  return { lineas: [], fallas };
}

// Si la tarjeta del propio PR está en juego: la de los repositorios de los
// enlaces o, sin ellos, la de los del comando; sin saber cuál es, la de cualquiera.
function conTarjetaDePr(config, acciones, enlazados) {
  const repos = enlazados.length ? enlazados : acciones.filter((a) => a.tipo === 'pr').map((a) => a.repo);
  return repos.some((r) => (r ? conRevisiones(tableroDe(config, r)) : config.tableros.some(conRevisiones)));
}

function despuesDePr(texto, config, consultar, acciones) {
  const lineas = [], fallas = [], nuevas = [], abiertos = enlaces(texto, 'pull');
  if (!abiertos.size) {
    const que = conTarjetaDePr(config, acciones, []) ? 'tarjeta del PR y de la issue que cierra' : 'tarjeta de la issue del PR';
    return { lineas, fallas: [`${que}: el comando no mostró el enlace del PR`] };
  }
  for (const [repo, numeros] of abiertos) {
    const tablero = tableroDe(config, repo);
    if (!tablero) continue;
    const propia = conRevisiones(tablero);
    for (const n of numeros) {
      const { pr, fallo } = consultarPr(consultar, repo, n);
      if (fallo) {
        const que = propia ? `tarjeta del PR #${n} y de la issue que cierra` : `tarjeta de la issue del PR #${n}`;
        fallas.push(`${que}: ${fallo}`);
        continue;
      }
      if (pr.state !== 'OPEN') continue;
      if (propia) {
        const suya = moverTarjetaDePr(consultar, tablero, pr, n);
        fallas.push(...suya.fallas);
        nuevas.push(...suya.nuevas);
      }
      const cierra = issuesQueCierra(pr, repo);
      if (!cierra.length) {
        const deLaRama = issuesDeRama(pr.headRefName);
        if (deLaRama.length) lineas.push(`El PR #${n} no dice «Closes ${lista(deLaRama)}»: la tarjeta de la issue no pasó a «${tablero.columnas.enRevision}».`);
        continue;
      }
      const c = consultarIssues(consultar, repo, cierra, config.etiqueta, tablero);
      if (c.fallo) { fallas.push(`tarjeta de ${lista(cierra)} a «${tablero.columnas.enRevision}»: ${c.fallo}`); continue; }
      const issues = [...c.issues.values()].filter((i) => i?.state === 'OPEN');
      if (!issues.length) continue;
      const t = moverTarjetas(consultar, tablero, c.proyecto, issues, () => tablero.columnas.enRevision);
      fallas.push(...t.fallas);
      if (t.hechas.length) lineas.push(`Tarjeta de ${lista(t.hechas.map((h) => h.n))} en «${tablero.columnas.enRevision}».`);
    }
  }
  return { lineas, fallas, nuevas };
}

const etiquetaDe = (issue, etiqueta) => issue.labels.nodes.find((l) => igual(l.name, etiqueta));

// Le quita su etiqueta a cada { id, etiqueta, nombre }: quien llama ya leyó que
// está cerrada. De a 10, porque cada llamada a gh tiene su límite.
function quitarEtiqueta(consultar, issues) {
  const hechas = [], fallas = [];
  for (let i = 0; i < issues.length; i += 10) {
    const tanda = issues.slice(i, i + 10);
    const r = consultar(`mutation{${tanda.map((q, k) => `q${k}:removeLabelsFromLabelable(input:{labelableId:${JSON.stringify(q.id)},labelIds:[${JSON.stringify(q.etiqueta)}]}){clientMutationId}`).join(' ')}}`);
    tanda.forEach((q, k) => {
      if (!r.fallo && r.data[`q${k}`]) hechas.push(q.nombre);
      else fallas.push(`etiqueta de ${q.nombre}: ${motivoEn(r, `q${k}`) || 'GitHub no la quitó'}`);
    });
  }
  return { hechas, fallas };
}

// Lo que gh escribe al principio de su línea al cerrar una issue, o si ya lo estaba.
const CERRADA = /^(?:✓ Closed issue|! Issue(?=.* is already closed$)) ([\w.-]+\/[\w.-]+)#(\d+) \(/gm;

// Las issues que cierran los PR fusionados y las que gh dijo que cerró, en
// `porRepo`: repositorio → número → si hay que esperar a que GitHub la cierre.
function issuesPorCerrar(acciones, texto, fallido, config, consultar) {
  const lineas = [], fallas = [], porRepo = new Map();
  const sumar = (repo, n, esperar) => {
    const clave = [...porRepo.keys()].find((r) => igual(r, repo)) ?? repo, numeros = porRepo.get(clave) ?? new Map();
    porRepo.set(clave, numeros.set(n, esperar || numeros.get(n) === true));
  };
  for (const { repo, numero } of acciones.filter((a) => a.tipo === 'fusion')) {
    if (numero === null) {
      if (!fallido) fallas.push('etiqueta de las issues del PR fusionado: no se pudo leer en el comando cuál es');
      continue;
    }
    const cual = nombrePr({ repo, numero }), { pr, fallo, errores } = consultarPr(consultar, repo, numero);
    if (fallo) { fallas.push(`etiqueta de las issues del PR ${cual}: ${fallo}`); continue; }
    if (pr.state !== 'MERGED') {
      if (!fallido) lineas.push(`El PR ${cual} no está fusionado: no se tocó ninguna etiqueta.`);
      continue;
    }
    // GitHub puede devolver el PR sin alguna de sus issues, o sin ninguna.
    if (errores.length) fallas.push(`etiqueta de alguna issue del PR ${cual}: ${motivoDe(errores[0])}`);
    const enlazadas = (pr.closingIssuesReferences?.nodes ?? []).filter(Boolean);
    for (const { number: n, repository: { nameWithOwner } } of enlazadas) {
      if (igual(nameWithOwner, repo)) sumar(repo, n, true);
      else lineas.push(`${nameWithOwner}#${n} es de otro repositorio: no se tocó.`);
    }
    for (const n of [...issuesQueCierra({ ...pr, closingIssuesReferences: { nodes: enlazadas } }, repo), ...issuesDeRama(pr.headRefName)]) sumar(repo, n, false);
  }
  const cierres = acciones.filter((a) => a.tipo === 'cierre');
  if (cierres.length) {
    const dichas = [...texto.matchAll(CERRADA)];
    for (const [, repo, n] of dichas) if (atendido(config, repo)) sumar(repo, Number(n), true);
    if (!dichas.length && !fallido && cierres.some((a) => !a.repo || atendido(config, a.repo))) fallas.push('etiqueta de la issue que se cerró: el comando no mostró cuál es');
  }
  return { porRepo, lineas, fallas };
}

// Quita la etiqueta de las issues que quedaron cerradas. Una abierta no se toca.
function despuesDeCerrar(acciones, texto, fallido, config, medio) {
  const resta = () => LIMITE_TOTAL_MS - (Date.now() - medio.inicio), consultar = crearConsulta(medio, resta());
  const { porRepo, lineas, fallas } = issuesPorCerrar(acciones, texto, fallido, config, consultar);
  const nombre = (repo, n) => `${porRepo.size > 1 ? repo : ''}#${n}`, quitadas = [];
  let turno = porRepo;
  for (let esperas = 0; turno.size; esperas++) {
    const abiertas = new Map();
    for (const [repo, numeros] of turno) {
      const c = consultarIssues(consultar, repo, [...numeros.keys()], config.etiqueta), porQuitar = [];
      if (c.fallo) { fallas.push(`etiqueta de ${[...numeros.keys()].map((n) => nombre(repo, n)).join(', ')}: ${c.fallo}`); continue; }
      for (const [n, issue] of c.issues) {
        if (!issue?.labels) {
          // El número de una rama puede no ser de una issue, y gh también cierra PR.
          const error = c.errores.find((e) => e.path?.includes(`i${n}`)) ?? c.errores.find((e) => !e.path);
          if (error?.type !== 'NOT_FOUND') fallas.push(`etiqueta de ${nombre(repo, n)}: ${motivoDe(error) ?? 'GitHub no la devolvió'}`);
        } else if (issue.state === 'CLOSED') {
          const etiqueta = etiquetaDe(issue, config.etiqueta);
          if (etiqueta) porQuitar.push({ id: issue.id, etiqueta: etiqueta.id, nombre: nombre(repo, n) });
        } else if (numeros.get(n)) abiertas.set(repo, (abiertas.get(repo) ?? new Map()).set(n, true));
        else lineas.push(`${nombre(repo, n)} sigue abierta: no se tocó.`);
      }
      const r = quitarEtiqueta(consultar, porQuitar);
      quitadas.push(...r.hechas);
      fallas.push(...r.fallas);
    }
    const faltan = [...abiertas].flatMap(([repo, numeros]) => [...numeros.keys()].map((n) => nombre(repo, n)));
    if (!faltan.length) break;
    if (esperas === ESPERAS_CIERRE) { lineas.push(...faltan.map((f) => `${f} sigue abierta: no se tocó.`)); break; }
    if (resta() <= ESPERA_CIERRE_MS) { fallas.push(...faltan.map((f) => `etiqueta de ${f}: sigue abierta y no quedaba tiempo para esperar a que se cierre`)); break; }
    medio.esperar(ESPERA_CIERRE_MS);
    turno = abiertas;
  }
  if (quitadas.length) lineas.unshift(`Etiqueta «${config.etiqueta}» quitada de ${quitadas.join(', ')}.`);
  return { lineas, fallas };
}

const QUITAR_CERRADAS = 'node tablero.mjs --cerradas --quitar <dueño>/<repo> [<dueño>/<repo> ...], o node tablero.mjs --cerradas --quitar --todos';
const USO_CERRADAS = `uso: node tablero.mjs --cerradas, para verlas. Para quitarles la etiqueta: ${QUITAR_CERRADAS}`;

// Muestra las issues cerradas que siguen con la etiqueta, o se la quita. Devuelve
// { codigo, lineas }: 0 todo bien, 1 algo falló, 2 mal escrito.
export function limpiarCerradas([quitar, ...cuales], env = process.env, gh = ejecutarGh) {
  const todos = cuales.length === 1 && cuales[0] === '--todos';
  if (quitar !== undefined && (quitar !== '--quitar' || !cuales.length || !(todos || cuales.every((r) => REPO.test(r))))) return { codigo: 2, lineas: [USO_CERRADAS] };
  const config = leerConfig(env);
  if (!config || config.error) return { codigo: 1, lineas: [`Tablero: ${config?.error ?? `no existe ${rutaConfig(env)}`}. No se tocó nada.`] };
  const fuera = todos ? [] : cuales.filter((r) => !atendido(config, r));
  if (fuera.length) return { codigo: 2, lineas: [`${fuera.join(', ')} no está en tablero.json.`, USO_CERRADAS] };

  const repos = [...config.tableros.flatMap((t) => t.repos), ...config.soloEtiqueta]
    .filter((r, i, lista) => lista.findIndex((o) => igual(o, r)) === i && (!quitar || todos || cuales.some((c) => igual(c, r))));
  const consultar = crearConsulta({ env, gh }, LIMITE_CERRADAS_MS), hechas = [], fallas = [], conMas = [];
  for (const repo of repos) {
    const [dueno, nombre] = repo.split('/');
    const r = consultar(
      'query($dueno:String!,$nombre:String!,$etiqueta:String!){repository(owner:$dueno,name:$nombre){issues(first:100,states:CLOSED,labels:[$etiqueta]){pageInfo{hasNextPage} nodes{id number state labels(first:100){nodes{id name}}}}}}',
      { dueno, nombre, etiqueta: config.etiqueta },
    );
    const pagina = r.data?.repository?.issues;
    if (!pagina || r.errores.length) fallas.push(`leer ${repo}: ${r.fallo ?? motivoDe(r.errores[0]) ?? 'respuesta inesperada de GitHub'}`);
    if (!pagina) continue;
    const cerradas = pagina.nodes.filter((i) => i?.state === 'CLOSED' && i.labels && etiquetaDe(i, config.etiqueta))
      .map((i) => ({ id: i.id, etiqueta: etiquetaDe(i, config.etiqueta).id, nombre: `${repo}#${i.number}` }));
    const q = quitar ? quitarEtiqueta(consultar, cerradas) : { hechas: cerradas.map((i) => i.nombre), fallas: [] };
    hechas.push(...q.hechas);
    fallas.push(...q.fallas);
    if (pagina.pageInfo.hasNextPage) conMas.push(repo);
  }
  const lineas = [];
  if (hechas.length) lineas.push(...(quitar ? [`Etiqueta «${config.etiqueta}» quitada de ${hechas.join(', ')}.`] : [`Issues cerradas con la etiqueta «${config.etiqueta}»:`, ...hechas]));
  else if (!fallas.length) lineas.push(`No hay issues cerradas con la etiqueta «${config.etiqueta}».`);
  for (const repo of conMas) lineas.push(`En ${repo} hay más de 100: ${quitar ? 'corre la orden otra vez para seguir' : 'estas son las primeras'}.`);
  if (fallas.length) lineas.push(`Quedó sin hacer: ${fallas.join('; ')}.`);
  if (!quitar && hechas.length) lineas.push(`Se quita con: ${QUITAR_CERRADAS}`);
  return { codigo: fallas.length ? 1 : 0, lineas };
}

// En PowerShell el gancho solo recuerda: no se interpreta el comando.
function recordar(acciones, texto, config, fallido) {
  const lineas = [];
  const nombres = acciones.filter((a) => a.tipo === 'rama').map((a) => a.rama ?? 'la rama');
  if (nombres.length) lineas.push(`Si ${nombres.join(', ')} es de una issue del tablero, mira quién la tiene y pon a mano la etiqueta, la asignación y la tarjeta.`);
  for (const [tipo, ruta] of [['issue', 'issues'], ['pr', 'pull']]) {
    if (!acciones.some((a) => a.tipo === tipo)) continue;
    const repos = [...enlaces(texto, ruta).keys()];
    if (!(repos.length ? repos.some((r) => tableroDe(config, r)) : !fallido)) continue;
    let que = 'la issue nueva';
    if (tipo === 'pr') que = conTarjetaDePr(config, acciones, repos) ? 'la issue que cierra el PR y la del PR' : 'la issue que cierra el PR';
    lineas.push(`Pon a mano la tarjeta de ${que}.`);
  }
  const cerradas = [...texto.matchAll(CERRADA)].map(([, repo]) => repo);
  const cerro = acciones.some((a) => a.tipo === 'fusion' || (a.tipo === 'cierre' && (!cerradas.length || cerradas.some((r) => atendido(config, r)))));
  if (cerro && !fallido) lineas.push(`Quita a mano la etiqueta «${config.etiqueta}» de las issues que se cerraron.`);
  return lineas.length ? { aviso: `Tablero: en PowerShell no se actualiza solo. ${lineas.join(' ')}` } : null;
}

function despues(entrada, medio) {
  const { env } = medio;
  const nota = sacarNota(env, entrada.tool_use_id);
  if (!nota) { borrarNotasViejas(carpetaNotas(env)); return null; }
  const config = leerConfig(env);
  if (!config || config.error) return null;
  const texto = salidaDelComando(entrada), fallido = entrada.hook_event_name === 'PostToolUseFailure';
  if (nota.ps) return recordar(nota.acciones, texto, config, fallido);
  const consultar = crearConsulta(medio, LIMITE_DESPUES_MS);
  const partes = [despuesDeRamas(nota.acciones.filter((a) => a.tipo === 'rama'), nota.inicio, config, consultar)];
  partes.push(despuesDeBajar(nota.acciones.filter((a) => a.tipo === 'bajada'), nota.inicio, config));
  // Si el comando falló y no hay enlace, lo normal es que no se haya creado nada.
  if (nota.acciones.some((a) => a.tipo === 'issue') && !(fallido && !enlaces(texto, 'issues').size)) partes.push(despuesDeIssues(texto, config, consultar));
  if (nota.acciones.some((a) => a.tipo === 'pr') && !(fallido && !enlaces(texto, 'pull').size)) partes.push(despuesDePr(texto, config, consultar, nota.acciones));
  // Cuando lo demás terminó, para esperar una sola vez.
  const nuevas = partes.flatMap((p) => p.nuevas ?? []);
  if (nuevas.length) partes.push(reponerTarjetas(medio, nuevas));
  // De último: puede esperar a GitHub, y no debe quitarle tiempo a lo demás.
  if (nota.acciones.some(esDeCierre)) partes.push(despuesDeCerrar(nota.acciones, texto, fallido, config, medio));
  const lineas = partes.flatMap((p) => p.lineas), fallas = partes.flatMap((p) => p.fallas);
  if (fallas.length) lineas.push(`Quedó sin hacer: ${fallas.join('; ')}. El trabajo sigue; hazlo a mano cuando se pueda.`);
  return lineas.length ? { aviso: `Tablero: ${lineas.join('\n')}` } : null;
}

// -------------------------------------------------------------------- entrada

const dormir = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

// `gh` y la espera se pueden cambiar en las pruebas.
export function procesar(entrada, env = process.env, gh = ejecutarGh, esperar = dormir) {
  const inicio = Date.now();
  // Los agentes del ciclo y las sesiones de issues-automaticas no toman issues:
  // lo hace quien los lanza, con sus propias etiquetas.
  if (env.CICLO_TURNO === '1' || env.ISSUES_AUTOMATICAS === '1') return '';
  if (entrada?.tool_name !== 'Bash' && entrada?.tool_name !== 'PowerShell') return '';
  const evento = entrada.hook_event_name;
  const r = evento === 'PreToolUse' ? antes(entrada, { env, gh }) : evento === 'PostToolUse' || evento === 'PostToolUseFailure' ? despues(entrada, { env, gh, esperar, inicio }) : null;
  if (!r) return '';
  const cuerpo = r.bloqueo ? { permissionDecision: 'deny', permissionDecisionReason: r.bloqueo } : { additionalContext: r.aviso };
  return JSON.stringify({ hookSpecificOutput: { hookEventName: evento, ...cuerpo } });
}

function esPrincipal() {
  try { return igual(realpathSync(fileURLToPath(import.meta.url)), realpathSync(process.argv[1])); } catch { return false; }
}
if (esPrincipal()) {
  if (process.argv[2] === '--configurar') {
    try { console.log(configurar(process.argv.slice(3), process.env)); } catch (error) { console.error(error.message); process.exitCode = 1; }
  } else if (process.argv[2] === '--revision' || process.argv[2] === '--cerradas') {
    const { codigo, lineas } = (process.argv[2] === '--revision' ? cerrarRevision : limpiarCerradas)(process.argv.slice(3));
    console[codigo ? 'error' : 'log'](lineas.join('\n'));
    process.exitCode = codigo;
  } else {
    // Un error del gancho nunca detiene el trabajo.
    let entrada = null, respuesta = '';
    try { entrada = JSON.parse(readFileSync(0, 'utf8')); } catch { /* la entrada no sirve */ }
    try { respuesta = procesar(entrada); } catch (error) {
      respuesta = JSON.stringify({ hookSpecificOutput: { hookEventName: entrada?.hook_event_name, additionalContext: `Tablero: el gancho falló (${enUnaLinea(error.message)}). Si el comando creó una rama, una issue o un PR, revisa a mano su etiqueta, su asignación y su tarjeta. Si fusionó un PR o cerró una issue, quita a mano la etiqueta de las que se cerraron.` } });
    }
    if (respuesta) process.stdout.write(`${respuesta}\n`);
  }
}
