import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

export const LIMITE_LLAMADA_MS = 15000;
export const LIMITE_TOTAL_MS = 40000;
const MOTIVO_FUSION = 'Escribe la fusión sola y completa: gh pr merge <número> -R <dueño>/<repo> --merge. Si antes hay un push, va en otro comando.';
const MOTIVO_API = 'No uses gh api para fusionar. Usa gh pr merge <número> -R <dueño>/<repo> --merge cuando el CI esté en verde.';
const ASK_VIEW = 'No se pudo consultar el PR con gh. Revisa el CI en GitHub antes de fusionar.';
const ASK_CHECKS = 'No se pudieron consultar los chequeos del PR. Revisa el CI en GitHub antes de fusionar.';
const ASK_LISTA = 'gh devolvió una lista de chequeos inesperada. Revisa el CI en GitHub antes de fusionar.';
const ASK_DATOS = 'gh devolvió una respuesta inesperada. Revisa el CI en GitHub antes de fusionar.';
const ASK_BUCKET = 'gh devolvió un estado de chequeo desconocido. Revisa el CI en GitHub antes de fusionar.';
const ASK_SIN_PASS = 'Ningún chequeo de GitHub Actions está en pass. Revisa el CI en GitHub antes de fusionar.';
const ASK_FLUJOS = 'No se pudieron consultar los flujos del PR con gh. Revisa el CI en GitHub antes de fusionar.';
const AVISO_SUITE = 'No se pudo revisar si GitHub ya corre la suite. El comando sigue.';
const AVISO_CHECKS = 'No se pudieron consultar los chequeos del PR. El comando sigue.';
const AVISO_LISTA = 'No se pudieron leer los chequeos del PR. El comando sigue.';
const AVISO_BUCKET = 'gh devolvió un estado de chequeo desconocido. El comando sigue.';
const AVISO_SIN_ACCIONES = 'El PR abierto no tiene chequeos de GitHub Actions. El comando sigue.';
const AVISO_OMITIDOS = 'Los chequeos de GitHub Actions están omitidos. El comando sigue.';
const DENY_SUITE = 'GitHub Actions ya corre la suite completa en este PR. En el PC corre solo las pruebas de lo que cambió.';
const SIN_DECISION = { tipo: 'none' };
const ORDEN_PRUEBA = /^(?:npm[ \t]+(?:test|t)\b|npm[ \t]+run[ \t]+test[\w:.-]*|(?:npx[ \t]+)?(?:playwright[ \t]+test|vitest|jest)\b|pytest\b|node[ \t]+--test\b)/;
const PRE_ORDEN = /^[ \t]*(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|[^\s;|&]*)[ \t]*)*/;
const TERMINADOR = /[;&|\r\n)]|\d*[<>]/;
const CONSULTA_FLUJOS = 'query($dueno:String!,$nombre:String!,$rama:String!,$base:String!){repository(owner:$dueno,name:$nombre){rama:object(expression:$rama){...flujos} base:object(expression:$base){...flujos}}} fragment flujos on Tree{entries{name object{... on Blob{text}}}}';
const BUCKETS = new Set(['pass', 'fail', 'pending', 'skipping', 'cancel']);
const ask = (motivo) => ({ tipo: 'ask', motivo });
const deny = (motivo) => ({ tipo: 'deny', motivo });
const aviso = (motivo) => ({ tipo: 'aviso', motivo });
// La forma de un heredoc que solo guarda texto, armada con lo permitido. Fuera
// quedan las comillas invertidas, \ # < ( y lo que puede seguir abierto en otra
// línea y cambiar cómo se lee la siguiente: `${a-`, `$'` y `a[`.
const CAMBIA_LECTURA = String.raw`\x60\\#<(`;
const VARIABLE = String.raw`\$(?=\w)|\$\{\w+\}`;
const EN_DOBLES = String.raw`(?:[^"$${CAMBIA_LECTURA}]|${VARIABLE})*`;
const TRAMO = String.raw`(?:[^'"$\[${CAMBIA_LECTURA}]|(?<!\w)\[|${VARIABLE}|"${EN_DOBLES}"|'[^'${CAMBIA_LECTURA}]*')*`;
const DE_TEXTO = String.raw`\.(?:md|txt)`;
const DESTINO = String.raw`>>?[ \t]*(?:"${EN_DOBLES}${DE_TEXTO}"|'[^']*${DE_TEXTO}'|(?:[\w./:~-]|${VARIABLE})+${DE_TEXTO})`;
const MARCA = String.raw`<<[ \t]*(?:'(\w+)'|"(\w+)")`;
const LINEA_SIMPLE = new RegExp(`^${TRAMO}$`);
const CABECERA_DE_TEXTO = new RegExp(String.raw`^(?:${TRAMO}(?:&&|;))?[ \t]*cat[ \t]*(?:${DESTINO}[ \t]*${MARCA}|${MARCA}[ \t]*${DESTINO})[ \t]*$`);

