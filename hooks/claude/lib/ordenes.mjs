// Lee un comando de Bash o PowerShell y dice qué ramas, issues y PR crearía, sin
// ejecutar nada. Separa las órdenes como lo hace la terminal: un texto entre
// comillas, un comentario o el cuerpo de un heredoc no son órdenes.

import { homedir } from 'node:os';
import { isAbsolute, resolve } from 'node:path';

const ESPACIO = /[ \t\r]/;
const CORTE = /[\s;&|()<>]/;
const PROFUNDIDAD_MAXIMA = 20;

// Devuelve una lista plana: { palabras } por cada orden, y { abre } o { cierra }
// alrededor de lo que corre en su propia subshell. Una palabra es una lista de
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
  function subshell(cierre, nivel) {
    salida.push({ abre: true });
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
    const poner = (t) => partes.push({ texto: t });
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
        poner(t);
      } else if (c === '"') {
        i++;
        poner('');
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
    let palabras = [];
    const terminar = () => { if (palabras.length) salida.push({ palabras }); palabras = []; };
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
      else if (c === ';' || c === '&' || c === '|') { terminar(); i++; }
      else if (c === '(') {
        // `lista=(a b)` es un arreglo, no una subshell con la orden `a b`.
        const esArreglo = palabras.length > 0 && (palabras.at(-1).at(-1)?.texto ?? '').endsWith('=') && texto[i - 1] === '=';
        const marca = salida.length;
        if (!esArreglo) terminar();
        i++;
        subshell(')', nivel);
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

const RESERVADAS = new Set(['then', 'do', 'else', 'elif', 'if', 'while', 'until', '!', '{', 'time', 'command', 'builtin', 'exec', 'nohup', 'sudo', 'env', 'export']);
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash']);

function carpetaNueva(base, ruta) {
  if (typeof ruta !== 'string') return null;
  let r = ruta.replace(/^~(?=[\\/]|$)/, () => homedir());
  if (process.platform === 'win32') r = r.replace(/^\/([A-Za-z])(?=\/|$)/, '$1:/');
  if (isAbsolute(r)) return resolve(r);
  return base === null ? null : resolve(base, r);
}

// Recorre las opciones de un subcomando de git. `crean` son las que llevan el
// nombre de la rama nueva, y `conValor` otras que ocupan la palabra siguiente.
function leerOpciones(args, crean, conValor = []) {
  const opciones = [], sueltas = [];
  let nombre;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') { sueltas.push(...args.slice(i + 1)); break; }
    if (typeof a !== 'string' || !a.startsWith('-') || a === '-') { sueltas.push(a); continue; }
    const igual = a.startsWith('--') ? a.indexOf('=') : -1;
    const opcion = igual < 0 ? a : a.slice(0, igual);
    const corta = !a.startsWith('--') && crean.find((c) => c.length === 2 && (a === c || (a.startsWith(c) && a.includes('/')) || (/^-[A-Za-z]+$/.test(a) && a.endsWith(c[1]))));
    if (corta) nombre = a.startsWith(corta) && a.length > 2 && a.includes('/') ? a.slice(2) : args[++i] ?? null;
    else if (crean.includes(opcion)) nombre = igual < 0 ? args[++i] ?? null : a.slice(igual + 1);
    else { opciones.push(opcion); if (conValor.includes(opcion) && igual < 0) i++; }
  }
  return { opciones, sueltas, nombre };
}

const NO_CREAN = /^(?:-[dDlarv]+|-u|--(?:delete|list|all|remotes|show-current|contains|no-contains|merged|no-merged|points-at|edit-description|set-upstream-to|unset-upstream|verbose|format|sort|help))$/;

// { rama, desde, actual } de un comando de git que crea una rama, o null. Con
// `rama: null` el nombre no se puede leer en el comando, y `actual` dice si al
// terminar es la rama en la que queda la carpeta.
function ramaDeGit(sub, args) {
  if (args.includes('--help') || args.includes('-h')) return null;
  if (sub === 'switch' || sub === 'checkout') {
    const crean = sub === 'switch' ? ['-c', '-C', '--create', '--force-create', '--orphan'] : ['-b', '-B', '--orphan'];
    const { nombre, sueltas } = leerOpciones(args, crean, ['--conflict']);
    return nombre === undefined ? null : { rama: nombre, desde: sueltas[0] ?? null, actual: true };
  }
  if (sub === 'worktree' && args[0] === 'add') {
    const { nombre, sueltas } = leerOpciones(args.slice(1), ['-b', '-B'], ['--reason']);
    return nombre === undefined ? null : { rama: nombre, desde: sueltas[1] ?? null, actual: false };
  }
  if (sub === 'branch') {
    const { opciones, sueltas } = leerOpciones(args, []);
    if (!sueltas.length || opciones.some((o) => NO_CREAN.test(o))) return null;
    if (opciones.some((o) => /^(?:-[fq]*[mMcC][fq]*|--move|--copy)$/.test(o))) return { rama: sueltas.at(-1), desde: null, actual: false };
    return { rama: sueltas[0], desde: sueltas[1] ?? null, actual: false };
  }
  return null;
}

function accionDeGit(args, carpeta) {
  let i = 0;
  for (; i < args.length; i++) {
    const a = args[i];
    if (a === '-C') carpeta = carpetaNueva(carpeta, args[++i]);
    else if (a === '-c' || a === '--git-dir' || a === '--work-tree' || a === '--namespace') i++;
    else if (typeof a !== 'string' || !a.startsWith('-')) break;
  }
  const creada = ramaDeGit(args[i], args.slice(i + 1));
  if (!creada) return null;
  // Bajar la rama de otro con su mismo nombre, para revisarla, no es tomar la issue.
  const desde = typeof creada.desde === 'string' ? creada.desde.replace(/^(?:refs\/)?remotes\//, '') : null;
  if (creada.rama && desde !== null && desde.replace(/^[^/]+\//, '') === creada.rama) return null;
  return { tipo: 'rama', ...creada, desde, carpeta };
}

function accionDeGh(args, carpeta) {
  if (args.some((a) => a === '--help' || a === '-h' || a === '--dry-run')) return null;
  const propias = [];
  let repo = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '-R' || args[i] === '--repo') repo = args[++i] ?? null;
    else if (args[i]?.startsWith('--repo=')) repo = args[i].slice(7);
    else if (typeof args[i] !== 'string' || !args[i].startsWith('-')) propias.push(args[i]);
  }
  if (propias[1] !== 'create' && propias[1] !== 'new') return null;
  return propias[0] === 'issue' || propias[0] === 'pr' ? { tipo: propias[0], repo, carpeta } : null;
}

export function analizar(comando, cwd, { ps = false } = {}) {
  const acciones = [];
  const hogar = homedir();
  const variablesBase = { HOME: hogar, USERPROFILE: hogar, 'env:USERPROFILE': hogar, 'env:HOME': hogar };

  function recorrer(texto, esPs, inicial, nivel) {
    let ambito = inicial;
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
    for (const orden of separar(texto, esPs)) {
      if (orden.abre) { pila.push(ambito); ambito = { carpeta: ambito.carpeta, variables: { ...ambito.variables } }; continue; }
      if (orden.cierra) { ambito = pila.pop() ?? ambito; continue; }
      const palabras = [...orden.palabras], asignadas = [];
      // `$x = 'valor'`, o `$x = orden`, con espacios o sin ellos.
      if (esPs && palabras[0][0].variable) {
        const [{ variable }, ...pegado] = palabras[0];
        const resto = (pegado.length ? [pegado, ...palabras.slice(1)] : palabras.slice(1));
        if (resto[0]?.[0].texto === '=') {
          resto[0] = resto[0].slice(1);
          if (!resto[0].length) resto.shift();
          ambito.variables[variable] = resto.length === 1 ? valor(resto[0]) : null;
          if (resto.length < 2) continue;
          palabras.splice(0, palabras.length, ...resto);
        }
      }
      while (palabras.length) {
        const cruda = palabras[0], m = /^([A-Za-z_]\w*)=/.exec(cruda.map((p) => p.texto ?? '\0').join(''));
        const t = valor(cruda);
        if (m) {
          asignadas.push([m[1], t === null ? null : t.slice(m[0].length)]);
          palabras.shift();
        } else if (t !== null && RESERVADAS.has(t)) palabras.shift();
        else if (t === 'timeout') palabras.splice(0, 2);
        else break;
      }
      if (!palabras.length) { for (const [n, v] of asignadas) ambito.variables[n] = v; continue; }
      const args = palabras.map(valor), nombre = String(args.shift() ?? '').replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase();
      // La raíz del mismo repositorio: para saber cuál es, da igual la subcarpeta.
      const aLaRaiz = palabras[1]?.length <= 2 && palabras[1].at(-1).de?.trim() === 'git rev-parse --show-toplevel';
      if (nombre === 'cd' && aLaRaiz) continue;
      if (['cd', 'chdir', 'pushd', 'set-location', 'sl'].includes(nombre)) {
        const destinos = args.filter((a) => a === null || a === '-' || !a.startsWith('-'));
        if (nombre === 'pushd' && !destinos.length) ambito.carpeta = null;
        else ambito.carpeta = destinos[0] === '-' ? null : carpetaNueva(ambito.carpeta, destinos.length ? destinos[0] : hogar);
      } else if (nombre === 'popd') ambito.carpeta = null;
      else if (nombre === 'git') { const a = accionDeGit(args, ambito.carpeta); if (a) acciones.push(a); }
      else if (nombre === 'gh') { const a = accionDeGh(args, ambito.carpeta); if (a) acciones.push(a); }
      else if (nivel < 3) {
        const enPs = nombre === 'powershell' || nombre === 'pwsh';
        const c = SHELLS.has(nombre) ? args.findIndex((a) => /^-[a-z]*c$/.test(a ?? '')) : enPs ? args.findIndex((a) => /^-c(?:ommand)?$/i.test(a ?? '')) : -1;
        if (c >= 0 && typeof args[c + 1] === 'string') {
          recorrer(args[c + 1], enPs, { carpeta: ambito.carpeta, variables: { ...ambito.variables } }, nivel + 1);
        } else if (nombre === 'eval' && !args.includes(null)) recorrer(args.join(' '), esPs, ambito, nivel + 1);
      }
    }
  }
  recorrer(comando, ps, { carpeta: typeof cwd === 'string' && cwd ? cwd : null, variables: variablesBase }, 0);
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
