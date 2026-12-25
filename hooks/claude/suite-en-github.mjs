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
const DENY_SUITE = 'GitHub Actions ya corre la suite completa en este PR. En el PC corre solo las pruebas de lo que cambió. Si es el mensaje de un commit, pásalo con git commit -F <archivo>.';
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
function sinTextoDeHeredoc(comando, conMarca = true) {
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
    // Sin su cuerpo, el recorrido leería como suyo lo que sigue.
    revisadas.push(conMarca ? lineas[i] : lineas[i].replace(/<</g, '  '));
    i = cierre + 1;
  }
  return [...revisadas, ...lineas.slice(i)].join('\n');
}

const PROFUNDIDAD_MAXIMA = 20;
const ESCAPABLES = '$`"\\';
const SIN_COMILLA = '$`\\';
const MARCA_HEREDOC = /<<(-?)[ \t]*\\?(['"]?)([A-Za-z_][\w.-]*)\2/y;
const HERE_STRING = /@(['"])[ \t]*\r?\n/y;

// Desde `ini` hasta la comilla que cierra, o null. En `cortes` van las parejas que valen
// por una sola letra (`\"`, o `''` en PowerShell).
function entrecomillado(t, ini, cierre, { escape, escapables, doblada }) {
  const cortes = [];
  for (let i = ini; i < t.length; i++) {
    if (t[i] === escape) {
      if (escapables.includes(t[i + 1])) cortes.push({ de: i, a: i + 2, letra: t[i + 1] });
      i++;
    } else if (t[i] === cierre) {
      if (!doblada || t[i + 1] !== cierre) return { ini, fin: i, cortes };
      cortes.push({ de: i, a: i + 2, letra: cierre });
      i++;
    }
  }
  return null;
}

// `-c`, `-lc` o `-Command` justo antes de la comilla que abre en `q`.
function opcionAntes(t, q) {
  let j = q;
  while (t[j - 1] === ' ' || t[j - 1] === '\t') j--;
  return j < q ? ['-c', '-lc', '-Command'].find((o) => t.endsWith(o, j)) : undefined;
}

// Dónde empieza la línea que cierra un heredoc. Sin cierre, el cuerpo llega al final.
function finDeHeredoc(t, i, { tabs, marca }) {
  while (i < t.length) {
    const salto = t.indexOf('\n', i), linea = t.slice(i, salto < 0 ? t.length : salto);
    if ((tabs ? linea.replace(/^\t+/, '') : linea) === marca) return i;
    i += linea.length + 1;
  }
  return t.length;
}

// Lee `t` desde `i` como un comando y deja en `zonas` lo que se lee aparte: textos entre
// comillas y cuerpos de heredoc. Devuelve dónde sigue si unas comillas dobles no cierran,
// o -1.
function leerNivel(t, i, ps, zonas) {
  while (zonas.at(-1)?.ini >= i) zonas.pop();
  // En `pila` va lo abierto: comillas dobles (con `cortes`) o un paréntesis.
  const escape = ps ? '`' : '\\', heredocs = [], pila = [];
  const zona = (z, opcion) => { zonas.push({ ...z, opcion }); i = z.fin + 1; };
  while (i < t.length) {
    const c = t[i], tope = pila.at(-1), cortes = tope?.cortes;
    let z;
    if (c === '$' && t[i + 1] === '(') {
      pila.push({ de: i });
      i += 2;
    } else if (!ps && c === '`' && (z = entrecomillado(t, i + 1, c, { escape, escapables: cortes ? ESCAPABLES : SIN_COMILLA }))) {
      cortes?.push({ de: i, a: z.fin + 1, letra: 'x' });
      zona(z);
    } else if (cortes) {
      if (c === escape || (ps && c === '"' && t[i + 1] === c)) {
        if (ESCAPABLES.includes(t[i + 1])) cortes.push({ de: i, a: i + 2, letra: t[i + 1] });
        i += 2;
      } else if (c === '"') {
        pila.pop();
        zona({ ini: tope.de + 1, fin: i, cortes }, opcionAntes(t, tope.de));
      } else i++;
    } else if (c === escape) i += 2;
    else if (c === "'" && (z = entrecomillado(t, i + 1, c, { doblada: ps }))) zona(z, opcionAntes(t, i));
    else if (c === '"') pila.push({ de: i++, cortes: [] });
    else if (c === '#' && (i === 0 || /[\s;&|()]/.test(t[i - 1]))) {
      while (i < t.length && t[i] !== '\n') i++;
    } else if (ps && c === '@' && (HERE_STRING.lastIndex = i, z = HERE_STRING.exec(t))) {
      const ini = HERE_STRING.lastIndex, cierre = t.indexOf(`\n${z[1]}@`, ini - 1), fin = cierre < 0 ? t.length : cierre;
      zona({ ini, fin, cortes: [] });
      i = fin + 3;
    } else if (!ps && c === '<' && (MARCA_HEREDOC.lastIndex = i, z = MARCA_HEREDOC.exec(t))) {
      heredocs.push({ tabs: z[1] === '-', marca: z[3] });
      i = MARCA_HEREDOC.lastIndex;
    } else {
      i++;
      if (c === '\n') {
        for (const h of heredocs.splice(0)) {
          zona({ ini: i, fin: finDeHeredoc(t, i, h), cortes: [] });
          while (i < t.length && t[i - 1] !== '\n') i++;
        }
      } else if (c === '(') pila.push({ de: i - 1 });
      else if (c === ')') {
        pila.pop();
        pila.at(-1)?.cortes?.push({ de: tope.de, a: i, letra: 'x' });
      }
    }
  }
  return (pila.find((p) => p.cortes)?.de ?? -2) + 1;
}

// Los rangos de los envoltorios de `t`. `en[i]` es la posición en el comando de la letra
// `i` de `t`.
function envoltorios(t, en, ps, rangos, nivel = 0) {
  const zonas = [];
  // Una comilla sin pareja es texto: se sigue después de ella, con un tope de veces.
  for (let i = 0, veces = 0; i >= 0 && veces < PROFUNDIDAD_MAXIMA; veces++) i = leerNivel(t, i, ps, zonas);
  for (const { ini, fin, cortes, opcion } of zonas) {
    if (opcion) rangos.push({ ini: en[ini], fin: en[fin] });
    if (nivel === PROFUNDIDAD_MAXIMA) continue;
    let texto = '', desde = ini;
    const donde = new Int32Array(cortes.reduce((n, { de, a }) => n - (a - de) + 1, fin - ini + 1));
    for (const { de, a, letra } of [...cortes, { de: fin, a: fin, letra: '' }]) {
      donde.set(en.subarray(desde, de + 1), texto.length);
      texto += t.slice(desde, de) + letra;
      desde = a;
    }
    envoltorios(texto, donde, ps || opcion === '-Command', rangos, nivel + 1);
  }
}

function dondeEmpiezan(comando) {
  const posiciones = [0];
  const reSep = /[;&|({\`\r\n]|[ \t]--[ \t]|(?:-c|-lc|-Command)[ \t]+["']/g;
  let m;
  while ((m = reSep.exec(comando))) posiciones.push(m.index + m[0].length);
  return posiciones;
}

// Para cada posición, dónde termina el rango más corto que la contiene, o null. Los rangos
// no se cruzan: en orden, el último abierto es el más corto.
function limitesDe(posiciones, rangos) {
  const abiertos = [];
  let k = 0;
  rangos.sort((a, b) => a.ini - b.ini);
  return posiciones.map((pos) => {
    while (rangos[k]?.ini <= pos) abiertos.push(rangos[k++]);
    while (abiertos.at(-1)?.fin <= pos) abiertos.pop();
    return abiertos.at(-1)?.fin ?? null;
  });
}

// Cada posición, con sus límites según dos lecturas. El recorrido no conoce todas las
// formas de la terminal: lo que no entienda no puede quitar un rechazo de la otra.
function inicios(comando, { recorrido = comando, ps = false } = {}) {
  const rangos = [], recorridos = [];
  const reEnvoltorio = /(?:-c|-lc|-Command)[ \t]+(["'])([\s\S]*?)\1/g;
  let e;
  while ((e = reEnvoltorio.exec(comando))) {
    const largo = e[2].length, ini = e.index + e[0].length - largo - 1;
    rangos.push({ ini, fin: ini + largo });
  }
  envoltorios(recorrido, Int32Array.from({ length: recorrido.length + 1 }, (_, i) => i), ps, recorridos);
  // Con las comillas escapadas, dónde empieza un envoltorio solo lo sabe el recorrido.
  const posiciones = [...new Set([...dondeEmpiezan(comando), ...recorridos.map(({ ini }) => ini)])].sort((a, b) => a - b);
  const viejos = limitesDe(posiciones, rangos), nuevos = limitesDe(posiciones, recorridos);
  return posiciones.map((pos, i) => ({ pos, limites: new Set([viejos[i], nuevos[i]]) }));
}

// `gh pr merge` con o sin opciones en medio (`gh -R x pr merge`). Va por palabras
// y no con una expresión regular, para que un comando largo no la demore.
function esFusion(orden) {
  if (!/^[^\S\r\n]*gh/.test(orden)) return false;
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
  for (const pos of dondeEmpiezan(comando)) {
    const resto = comando.slice(pos), pre = PRE_ORDEN.exec(resto);
    const orden = resto.slice(pre[0].length);
    if (!esFusion(orden) || /^gh(?:\.exe)?[ \t]+pr[ \t]+merge[ \t]+(?:--help|-h)[ \t]*(?:$|[;&|\r\n])/.test(orden)) continue;
    halladas.push(pos + pre[0].length);
  }
  return halladas;
}

function hayApiFusion(comando) {
  for (const pos of dondeEmpiezan(comando)) {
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
export function normalizarSuite(texto, scriptTest = null) {
  const s = sinAdornos(String(texto ?? '')).replace(/^npm (?:t|run test)(?= |$)/, 'npm test');
  const guion = sinAdornos(String(scriptTest ?? ''));
  return guion && (s === guion || s.startsWith(`${guion} `)) ? `npm test${s.slice(guion.length)}` : s;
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
function ordenesSuite(comando, comoLeer) {
  const resultado = [];
  for (const { pos, limites } of inicios(comando, comoLeer)) {
    for (const limite of limites) {
      const tramo = comando.slice(pos, limite ?? comando.length);
      const desde = tramo.slice(PRE_ORDEN.exec(tramo)[0].length);
      if (!ORDEN_PRUEBA.test(desde)) continue;
      const corte = desde.search(TERMINADOR);
      resultado.push((corte < 0 ? desde : desde.slice(0, corte)).trim());
    }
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
function revisarSuite(comando, comoLeer, cwdSesion, correr) {
  const cwd = carpetaDeSuite(comando, cwdSesion);
  const raiz = encontrarRaiz(cwd);
  if (!raiz) return SIN_DECISION;
  const ordenes = ordenesSuite(comando, comoLeer);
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
  if (env.CICLO_TURNO !== '1') {
    const ps = entrada.tool_name === 'PowerShell', comoLeer = { ps, recorrido: ps ? comando : sinTextoDeHeredoc(datos.command, false) };
    decisiones.push(revisarSuite(comando, comoLeer, entrada.cwd, correr));
  }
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