// Con la marca entre comillas la terminal no ejecuta nada del cuerpo, y `cat`
// solo lo guarda: no se revisa. Desde lo que no se entiende, se revisa todo.
function sinTextoDeHeredoc(comando) {
  // El bash de Git para Windows descarta todo `\r`: con uno, `E\rOF` cierra el
  // heredoc y lo que sigue se ejecuta. Se revisa entero.
  if (comando.includes('\r')) return comando;
  const lineas = comando.split('\n'), revisadas = [];
  let i = 0;
  while (i < lineas.length) {
    const cabecera = CABECERA_DE_TEXTO.exec(lineas[i]);
    if (!cabecera) {
      if (!LINEA_SIMPLE.test(lineas[i])) break;
      revisadas.push(lineas[i++]);
      continue;
    }
    const cierre = lineas.indexOf(cabecera.slice(1).find(Boolean), i + 1);
    if (cierre < 0) break;
    revisadas.push(lineas[i]);
    i = cierre + 1;
  }
  return [...revisadas, ...lineas.slice(i)].join('\n');
}

function inicios(comando) {
  const rangos = [];
  const reEnvoltorio = /(?:-c|-lc|-Command)[ \t]+(["'])([\s\S]*?)\1/g;
  let e;
  while ((e = reEnvoltorio.exec(comando))) {
    const largo = e[2].length, ini = e.index + e[0].length - largo - 1;
    rangos.push({ ini, fin: ini + largo });
  }
  const posiciones = [0];
  const reSep = /[;&|({\`\r\n]|[ \t]--[ \t]|(?:-c|-lc|-Command)[ \t]+["']/g;
  let m;
  while ((m = reSep.exec(comando))) posiciones.push(m.index + m[0].length);
  return posiciones.map((pos) => ({ pos, limite: (rangos.filter((r) => pos >= r.ini && pos < r.fin).sort((a, b) => a.fin - a.ini - (b.fin - b.ini))[0] ?? {}).fin ?? null }));
}

// `gh pr merge` con o sin opciones en medio (`gh -R x pr merge`). Va por palabras
// y no con una expresión regular, para que un comando largo no la demore.
function esFusion(orden) {
  const palabras = orden.split(/[;&|<>\r\n]/, 1)[0].trim().split(/[ \t]+/);
  if (!/^gh(?:\.exe)?$/.test(palabras[0])) return false;
  const propias = [];
  for (let i = 1; i < palabras.length && propias.length < 2; i++) {
    if (palabras[i] === '-R' || palabras[i] === '--repo') i++;
    else if (!palabras[i].startsWith('-')) propias.push(palabras[i].replace(/["'`)}]+$/, ''));
  }
  return propias[0] === 'pr' && propias[1] === 'merge';
}
function ordenesFusion(comando) {
  const halladas = [];
  for (const { pos } of inicios(comando)) {
    const resto = comando.slice(pos), pre = PRE_ORDEN.exec(resto);
    const orden = resto.slice(pre[0].length);
    if (!esFusion(orden) || /^gh(?:\.exe)?[ \t]+pr[ \t]+merge[ \t]+(?:--help|-h)[ \t]*(?:$|[;&|\r\n])/.test(orden)) continue;
    halladas.push(pos + pre[0].length);
  }
  return halladas;
}

function hayApiFusion(comando) {
  for (const { pos } of inicios(comando)) {
    const resto = comando.slice(pos), desde = resto.slice(PRE_ORDEN.exec(resto)[0].length);
    if (/^gh(?:\.exe)?[ \t]+api\b/.test(desde) && /\bpulls\/\d+\/merge\b|mergePullRequest/.test(resto)) return true;
  }
  return false;
}

