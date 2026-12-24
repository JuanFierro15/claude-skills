// Lee un comando de Bash o PowerShell y dice qué ramas, issues y PR crearía, sin
// ejecutar nada. Separa las órdenes como lo hace la terminal: un texto entre
// comillas, un comentario o el cuerpo de un heredoc no son órdenes.

import { homedir } from 'node:os';
import { statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';

const ESPACIO = /[ \t\r]/;
const CORTE = /[\s;&|()<>]/;
const PROFUNDIDAD_MAXIMA = 20;

// Devuelve una lista plana: { palabras, previo, sigue } por cada orden, con el
// operador que tiene a cada lado, y { abre } o { cierra } alrededor de lo que corre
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
  function subshell(cierre, nivel, sustitucion = true) {
    salida.push({ abre: true, sustitucion });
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
      else if (c === ';' || c === '&' || c === '|') {
        const operador = texto[i + 1] === c && c !== ';' ? c + c : c;
        terminar(operador);
        i += operador.length;
      } else if (ps && (c === '{' || c === '}')) { terminar(); previo = c; i++; }
      else if (ps && c === '(' && palabras.length) { i++; subshell(')', nivel); palabras.push([{ desconocida: true }]); }
      else if (c === '(') {
        // `lista=(a b)` es un arreglo, no una subshell con la orden `a b`.
        const esArreglo = palabras.length > 0 && (palabras.at(-1).at(-1)?.texto ?? '').endsWith('=') && texto[i - 1] === '=';
        const marca = salida.length;
        // `f()` define una función: sin la orden `f` delante, queda la subshell vacía.
        if (!esArreglo) { if (texto[i + 1] === ')') palabras = []; terminar(); }
        i++;
        subshell(')', nivel, false);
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
const ABREN_CONTROL = new Set(['if', 'while', 'until', 'for', 'select', 'case']);
const CIERRAN_CONTROL = new Set(['fi', 'done', 'esac']);
// Dejan variables con un valor que no está en el comando.
const CAMBIAN_VARIABLES = new Set(['read', 'mapfile', 'readarray', 'local', 'declare', 'typeset', 'readonly', 'unset', 'for', 'select']);
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash']);

const esCarpetaReal = (ruta) => { try { return statSync(ruta).isDirectory(); } catch { return false; } };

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
  if (!creada) {
    // Cambiar a otra rama no crea nada, pero la siguiente sale de ella.
    const cambia = (sub === 'switch' || sub === 'checkout') && resto.length === 1 && !resto[0]?.startsWith('-');
    return cambia ? { tipo: 'cambio', rama: resto[0], carpeta } : null;
  }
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

// Lista de { tipo, ... }: 'rama' (crea una), 'cambio' (pasa a otra), 'issue' y 'pr'.
//
// `carpeta` es null si no se sabe con certeza en cuál corre la orden. En Bash
// solo la cambian unas pocas órdenes, y cualquiera que no sea un `cd` seguro a una
// carpeta que existe la deja en null. En PowerShell es al revés: se confía solo si
// todo lo anterior es git, un `cd` a una ruta escrita o una variable con un valor.
export function analizar(comando, cwd, { ps = false, esCarpeta = esCarpetaReal } = {}) {
  const acciones = [];
  const hogar = homedir();
  const variablesBase = { HOME: hogar, USERPROFILE: hogar, 'env:USERPROFILE': hogar, 'env:HOME': hogar };
  const irA = (base, ruta) => { const r = carpetaNueva(base, ruta); return r !== null && esCarpeta(r) ? r : null; };
  // `segura`: en su cadena de `&&` solo hay órdenes que no fallan. `condicional`: el
  // último `cd` pudo no correr, y solo vale hasta que la cadena termine.
  const nuevo = ({ carpeta, variables }) => ({ carpeta, variables: { ...variables }, control: 0, llaves: [], segura: true, condicional: false });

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
    const ordenes = separar(texto, esPs);
    for (const [indice, orden] of ordenes.entries()) {
      if (orden.abre) {
        // Una función puede correr después, y en otra carpeta.
        if (!esPs && !orden.sustitucion && ordenes[indice + 1]?.cierra) ambito.carpeta = null;
        pila.push(ambito);
        ambito = nuevo(ambito);
        ambito.sustitucion = orden.sustitucion;
        continue;
      }
      if (orden.cierra) {
        const dentro = ambito;
        ambito = pila.pop();
        if (!dentro.sustitucion) ambito.segura = false;
        // En PowerShell, los paréntesis no abren otra terminal.
        if (esPs && dentro.carpeta !== ambito.carpeta) ambito.carpeta = null;
        continue;
      }
      const { previo, sigue } = orden;
      if (previo !== '&&') {
        if (ambito.condicional) ambito.carpeta = null;
        ambito.condicional = false;
        ambito.segura = previo !== '||';
      }
      if (previo === '{' || previo === '}') ambito.carpeta = null;

      const palabras = [...orden.palabras], asignadas = [];
      // `$x = 'valor'`, `[tipo]$x = 'valor'` o `$x = orden`, con espacios o sin ellos.
      const v = esPs ? palabras[0].findIndex((p) => p.variable) : -1;
      if (v === 0 || (v > 0 && /^\[[\w.]+\]$/.test(palabras[0].slice(0, v).map((p) => p.texto).join('')))) {
        const { variable } = palabras[0][v], pegado = palabras[0].slice(v + 1);
        const resto = pegado.length ? [pegado, ...palabras.slice(1)] : palabras.slice(1);
        if (resto[0]?.[0].texto === '=') {
          resto[0] = resto[0].slice(1);
          if (!resto[0].length) resto.shift();
          // Una sola palabra sin comillas es una orden, salvo un número u otra variable.
          const esValor = resto.length === 1 && (resto[0][0].citada || resto[0][0].variable || /^\d$/.test(resto[0][0].texto));
          ambito.variables[variable] = esValor ? valor(resto[0]) : null;
          if (esValor && ambito.variables[variable] !== null) continue;
          if (esValor || !resto.length) { ambito.carpeta = null; continue; }
          palabras.splice(0, palabras.length, ...resto);
        }
      }
      while (palabras.length) {
        const cruda = palabras[0], m = /^([A-Za-z_]\w*)=/.exec(cruda.map((p) => p.texto ?? '\0').join(''));
        const t = valor(cruda);
        if (m) {
          asignadas.push([m[1], t === null ? null : t.slice(m[0].length)]);
          palabras.shift();
        } else if (t !== null && RESERVADAS.has(t)) {
          if (t === '{') { ambito.llaves.push(/^[&|]{2}$/.test(previo)); if (ambito.llaves.at(-1)) ambito.control++; }
          else if (t === '}') { if (ambito.llaves.pop()) ambito.control--; }
          else if (ABREN_CONTROL.has(t)) ambito.control++;
          else if (CIERRAN_CONTROL.has(t)) ambito.control--;
          palabras.shift();
        } else if (t === 'timeout') palabras.splice(0, 2);
        else break;
      }
      const seguro = ambito.segura && ambito.control <= 0;
      if (!palabras.length) {
        for (const [n, t] of asignadas) { ambito.variables[n] = seguro ? t : null; if (t === null) ambito.segura = false; }
        continue;
      }
      const args = palabras.map(valor), nombre = String(args.shift() ?? '').replace(/^.*[\\/]/, '').replace(/\.exe$/i, '').toLowerCase();
      if (ABREN_CONTROL.has(nombre)) ambito.control++;
      if (CAMBIAN_VARIABLES.has(nombre)) for (const a of args) ambito.variables[(a ?? '').split('=')[0]] = null;

      if (nombre === 'cd' || nombre === 'chdir' || (esPs && (nombre === 'set-location' || nombre === 'sl'))) {
        const opciones = esPs ? /^-(?:Literal)?Path$/i : /^(?:-[LP]|--)$/;
        const destinos = args.filter((a) => a === null || !opciones.test(a)), cruda = palabras.at(-1);
        // La raíz del mismo repositorio: para saber cuál es, da igual la subcarpeta.
        const aLaRaiz = destinos.length === 1 && cruda.length <= 2 && cruda.at(-1).de?.trim() === 'git rev-parse --show-toplevel';
        let destino = null;
        if (aLaRaiz) destino = ambito.carpeta;
        else if (!destinos.length) destino = esPs ? null : irA(null, hogar);
        // `cd -` y un `~` entre comillas no son una ruta que se pueda leer.
        else if (destinos.length === 1 && destinos[0] && !destinos[0].startsWith('-') && !(cruda[0].citada && destinos[0].startsWith('~'))) destino = irA(ambito.carpeta, destinos[0]);
        const corre = previo !== '||' && previo !== '|' && sigue !== '|' && sigue !== '&' && ambito.control <= 0;
        ambito.carpeta = corre ? destino : null;
        if (!ambito.segura) ambito.condicional = true;
        continue;
      }
      ambito.segura = false;
      if (nombre === 'git') {
        const conOtroGit = asignadas.some(([n]) => n.startsWith('GIT_')) || Object.keys(ambito.variables).some((n) => /^(?:env:)?GIT_(?:DIR|WORK_TREE)$/.test(n));
        const a = accionDeGit(args, conOtroGit ? null : ambito.carpeta, irA);
        if (a) acciones.push(a);
        continue;
      }
      if (nombre === 'gh') { const a = accionDeGh(args, ambito.carpeta); if (a) acciones.push(a); }
      else if (nivel < 3) {
        const enPs = nombre === 'powershell' || nombre === 'pwsh';
        const c = SHELLS.has(nombre) ? args.findIndex((a) => /^-[a-z]*c$/.test(a ?? '')) : enPs ? args.findIndex((a) => /^-c(?:ommand)?$/i.test(a ?? '')) : -1;
        if (c >= 0 && typeof args[c + 1] === 'string') recorrer(args[c + 1], enPs, nuevo(ambito), nivel + 1);
        else if (nombre === 'eval' && !args.includes(null)) recorrer(args.join(' '), esPs, nuevo(ambito), nivel + 1);
      }
      if (esPs || ['pushd', 'popd', 'source', '.', 'eval', 'alias'].includes(nombre)) ambito.carpeta = null;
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
