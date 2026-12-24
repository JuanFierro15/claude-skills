// Gancho de Claude Code: mantiene al día el tablero de GitHub cuando se toma una
// issue, se crea una o se abre un PR. Qué hace y cómo se activa: ../README.md.
//
// Corre dos veces por comando. Antes (PreToolUse) lee el comando, detiene la rama
// de una issue que tiene otra persona y anota lo que encontró. Después
// (PostToolUse y PostToolUseFailure) busca esa nota y, si la hay, comprueba qué
// se creó de verdad y actualiza GitHub. Así el segundo paso no vuelve a leer el
// comando ni depende de la carpeta en la que quedó la sesión.

import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { analizar, issuesDeRama } from './lib/ordenes.mjs';

export const LIMITE_ANTES_MS = 4000;
export const LIMITE_DESPUES_MS = 25000;
const LIMITE_LLAMADA_MS = 10000;
const NOTA_VIEJA_MS = 24 * 60 * 60 * 1000;
const COLUMNAS = { planteado: 'Planteado', enProceso: 'En proceso', enRevision: 'En revisión' };
const REPO = /^[\w.-]+\/[\w.-]+$/;
const TABLERO = /^https:\/\/github\.com\/(?:users|orgs)\/([\w-]+)\/projects\/(\d+)(?:\/.*)?$/;

// Lo primero que se mira: casi todos los comandos salen aquí.
const interesa = (comando) => (/\bgit\b/i.test(comando) && /\b(?:switch|checkout|branch|worktree)\b/.test(comando))
  || (/\bgh\b/i.test(comando) && /\b(?:issue|pr)\b/.test(comando) && /\b(?:create|new)\b/.test(comando));

// ---------------------------------------------------------------- configuración

export const rutaConfig = (env = process.env) => env.TABLERO_CONFIG || join(homedir(), '.claude', 'tablero.json');

// null sin archivo; { error } si no se puede usar.
export function leerConfig(env = process.env) {
  const ruta = rutaConfig(env);
  if (!existsSync(ruta)) return null;
  try { return validarConfig(JSON.parse(readFileSync(ruta, 'utf8').replace(/^\uFEFF/, ''))); }
  catch (error) { return { error: `no se pudo leer tablero.json (${error.message})` }; }
}
export function validarConfig(datos) {
  if (!Array.isArray(datos?.tableros) || !datos.tableros.length) throw new Error('falta la lista «tableros»');
  const tableros = datos.tableros.map((t) => {
    const m = TABLERO.exec(t?.url ?? '');
    if (!m) throw new Error('«url» debe ser https://github.com/users/<dueño>/projects/<n>, o con orgs');
    if (!Array.isArray(t.repos) || !t.repos.every((r) => REPO.test(r))) throw new Error('«repos» debe ser una lista de <dueño>/<repo>');
    return { dueno: m[1], numero: Number(m[2]), repos: t.repos, campo: t.campo ?? 'Status', columnas: { ...COLUMNAS, ...t.columnas } };
  });
  return { etiqueta: datos.etiqueta ?? 'en proceso', tableros };
}
const igual = (a, b) => a.toLowerCase() === b.toLowerCase();
const tableroDe = (config, repo) => config.tableros.find((t) => t.repos.some((r) => igual(r, repo)));
const duenoConocido = (config, repo) => config.tableros.some((t) => [t.dueno, ...t.repos.map((r) => r.split('/')[0])].some((d) => igual(d, repo.split('/')[0])));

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

