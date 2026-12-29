// Lee un comando de Bash o PowerShell y dice qué ramas, issues y PR crearía, y qué
// PR fusionaría o issues cerraría, sin ejecutar nada. Separa las órdenes como lo hace
// la terminal: un texto entre comillas, un comentario o el cuerpo de un heredoc no son
// órdenes.

import { homedir } from 'node:os';
import { statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';

const ESPACIO = /[ \t\r]/;
const CORTE = /[\s;&|()<>]/;
const PROFUNDIDAD_MAXIMA = 20;

// Devuelve una lista plana: { palabras, previo, sigue } por cada orden, con el
// operador que tiene a cada lado, y { abre, previo } o { cierra } alrededor de lo que corre
// en su propia subshell (con `sustitucion` si es un `$(...)`). Una palabra es una lista de
// partes: { texto }, { variable } o { desconocida }, que con `de` guarda la orden
// de un `$(...)`.
export function separar(texto, ps = false) {
  const salida = [], heredocs = [];
  const escape = ps ? '`' : '\\';
  let i = 0;

  function saltarHeredocs() {
    for (const { fin, tabs } of heredocs.splice(0)) {
      while (i < texto.length) {
        const salto = texto.indexOf('\n', i), hasta = salto < 0 ? texto.length : salto;
        let linea = texto.slice(i, hasta).replace(/\r$/, '');
        i = hasta + (salto < 0 ? 0 : 1);
        if (tabs) linea = linea.replace(/^\t+/, '');
        if (linea === fin) break;
      }
    }
  }
  function subshell(cierre, nivel, previo = null) {
    salida.push({ abre: true, previo, sustitucion: previo === null });
    leer(cierre, nivel + 1);
    salida.push({ cierra: true });
  }
  // `$...` a partir de i. En Bash, el acento grave también es una sustitución.
  function expansion(partes, nivel) {
    if (texto[i] === '`') { i++; subshell('`', nivel); partes.push({ desconocida: true }); return; }
    if (texto.startsWith('$((', i)) {
      let abiertos = 0;
      for (i++; i < texto.length; i++) {
        if (texto[i] === '(') abiertos++;
        else if (texto[i] === ')' && --abiertos === 0) { i++; break; }
      }
      partes.push({ desconocida: true });
      return;
    }
    if (texto[i + 1] === '(') {
      const desde = i += 2;
      subshell(')', nivel);
      partes.push({ desconocida: true, de: texto.slice(desde, i - 1) });
      return;
    }
    const m = /^\$(?:\{((?:env:)?\w+)\}|((?:env:)?[A-Za-z_]\w*))/.exec(texto.slice(i, i + 200));
    if (m) { i += m[0].length; partes.push({ variable: m[1] ?? m[2] }); return; }
    if (texto[i + 1] === '{') {
      const fin = texto.indexOf('}', i);
      i = fin < 0 ? texto.length : fin + 1;
      partes.push({ desconocida: true });
      return;
    }
    if (/[\d?!#@*$-]/.test(texto[i + 1] ?? '')) { i += 2; partes.push({ desconocida: true }); return; }
    i++;
    partes.push({ texto: '$' });
  }
  function palabra(nivel, cierre) {
    const partes = [];
    const poner = (t, citada = false) => partes.push({ texto: t, ...(citada && { citada }) });
    while (i < texto.length) {
      const c = texto[i];
      if (c === cierre || CORTE.test(c)) break;
      if (ps && c === '@' && /^@["'][ \t]*\r?\n/.test(texto.slice(i, i + 80))) {
        const fin = texto.indexOf(`\n${texto[i + 1]}@`, i);
        i = fin < 0 ? texto.length : fin + 3;
        partes.push({ desconocida: true });
        continue;
      }
      if (c === escape) {
        if (texto[i + 1] === '\n') i += 2;
        else if (texto.startsWith('\r\n', i + 1)) i += 3;
        else { poner(texto[i + 1] ?? ''); i += 2; }
      } else if (c === "'" || (!ps && c === '$' && texto[i + 1] === "'")) {
        const conEscapes = c === '$';
        i += conEscapes ? 2 : 1;
        let t = '';
        while (i < texto.length) {
          if (conEscapes && texto[i] === '\\') { t += texto[i + 1] ?? ''; i += 2; continue; }
          if (texto[i] === "'") {
            if (!ps || texto[i + 1] !== "'") break;
            i++;
          }
          t += texto[i++];
        }
        i++;
        poner(t, true);
      } else if (c === '"') {
        i++;
        poner('', true);
        while (i < texto.length && texto[i] !== '"') {
          if (texto[i] === escape) {
            // En Bash, dentro de comillas dobles, la barra solo escapa estos.
            if (ps || /["\\$`\n]/.test(texto[i + 1] ?? '')) { if (texto[i + 1] !== '\n') poner(texto[i + 1] ?? ''); i += 2; }
            else { poner('\\'); i++; }
          } else if (texto[i] === '$' || (!ps && texto[i] === '`')) expansion(partes, nivel);
          else {
            const desde = i;
            while (i < texto.length && texto[i] !== '"' && texto[i] !== '$' && texto[i] !== '`' && texto[i] !== escape) i++;
            // En PowerShell el acento es el escape: el bucle de arriba ya lo separó.
            poner(texto.slice(desde, i));
          }
        }
        i++;
      } else if (c === '$' || (!ps && c === '`')) expansion(partes, nivel);
      else { poner(c); i++; }
    }
    return partes;
  }
  function redireccion(nivel, cierre) {
    if (/^[<>]\(/.test(texto.slice(i, i + 2))) { i += 2; subshell(')', nivel); return; }
    const operador = /^(?:<<<|<<-?|<>|<&|>>|>\||>&|[<>])/.exec(texto.slice(i, i + 3))[0];
    i += operador.length;
    while (i < texto.length && ESPACIO.test(texto[i])) i++;
    const destino = palabra(nivel, cierre);
    if (/^<<-?$/.test(operador)) heredocs.push({ fin: destino.map((p) => p.texto ?? '').join(''), tabs: operador === '<<-' });
  }
  function leer(cierre, nivel) {
    let palabras = [], previo = ';', huboAlgo = false;
    const terminar = (operador = ';') => {
      if (palabras.length) salida.push({ palabras, previo, sigue: operador });
      // Un salto de línea después de `&&` no lo termina.
      if (palabras.length || huboAlgo || operador !== ';') previo = operador;
      palabras = [];
      huboAlgo = false;
    };
    // Un texto con cientos de paréntesis abiertos no es un comando que interese.
    if (nivel > PROFUNDIDAD_MAXIMA) { i = texto.length; return; }
    while (i < texto.length) {
      const c = texto[i];
      if (c === cierre) { i++; break; }
      if (ESPACIO.test(c)) i++;
      else if (c === '\n') { terminar(); i++; saltarHeredocs(); }
      else if (ps && texto.startsWith('<#', i)) { const fin = texto.indexOf('#>', i); i = fin < 0 ? texto.length : fin + 2; }
      else if (c === '#') { while (i < texto.length && texto[i] !== '\n') i++; }
      else if (c === '&' && texto[i + 1] === '>') { i++; redireccion(nivel, cierre); }
      else if (!ps && texto.startsWith('|&', i)) { terminar('|'); i += 2; }
      else if (c === ';' || c === '&' || c === '|') {
        const operador = texto[i + 1] === c && c !== ';' ? c + c : c;
        terminar(operador);
        i += operador.length;
      } else if (ps && (c === '{' || c === '}')) { terminar(); i++; }
      else if (ps && c === '(' && palabras.length) { i++; subshell(')', nivel); palabras.push([{ desconocida: true }]); }
      else if (c === '(') {
        // `lista=(a b)` es un arreglo, no una subshell con la orden `a b`.
        const esArreglo = palabras.length > 0 && (palabras.at(-1).at(-1)?.texto ?? '').endsWith('=') && texto[i - 1] === '=';
        const marca = salida.length;
        // `f()` define una función: sin la orden `f` delante, queda la subshell vacía.
        if (!esArreglo) { if (texto[i + 1] === ')') palabras = []; terminar(); }
        i++;
        subshell(')', nivel, previo);
        huboAlgo = true;
        if (esArreglo) salida.length = marca;
      } else if (c === ')') { terminar(); i++; }
      else if (c === '<' || c === '>') redireccion(nivel, cierre);
      else {
        const p = palabra(nivel, cierre);
        const descriptor = p.every((x) => /^\d$/.test(x.texto ?? '')) && /[<>]/.test(texto[i] ?? '');
        if (p.length && !descriptor) palabras.push(p);
      }
    }
    terminar();
  }
  leer(null, 0);
  return salida;
}

const RESERVADAS = new Set(['then', 'do', 'else', 'elif', 'if', 'while', 'until', 'fi', 'done', 'esac', '!', '{', '}', 'time', 'command', 'builtin', 'exec', 'nohup', 'sudo', 'env', 'export']);
// Con cualquiera de estas, un `cd` que venga después pudo no correr, correr varias
// veces o quedar en otra subshell.
const COMPUESTAS = new Set(['if', 'while', 'until', 'for', 'select', 'case', 'function', 'coproc', '{']);
const BUCLES = new Set(['while', 'until', 'for', 'select']);
// Dejan variables con un valor que no está en el comando.
const CAMBIAN_VARIABLES = new Set(['read', 'mapfile', 'readarray', 'local', 'declare', 'typeset', 'readonly', 'unset', 'for', 'select', 'let', 'getopts', 'printf']);
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash']);

const esCarpetaReal = (ruta) => { try { return statSync(ruta).isDirectory(); } catch { return false; } };

function carpetaNueva(base, ruta) {
  if (typeof ruta !== 'string') return null;
  let r = ruta.replace(/^~(?=[\\/]|$)/, () => homedir());
  if (process.platform === 'win32') r = r.replace(/^\/([A-Za-z])(?=\/|$)/, '$1:/');
  if (isAbsolute(r)) return resolve(r);
  return base === null ? null : resolve(base, r);
}

// Las formas de crear una rama. `crean` llevan el nombre de la nueva, `conValor` una
// palabra más y `solas` nada (`--track` y las que terminan en `=` admiten un valor
// pegado). Con una opción que no esté aquí, el comando no cuenta como crear una rama.
const FORMAS = {
  switch: {
    crean: ['-c', '-C', '--create', '--force-create', '--orphan'], conValor: ['--conflict'],
    solas: ['-q', '--quiet', '-f', '--force', '--discard-changes', '-m', '--merge', '-t', '--track', '--track=', '--no-track', '--guess', '--no-guess', '--progress', '--no-progress', '--ignore-other-worktrees', '--recurse-submodules', '--recurse-submodules=', '--no-recurse-submodules'],
  },
  checkout: {
    crean: ['-b', '-B', '--orphan'], conValor: ['--conflict'],
    solas: ['-q', '--quiet', '-f', '--force', '-m', '--merge', '-t', '--track', '--track=', '--no-track', '--guess', '--no-guess', '--progress', '--no-progress', '--ignore-other-worktrees', '--recurse-submodules', '--recurse-submodules=', '--no-recurse-submodules'],
  },
  worktree: {
    crean: ['-b', '-B'], conValor: ['--reason'],
    solas: ['-q', '--quiet', '-f', '--force', '--checkout', '--no-checkout', '--lock', '--track', '--no-track', '--guess-remote', '--no-guess-remote', '--relative-paths', '--no-relative-paths'],
  },
  branch: {
    crean: [], conValor: [],
    solas: ['-q', '--quiet', '-f', '--force', '-t', '--track', '--track=', '--no-track', '--create-reflog', '--recurse-submodules', '-m', '-M', '--move', '-c', '-C', '--copy'],
  },
};

// { opciones, sueltas, nombre } de un subcomando de git, o null si trae alguna
// opción que no se reconoce entera (también `--del`, que git acepta por --delete).
function leerOpciones(args, { crean, conValor, solas }) {
  const opciones = [], sueltas = [];
  let nombre;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') { sueltas.push(...args.slice(i + 1)); break; }
    if (typeof a !== 'string' || !a.startsWith('-') || a === '-') { sueltas.push(a); continue; }
    if (a.startsWith('--')) {
      const igual = a.indexOf('='), opcion = igual < 0 ? a : a.slice(0, igual);
      if (crean.includes(opcion)) nombre = igual < 0 ? args[++i] ?? null : a.slice(igual + 1);
      else if (conValor.includes(opcion)) { if (igual < 0) i++; }
      else if (solas.includes(igual < 0 ? a : `${opcion}=`)) opciones.push(opcion);
      else return null;
      continue;
    }
    // Cortas juntas (`-qf`), y al final la que lleva el nombre, pegado o no.
    for (let k = 1; k < a.length; k++) {
      const opcion = `-${a[k]}`;
      if (crean.includes(opcion)) { nombre = a.slice(k + 1) || (args[++i] ?? null); break; }
      // Lo que va pegado a `-t` es su valor: `-tq` no es `-t -q`.
      if (!solas.includes(opcion) || (opcion === '-t' && k < a.length - 1)) return null;
      opciones.push(opcion);
    }
  }
  return { opciones, sueltas, nombre };
}

// { rama, desde, actual } de un comando de git que crea una rama, o null. Con
// `rama: null` el nombre no se puede leer en el comando, y `actual` dice si al
// terminar es la rama en la que queda la carpeta.
function ramaDeGit(sub, args) {
  if (!Object.hasOwn(FORMAS, sub ?? '') || (sub === 'worktree' && args[0] !== 'add')) return null;
  const leidas = leerOpciones(sub === 'worktree' ? args.slice(1) : args, FORMAS[sub]);
  if (!leidas) return null;
  const { opciones, sueltas, nombre } = leidas;
  if (sub === 'branch') {
    if (!sueltas.length) return null;
    if (opciones.some((o) => /^(?:-[mMcC]|--move|--copy)$/.test(o))) return { rama: sueltas.at(-1), desde: null, actual: false };
    return { rama: sueltas[0], desde: sueltas[1] ?? null, actual: false };
  }
  if (nombre === undefined) return null;
  return sub === 'worktree' ? { rama: nombre, desde: sueltas[1] ?? null, actual: false } : { rama: nombre, desde: sueltas[0] ?? null, actual: true };
}

// La rama que `git fetch <remoto> <rama>` deja en FETCH_HEAD, o null si no se sabe. Con
// otras opciones (`-a`, `--dry-run`), o si git rechaza el comando, sigue la de antes.
const OPCION_FETCH = /^(?:-[qpn]+|--(?:quiet|prune|no-tags|depth=[1-9]\d*))$/;
function ramaBajada(args) {
  const [remoto, rama, ...otras] = args.filter((a) => !OPCION_FETCH.test(a));
  return /^[\w.~/][\w.:/\\@~-]*$/.test(remoto ?? '') && !otras.length ? rama ?? null : null;
}

function accionDeGit(args, carpeta, irA) {
  let i = 0;
  for (; i < args.length; i++) {
    const a = args[i];
    if (a === '-C') carpeta = irA(carpeta, args[++i]);
    else if (/^--(?:git-dir|work-tree)/.test(a)) { carpeta = null; if (!a.includes('=')) i++; }
    else if (a === '-c' || a === '--namespace') i++;
    else if (typeof a !== 'string' || !a.startsWith('-')) break;
  }
  const sub = args[i], resto = args.slice(i + 1), creada = ramaDeGit(sub, resto);
  if (sub === 'fetch') return { tipo: 'fetch', rama: i === 0 || (i === 2 && args[0] === '-C') ? ramaBajada(resto) : null, carpeta };
  if (!creada) {
    // Cambiar a otra rama no crea nada, pero la siguiente sale de ella.
    const cambia = (sub === 'switch' || sub === 'checkout') && resto.length === 1 && !resto[0]?.startsWith('-');
    return cambia ? { tipo: 'cambio', rama: resto[0], carpeta } : null;
  }
  // Bajar la rama de otro con su mismo nombre, para revisarla, no es tomar la issue.
  const desde = typeof creada.desde === 'string' ? creada.desde.replace(/^(?:refs\/)?remotes\//, '') : null;
  if (creada.rama && desde !== null && desde.replace(/^[^/]+\//, '') === creada.rama) return creada.actual ? { tipo: 'cambio', rama: creada.rama, carpeta, creada: true } : null;
  return { tipo: 'rama', ...creada, desde, carpeta };
}

function accionDeGh(args, carpeta) {
  if (args.some((a) => a === '--help' || a === '-h' || a === '--dry-run')) return null;
  const propias = [];
  let repo = null, ilegible = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '-R' || args[i] === '--repo') { repo = args[++i] ?? null; ilegible = repo === null; }
    else if (args[i]?.startsWith('--repo=')) repo = args[i].slice(7);
    else if (typeof args[i] !== 'string' || !args[i].startsWith('-')) propias.push(args[i]);
  }
  const [tipo, orden] = propias, pedido = args[args.indexOf(orden) + 1] ?? '';
  // Con un `-R` que no se puede leer, la carpeta no dice de qué repositorio es.
  const donde = ilegible ? null : carpeta;
  if (tipo === 'pr' && orden === 'merge') return { tipo: 'fusion', repo, carpeta: donde, numero: repo !== null && /^[1-9]\d{0,8}$/.test(pedido) ? Number(pedido) : null };
  if (tipo === 'issue' && orden === 'close') {
    // Como en gh, el repositorio de la URL manda sobre el `-R`, que admite `[host/]dueño/repo`.
    const deUrl = /^https?:\/\/[^/]+\/([^/]+\/[^/]+)\/(?:issues|pull)\/\d+/i.exec(pedido)?.[1];
    return { tipo: 'cierre', repo: deUrl ?? repo?.split('/').slice(-2).join('/') ?? null, carpeta: donde };
  }
  if (orden !== 'create' && orden !== 'new') return null;
  return tipo === 'issue' || tipo === 'pr' ? { tipo, repo, carpeta } : null;
}

// Lista de { tipo, ... }: 'rama' (crea una), 'cambio' (pasa a otra), 'issue' y 'pr'
// (los crea), 'fusion' (de un PR; `numero` es null si no se sabe cuál) y 'cierre' (de
// una issue: cuál lo dice gh al terminar).
//
// `carpeta` es null si no se sabe con certeza en cuál corre la orden, y ante la
// duda es null. Un `cd` solo vale si va a una carpeta que existe, escrita en el
// comando, y antes no hubo ninguna orden compuesta (`if`, un bucle, `{ }`, una
// función). En PowerShell siempre es null: no se interpreta.
export function analizar(comando, cwd, { ps = false, esCarpeta = esCarpetaReal } = {}) {
  const acciones = [];
  const hogar = homedir();
  const variablesBase = { HOME: hogar, USERPROFILE: hogar };
  const irA = (base, ruta) => { const r = carpetaNueva(base, ruta); return r !== null && esCarpeta(r) ? r : null; };
  // `segura`: en su cadena de `&&` solo hay órdenes que no fallan. `condicional`: el
  // último `cd` pudo no correr, y solo vale hasta que la cadena termine. `inicio`: la
  // carpeta y las variables al empezar la cadena, a las que se vuelve si acaba en `&`.
  const nuevo = ({ carpeta, variables, bucles = 0 }) => ({ carpeta: bucles > 0 ? null : carpeta, variables: { ...variables }, compuesta: false, bucles: 0, segura: true, condicional: false, inicio: null });

  function recorrer(texto, esPs, inicial, nivel) {
    let ambito = inicial;
    // El `git fetch` de la orden anterior, con la rama que dejó en FETCH_HEAD.
    let bajada = null;
    const pila = [];
    const valor = (partes) => {
      let t = '';
      for (const p of partes) {
        const v = p.variable === undefined ? p.texto : ambito.variables[p.variable];
        if (typeof v !== 'string') return null;
        t += v;
      }
      return t;
    };
    const empezarCadena = (previo) => {
      if (previo === '&&') return;
      if (previo === '&' && ambito.inicio) Object.assign(ambito, ambito.inicio);
      else if (ambito.condicional) ambito.carpeta = null;
      ambito.condicional = false;
      ambito.segura = previo !== '||';
      if (previo !== '||' && previo !== '|') ambito.inicio = { carpeta: ambito.carpeta, variables: { ...ambito.variables } };
    };
    const perder = () => { ambito.carpeta = null; ambito.compuesta = true; };
    // El `)` de `case x in a)` se lee como el cierre de una subshell, así que desde ahí
    // no se sabe en cuál está cada orden.
    const hayCase = () => { for (const a of [ambito, ...pila]) Object.assign(a, { carpeta: null, compuesta: true, inicio: null }); };
    const ordenes = separar(texto, esPs);
    for (const [indice, orden] of ordenes.entries()) {
      // Cualquier otra orden pudo cambiar FETCH_HEAD, y `a || >x && b` corre `b` sin `a`.
      const anterior = ordenes[indice - 1]?.sigue === orden.previo ? bajada : null;
      bajada = null;
      if (orden.abre) {
        if (!orden.sustitucion) empezarCadena(orden.previo);
        // `f()`: una función puede correr después, y en otra carpeta.
        if (!orden.sustitucion && ordenes[indice + 1]?.cierra) perder();
        pila.push(ambito);
        ambito = nuevo(ambito);
        ambito.sustitucion = orden.sustitucion;
        continue;
      }
      if (orden.cierra) {
        const { sustitucion } = ambito;
        ambito = pila.pop();
        if (!sustitucion) ambito.segura = false;
        continue;
      }
      const { previo, sigue } = orden;
      empezarCadena(previo);

      const palabras = [...orden.palabras], asignadas = [];
      // PowerShell: `$x = 'valor'`, `[tipo]$x = 'valor'` o `$x = orden`.
      const v = esPs ? palabras[0].findIndex((p) => p.variable) : -1;
      if (v === 0 || (v > 0 && /^\[[\w.]+\]$/.test(palabras[0].slice(0, v).map((p) => p.texto).join('')))) {
        const { variable } = palabras[0][v], pegado = palabras[0].slice(v + 1);
        const resto = pegado.length ? [pegado, ...palabras.slice(1)] : palabras.slice(1);
        if (resto[0]?.[0].texto === '=') {
          resto[0] = resto[0].slice(1);
          if (!resto[0].length) resto.shift();
          // Una palabra sin comillas es una orden.
          const esValor = resto.length === 1 && resto[0][0].citada;
          ambito.variables[variable] = esValor ? valor(resto[0]) : null;
          if (esValor || !resto.length) continue;
          palabras.splice(0, palabras.length, ...resto);
        }
      }
      while (palabras.length) {
        const cruda = palabras[0], m = /^([A-Za-z_]\w*)(\+|\[[^\]]*\])?=/.exec(cruda.map((p) => p.texto ?? '\0').join(''));
        const t = valor(cruda);
        if (m) {
          asignadas.push([m[1], t === null || m[2] ? null : t.slice(m[0].length)]);
          palabras.shift();
        } else if (t !== null && RESERVADAS.has(t)) {
          if (COMPUESTAS.has(t)) ambito.compuesta = true;
          if (t === 'case') hayCase();
          if (BUCLES.has(t)) ambito.bucles++;
          else if (t === 'done') ambito.bucles--;
          palabras.shift();
        } else if (t === 'timeout') palabras.splice(0, 2);
        else break;
      }
      if (!palabras.length) {
        for (const [n, t] of asignadas) { ambito.variables[n] = ambito.segura && !ambito.compuesta ? t : null; if (t === null) ambito.segura = false; }
        continue;
      }
      const args = palabras.map(valor), nombre = String(args.shift() ?? '').replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase();
      if (previo === '|' && ['tail', 'head', 'grep', 'cat'].includes(nombre)) bajada = anterior;
      if (COMPUESTAS.has(nombre)) ambito.compuesta = true;
      if (nombre === 'case') hayCase();
      if (BUCLES.has(nombre)) ambito.bucles++;
      if (CAMBIAN_VARIABLES.has(nombre)) for (const a of args) ambito.variables[/^\w*/.exec(a ?? '')[0]] = null;

      if (nombre === 'cd' || nombre === 'chdir') {
        const destinos = args.filter((a) => a === null || !/^(?:-[LP]|--)$/.test(a)), cruda = palabras.at(-1);
        // La raíz del mismo repositorio: para saber cuál es, da igual la subcarpeta.
        const aLaRaiz = destinos.length === 1 && cruda.length <= 2 && cruda.at(-1).de?.trim() === 'git rev-parse --show-toplevel';
        let destino = null;
        if (aLaRaiz) destino = ambito.carpeta;
        else if (!destinos.length) destino = irA(null, hogar);
        // `cd -` y un `~` entre comillas no son una ruta que se pueda leer.
        else if (destinos.length === 1 && destinos[0] && !destinos[0].startsWith('-') && !(cruda[0].citada && destinos[0].startsWith('~'))) destino = irA(ambito.carpeta, destinos[0]);
        const corre = previo !== '||' && previo !== '|' && sigue !== '|' && !ambito.compuesta;
        ambito.carpeta = corre ? destino : null;
        if (!ambito.segura) ambito.condicional = true;
        continue;
      }
      ambito.segura = false;
      const carpeta = esPs || ambito.bucles > 0 ? null : ambito.carpeta;
      if (nombre === 'git') {
        const conOtroGit = esPs || asignadas.some(([n]) => n.startsWith('GIT_')) || 'GIT_DIR' in ambito.variables || 'GIT_WORK_TREE' in ambito.variables;
        const a = accionDeGit(args, conOtroGit ? null : carpeta, conOtroGit ? () => null : irA);
        // Bajar la rama de otro por FETCH_HEAD tampoco es tomar la issue. Que el fetch la
        // haya traído de verdad se comprueba después del comando.
        const esBajada = previo === '&&' && a?.desde === 'FETCH_HEAD' && a.carpeta !== null && a.rama === anterior?.rama && a.carpeta === anterior.carpeta;
        if (a?.tipo === 'fetch') bajada = a.rama === null || previo === '||' || previo === '|' ? null : a;
        else if (a) acciones.push(esBajada ? { ...a, tipo: 'bajada' } : a);
        continue;
      }
      if (nombre === 'gh') { const a = accionDeGh(args, carpeta); if (a) acciones.push(a); }
      else if (nivel < 3) {
        const enPs = nombre === 'powershell' || nombre === 'pwsh';
        const c = SHELLS.has(nombre) ? args.findIndex((a) => /^-[a-z]*c$/.test(a ?? '')) : enPs ? args.findIndex((a) => /^-c(?:ommand)?$/i.test(a ?? '')) : -1;
        if (c >= 0 && typeof args[c + 1] === 'string') recorrer(args[c + 1], enPs, nuevo(ambito), nivel + 1);
        else if (nombre === 'eval' && !args.includes(null)) recorrer(args.join(' '), esPs, nuevo(ambito), nivel + 1);
      }
      // Estas cambian de carpeta, o pueden hacerlo. Sin nombre, la orden sale de una variable.
      if (['', 'pushd', 'popd', 'source', '.', 'eval', 'alias', 'function'].includes(nombre)) perder();
    }
  }
  recorrer(comando, ps, nuevo({ carpeta: typeof cwd === 'string' && cwd ? cwd : null, variables: variablesBase }), 0);
  return acciones;
}

const TIPOS = 'feat|feature|fix|bugfix|hotfix|docs|chore|refactor|test|perf|ci|build|style|revert';
const FORMA_RAMA = new RegExp(`^(?:${TIPOS})/(issue-)?(\\d+(?:-\\d+)*)(?:-.*)?$`, 'i');

// Números de issue del nombre de una rama:
//   <tipo>/<n>, <tipo>/<n>-texto, <tipo>/<n>-<m>-texto (de menor a mayor)
//   <tipo>/issue-<n>, donde lo que sigue nunca es otra issue
// Una fecha (`2026-12-23`, `23-12`), un año o un número con ceros a la
// izquierda no lo son.
export function issuesDeRama(rama) {
  const m = FORMA_RAMA.exec(rama ?? '');
  if (!m) return [];
  const textos = m[1] ? [m[2].split('-')[0]] : m[2].split('-');
  if (textos.some((t) => !/^[1-9]\d{0,5}$/.test(t))) return [];
  const numeros = textos.map(Number);
  if (!m[1] && numeros.some((n) => n >= 1900 && n < 2100)) return [];
  return numeros.every((n, i) => i === 0 || n > numeros[i - 1]) ? numeros : [];
}