function formaAceptada(comando) {
  const m = /^[ \t]*gh[ \t]+pr[ \t]+merge[ \t]+(\d+)[ \t]+(?:-R[ \t]+|--repo[ \t]+|--repo=)([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)((?:[ \t]+(?:-m|--merge|-s|--squash|-r|--rebase|-d|--delete-branch))*)([\s\S]*)$/.exec(comando);
  if (!m) return null;
  const resto = m[4];
  if (!/^[ \t]*(?:$|[;&|\r\n]|\d?>>?|\d?>&\d+|\d?>&-)/.test(resto) || ordenesFusion(resto).length) return null;
  return { numero: m[1], repo: m[2] };
}

function mencionaPullRequest(texto) {
  return texto.split(/\r?\n/).some((linea) => {
    // `github.event.pull_request` y lo que va después de ` #` no son disparadores.
    return /(?<![.\w])pull_request(?:_target)?(?![.\w])/.test(linea.replace(/(?:^|\s)#.*$/, ''));
  });
}
// Sin `npx`, sin el `run` de vitest y sin las opciones que no recortan la corrida.
function sinAdornos(texto) {
  const orden = texto.trim().replace(/\s+/g, ' ').replace(/^npx /, '').replace(/^vitest run(?= |$)/, 'vitest');
  const fichas = orden.split(' '), salida = [];
  for (let i = 0; i < fichas.length; i++) {
    const f = fichas[i];
    if (f === '--' || f === '--silent' || f === '-s') continue;
    if (f === '--reporter' || f === '--workers' || f === '-j') { i++; continue; }
    if (f.startsWith('--reporter=') || f.startsWith('--workers=') || f.startsWith('-j')) continue;
    salida.push(f);
  }
  return salida.join(' ');
}
// El `(?<!...)` las mantiene lineales con miles de comillas seguidas.
const COMILLAS_FINALES = /(?<!["'])["']+$/;
const COLA_DE_COMILLAS = /(?<!["' ])["' ]+$/;
export function normalizarSuite(texto, scriptTest = null) {
  // Las órdenes llegan sin las comillas del final: aquí se quita toda la cola de
  // comillas y espacios (`x "" ""`), o no coincidirían con el script o el flujo.
  const s = sinAdornos(String(texto ?? '')).replace(/^npm (?:t|run test)(?= |$)/, 'npm test').replace(COLA_DE_COMILLAS, '');
  const guion = sinAdornos(String(scriptTest ?? ''));
  return guion && (s === guion.replace(COLA_DE_COMILLAS, '') || s.startsWith(`${guion} `)) ? `npm test${s.slice(guion.length)}` : s;
}
// Un `cd <ruta>` al principio cambia la carpeta de la suite (un worktree, otro
// repo). Una ruta que no se entiende deja la de la sesión.
export function carpetaDeSuite(comando, cwd, plataforma = process.platform) {
  const m = /^\s*cd[ \t]+(?:"([^"]+)"|'([^']+)'|([^\s;&|"']+))[ \t]*(?:&&|;|\r?\n)/.exec(comando);
  if (!m || typeof cwd !== 'string') return cwd;
  let ruta = m[1] ?? m[2] ?? m[3];
  if (m[2] === undefined) ruta = ruta.replace(/^(?:~|\$HOME|\$\{HOME\})(?=[\\/]|$)/, () => homedir());
  if (plataforma === 'win32') ruta = ruta.replace(/^\/([A-Za-z])(?:\/|$)/, '$1:/');
  return ruta.includes('$') ? cwd : resolve(cwd, ruta);
}
function encontrarRaiz(cwd) {
  if (typeof cwd !== 'string' || !cwd) return null;
  let dir;
  try { dir = resolve(cwd); } catch { return null; }
  for (;;) {
    if (existsSync(join(dir, '.git'))) return dir;
    const padre = dirname(dir);
    if (padre === dir) return null;
    dir = padre;
  }
}
function leerTexto(ruta) {
  const buf = readFileSync(ruta);
  const texto = buf.toString('utf8');
  if (texto.includes('\u0000')) throw new Error('binario');
  return texto.startsWith('\uFEFF') ? texto.slice(1) : texto;
}
function leerScriptTest(raiz) {
  const ruta = join(raiz, 'package.json');
  if (!existsSync(ruta)) return { scriptTest: null };
  try {
    const datos = JSON.parse(leerTexto(ruta));
    return { scriptTest: datos && datos.scripts && typeof datos.scripts.test === 'string' ? datos.scripts.test : null };
  } catch { return { scriptTest: null, problema: 'package.json' }; }
}
function flujosLocales(raiz) {
  const dir = join(raiz, '.github', 'workflows');
  if (!existsSync(dir)) return { flujos: [], problemas: [] };
  let nombres;
  try { nombres = readdirSync(dir).filter((n) => /\.(?:ya?ml)$/i.test(n)); } catch { return { flujos: [], problemas: ['.github/workflows'] }; }
  const flujos = [], problemas = [];
  for (const nombre of nombres) {
    try { const texto = leerTexto(join(dir, nombre)); if (mencionaPullRequest(texto)) flujos.push(texto); }
    catch { problemas.push(`.github/workflows/${nombre}`); }
  }
  return { flujos, problemas };
}
function ordenesDeLinea(linea) {
  let s = linea.replace(/(?:^|\s)#.*$/, '').trim();
  if (s.startsWith('- ')) s = s.slice(2).trim();
  if (/^run[ \t]*:/.test(s)) s = s.replace(/^run[ \t]*:[ \t]*/, '');
  if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) s = s.slice(1, -1).trim();
  return ordenesSuite(s);
}
function suitesDeFlujos(flujos, scriptTest) {
  const suites = new Set();
  for (const texto of flujos) {
    for (const linea of texto.split(/\r?\n/)) {
      for (const orden of ordenesDeLinea(linea)) suites.add(normalizarSuite(orden, scriptTest));
    }
  }
  return suites;
}
function ordenesSuite(comando) {
  const resultado = [];
  for (const { pos, limite } of inicios(comando)) {
    const tramo = comando.slice(pos, limite ?? comando.length);
    const desde = tramo.slice(PRE_ORDEN.exec(tramo)[0].length);
    if (!ORDEN_PRUEBA.test(desde)) continue;
    const corte = desde.search(TERMINADOR);
    // `inicios` a veces empareja una comilla que no es la del envoltorio y la
    // de cierre queda pegada a la orden.
    resultado.push((corte < 0 ? desde : desde.slice(0, corte)).trim().replace(COMILLAS_FINALES, ''));
  }
  return resultado;
}

function ejecutarGhPorDefecto(args, cwd, limiteMs, env) {
  const ruta = env.GANCHO_GH, conNode = Boolean(ruta && /\.(?:mjs|js)$/i.test(ruta));
  const r = spawnSync(conNode ? process.execPath : ruta || 'gh', conNode ? [ruta, ...args] : args, {
    cwd, encoding: 'utf8', windowsHide: true, timeout: limiteMs, maxBuffer: 10 * 1024 * 1024, env,
  });
  return { status: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', error: r.error, signal: r.signal };
}
function crearEjecutor(opciones, env) {
  const limiteLlamada = opciones.limiteLlamadaMs ?? LIMITE_LLAMADA_MS, limiteTotal = opciones.limiteTotalMs ?? LIMITE_TOTAL_MS;
  const ahora = opciones.ahora ?? Date.now, inicio = ahora();
  const ejecutar = opciones.ejecutarGh ?? ((args, cwd, limite) => ejecutarGhPorDefecto(args, cwd, limite, env));
  return (args, cwd) => {
    const restante = limiteTotal - (ahora() - inicio);
    if (restante <= 0) return { status: null, stdout: '', stderr: '', error: new Error('tiempo total agotado') };
    const limite = Math.max(1, Math.min(limiteLlamada, restante));
    let r;
    try { r = ejecutar(args, cwd, limite); } catch (error) { return { status: null, stdout: '', stderr: '', error }; }
    if (ahora() - inicio >= limiteTotal) return { ...r, error: r.error ?? new Error('tiempo total agotado') };
    return r;
  };
}
const fallo = (r) => Boolean(r.error || r.signal);
function leerListaChequeos(r) {
  const salida = String(r.stdout ?? '').trim();
  if (salida) {
    try { const lista = JSON.parse(salida); return Array.isArray(lista) ? { lista } : { error: 'lista inválida' }; }
    catch { return { error: 'json inválido' }; }
  }
  if (r.status !== 0 && /no checks reported on the '[^']*' branch/i.test(String(r.stderr ?? ''))) return { lista: [] };
  return { error: 'sin salida' };
}
function validarChequeos(lista) {
  const todos = [];
  for (const ch of lista) { if (!ch || typeof ch !== 'object' || !BUCKETS.has(ch.bucket)) return null; todos.push({ nombre: String(ch.name ?? ch.workflow ?? ''), bucket: ch.bucket, workflow: ch.workflow }); }
  return todos;
}

// Lleva siempre -R, así que no depende de la carpeta, que puede ya no existir.
function revisarFusion(numero, repo, correr) {
  const vista = correr(['pr', 'view', numero, '-R', repo, '--json', 'number,state,headRefOid,baseRefName']);
  if (fallo(vista) || vista.status !== 0) return ask(ASK_VIEW);
  let datos;
  try { datos = JSON.parse(vista.stdout); } catch { datos = null; }
  if (!datos || typeof datos !== 'object' || typeof datos.state !== 'string') return ask(ASK_DATOS);
  if (datos.state !== 'OPEN') return SIN_DECISION;
  const chequeos = correr(['pr', 'checks', numero, '-R', repo, '--json', 'name,bucket,workflow']);
  if (fallo(chequeos)) return ask(ASK_CHECKS);
  const lectura = leerListaChequeos(chequeos);
  if (!lectura.lista) return ask(ASK_LISTA);
  const todos = validarChequeos(lectura.lista);
  if (!todos) return ask(ASK_BUCKET);
  const fallidos = todos.filter((c) => c.bucket === 'fail' || c.bucket === 'cancel');
  if (fallidos.length) return deny(`Fallaron los chequeos: ${fallidos.map((c) => c.nombre).join(', ')}. Corrige y empuja antes de fusionar.`);
  if (todos.some((c) => c.bucket === 'pending')) return deny(`El CI aún no termina. Espera con: gh pr checks ${numero} -R ${repo} --watch`);
  const acciones = todos.filter((c) => c.workflow);
  if (acciones.length === 0) return revisarFlujos(repo, datos, correr);
  return acciones.some((c) => c.bucket === 'pass') ? SIN_DECISION : ask(ASK_SIN_PASS);
}
function revisarFlujos(repo, { headRefOid: oid, baseRefName: base }, correr) {
  if (typeof oid !== 'string' || !oid || typeof base !== 'string' || !base) return ask(ASK_DATOS);
  const [dueno, nombre] = repo.split('/');
  const grafo = correr(['api', 'graphql', '-f', `query=${CONSULTA_FLUJOS}`, '-f', `dueno=${dueno}`, '-f', `nombre=${nombre}`,
    '-f', `rama=${oid}:.github/workflows`, '-f', `base=${base}:.github/workflows`]);
  if (fallo(grafo) || grafo.status !== 0) return ask(ASK_FLUJOS);
  let cuerpo;
  try { cuerpo = JSON.parse(grafo.stdout); } catch { cuerpo = null; }
  const nodoRepo = cuerpo && cuerpo.data && cuerpo.data.repository;
  if (!nodoRepo || typeof nodoRepo !== 'object') return ask(ASK_DATOS);
  const enRama = correEnPr(nodoRepo.rama), enBase = correEnPr(nodoRepo.base);
  if (enRama === null || enBase === null) return ask(ASK_DATOS);
  if (enRama) return deny('Las corridas de GitHub Actions aún no han empezado. Espera a que aparezcan en gh pr checks antes de fusionar.');
  if (enBase) return deny('La rama es anterior al CI del repositorio y no tiene corridas. Trae la rama principal a la del PR, súbela y espera el CI.');
  return SIN_DECISION;
}
// true si algún flujo de la carpeta corre en los PR; null si no se puede saber.
function correEnPr(carpeta) {
  if (carpeta === null) return false;
  if (!carpeta || !Array.isArray(carpeta.entries)) return null;
  const flujos = carpeta.entries.filter((e) => e && typeof e.name === 'string' && /\.(?:ya?ml)$/i.test(e.name));
  if (flujos.some((e) => typeof e.object?.text !== 'string')) return null;
  return flujos.some((e) => mencionaPullRequest(e.object.text));
}
function revisarSuite(comando, cwdSesion, correr) {
  const cwd = carpetaDeSuite(comando, cwdSesion);
  const raiz = encontrarRaiz(cwd);
  if (!raiz) return SIN_DECISION;
  const ordenes = ordenesSuite(comando);
  if (!ordenes.length) return SIN_DECISION;
  const paquete = leerScriptTest(raiz), locales = flujosLocales(raiz);
  const suites = suitesDeFlujos(locales.flujos, paquete.scriptTest);
  const coincide = ordenes.some((orden) => suites.has(normalizarSuite(orden, paquete.scriptTest)));
  if (!coincide) {
    const problemas = [...(paquete.problema ? [paquete.problema] : []), ...locales.problemas];
    if (!problemas.length) return SIN_DECISION;
    return aviso(`No se pudo revisar la suite: no se pudo leer ${problemas.join(', ')}. El comando sigue.`);
  }
  const vista = correr(['pr', 'view', '--json', 'number,state'], cwd);
  if (fallo(vista)) return aviso(AVISO_SUITE);
  if (vista.status !== 0) return /no pull requests found for branch/i.test(String(vista.stderr ?? '')) ? SIN_DECISION : aviso(AVISO_SUITE);
  let pr;
  try { pr = JSON.parse(vista.stdout); } catch { pr = null; }
  if (!pr || typeof pr !== 'object' || typeof pr.state !== 'string' || pr.number === undefined || pr.number === null) return aviso(AVISO_SUITE);
  if (pr.state !== 'OPEN') return SIN_DECISION;
  const chequeos = correr(['pr', 'checks', String(pr.number), '--json', 'name,bucket,workflow'], cwd);
  if (fallo(chequeos)) return aviso(AVISO_CHECKS);
  const lectura = leerListaChequeos(chequeos);
  if (!lectura.lista) return aviso(AVISO_LISTA);
  const todos = validarChequeos(lectura.lista);
  if (!todos) return aviso(AVISO_BUCKET);
  const acciones = todos.filter((c) => c.workflow);
  if (acciones.length === 0) return aviso(AVISO_SIN_ACCIONES);
  if (acciones.some((c) => c.bucket === 'fail' || c.bucket === 'cancel')) return SIN_DECISION;
  if (acciones.some((c) => c.bucket === 'pass' || c.bucket === 'pending')) return deny(DENY_SUITE);
  return aviso(AVISO_OMITIDOS);
}
function salida(decisiones) {
  const elegida = decisiones.find((d) => d && d.tipo === 'deny') ?? decisiones.find((d) => d && d.tipo === 'ask') ?? decisiones.find((d) => d && d.tipo === 'aviso');
  if (!elegida) return '';
  const base = { hookEventName: 'PreToolUse' };
  const cuerpo = elegida.tipo === 'aviso' ? { ...base, additionalContext: elegida.motivo } : { ...base, permissionDecision: elegida.tipo, permissionDecisionReason: elegida.motivo };
  return JSON.stringify({ hookSpecificOutput: cuerpo });
}
export function procesar(entrada, opciones = {}) {
  if (!entrada || typeof entrada !== 'object') return '';
  if (entrada.tool_name !== 'Bash' && entrada.tool_name !== 'PowerShell') return '';
  const datos = entrada.tool_input;
  if (!datos || typeof datos !== 'object' || typeof datos.command !== 'string') return '';
  // PowerShell no tiene heredocs: ahí esa forma puede rodear una orden que sí corre.
  const comando = entrada.tool_name === 'Bash' ? sinTextoDeHeredoc(datos.command) : datos.command; if (!comando.trim()) return '';
  if (hayApiFusion(comando)) return salida([deny(MOTIVO_API)]);
  const env = opciones.env ?? process.env, correr = crearEjecutor(opciones, env), decisiones = [];
  if (ordenesFusion(comando).length) {
    const aceptada = formaAceptada(comando);
    if (!aceptada) return salida([deny(MOTIVO_FUSION)]);
    const fusion = revisarFusion(aceptada.numero, aceptada.repo, correr);
    if (fusion.tipo === 'deny') return salida([fusion]);
    decisiones.push(fusion);
  }
  if (env.CICLO_TURNO !== '1') decisiones.push(revisarSuite(comando, entrada.cwd, correr));
  return salida(decisiones);
}
function esPrincipal() {
  try {
    const propio = realpathSync(fileURLToPath(import.meta.url));
    const lanzado = realpathSync(process.argv[1]);
    return process.platform === 'win32' ? propio.toLowerCase() === lanzado.toLowerCase() : propio === lanzado;
  } catch { return false; }
}
function principal() {
  let habiaFusion = false;
  try {
    let entrada;
    try { entrada = JSON.parse(readFileSync(0, 'utf8')); } catch { return; }
    if (entrada && entrada.tool_input && typeof entrada.tool_input.command === 'string') habiaFusion = ordenesFusion(entrada.tool_input.command).length > 0 || hayApiFusion(entrada.tool_input.command);
    const respuesta = procesar(entrada);
    if (respuesta) process.stdout.write(`${respuesta}\n`);
  } catch {
    if (habiaFusion) {
      process.stdout.write(`${JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask', permissionDecisionReason: 'No se pudo revisar el comando antes de fusionar. Revisa el CI en GitHub y vuelve a intentarlo.' } })}\n`);
    }
  }
}

if (esPrincipal()) principal();