function consultarIssues(consultar, repo, numeros, etiqueta, tablero = null) {
  const [dueno, nombre] = repo.split('/');
  const pedidas = numeros.map((n) => `i${n}:issue(number:${n}){id number state assignees(first:20){nodes{login}} labels(first:100){nodes{name}} timelineItems(last:50,itemTypes:LABELED_EVENT){nodes{... on LabeledEvent{actor{login} label{name}}}}}`);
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
  return { yo: r.data.viewer, repositorio: r.data.repository, issues, proyecto: r.data.tablero?.projectV2 ?? null };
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

// Agrega las issues al tablero (si ya están, GitHub devuelve la misma tarjeta) y
// las pasa a la columna que diga `elegir` según la actual; null las deja igual.
function moverTarjetas(consultar, tablero, proyecto, issues, elegir) {
  const hechas = [], quietas = [], fallas = [];
  const todas = lista(issues.map((i) => i.number));
  if (!proyecto) return { hechas, quietas, fallas: [`tarjeta de ${todas}: no se encontró el tablero o falta el permiso (gh auth refresh -s project)`] };
  const alta = consultar(
    `mutation($p:ID!,$campo:String!){${issues.map((i) => `i${i.number}:addProjectV2ItemById(input:{projectId:$p,contentId:${JSON.stringify(i.id)}}){item{id fieldValueByName(name:$campo){... on ProjectV2ItemFieldSingleSelectValue{name}}}}`).join(' ')}}`,
    { p: proyecto.id, campo: tablero.campo },
  );
  if (alta.fallo) return { hechas, quietas, fallas: [`tarjeta de ${todas}: ${alta.fallo}`] };
  const cambios = [];
  for (const { number: n } of issues) {
    const item = alta.data[`i${n}`]?.item;
    if (!item) { fallas.push(`tarjeta de #${n}: ${enUnaLinea(alta.errores[0]?.message) || 'GitHub no la devolvió'}`); continue; }
    const actual = item.fieldValueByName?.name ?? null, columna = elegir(actual);
    if (columna === null || (actual !== null && igual(columna, actual))) { quietas.push({ n, columna: actual }); continue; }
    const opcion = proyecto.field?.options?.find((o) => igual(o.name, columna));
    if (opcion) cambios.push({ n, columna, item: item.id, opcion: opcion.id });
    else fallas.push(`tarjeta de #${n}: el tablero no tiene la columna «${columna}» en «${tablero.campo}»`);
  }
  if (cambios.length) {
    const r = consultar(
      `mutation($p:ID!,$f:ID!){${cambios.map((c) => `i${c.n}:updateProjectV2ItemFieldValue(input:{projectId:$p,fieldId:$f,itemId:${JSON.stringify(c.item)},value:{singleSelectOptionId:${JSON.stringify(c.opcion)}}}){projectV2Item{id}}`).join(' ')}}`,
      { p: proyecto.id, f: proyecto.field.id },
    );
    for (const c of cambios) {
      if (!r.fallo && r.data[`i${c.n}`]) hechas.push(c);
      else fallas.push(`tarjeta de #${c.n} a «${c.columna}»: ${r.fallo ?? (enUnaLinea(r.errores[0]?.message) || 'GitHub no la movió')}`);
    }
  }
  return { hechas, quietas, fallas };
}

function tomar(consultar, config, tablero, repo, numeros) {
  const { etiqueta } = config, { enProceso, enRevision } = tablero.columnas;
  const lineas = [], fallas = [];
  const c = consultarIssues(consultar, repo, numeros, etiqueta, tablero);
  if (c.fallo) return { lineas, fallas: [`etiqueta, asignación y tarjeta de ${lista(numeros)}: ${c.fallo}`] };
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

  // Una segunda rama de una issue que ya tiene su PR no la devuelve.
  const t = moverTarjetas(consultar, tablero, c.proyecto, mias, (actual) => (actual !== null && igual(actual, enRevision) ? null : enProceso));
  fallas.push(...t.fallas);
  for (const q of t.quietas) if (!igual(q.columna, enProceso)) lineas.push(`La tarjeta de #${q.n} sigue en «${q.columna}».`);
  if (!fallas.length && (partes.length || t.hechas.length)) lineas.push(`Issue ${lista(mias.map((i) => i.number))} tomada: etiqueta, asignación y tarjeta al día.`);
  return { lineas, fallas };
}

// ----------------------------------------------------------- antes del comando

const QUE_HACER = 'Díselo a la persona con la que trabajas: hay que hablar con quien la tiene o, si ya lo acordaron, reasignar la issue en GitHub antes de seguir.';

// La configuración del gancho mira esta carpeta: sin notas, ni arranca node.
const carpetaNotas = (env) => env.TABLERO_NOTAS || join(homedir(), '.claude', 'tablero-notas');
const rutaNota = (env, id) => (typeof id === 'string' && /^[\w-]{1,200}$/.test(id) ? join(carpetaNotas(env), `${id}.json`) : null);

function guardarNota(env, id, nota) {
  const ruta = rutaNota(env, id);
  if (!ruta) throw new Error('el comando no trae identificador');
  mkdirSync(dirname(ruta), { recursive: true });
  // Las de comandos que no llegaron a correr no las recoge nadie.
  for (const f of readdirSync(dirname(ruta))) {
    const vieja = join(dirname(ruta), f);
    try { if (Date.now() - statSync(vieja).mtimeMs > NOTA_VIEJA_MS) rmSync(vieja); } catch { /* la borró otra sesión */ }
  }
  writeFileSync(ruta, JSON.stringify(nota));
}
function sacarNota(env, id) {
  const ruta = rutaNota(env, id);
  if (!ruta || !existsSync(ruta)) return null;
  try { return JSON.parse(readFileSync(ruta, 'utf8')); } catch { return null; } finally { rmSync(ruta, { force: true }); }
}

function antes(entrada, medio) {
  const { env } = medio;
  const comando = entrada.tool_input?.command;
  if (typeof comando !== 'string' || !interesa(comando)) return null;
  const acciones = analizar(comando, entrada.cwd, { ps: entrada.tool_name === 'PowerShell' });
  if (!acciones.some((a) => a.tipo !== 'cambio')) return null;
  const config = leerConfig(env);
  if (!config) return null;
  if (config.error) return { aviso: `Tablero: ${config.error}. No se actualiza nada.` };

  const porRepo = new Map(), utiles = [], enCarpeta = new Map();
  for (const a of acciones) {
    // `git checkout <archivo>` se escribe igual que un cambio de rama.
    if (a.tipo === 'cambio') { if (a.rama === null || existeRama(a.carpeta, a.rama)) enCarpeta.set(a.carpeta, a.rama); continue; }
    if (a.tipo !== 'rama') {
      const repo = a.repo ?? repoEn(a.carpeta);
      if (!repo || tableroDe(config, repo)) utiles.push(a);
      continue;
    }
    const repo = repoEn(a.carpeta);
    if (!repo) {
      // Sin certeza de la carpeta no se frena ni se toca nada: solo se avisa después.
      const sinRepo = a.carpeta === null || gitEn(a.carpeta, 'rev-parse', '--git-dir') === null;
      if (sinRepo && (a.rama === null || issuesDeRama(a.rama).length)) utiles.push({ tipo: 'rama', carpeta: null, rama: a.rama });
      continue;
    }
    if (!tableroDe(config, repo) && !duenoConocido(config, repo)) continue;
    // La rama en la que estará la carpeta cuando le toque a esta orden.
    const previa = enCarpeta.has(a.carpeta) ? enCarpeta.get(a.carpeta) : ramaActual(a.carpeta);
    if (a.actual) enCarpeta.set(a.carpeta, a.rama);
    utiles.push({ ...a, antes: previa, existia: a.rama !== null && existeRama(a.carpeta, a.rama) });
    if (tableroDe(config, repo)) porRepo.set(repo, [...(porRepo.get(repo) ?? []), ...issuesDeRama(a.rama)]);
  }
  if (!utiles.length) return null;

  const consultar = crearConsulta(medio, LIMITE_ANTES_MS), avisos = [];
  for (const [repo, repetidas] of porRepo) {
    const numeros = [...new Set(repetidas)];
    if (!numeros.length) continue;
    const c = consultarIssues(consultar, repo, numeros, config.etiqueta);
    if (c.fallo) { avisos.push(`Tablero: no se revisó si otra persona tiene ${lista(numeros)} (${c.fallo}). El comando sigue.`); continue; }
    const ajenas = [...c.issues].filter(([, i]) => i?.state === 'OPEN').map(([n, i]) => [n, otraPersona(i, c.yo.login, config.etiqueta)]).filter(([, otra]) => otra);
    if (ajenas.length) return { bloqueo: `No se corrió el comando: ${ajenas.map(([n, otra]) => `la issue #${n} la tiene ${otra}`).join('; ')}. ${QUE_HACER}` };
  }
  try { guardarNota(env, entrada.tool_use_id, { inicio: Date.now(), acciones: utiles, ps: entrada.tool_name === 'PowerShell' }); }
  catch (error) { avisos.push(`Tablero: no se va a actualizar con este comando (${enUnaLinea(error.message)}). Hazlo a mano.`); }
  return avisos.length ? { aviso: avisos.join('\n') } : null;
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
// historial (reflog) empieza entonces después de la nota.
function esNueva(carpeta, rama, inicio) {
  const primera = /@\{(\d+)\}$/.exec(gitEn(carpeta, 'log', '-g', '--format=%gd', '--date=unix', `refs/heads/${rama}`, '--') ?? '');
  return primera !== null && Number(primera[1]) >= Math.floor(inicio / 1000);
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
    if (a.existia && !esNueva(carpeta, rama, inicio)) continue;
    const numeros = issuesDeRama(rama);
    if (!tableroDe(config, repo)) {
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
function despuesDePr(texto, config, consultar) {
  const lineas = [], fallas = [], abiertos = enlaces(texto, 'pull');
  if (!abiertos.size) return { lineas, fallas: ['tarjeta de la issue del PR: el comando no mostró el enlace del PR'] };
  for (const [repo, numeros] of abiertos) {
    const tablero = tableroDe(config, repo), [dueno, nombre] = repo.split('/');
    if (!tablero) continue;
    for (const n of numeros) {
      const r = consultar('query($dueno:String!,$nombre:String!,$n:Int!){repository(owner:$dueno,name:$nombre){pullRequest(number:$n){state body headRefName closingIssuesReferences(first:20){nodes{number repository{nameWithOwner}}}}}}', { dueno, nombre, n });
      const pr = r.data?.repository?.pullRequest;
      if (!pr) { fallas.push(`tarjeta de la issue del PR #${n}: ${r.fallo ?? (enUnaLinea(r.errores[0]?.message) || 'GitHub no devolvió el PR')}`); continue; }
      if (pr.state !== 'OPEN') continue;
      const cierra = issuesQueCierra(pr, repo);
      if (!cierra.length) {
        const deLaRama = issuesDeRama(pr.headRefName);
        if (deLaRama.length) lineas.push(`El PR #${n} no dice «Closes ${lista(deLaRama)}»: su tarjeta no pasó a «${tablero.columnas.enRevision}».`);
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
  return { lineas, fallas };
}

// En PowerShell el gancho solo recuerda: no se interpreta el comando.
function recordar(acciones, texto, config, fallido) {
  const lineas = [];
  const nombres = acciones.filter((a) => a.tipo === 'rama').map((a) => a.rama ?? 'la rama');
  if (nombres.length) lineas.push(`Si ${nombres.join(', ')} es de una issue del tablero, mira quién la tiene y pon a mano la etiqueta, la asignación y la tarjeta.`);
  for (const [tipo, ruta, que] of [['issue', 'issues', 'la issue nueva'], ['pr', 'pull', 'la issue que cierra el PR']]) {
    if (!acciones.some((a) => a.tipo === tipo)) continue;
    const repos = [...enlaces(texto, ruta).keys()];
    if (repos.length ? repos.some((r) => tableroDe(config, r)) : !fallido) lineas.push(`Pon a mano la tarjeta de ${que}.`);
  }
  return lineas.length ? { aviso: `Tablero: en PowerShell no se actualiza solo. ${lineas.join(' ')}` } : null;
}

function despues(entrada, medio) {
  const { env } = medio;
  const nota = sacarNota(env, entrada.tool_use_id);
  if (!nota) return null;
  const config = leerConfig(env);
  if (!config || config.error) return null;
  const texto = salidaDelComando(entrada), fallido = entrada.hook_event_name === 'PostToolUseFailure';
  if (nota.ps) return recordar(nota.acciones, texto, config, fallido);
  const consultar = crearConsulta(medio, LIMITE_DESPUES_MS);
  const partes = [despuesDeRamas(nota.acciones.filter((a) => a.tipo === 'rama'), nota.inicio, config, consultar)];
  // Si el comando falló y no hay enlace, lo normal es que no se haya creado nada.
  if (nota.acciones.some((a) => a.tipo === 'issue') && !(fallido && !enlaces(texto, 'issues').size)) partes.push(despuesDeIssues(texto, config, consultar));
  if (nota.acciones.some((a) => a.tipo === 'pr') && !(fallido && !enlaces(texto, 'pull').size)) partes.push(despuesDePr(texto, config, consultar));
  const lineas = partes.flatMap((p) => p.lineas), fallas = partes.flatMap((p) => p.fallas);
  if (fallas.length) lineas.push(`Quedó sin hacer: ${fallas.join('; ')}. El trabajo sigue; hazlo a mano cuando se pueda.`);
  return lineas.length ? { aviso: `Tablero: ${lineas.join('\n')}` } : null;
}

// -------------------------------------------------------------------- entrada

// `gh` se puede cambiar en las pruebas.
export function procesar(entrada, env = process.env, gh = ejecutarGh) {
  // Los agentes del ciclo y las sesiones de issues-automaticas no toman issues:
  // lo hace quien los lanza, con sus propias etiquetas.
  if (env.CICLO_TURNO === '1' || env.ISSUES_AUTOMATICAS === '1') return '';
  if (entrada?.tool_name !== 'Bash' && entrada?.tool_name !== 'PowerShell') return '';
  const evento = entrada.hook_event_name;
  const r = evento === 'PreToolUse' ? antes(entrada, { env, gh }) : evento === 'PostToolUse' || evento === 'PostToolUseFailure' ? despues(entrada, { env, gh }) : null;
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
  } else {
    // Un error del gancho nunca detiene el trabajo.
    let entrada = null, respuesta = '';
    try { entrada = JSON.parse(readFileSync(0, 'utf8')); } catch { /* la entrada no sirve */ }
    try { respuesta = procesar(entrada); } catch (error) {
      respuesta = JSON.stringify({ hookSpecificOutput: { hookEventName: entrada?.hook_event_name, additionalContext: `Tablero: el gancho falló y no actualizó nada (${enUnaLinea(error.message)}).` } });
    }
    if (respuesta) process.stdout.write(`${respuesta}\n`);
  }
}
