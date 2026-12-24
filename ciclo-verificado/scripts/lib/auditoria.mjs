// Auditoria de accesos de OpenCode.
// El analisis de `main` va copiado tal cual (segmentos, tokens, cambio de
// carpeta, rutas y variantes): todo evento que informa `main` se informa
// tambien aqui. Encima de eso, dos reglas leen el texto crudo del comando: una
// variable lo informa como `variable` y la marca de escritura dice si la
// llamada contiene alguna escritura.

import os from 'node:os';
import path from 'node:path';

import { esObjetoPlano } from './comun.mjs';

function normalizarParaContener(ruta) {
  return String(ruta).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

function rutaDentroDe(ruta, carpeta) {
  if (!carpeta) return false;
  const rutaNorm = normalizarParaContener(ruta);
  const carpetaNorm = normalizarParaContener(carpeta);
  if (!rutaNorm || !carpetaNorm) return false;
  return rutaNorm === carpetaNorm || rutaNorm.startsWith(`${carpetaNorm}/`);
}

function rutaPermitida(ruta, alcance) {
  return (
    rutaDentroDe(ruta, alcance.repo) ||
    rutaDentroDe(ruta, alcance.bloqueDir) ||
    (alcance.extra ?? []).some((carpeta) => rutaDentroDe(ruta, carpeta))
  );
}

function pareceRutaAbsoluta(token) {
  return (
    /^[a-zA-Z]:[\\/]/.test(token) ||
    /^[a-zA-Z]:$/.test(token) ||
    token.startsWith('/') ||
    token.startsWith('\\\\') ||
    token === '~' ||
    token.startsWith('~/') ||
    token.startsWith('~\\')
  );
}

function tieneSegmentoPadre(token) {
  return /(^|[\\/])\.\.([\\/]|$)/.test(token);
}

// Resuelve los `..` de una ruta absoluta ya normalizada a la forma de la
// plataforma, sin cambiar de unidad ni de raiz.
function resolverRutaAbsoluta(ruta) {
  if (/^[a-zA-Z]:[\\/]/.test(ruta) || /^[a-zA-Z]:$/.test(ruta) || ruta.startsWith('\\\\')) {
    return path.win32.normalize(ruta);
  }
  return path.resolve(ruta);
}

// Convierte un token a ruta absoluta (o la deja absoluta) tomando `base` como cwd.
function rutaDesdeToken(token, base) {
  let limpio = token.replace(/^["']+|["']+$/g, '');
  if (!limpio) return null;
  if (limpio === '~' || limpio.startsWith('~/') || limpio.startsWith('~\\')) {
    return path.join(os.homedir(), limpio.slice(1));
  }
  const unidad = /^\/([a-zA-Z])(?:\/|$)/.exec(limpio);
  if (unidad) {
    return resolverRutaAbsoluta(`${unidad[1].toUpperCase()}:${limpio.slice(2) || '/'}`);
  }
  if (pareceRutaAbsoluta(limpio)) return resolverRutaAbsoluta(limpio);
  return path.resolve(base, limpio);
}

function rutaDeInputFuera(valor, alcance) {
  if (typeof valor !== 'string' || valor.trim().length === 0) return false;
  const absoluta = rutaDesdeToken(valor, alcance.repo);
  if (absoluta === null) return false;
  return !rutaPermitida(absoluta, alcance);
}

function quitarComillasExtremas(texto) {
  return texto.replace(/^["']+|["']+$/g, '');
}

// Palabras de un comando: se separan en espacios, `;`, `&`, `|`, redirecciones,
// parentesis y acentos graves, salvo dentro de comillas, y pierden las comillas.
function tokensDeComando(comando) {
  return (comando.match(/(?:"[^"]*"|'[^']*'|[^\s;&|<>"'()\u0060]+)+/g) ?? [])
    .map((palabra) =>
      quitarComillasExtremas(palabra.replace(/"([^"]*)"|'([^']*)'/g, (_, dobles, simples) => dobles ?? simples)),
    )
    .filter((token) => token.length > 0);
}

// Parte un comando compuesto en segmentos fuera de comillas por `;`, `&&`,
// `||`, `|`, `&` y el salto de linea. Cada segmento lleva el separador que lo
// sigue (null en el ultimo). `2>&1` y `>&2` redirigen, no separan.
function segmentosDeComando(comando) {
  const segmentos = [];
  let actual = '';
  let comilla = null;
  const cortar = (separador) => {
    segmentos.push({ texto: actual, separador });
    actual = '';
  };
  for (let i = 0; i < comando.length; i += 1) {
    const caracter = comando[i];
    if (comilla) {
      actual += caracter;
      if (caracter === comilla) comilla = null;
      continue;
    }
    if (caracter === '"' || caracter === "'") {
      comilla = caracter;
      actual += caracter;
      continue;
    }
    if (caracter === '\r') {
      if (comando[i + 1] === '\n') continue;
      cortar('\n');
      continue;
    }
    if (caracter === '\n') {
      cortar('\n');
      continue;
    }
    if (caracter === ';') {
      cortar(';');
      continue;
    }
    if (caracter === '&') {
      if (comando[i + 1] === '&') {
        cortar('&&');
        i += 1;
        continue;
      }
      if (actual.endsWith('>')) {
        actual += caracter;
        continue;
      }
      cortar('&');
      continue;
    }
    if (caracter === '|') {
      if (comando[i + 1] === '|') {
        cortar('||');
        i += 1;
        continue;
      }
      cortar('|');
      continue;
    }
    actual += caracter;
  }
  segmentos.push({ texto: actual, separador: null });
  return segmentos;
}

// Una opcion de Windows escrita con `//` (tasklist //FI, taskkill //PID) no es
// una ruta; `//servidor/compartido/x` si lo es.
function esOpcionWindowsConDobleBarra(token) {
  return /^\/\/[A-Za-z]+$/.test(token);
}

// Palabras de un segmento sin sus redirecciones ni sus destinos. Solo sirve
// para saber si un `cd`/`pushd` trae carpeta: `cd 2>/dev/null` y
// `cd > salida.log` quedan como `cd`.
function palabrasSinRedirecciones(texto) {
  const palabras = [];
  let actual = '';
  let comilla = null;
  let i = 0;
  const cerrar = () => {
    if (actual.length > 0) {
      palabras.push(quitarComillasExtremas(actual));
      actual = '';
    }
  };
  while (i < texto.length) {
    const caracter = texto[i];
    if (comilla) {
      actual += caracter;
      if (caracter === comilla) comilla = null;
      i += 1;
      continue;
    }
    if (caracter === '"' || caracter === "'") {
      comilla = caracter;
      actual += caracter;
      i += 1;
      continue;
    }
    // Redireccion con descriptor opcional: `>`, `>>`, `<`, `2>`, `&>`, `>&2`.
    let j = i;
    while (j < texto.length && texto[j] >= '0' && texto[j] <= '9') j += 1;
    const operador = texto[j];
    if (operador === '>' || operador === '<') {
      cerrar();
      let k = j + 1;
      if (texto[k] === operador) k += 1;
      if (texto[k] === '&') {
        k += 1;
        while (k < texto.length && /[0-9-]/.test(texto[k])) k += 1;
      } else {
        while (texto[k] === ' ' || texto[k] === '\t') k += 1;
        let finComilla = null;
        while (k < texto.length) {
          const destino = texto[k];
          if (finComilla) {
            if (destino === finComilla) finComilla = null;
            k += 1;
            continue;
          }
          if (destino === '"' || destino === "'") {
            finComilla = destino;
            k += 1;
            continue;
          }
          if (destino === ' ' || destino === '\t') break;
          k += 1;
        }
      }
      i = k;
      continue;
    }
    if (caracter === ' ' || caracter === '\t') {
      cerrar();
      i += 1;
      continue;
    }
    actual += caracter;
    i += 1;
  }
  cerrar();
  return palabras;
}

// Bases de un comando y variantes bash de cada palabra. Sin seguimiento de
// `cd`, la base de siempre nunca deja de valer y los cambios de carpeta solo
// suman bases: un `cd` puede agregar marcas, nunca quitarlas.
const MAX_BASES_COMANDO = 16;

const MAX_VARIANTES_LLAVES = 64;

// Un `\X` de bash es `X`: se quitan las barras de escape.
function sinBarrasDeEscape(texto) {
  return texto.replace(/\\([\s\S])/g, '$1');
}

// `c'd'`, `"cd"` y `c\d` leidos como bash son `cd`: se quitan las comillas y
// las barras de escape.
function limpiarPalabraDeComando(texto) {
  return sinBarrasDeEscape(texto).replace(/["']/g, '');
}

// Expande las llaves con coma sin anidar (`{..,sub}/x`). Devuelve null cuando
// pasaria de `limite` variantes; una llave sin coma queda literal.
function expandirLlaves(palabra, limite) {
  const grupo = /\{([^{},]*,[^{}]*)\}/.exec(palabra);
  if (!grupo) return [palabra];
  const alternativas = grupo[1].split(',');
  const prefijo = palabra.slice(0, grupo.index);
  const sufijo = palabra.slice(grupo.index + grupo[0].length);
  const variantes = [];
  for (const alternativa of alternativas) {
    const resto = expandirLlaves(`${prefijo}${alternativa}${sufijo}`, limite);
    if (resto === null) return null;
    for (const variante of resto) {
      variantes.push(variante);
      if (variantes.length > limite) return null;
    }
  }
  return variantes;
}

// Lecturas de una palabra: la de hoy y la de bash sin barras de escape, cada
// una con sus llaves expandidas. Null si hay demasiadas variantes.
function variantesDePalabra(palabra) {
  const variantes = new Set();
  for (const forma of [palabra, sinBarrasDeEscape(palabra)]) {
    const expandidas = expandirLlaves(forma, MAX_VARIANTES_LLAVES);
    if (expandidas === null) return null;
    for (const variante of expandidas) variantes.add(variante);
  }
  return [...variantes];
}

// Un `~` seguido de algo distinto de `/` o `\` (`~-`, `~+`, `~1`, `~usuario`)
// apunta a una carpeta que no se puede saber.
function esTildeOpaca(palabra) {
  return /^~[^\\/]/.test(palabra);
}

const RE_ASIGNACION = /^[A-Za-z_][A-Za-z0-9_]*=(.*)$/;

// Si el segmento es un cambio de carpeta, devuelve la carpeta; `sin-carpeta`
// y `opaca` marcan, `ninguno` es `cd -`.
function cambioDeCarpeta(texto) {
  // `crudas` guarda las barras: `cd "C:\a\b"` es una ruta de Windows.
  const crudas = palabrasSinRedirecciones(texto).map((palabra) => palabra.replace(/["']/g, ''));
  const palabras = crudas.map(limpiarPalabraDeComando);
  // `(cd ..`, `{ cd ..` y `$(cd ..` siguen siendo un `cd`.
  const apertura = /^(?:\$\(|[({\u0060])+/;
  let i = 0;
  while (i < palabras.length && palabras[i].replace(apertura, '') === '') i += 1;
  if (i < palabras.length) {
    palabras[i] = palabras[i].replace(apertura, '');
    crudas[i] = crudas[i].replace(apertura, '');
  }
  while (
    i < palabras.length &&
    (palabras[i] === 'builtin' || palabras[i] === 'command' || RE_ASIGNACION.test(palabras[i]))
  ) {
    i += 1;
  }
  const orden = palabras[i];
  if (orden !== 'cd' && orden !== 'pushd') return null;
  const argumentos = palabras.slice(i + 1);
  const indice = argumentos.findIndex((palabra) => !palabra.startsWith('-'));
  if (indice === -1) {
    // `cd` sin carpeta (o `cd --`) va a la carpeta personal, fuera del
    // repositorio. `cd -` no se marca por si solo y no agrega base.
    return argumentos.includes('-') ? { tipo: 'ninguno' } : { tipo: 'sin-carpeta' };
  }
  // Con `$` o acento grave (`cd $HOME`, `cd $(pwd)`) el destino no se
  // puede saber.
  const carpeta = argumentos[indice];
  const cruda = crudas[i + 1 + indice];
  if (/[$\u0060]/.test(carpeta) || /[$\u0060]/.test(cruda)) return { tipo: 'opaca' };
  // Las dos lecturas de la carpeta: la de bash y la de Windows.
  return { tipo: 'carpeta', carpetas: [...new Set([carpeta, cruda])] };
}

// Cada base es una carpeta donde puede correr el segmento. Las rutas se leen
// desde todas: la de siempre y las que agregaron los cambios de carpeta.
function comandoSaleDelRepo(comando, alcance, base) {
  if (typeof comando !== 'string' || comando.trim().length === 0) return false;
  const segmentos = segmentosDeComando(comando);
  const fuera = (ruta, baseUsada) => {
    // El dispositivo nulo no es un acceso (`2>/dev/null`).
    if (ruta === '/dev/null') return false;
    const absoluta = rutaDesdeToken(ruta, baseUsada);
    return absoluta !== null && !rutaPermitida(absoluta, alcance);
  };
  const palabraFuera = (palabra, baseUsada) => {
    if (esOpcionWindowsConDobleBarra(palabra)) return false;
    const variantes = variantesDePalabra(palabra);
    if (variantes === null) return true;
    const revisar = (candidata) => {
      if (!candidata || candidata === '/dev/null') return false;
      if (esOpcionWindowsConDobleBarra(candidata)) return false;
      if (esTildeOpaca(candidata)) return true;
      if (!pareceRutaAbsoluta(candidata) && !tieneSegmentoPadre(candidata)) return false;
      return fuera(candidata, baseUsada);
    };
    for (const variante of variantes) {
      if (revisar(variante)) return true;
    }
    // En `NOMBRE=valor`, sola o tras `export`, el valor se lee como ruta.
    const asignacion = RE_ASIGNACION.exec(palabra);
    if (asignacion) {
      const valor = asignacion[1];
      if (!valor) return false;
      const variantesValor = variantesDePalabra(valor);
      if (variantesValor === null) return true;
      for (const variante of variantesValor) {
        if (revisar(variante)) return true;
      }
    }
    return false;
  };
  const tokensSalenDelRepo = (tokens, basesUsadas) => {
    const enAlgunaBase = (palabra) =>
      basesUsadas.some((baseUsada) => palabraFuera(palabra, baseUsada));
    for (let i = 0; i < tokens.length; i += 1) {
      let token = tokens[i];
      if (esOpcionWindowsConDobleBarra(token)) continue;
      if (i > 0 && tokens[i - 1] === '-C') {
        // Lo que sigue a `-C` siempre es una carpeta: se revisa aunque no
        // parezca ruta (`\otra`, `D:otro`).
        if (basesUsadas.some((baseUsada) => fuera(token, baseUsada))) return true;
        if (enAlgunaBase(token)) return true;
        continue;
      }
      if (token.startsWith('-')) {
        // `-C<ruta>` pegado vale como `-C <ruta>`.
        if (token.startsWith('-C') && enAlgunaBase(token.slice(2))) return true;
        const igual = token.indexOf('=');
        if (igual === -1) continue;
        token = quitarComillasExtremas(token.slice(igual + 1));
        if (esOpcionWindowsConDobleBarra(token)) continue;
        if (enAlgunaBase(token)) return true;
        continue;
      }
      if (enAlgunaBase(token)) return true;
    }
    return false;
  };

  const bases = [base];
  const agregarBase = (nueva) => {
    const normal = normalizarParaContener(nueva);
    if (!bases.some((existente) => normalizarParaContener(existente) === normal)) {
      bases.push(nueva);
    }
  };

  for (const { texto } of segmentos) {
    const tokens = tokensDeComando(texto);
    if (tokens.length === 0) continue;
    if (tokensSalenDelRepo(tokens, bases)) return true;
    const cambio = cambioDeCarpeta(texto);
    if (cambio === null || cambio.tipo === 'ninguno') continue;
    if (cambio.tipo === 'sin-carpeta' || cambio.tipo === 'opaca') return true;
    const nuevas = [];
    for (const baseActual of bases) {
      for (const carpeta of cambio.carpetas) {
        const absoluta = rutaDesdeToken(carpeta, baseActual);
        if (absoluta === null || !rutaPermitida(absoluta, alcance)) return true;
        nuevas.push(absoluta);
      }
    }
    for (const nueva of nuevas) agregarBase(nueva);
    if (bases.length > MAX_BASES_COMANDO) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Terminales anidadas: `bash -c "..."`, `sh -c`, `powershell -c` y `cmd /c`
// reciben un comando como texto. La auditoria de `main` se aplica al comando
// de afuera tal cual, sin excepciones (`cmd /c`, `/d`, `/q`... se siguen
// leyendo como la raiz de su unidad, igual que en `main`: en Git Bash le
// llegan asi a `cmd.exe`, issue #42), y el analisis anidado solo
// suma: cada cadena interna se construye desde los valores de las palabras que
// esa terminal recibe y se analiza como un comando suelto, sus rutas fuera del
// alcance (comando entero y palabra por palabra) y, otra vez, sus terminales
// anidadas. Se lee cada dialecto con sus comillas, escapes, separadores,
// redirecciones y heredocs. Las cadenas de `cmd` y PowerShell se leen ademas
// como POSIX: un `bash` de Git Bash lanzado desde ahi recibe sus comillas
// simples intactas. Ante cualquier duda (lector que no puede leer el texto,
// demasiada profundidad o demasiadas cadenas) se informa. Queda fuera
// `-EncodedCommand` de PowerShell, el codigo de un interprete (`node -e`,
// `python -c`) y un script por archivo (`bash script.sh`).
// ---------------------------------------------------------------------------

const DIALECTO_POSIX = 'posix';
const DIALECTO_CMD = 'cmd';
const DIALECTO_POWERSHELL = 'powershell';

const TERMINALES_ANIDADAS = new Set(['bash', 'sh', 'zsh', 'dash', 'powershell', 'pwsh', 'cmd']);

// Terminales de la familia POSIX: las unicas que ejecutan la cadena de `-c`.
const TERMINALES_POSIX = new Set(['bash', 'sh', 'zsh', 'dash']);

// Escape nativo de la linea de comandos de cada dialecto de Windows: en `cmd`
// el acento circunflejo y en PowerShell el acento grave.
const ESCAPE_DE_DIALECTO = new Map([
  [DIALECTO_CMD, '^'],
  [DIALECTO_POWERSHELL, '\u0060'],
]);

const MAX_PROFUNDIDAD_ANIDADA = 6;
const MAX_CADENAS_ANIDADAS = 64;

// Opcion corta de bash/sh/zsh/dash con un solo guion, solo letras y una `c`
// (`-c`, `-lc`, `-ec`, `-xc`; no `--rcfile`).
const RE_OPCION_POSIX_CON_C = /^-[A-Za-z]*c[A-Za-z]*$/;

// `-c`, `-co`, `-com`, ..., `-command`, tambien con `/`, y con `:valor` pegado.
const RE_OPCION_POWERSHELL_CON_C =
  /^[-/](?:c|co|com|comm|comma|comman|command)(?::([\s\S]*))?$/i;

// `cmd` toma `/c`, `//c`, `/k` o `//k`, sin distinguir mayusculas.
const RE_OPCION_CMD_CON_C = /^(?:\/\/|\/)[ck]$/i;

// Nombre de una terminal dentro de una palabra, tras la ultima `/` o `\`, sin
// comillas extremas, en minusculas y sin `.exe`.
function nombreDeTerminalDeTexto(texto) {
  const limpio = String(texto).replace(/^["']+|["']+$/g, '');
  const nombre = (limpio.split(/[\\/]/).pop() ?? '').toLowerCase();
  return nombre.replace(/\.exe$/, '');
}

// Dialecto de la cadena que recibe cada terminal.
function dialectoDeTerminal(terminal) {
  if (terminal === 'cmd') return DIALECTO_CMD;
  if (terminal === 'powershell' || terminal === 'pwsh') return DIALECTO_POWERSHELL;
  return DIALECTO_POSIX;
}

function esEspacioDeTexto(caracter) {
  return caracter === ' ' || caracter === '\t';
}

// Fin de una duplicacion de descriptor (`>&N`, `<&N`, `>&-`, `<&-`): consume
// los digitos o el `-`. Devuelve `desde` si no hay ninguno (el `&` forma parte
// del operador y lo que sigue es la palabra del destino).
// En POSIX solo es duplicacion si la palabra entera que sigue al `&` es `-`,
// digitos o digitos y un `-` (`>&2-`): `>&1.log` o `>&-x` escriben en un
// archivo (issue #44). La palabra termina al final del texto o en un espacio,
// tabulador, salto de linea, `;`, `&`, `|`, `(`, `)`, `<` o `>`. Si la palabra
// empieza con digito o `-` y no tiene esa forma entera, el lector no la modela
// y devuelve -1 (ante la duda, informa).
function finDeDuplicacion(texto, desde, dialecto) {
  let m = desde;
  while (m < texto.length && texto[m] >= '0' && texto[m] <= '9') m += 1;
  let fin = m;
  if (m > desde) {
    if (dialecto === DIALECTO_POSIX && texto[m] === '-') fin = m + 1;
  } else if (texto[desde] === '-') {
    fin = desde + 1;
  } else {
    return desde;
  }
  if (dialecto === DIALECTO_POSIX && fin < texto.length) {
    const siguiente = texto[fin];
    if (!esEspacioDeTexto(siguiente) && !'\n\r;&|()<>'.includes(siguiente)) return -1;
  }
  return fin;
}

// Fin de un `{nombre}` o `{nombre[indice]}` pegado a un operador `>` o `<` al
// principio de una palabra POSIX (`{fd}>/dev/null`, `{fd[0]}>/dev/null`).
// Devuelve `posicion` si no tiene esa forma, o `-1` si despues del nombre viene
// `[` y no cierra con `]` antes de la `}` (o no hay `}`). Quien la llama
// comprueba que en `posicion` hay una `{` y que lo que sigue al valor devuelto
// es un `>` o un `<`.
function finDeDescriptorConNombre(texto, posicion) {
  if (posicion > 0 && !' \t\n\r;&|()'.includes(texto[posicion - 1])) return posicion;
  const nombre = /^[A-Za-z_][A-Za-z0-9_]*/.exec(texto.slice(posicion + 1));
  if (nombre === null) return posicion;
  const despuesNombre = posicion + 1 + nombre[0].length;
  if (texto[despuesNombre] === '}') return despuesNombre + 1;
  if (texto[despuesNombre] !== '[') return posicion;
  const cierre = texto.indexOf('}', despuesNombre + 1);
  if (cierre === -1) return -1;
  const dentro = texto.slice(despuesNombre + 1, cierre);
  // Un indice con otro `[` (`{fd[a[0]]}>x`) no se modela: si la `}` va seguida de
  // un operador, el texto no se lee.
  if (dentro.includes('[') && (texto[cierre + 1] === '<' || texto[cierre + 1] === '>')) return -1;
  const finIndice = dentro.indexOf(']');
  if (finIndice === -1) return -1;
  if (finIndice !== dentro.length - 1 || /[\r\n]/.test(dentro)) return posicion;
  return cierre + 1;
}

// Lee la redireccion que empieza en `posicion`, si la hay. Devuelve el fin del
// operador, si la palabra que sigue es su destino y, en POSIX, si abre un
// heredoc. Reconoce `>`, `>>`, `>|`, `<`, `<>`, `<<<`, `<<`, `<<-`, `>&`, `<&`,
// `&>` y `&>>`, con descriptor numerico opcional delante. `>&N`, `<&N`, `>&-`
// y `<&-` no llevan destino aparte; `<<` y `<<-` lo llevan (el delimitador).
function leerRedireccion(texto, posicion, dialecto) {
  let i = posicion;
  if (dialecto === DIALECTO_POSIX && texto[i] === '&' && texto[i + 1] === '>') {
    i += 2;
    if (texto[i] === '>') i += 1;
    return { fin: i, destino: true };
  }
  if (dialecto === DIALECTO_POWERSHELL && texto[i] === '*') i += 1;
  if (dialecto === DIALECTO_POSIX && texto[i] === '{') {
    const finDescriptor = finDeDescriptorConNombre(texto, i);
    if (finDescriptor === -1) return { error: true };
    i = finDescriptor;
  } else {
    while (i < texto.length && texto[i] >= '0' && texto[i] <= '9') i += 1;
  }
  const operador = texto[i];
  if (operador !== '>' && operador !== '<') return null;
  if (operador === '>') {
    let j = i + 1;
    if (texto[j] === '>') j += 1;
    if (texto[j] === '|') return { fin: j + 1, destino: true };
    if (texto[j] === '&') {
      const k = finDeDuplicacion(texto, j + 1, dialecto);
      if (k === -1) return { error: true };
      if (k > j + 1) return { fin: k, destino: false };
      return { fin: j + 1, destino: true };
    }
    return { fin: j, destino: true };
  }
  // `<`: `<<<` entrega una palabra, `<<`/`<<-` abren un heredoc cuyo
  // delimitador es su destino y `<&` no lleva destino (`<&N`, `<&-`).
  let j = i + 1;
  if (texto[j] === '<') {
    j += 1;
    if (texto[j] === '<') return { fin: j + 1, destino: true };
    if (texto[j] === '-') return { fin: j + 1, destino: true, heredoc: true, quitarTabs: true };
    return { fin: j, destino: true, heredoc: true, quitarTabs: false };
  }
  if (texto[j] === '>') j += 1;
  if (texto[j] === '&') {
    const k = finDeDuplicacion(texto, j + 1, dialecto);
    if (k === -1) return { error: true };
    if (k > j + 1) return { fin: k, destino: false };
    return { fin: j + 1, destino: true };
  }
  return { fin: j, destino: true };
}

// Salta el cuerpo de los heredocs pendientes desde `desde`. Devuelve la
// posicion siguiente al ultimo delimitador o null si alguno no aparece.
function saltarCuerposDeHeredoc(texto, desde, heredocs) {
  let i = desde;
  for (const { delimitador, quitarTabs } of heredocs) {
    let encontrado = false;
    while (i <= texto.length) {
      let fin = texto.indexOf('\n', i);
      if (fin === -1) fin = texto.length;
      let linea = texto.slice(i, fin);
      if (linea.endsWith('\r')) linea = linea.slice(0, -1);
      if (quitarTabs) linea = linea.replace(/^\t+/, '');
      if (linea === delimitador) {
        i = fin >= texto.length ? texto.length : fin + 1;
        encontrado = true;
        break;
      }
      if (fin >= texto.length) break;
      i = fin + 1;
    }
    if (!encontrado) return null;
  }
  return i;
}

// Pasada previa del lector POSIX: quita cada continuacion de linea (`\` y salto
// de linea) como lo hace bash, antes de leer. Se quita fuera de comillas
// simples, tambien dentro de comillas dobles; no se quita dentro de comillas
// simples ni de un comentario; un par `\x` se copia entero (`\\` y salto no es
// una continuacion). Si una continuacion cae dentro de `$'...'`, o el texto
// tiene continuaciones y un heredoc, devuelve null (el texto no se lee). Un
// texto sin `\` y salto de linea se devuelve igual, sin costo.
function unirContinuaciones(texto) {
  if (!texto.includes('\\\n')) return texto;
  // El `<<` se busca tambien con las continuaciones ya quitadas: una `<\` y salto
  // seguida de `<` es un `<<` de bash.
  if (/(?<!<)<<(?!<)/.test(texto) || /(?<!<)<<(?!<)/.test(texto.replaceAll('\\\n', ''))) return null;
  let salida = '';
  let i = 0;
  // El ultimo caracter copiado es de un par `\x`: no abre un comentario.
  let escapado = false;
  while (i < texto.length) {
    const caracter = texto[i];
    if (caracter === '\\') {
      if (texto[i + 1] === '\n') {
        i += 2;
        continue;
      }
      salida += texto.slice(i, i + 2);
      i += 2;
      escapado = true;
      continue;
    }
    const veniaEscapado = escapado;
    escapado = false;
    if (caracter === "'") {
      const cierre = texto.indexOf("'", i + 1);
      const fin = cierre === -1 ? texto.length : cierre + 1;
      salida += texto.slice(i, fin);
      i = fin;
      continue;
    }
    if (caracter === '"') {
      salida += caracter;
      i += 1;
      while (i < texto.length) {
        const c = texto[i];
        if (c === '\\') {
          if (texto[i + 1] === '\n') {
            i += 2;
            continue;
          }
          salida += texto.slice(i, i + 2);
          i += 2;
          continue;
        }
        salida += c;
        i += 1;
        if (c === '"') break;
      }
      continue;
    }
    // `$$` es el PID: el segundo `$` no abre un `$'...'`.
    if (caracter === '$' && texto[i + 1] === '$') {
      salida += '$$';
      i += 2;
      continue;
    }
    if (caracter === '$' && texto[i + 1] === "'") {
      salida += "$'";
      i += 2;
      while (i < texto.length) {
        const c = texto[i];
        if (c === '\\') {
          if (texto[i + 1] === '\n') return null;
          salida += texto.slice(i, i + 2);
          i += 2;
          continue;
        }
        salida += c;
        i += 1;
        if (c === "'") break;
      }
      continue;
    }
    if (
      caracter === '#' &&
      !veniaEscapado &&
      (salida === '' || ' \t\r\n;&|()'.includes(salida[salida.length - 1]))
    ) {
      const fin = texto.indexOf('\n', i);
      const hasta = fin === -1 ? texto.length : fin;
      salida += texto.slice(i, hasta);
      i = hasta;
      continue;
    }
    salida += caracter;
    i += 1;
  }
  return salida;
}

// Escapes de `$'...'` que valen un solo caracter.
const ESCAPES_DE_COMILLA_ANSI = new Map([
  ['a', '\u0007'],
  ['b', '\b'],
  ['e', '\u001b'],
  ['E', '\u001b'],
  ['f', '\f'],
  ['n', '\n'],
  ['r', '\r'],
  ['t', '\t'],
  ['v', '\v'],
  ['\\', '\\'],
  ["'", "'"],
  ['"', '"'],
  ['?', '?'],
]);

// Escapes de `$'...'` con numero: octal, `\x`, `\u` y `\U`.
const RE_ESCAPE_NUMERICO = /^(?:([0-7]{1,3})|x([0-9A-Fa-f]{1,2})|u([0-9A-Fa-f]{1,4})|U([0-9A-Fa-f]{1,8}))/;

// Lee como bash el escape de `$'...'` que sigue a una `\`, desde `posicion`.
// Devuelve `{ valor, fin }`, o null si no se modela: `\c`, `\x{` y un codigo 0
// (bash corta la cadena en el caracter nulo) o mayor que U+10FFFF.
function leerEscapeDeComillaAnsi(texto, posicion) {
  const letra = texto[posicion];
  if (letra === undefined) return null;
  if (letra === 'c') return null;
  const simple = ESCAPES_DE_COMILLA_ANSI.get(letra);
  if (simple !== undefined) return { valor: simple, fin: posicion + 1 };
  // Bash tambien lee `\x{63}`: ante la duda, informa.
  if (letra === 'x' && texto[posicion + 1] === '{') return null;
  const numero = RE_ESCAPE_NUMERICO.exec(texto.slice(posicion, posicion + 9));
  // Sin numero, bash deja la `\` y el caracter.
  if (numero === null) return { valor: `\\${letra}`, fin: posicion + 1 };
  const [escape, octal, x, u, mayuscula] = numero;
  // El octal es un byte: bash descarta lo que pasa de 8 bits (`\543` es `c`).
  const codigo = octal === undefined ? parseInt(x ?? u ?? mayuscula, 16) : parseInt(octal, 8) & 0xff;
  if (codigo === 0 || codigo > 0x10ffff) return null;
  return { valor: String.fromCodePoint(codigo), fin: posicion + escape.length };
}

// El escape de `$'...'` como lo leia `main`: `\\` y `\'` son ese caracter y los
// demas conservan su `\`. Sin caracter despues, la comilla queda sin cerrar.
function dejarEscapeDeComillaAnsi(texto, posicion) {
  const letra = texto[posicion];
  return { valor: letra === '\\' || letra === "'" ? letra : `\\${letra}`, fin: posicion + 1 };
}

// Una `{` o `}` de bash es una palabra suelta, y corta el segmento, solo si va
// entre separadores o en un extremo del texto; si no, es parte de una palabra.
function esLlaveSuelta(texto, posicion) {
  const antes = posicion === 0 || ' \t\n;&|()'.includes(texto[posicion - 1]);
  const despues = posicion + 1 === texto.length || ' \t\n;&|()<>'.includes(texto[posicion + 1]);
  return antes && despues;
}

// Lector de palabras por dialecto. Devuelve `{ segmentos }` donde cada segmento
// trae su texto crudo, sus palabras `{ valor, crudo, inicio, fin,
// esDestinoDeRedireccion, llaves }` y `cortadoPorComando` (true en POSIX cuando
// lo cierra `<(`, `>(`, `$(` o un acento grave), o `{ error: true }` si no puede
// leer el texto (comilla sin cerrar, heredoc sin su delimitador, un `\r` en
// POSIX). Un texto que no se lee siempre se informa. `llaves` es true en una
// palabra POSIX con una expansion de llaves (`{a,b}`, `{1..3}`) sin comillas;
// si ademas trae espacios o separadores dentro, el texto no se lee. Con
// `llavesCortan`, en POSIX el texto se lee como para PowerShell y como lo leia
// `main`: toda `{` o `}` sin comillas termina la palabra y corta el segmento,
// este suelta o pegada, y en `$'...'` solo `\\` y `\'` pierden su `\` (los demas
// escapes quedan sin traducir: en una ruta de Windows son parte de ella).
export function leerSegmentos(textoOriginal, dialecto, llavesCortan = false) {
  const esPosix = dialecto === DIALECTO_POSIX;
  let texto = textoOriginal;
  if (esPosix) {
    texto = unirContinuaciones(textoOriginal);
    // Bash puede descartar un `\r` (Git Bash) o dejarlo en la palabra: el
    // lector no sabe cual de las dos corre.
    if (texto === null || texto.includes('\r')) return { error: true };
  }
  const esCmd = dialecto === DIALECTO_CMD;
  const segmentos = [];
  let palabras = [];
  let inicioSegmento = 0;
  let heredocs = [];
  let i = 0;

  const cerrarSegmento = (fin, cortadoPorComando = false) => {
    segmentos.push({ texto: texto.slice(inicioSegmento, fin), palabras, cortadoPorComando });
    palabras = [];
  };

  const finDePalabra = (caracter, posicion) => {
    if (esEspacioDeTexto(caracter) || caracter === '\n' || caracter === '\r') return true;
    if (caracter === '<' || caracter === '>') return true;
    if (esPosix) {
      return ';&|()'.includes(caracter) || (llavesCortan && '{}'.includes(caracter)) || caracter === '\u0060' ||
        (caracter === '$' && texto[posicion + 1] === '(');
    }
    if (esCmd) return '&|()'.includes(caracter);
    return ';|(){}'.includes(caracter) ||
      (caracter === '$' && texto[posicion + 1] === '(');
  };

  // Lee una palabra desde `posicion`; null si el dialecto no la puede cerrar.
  const leerPalabra = (posicion) => {
    const inicio = posicion;
    let valor = '';
    let j = posicion;
    // Expansion de llaves en un solo recorrido: 0 sin `{` abierta, 1 tras la
    // `{`, 2 tras un `,` o `..`. El estado solo avanza: con llaves anidadas,
    // otra `{` o una `}` en medio no lo reinician.
    let llaveAbierta = 0;
    let llaves = false;
    // Posicion del ultimo `$` sin `\`: la `{` de `${` no expande, la de `\${` si.
    let dolar = -2;
    while (j < texto.length) {
      const caracter = texto[j];
      if (finDePalabra(caracter, j)) break;
      if (esPosix) {
        // `$$` es el PID: el segundo `$` no abre un `$'...'`. Con `$$(` se sigue
        // como siempre (el segundo `$` cierra la palabra).
        if (caracter === '$' && texto[j + 1] === '$' && texto[j + 2] !== '(') {
          valor += '$$';
          j += 2;
          dolar = j - 1;
          continue;
        }
        // `$'...'` es una comilla: dentro, cada escape va al valor ya traducido
        // como lo hace bash; uno que no se modela deja el texto sin leer. Con
        // `llavesCortan` no se traduce.
        if (caracter === '$' && texto[j + 1] === "'") {
          let k = j + 2;
          let cerrada = false;
          while (k < texto.length) {
            const c = texto[k];
            if (c === '\\') {
              const leerEscape = llavesCortan ? dejarEscapeDeComillaAnsi : leerEscapeDeComillaAnsi;
              const escape = leerEscape(texto, k + 1);
              if (escape === null) return null;
              valor += escape.valor;
              k = escape.fin;
              continue;
            }
            if (c === "'") {
              cerrada = true;
              k += 1;
              break;
            }
            valor += c;
            k += 1;
          }
          if (!cerrada) return null;
          j = k;
          continue;
        }
        if (caracter === "'") {
          const cierre = texto.indexOf("'", j + 1);
          if (cierre === -1) return null;
          valor += texto.slice(j + 1, cierre);
          j = cierre + 1;
          continue;
        }
        if (caracter === '"') {
          let k = j + 1;
          let cerrada = false;
          while (k < texto.length) {
            const c = texto[k];
            if (c === '\\') {
              const siguiente = texto[k + 1];
              if (siguiente === undefined) return null;
              // Ante la duda, informa: `unirContinuaciones` ya quito las `\` con
              // salto de linea; una `\` con `\r` no se modela.
              if (siguiente === '\n' || siguiente === '\r') return null;
              if (siguiente === '"' || siguiente === '\\' || siguiente === '$' || siguiente === '\u0060') {
                valor += siguiente;
                k += 2;
                continue;
              }
              valor += c + siguiente;
              k += 2;
              continue;
            }
            if (c === '"') {
              cerrada = true;
              k += 1;
              break;
            }
            valor += c;
            k += 1;
          }
          if (!cerrada) return null;
          j = k;
          continue;
        }
        if (caracter === '\\') {
          const siguiente = texto[j + 1];
          // Una `\` al final del texto es una `\` literal, como en bash.
          if (siguiente === undefined) {
            valor += caracter;
            j += 1;
            continue;
          }
          // Ante la duda, informa: una `\` con `\r` no se modela.
          if (siguiente === '\n' || siguiente === '\r') return null;
          valor += siguiente;
          j += 2;
          continue;
        }
        // Hasta aqui solo llegan los caracteres sin comillas ni `\`. La `{` de
        // `${` no expande.
        if (caracter === '$') dolar = j;
        if (caracter === '{') {
          if (llaveAbierta === 0 && dolar !== j - 1) llaveAbierta = 1;
        } else if (caracter === '}') {
          if (llaveAbierta === 2) llaves = true;
        } else if (llaveAbierta === 1 && (caracter === ',' || (caracter === '.' && texto[j + 1] === '.'))) {
          llaveAbierta = 2;
        }
      } else if (esCmd) {
        if (caracter === '^') {
          const siguiente = texto[j + 1];
          if (siguiente === undefined) {
            valor += caracter;
            j += 1;
            continue;
          }
          valor += siguiente;
          j += 2;
          continue;
        }
        if (caracter === '"') {
          let k = j + 1;
          let cerrada = false;
          while (k < texto.length) {
            const c = texto[k];
            if (c === '"') {
              if (texto[k + 1] === '"') {
                valor += '"';
                k += 2;
                continue;
              }
              cerrada = true;
              k += 1;
              break;
            }
            valor += c;
            k += 1;
          }
          if (!cerrada) return null;
          j = k;
          continue;
        }
      } else {
        if (caracter === '\u0060') {
          const siguiente = texto[j + 1];
          if (siguiente === undefined) {
            valor += caracter;
            j += 1;
            continue;
          }
          valor += siguiente;
          j += 2;
          continue;
        }
        if (caracter === "'" || caracter === '"') {
          let k = j + 1;
          let cerrada = false;
          while (k < texto.length) {
            const c = texto[k];
            if (caracter === '"' && c === '\u0060') {
              const siguiente = texto[k + 1];
              if (siguiente === undefined) return null;
              valor += siguiente;
              k += 2;
              continue;
            }
            if (c === caracter) {
              if (texto[k + 1] === caracter) {
                valor += caracter;
                k += 2;
                continue;
              }
              cerrada = true;
              k += 1;
              break;
            }
            valor += c;
            k += 1;
          }
          if (!cerrada) return null;
          j = k;
          continue;
        }
      }
      valor += caracter;
      j += 1;
    }
    // Un comando dentro de las llaves (`{-c,"cp a b"}`): el lector no arma la
    // expansion, asi que no sabe que comando sale.
    if (llaves && /[\s;&|<>()\u0060]/.test(valor)) return null;
    const crudo = texto.slice(inicio, j);
    return { valor, crudo, inicio, fin: j, esDestinoDeRedireccion: false, llaves };
  };

  const saltarEspacios = (posicion) => {
    let j = posicion;
    while (j < texto.length && (texto[j] === ' ' || texto[j] === '\t')) j += 1;
    return j;
  };

  const empiezaComandoEnDestino = (posicion) =>
    texto.startsWith('<(', posicion) ||
    texto.startsWith('>(', posicion) ||
    texto.startsWith('$(', posicion) ||
    texto[posicion] === '\u0060';

  // Abre el comando de un `<(` o `>(` en `posicion`: cierra el segmento y sigue
  // tras el `(`. Devuelve false si despues no hay ninguna `)`.
  const abrirSustitucionDeProceso = (posicion) => {
    if (texto.indexOf(')', posicion + 2) === -1) return false;
    cerrarSegmento(posicion, true);
    i = posicion + 2;
    inicioSegmento = i;
    return true;
  };

  while (i < texto.length) {
    const caracter = texto[i];
    if (esEspacioDeTexto(caracter)) {
      i += 1;
      continue;
    }
    if (caracter === '\n' || caracter === '\r') {
      cerrarSegmento(i);
      i += caracter === '\r' && texto[i + 1] === '\n' ? 2 : 1;
      inicioSegmento = i;
      if (heredocs.length > 0) {
        const salto = saltarCuerposDeHeredoc(texto, i, heredocs);
        if (salto === null) return { error: true };
        heredocs = [];
        i = salto;
        inicioSegmento = i;
      }
      continue;
    }
    // `#` abre comentario solo al principio del texto o tras un espacio,
    // tabulador, salto de linea, `;`, `&`, `|`, `(` o `)`; despues de `{` o
    // `}` es parte de la palabra (`{#}`).
    if (esPosix && caracter === '#') {
      const anterior = i === 0 ? '' : texto[i - 1];
      if (i === 0 || ' \t\r\n;&|()'.includes(anterior)) {
        const fin = texto.indexOf('\n', i);
        i = fin === -1 ? texto.length : fin;
        continue;
      }
    }
    // `<(` y `>(` al principio de una palabra abren un comando aparte, como
    // `$(`: cierran el segmento. Sin ninguna `)` despues, el texto no se lee.
    if (
      esPosix &&
      (caracter === '<' || caracter === '>') &&
      texto[i + 1] === '(' &&
      (i === 0 || ' \t\n;&|('.includes(texto[i - 1]))
    ) {
      if (!abrirSustitucionDeProceso(i)) return { error: true };
      continue;
    }
    const redireccion = leerRedireccion(texto, i, dialecto);
    if (redireccion !== null) {
      if (redireccion.error) return { error: true };
      i = redireccion.fin;
      if (redireccion.destino) {
        const objetivo = saltarEspacios(i);
        const hayPalabra =
          objetivo < texto.length && texto[objetivo] !== '\n' && texto[objetivo] !== '\r';
        // Ante la duda, informa: una redireccion sin destino no se modela.
        if (!hayPalabra) return { error: true };
        // Un destino que empieza con `<(`, `>(`, `$(` o un acento grave no es
        // una palabra: se sigue desde ahi y se trata como ese comando.
        if (esPosix && empiezaComandoEnDestino(objetivo)) {
          if (texto[objetivo] === '<' || texto[objetivo] === '>') {
            if (!abrirSustitucionDeProceso(objetivo)) return { error: true };
          } else {
            i = objetivo;
          }
          continue;
        }
        const palabra = leerPalabra(objetivo);
        if (palabra === null || palabra.fin === objetivo) return { error: true };
        palabra.esDestinoDeRedireccion = true;
        palabras.push(palabra);
        i = palabra.fin;
        if (redireccion.heredoc) {
          heredocs.push({ delimitador: palabra.valor, quitarTabs: Boolean(redireccion.quitarTabs) });
        }
      }
      // Sin destino aparte (`2>&1`, `<&-`) no se lee ninguna palabra: lo que
      // sigue se lee en la vuelta siguiente, como cualquier otro texto (otra
      // redireccion, una palabra o un separador).
      continue;
    }
    if (caracter === '&') {
      if (texto[i + 1] === '&') {
        cerrarSegmento(i);
        i += 2;
        inicioSegmento = i;
        continue;
      }
      cerrarSegmento(i);
      i += 1;
      inicioSegmento = i;
      continue;
    }
    if (caracter === '|') {
      const doble = texto[i + 1] === '|' || (esPosix && texto[i + 1] === '&');
      cerrarSegmento(i);
      i += doble ? 2 : 1;
      inicioSegmento = i;
      continue;
    }
    if (!esCmd && ';'.includes(caracter)) {
      cerrarSegmento(i);
      i += 1;
      inicioSegmento = i;
      continue;
    }
    // En POSIX una llave pegada a otro texto es el principio de una palabra.
    if (
      (esPosix || dialecto === DIALECTO_POWERSHELL) &&
      '(){}'.includes(caracter) &&
      !(esPosix && !llavesCortan && '{}'.includes(caracter) && !esLlaveSuelta(texto, i))
    ) {
      cerrarSegmento(i);
      i += 1;
      inicioSegmento = i;
      continue;
    }
    if (esCmd && '()'.includes(caracter)) {
      cerrarSegmento(i);
      i += 1;
      inicioSegmento = i;
      continue;
    }
    if ((esPosix || dialecto === DIALECTO_POWERSHELL) && caracter === '$' && texto[i + 1] === '(') {
      cerrarSegmento(i, esPosix);
      i += 2;
      inicioSegmento = i;
      continue;
    }
    if (esPosix && caracter === '\u0060') {
      cerrarSegmento(i, true);
      i += 1;
      inicioSegmento = i;
      continue;
    }
    const palabra = leerPalabra(i);
    if (palabra === null) return { error: true };
    if (palabra.fin === i) {
      // Ningun dialecto deja un caracter sin consumir: se avanza para terminar.
      i += 1;
      continue;
    }
    palabras.push(palabra);
    i = palabra.fin;
  }
  cerrarSegmento(texto.length);
  return { segmentos };
}

// Valor de una palabra en la linea de comandos de Windows: los valores vacios
// o con espacios, tabuladores o comillas van entre `"..."`, con las reglas de
// barras invertidas de `CommandLineToArgvW`, y se unen con espacios.
function valorParaLineaDeWindows(valor) {
  if (valor === '') return '""';
  if (!/[\s"]/.test(valor)) return valor;
  let resultado = '"';
  let barras = 0;
  for (const caracter of valor) {
    if (caracter === '\\') {
      barras += 1;
      continue;
    }
    if (caracter === '"') {
      resultado += '\\'.repeat(barras * 2 + 1) + '"';
      barras = 0;
      continue;
    }
    resultado += '\\'.repeat(barras) + caracter;
    barras = 0;
  }
  resultado += `${'\\'.repeat(barras * 2)}"`;
  return resultado;
}

function lineaDeWindows(valores) {
  return valores.map(valorParaLineaDeWindows).join(' ');
}

// Familia de una terminal: la de su dialecto. Las terminales de la misma
// familia comparten sus opciones de cadena.
function familiaDeTerminal(terminal) {
  return dialectoDeTerminal(terminal);
}

// Cadenas que abre la opcion de cadena de `palabras[indice]` para la familia
// `familia`, si esa palabra es una opcion de la familia. Cada opcion se abre
// una sola vez, aunque antes hayan pasado varias terminales de la familia.
function cadenasDeOpcion(palabras, indice, familia) {
  const palabra = palabras[indice];
  const cadenas = [];
  if (familia === DIALECTO_CMD) {
    if (!RE_OPCION_CMD_CON_C.test(palabra.valor)) return cadenas;
    const valores = palabras
      .slice(indice + 1)
      .filter((otra) => !otra.esDestinoDeRedireccion)
      .map((otra) => otra.valor);
    if (valores.length === 0) return cadenas;
    const linea = lineaDeWindows(valores);
    cadenas.push(linea);
    if (linea.startsWith('"') && linea.endsWith('"')) cadenas.push(linea.slice(1, -1));
    return cadenas;
  }
  if (familia === DIALECTO_POWERSHELL) {
    const opcion = RE_OPCION_POWERSHELL_CON_C.exec(palabra.valor);
    if (opcion === null) return cadenas;
    const valores = [];
    if (opcion[1] !== undefined) valores.push(opcion[1]);
    for (let k = indice + 1; k < palabras.length; k += 1) {
      // El destino de una redireccion no es un valor de la terminal.
      if (palabras[k].esDestinoDeRedireccion) continue;
      valores.push(palabras[k].valor);
    }
    if (valores.length === 0) return cadenas;
    cadenas.push(valores.join(' '));
    cadenas.push(lineaDeWindows(valores));
    return cadenas;
  }
  // POSIX: la cadena es la siguiente palabra que no es destino de redireccion.
  // Ante la duda, una expansion de llaves (`-{l,c}`) cuenta como `-c`.
  if (RE_OPCION_POSIX_CON_C.test(palabra.valor) || (palabra.llaves && !palabra.esDestinoDeRedireccion)) {
    for (let k = indice + 1; k < palabras.length; k += 1) {
      if (palabras[k].esDestinoDeRedireccion) continue;
      cadenas.push(palabras[k].valor);
      break;
    }
  }
  return cadenas;
}

// Nombre de la terminal de una palabra, si lo es. Se busca en el valor, en el
// texto crudo y, si el crudo trae `"`, `'`, `^` o `:`, en la forma de Windows:
// el crudo sin esos tres caracteres y sin un prefijo de unidad (`X:`). Una
// palabra cuyo crudo trae `$'` o `$"`, o una expansion de llaves que no es
// destino de redireccion, cuenta como terminal POSIX: ante la duda, informa.
function terminalDePalabra(palabra) {
  for (const forma of [palabra.valor, palabra.crudo]) {
    const nombre = nombreDeTerminalDeTexto(forma);
    if (TERMINALES_ANIDADAS.has(nombre)) return nombre;
  }
  if (palabra.crudo.includes("$'") || palabra.crudo.includes('$"')) return 'bash';
  if (palabra.llaves && !palabra.esDestinoDeRedireccion) return 'bash';
  if (/["'^:]/.test(palabra.crudo)) {
    const sinAdornos = palabra.crudo.replace(/["'^]/g, '').replace(/^[A-Za-z]:/, '');
    const nombre = nombreDeTerminalDeTexto(sinAdornos);
    if (TERMINALES_ANIDADAS.has(nombre)) return nombre;
  }
  return null;
}

// Ante la duda, informa: al leer un texto como `cmd` o PowerShell, una terminal
// POSIX o una opcion de cadena POSIX escrita con el escape del dialecto (`^` en
// `cmd`, el acento grave en PowerShell) solo se reconoce en esa lectura; la
// lectura POSIX de la misma cadena no la ve, asi que su cadena interna no se
// abriria en ninguna.
function palabraPosixEscapada(palabra, dialecto) {
  const escape = ESCAPE_DE_DIALECTO.get(dialecto);
  if (escape === undefined || !palabra.crudo.includes(escape)) return false;
  if (RE_OPCION_POSIX_CON_C.test(palabra.valor)) return true;
  return TERMINALES_POSIX.has(nombreDeTerminalDeTexto(palabra.valor));
}

// Dialectos con que se lee una cadena: el de la terminal y, si es de Windows
// (`cmd` o PowerShell), tambien POSIX. Un `bash` de Git Bash lanzado desde
// `cmd` o PowerShell recibe su linea de comando con las comillas simples
// intactas, asi que la cadena tambien se lee como POSIX: basta con que una
// lectura salga.
function dialectosDeCadena(dialectoHijo) {
  return dialectoHijo === DIALECTO_POSIX ? [DIALECTO_POSIX] : [dialectoHijo, DIALECTO_POSIX];
}

// Base acumulada de un segmento: un `cd` que sale no se informa aqui (ya lo
// informa `main`), solo no agrega base. Null si las carpetas pasan del tope:
// ante la duda, informa.
function basesTrasSegmento(bases, texto, alcance) {
  const cambio = cambioDeCarpeta(texto);
  if (cambio === null || cambio.tipo !== 'carpeta') return bases;
  const nuevas = [];
  for (const baseActual of bases) {
    for (const carpeta of cambio.carpetas) {
      const absoluta = rutaDesdeToken(carpeta, baseActual);
      if (absoluta === null || !rutaPermitida(absoluta, alcance)) continue;
      nuevas.push(absoluta);
    }
  }
  if (nuevas.length === 0) return bases;
  const resultado = [...bases];
  for (const nueva of nuevas) {
    const normal = normalizarParaContener(nueva);
    if (resultado.some((existente) => normalizarParaContener(existente) === normal)) continue;
    resultado.push(nueva);
    if (resultado.length > MAX_BASES_COMANDO) return null;
  }
  return resultado;
}

function claveDeAnalisis(dialecto, texto, bases) {
  const llavesBases = bases.map((baseActual) => normalizarParaContener(baseActual)).join('\u0001');
  return `${dialecto}\u0000${texto}\u0000${llavesBases}`;
}

// Una palabra leida por el lector, con su valor ya desescapado, revisada como
// una sola palabra con las reglas de `main` (variantes de llaves, `~`, `..` y
// rutas absolutas), sin volver a partirla por espacios.
function valorLeidoSaleDelAlcance(valor, alcance, base) {
  if (typeof valor !== 'string' || valor.length === 0) return false;
  const revisar = (candidata) => {
    if (!candidata || candidata === '/dev/null') return false;
    if (esOpcionWindowsConDobleBarra(candidata)) return false;
    if (esTildeOpaca(candidata)) return true;
    if (!pareceRutaAbsoluta(candidata) && !tieneSegmentoPadre(candidata)) return false;
    const absoluta = rutaDesdeToken(candidata, base);
    return absoluta !== null && !rutaPermitida(absoluta, alcance);
  };
  const variantes = variantesDePalabra(valor);
  if (variantes === null) return true;
  for (const variante of variantes) {
    if (revisar(variante)) return true;
  }
  const asignacion = RE_ASIGNACION.exec(valor);
  if (asignacion) {
    const asignado = asignacion[1];
    if (!asignado) return false;
    const variantesValor = variantesDePalabra(asignado);
    if (variantesValor === null) return true;
    for (const variante of variantesValor) {
      if (revisar(variante)) return true;
    }
  }
  return false;
}

// Una palabra cuyo valor lleva comillas simples y dobles a la vez y parece
// ruta: el lector no pudo separar sus comillas y no se puede descartar.
function comillasMezcladasParecenRuta(valor) {
  return valor.includes("'") && valor.includes('"') && /[\\/]/.test(valor);
}

// Sintaxis que el tokenizador de `main` no modela dentro de una cadena interna:
// una `\` seguida de comilla (`\"`, `\'`), un comentario `#` con la regla del
// lector POSIX o un heredoc (`<<` o `<<-`, no `<<<`). Ante la duda, informa:
// la cadena se informa sin seguir sus `cd` ni sus opciones.
function cadenaConSintaxisOpaca(texto) {
  let comilla = null;
  for (let i = 0; i < texto.length; i += 1) {
    const caracter = texto[i];
    if (caracter === '\\') {
      const siguiente = texto[i + 1];
      if (siguiente === '"' || siguiente === "'") return true;
      i += 1;
      continue;
    }
    if (comilla !== null) {
      if (caracter === comilla) comilla = null;
      continue;
    }
    if (caracter === '"' || caracter === "'") {
      comilla = caracter;
      continue;
    }
    if (caracter === '#' && (i === 0 || ' \t\r\n;&|()'.includes(texto[i - 1]))) return true;
    if (caracter === '<' && texto[i + 1] === '<' && texto[i + 2] !== '<') return true;
  }
  return false;
}

// Expande las llaves con coma de una palabra cruda como bash: anidadas, en orden
// y sin tocar comillas, escapes ni `${...}`. Una secuencia (`{1..3}`) queda
// literal. Si pasan de `limite` palabras lanza, y `analizarTerminalesAnidadas`
// informa.
function palabrasDeLlaves(crudo, limite) {
  const grupos = new Map();
  const abiertas = [];
  let dolar = -2;
  // El `$` que puede abrir un `$'...'`: el segundo de `$$` (el PID) no.
  let dolarDeComilla = -2;
  for (let i = 0; i < crudo.length; i += 1) {
    const caracter = crudo[i];
    if (caracter === '\\') {
      i += 1;
    } else if (caracter === "'" || caracter === '"') {
      const conEscapes = caracter === '"' || dolarDeComilla === i - 1;
      i += 1;
      // La comilla siempre cierra (si no, el lector no lee el texto): el tope de
      // `i` solo evita un bucle sin fin.
      while (i < crudo.length && crudo[i] !== caracter) i += conEscapes && crudo[i] === '\\' ? 2 : 1;
    } else if (caracter === '$') {
      if (crudo[i + 1] === '$') i += 1;
      else dolarDeComilla = i;
      dolar = i;
    } else if (caracter === '{') {
      abiertas.push({ inicio: i, comas: [], expande: dolar !== i - 1 });
    } else if (caracter === ',' && abiertas.length > 0) {
      abiertas[abiertas.length - 1].comas.push(i);
    } else if (caracter === '}' && abiertas.length > 0) {
      const grupo = abiertas.pop();
      if (grupo.expande && grupo.comas.length > 0) grupos.set(grupo.inicio, { comas: grupo.comas, fin: i });
    }
  }
  const expandir = (desde, hasta) => {
    let formas = [''];
    let literal = desde;
    for (let i = desde; i < hasta; i += 1) {
      const grupo = grupos.get(i);
      if (grupo === undefined) continue;
      const alternativas = [];
      let inicio = i + 1;
      for (const corte of [...grupo.comas, grupo.fin]) {
        alternativas.push(...expandir(inicio, corte));
        if (alternativas.length * formas.length > limite) throw new RangeError('demasiadas variantes de llaves');
        inicio = corte + 1;
      }
      const prefijo = crudo.slice(literal, i);
      formas = formas.flatMap((forma) => alternativas.map((alternativa) => forma + prefijo + alternativa));
      i = grupo.fin;
      literal = grupo.fin + 1;
    }
    return formas.map((forma) => forma + crudo.slice(literal, hasta));
  };
  return expandir(0, crudo.length);
}

// El texto con sus expansiones de llaves ya armadas, o el mismo texto si no
// tiene ninguna.
function textoConLlavesArmadas(texto, segmentos) {
  const unido = unirContinuaciones(texto);
  let salida = '';
  let desde = 0;
  for (const palabra of segmentos.flatMap((segmento) => segmento.palabras)) {
    if (!palabra.llaves || palabra.esDestinoDeRedireccion) continue;
    const formas = palabrasDeLlaves(palabra.crudo, MAX_VARIANTES_LLAVES);
    // Una `#` que sale de las llaves no abre un comentario.
    const armadas = formas.map((forma) => (forma.startsWith('#') ? `\\${forma}` : forma)).join(' ');
    salida += unido.slice(desde, palabra.inicio) + armadas;
    desde = palabra.fin;
  }
  return desde === 0 ? texto : salida + unido.slice(desde);
}

// Lecturas de un texto. En POSIX son dos: la de bash, donde una llave pegada es
// parte de la palabra, y la de `llavesCortan`, porque PowerShell abre y cierra
// bloques con llaves pegadas (`&{bash`, `}else{`), no tiene `$'...'` y sus
// comandos llegan como `bash`. Lo que informa cualquiera de las dos se informa.
// El `$'` se busca sin las continuaciones de linea, que el lector quita.
function lecturasDeTexto(texto, dialecto) {
  const lecturas = [leerSegmentos(texto, dialecto)];
  if (dialecto === DIALECTO_POSIX && /[{}]|\$'/.test(texto.replaceAll('\\\n', ''))) {
    lecturas.push(leerSegmentos(texto, dialecto, true));
  }
  return lecturas;
}

// Revisa palabra por palabra el texto de una cadena interna con los valores
// del lector (los destinos de redireccion incluidos), contra las bases de su
// segmento. Se suma a la revision de `comandoSaleDelRepo` sobre la cadena. Una
// cadena que el lector no puede leer informa siempre: ante la duda, informa.
function cadenaConRutaFuera(cadena, dialecto, bases, alcance) {
  const lecturas = lecturasDeTexto(cadena, dialecto);
  if (lecturas.some((leido) => leido.error)) return true;
  for (const segmento of lecturas.flatMap((leido) => leido.segmentos)) {
    for (const palabra of segmento.palabras) {
      const valor = palabra.valor;
      if (comillasMezcladasParecenRuta(valor)) return true;
      for (const base of bases) {
        if (valorLeidoSaleDelAlcance(valor, alcance, base)) return true;
      }
    }
  }
  return false;
}

// Recorre los segmentos de un texto, acumula las bases de los `cd` y analiza
// cada cadena interna contra todas las bases juntadas hasta su segmento. No
// salta palabras: toda palabra con nombre de terminal habilita las opciones de
// su familia y cada opcion abre sus cadenas una sola vez. Las cadenas ya
// revisadas en la misma llamada se saltan enteras.
function analizarCadenas(texto, dialecto, bases, alcance, estado, profundidad) {
  if (profundidad > MAX_PROFUNDIDAD_ANIDADA) return true;
  const clave = claveDeAnalisis(dialecto, texto, bases);
  if (estado.memo.has(clave)) return estado.memo.get(clave);
  const lecturas = lecturasDeTexto(texto, dialecto);
  const analizar = (leido) => analizarLectura(leido, dialecto, bases, alcance, estado, profundidad);
  let fuera = lecturas.some(analizar);
  if (!fuera) {
    // Bash ejecuta las palabras que salen de las llaves (`{cp,a,b}` es `cp a b`).
    // Solo la lectura POSIX marca `llaves`: otro dialecto no se arma.
    const armado = textoConLlavesArmadas(texto, lecturas[0].segmentos);
    if (armado !== texto) {
      fuera =
        bases.some((base) => comandoSaleDelRepo(armado, alcance, base)) ||
        lecturasDeTexto(armado, dialecto).some(analizar);
    }
  }
  estado.memo.set(clave, fuera);
  return fuera;
}

function analizarLectura(leido, dialecto, bases, alcance, estado, profundidad) {
  // Un texto que el lector no puede leer siempre se informa, en cualquier nivel.
  if (leido.error) return true;
  let basesActuales = bases;
  for (const segmento of leido.segmentos) {
    // Familias de terminal ya vistas en el segmento: una opcion de cadena que
    // las sigue se abre una sola vez, no una vez por cada terminal.
    const dialectosHijos = new Set();
    for (let i = 0; i < segmento.palabras.length; i += 1) {
      const palabra = segmento.palabras[i];
      // Una palabra que ademas de terminal es opcion de cadena (`-c:...`) se
      // evalua como opcion de las familias ya vistas y despues habilita la
      // suya para las siguientes.
      const terminal = terminalDePalabra(palabra);
      // Ante la duda, informa: una terminal POSIX o un `-c` escritos con el
      // escape de `cmd` o PowerShell se informan.
      if (dialecto !== DIALECTO_POSIX && palabraPosixEscapada(palabra, dialecto)) {
        return true;
      }
      for (const dialectoHijo of dialectosHijos) {
        for (const cadena of cadenasDeOpcion(segmento.palabras, i, dialectoHijo)) {
          estado.candidatas += 1;
          for (const dialectoLectura of dialectosDeCadena(dialectoHijo)) {
            const claveCadena = claveDeAnalisis(dialectoLectura, cadena, basesActuales);
            // Mismo dialecto, texto y bases: ya se reviso en esta llamada.
            if (estado.revisadas.has(claveCadena)) continue;
            estado.revisadas.add(claveCadena);
            estado.revisiones += 1;
            // Ante la duda, informa: una cadena interna con sintaxis que el
            // tokenizador de `main` no modela (barra antes de comilla,
            // comentario o heredoc) informa sin seguir sus `cd` ni opciones.
            if (dialectoLectura === DIALECTO_POSIX && cadenaConSintaxisOpaca(cadena)) {
              return true;
            }
            if (!estado.memo.has(claveCadena)) {
              estado.cadenas += 1;
              if (estado.cadenas > MAX_CADENAS_ANIDADAS) {
                return true;
              }
            }
            if (cadenaConRutaFuera(cadena, dialectoLectura, basesActuales, alcance)) {
              return true;
            }
            for (const baseActual of basesActuales) {
              if (comandoSaleDelRepo(cadena, alcance, baseActual)) {
                return true;
              }
            }
            if (analizarCadenas(cadena, dialectoLectura, basesActuales, alcance, estado, profundidad + 1)) {
              return true;
            }
          }
        }
      }
      if (terminal !== null) dialectosHijos.add(familiaDeTerminal(terminal));
    }
    // Si el segmento nombra una terminal y lo corta `<(`, `>(`, `$(` o un
    // acento grave, la cadena puede quedar del otro lado del corte: se informa.
    if (segmento.cortadoPorComando && dialectosHijos.size > 0) {
      return true;
    }
    basesActuales = basesTrasSegmento(basesActuales, segmento.texto, alcance);
    if (basesActuales === null) return true;
  }
  return false;
}

// Analiza las cadenas internas del comando y devuelve el resultado de esta
// llamada junto con sus cuentas: cuantas candidatas se abrieron y cuantas se
// revisaron de verdad (las que no estaban ya revisadas en la misma llamada).
// Sin estado de modulo: dos llamadas seguidas no se contaminan.
export function analizarTerminalesAnidadas(comando, alcance, base) {
  const sinNada = { fuera: false, candidatas: 0, revisiones: 0 };
  if (typeof comando !== 'string' || comando.trim().length === 0) return sinNada;
  const bases = typeof base === 'string' && base.length > 0 ? [base] : [];
  if (bases.length === 0) return sinNada;
  const estado = { memo: new Map(), cadenas: 0, revisadas: new Set(), candidatas: 0, revisiones: 0 };
  let fuera;
  try {
    fuera = analizarCadenas(comando, DIALECTO_POSIX, bases, alcance, estado, 0);
  } catch {
    // Ante la duda, informa: ninguna excepcion sale del analisis anidado (la del
    // tope de variantes de llaves tambien llega aqui).
    fuera = true;
  }
  return { fuera, candidatas: estado.candidatas, revisiones: estado.revisiones };
}

function analisisAnidado(comando, alcance, base) {
  return analizarTerminalesAnidadas(comando, alcance, base).fuera;
}

function detalleOpencode(input) {
  const candidatos = [input?.command, input?.filePath, input?.path, input?.url, input?.query, input?.pattern];
  const elegido = candidatos.find((valor) => typeof valor === 'string' && valor.length > 0);
  const texto = elegido ?? (esObjetoPlano(input) && Object.keys(input).length > 0 ? JSON.stringify(input) : '');
  return texto.slice(0, 200);
}

// ---------------------------------------------------------------------------
// Clasificacion: rutas del evento, regla del temporal, regla de variables y
// marca de escritura. Todo evento que informa `main` se informa: la regla del
// temporal solo cambia la clase y la de variables agrega la clase `variable`.
// ---------------------------------------------------------------------------

// true si el evento sale del alcance por sus rutas (sin contar web ni negado).
// El llamador protege el caso sin `repo`, donde una ruta relativa no tiene base.
function saleDelAlcance(herramienta, input, alcance) {
  const esTerminal = herramienta === 'shell' || herramienta === 'bash';
  const rutaFuera =
    rutaDeInputFuera(input.filePath, alcance) || rutaDeInputFuera(input.path, alcance);
  const workdir = esTerminal && typeof input.workdir === 'string' ? input.workdir.trim() : '';
  // La auditoria de `main` ve el comando original tal cual y el analisis
  // anidado solo suma las cadenas internas: la union nunca pierde un informe
  // de `main`.
  const base = (workdir && rutaDesdeToken(workdir, alcance.repo)) || alcance.repo;
  const comandoFuera =
    esTerminal &&
    (rutaDeInputFuera(workdir, alcance) ||
      comandoSaleDelRepo(input.command, alcance, base) ||
      analisisAnidado(input.command, alcance, base));
  return Boolean(rutaFuera || comandoFuera);
}

// Seccion 1: una variable es `$` seguido de una letra, `_`, `{` o `(`;
// `%NOMBRE%` (`%` + letra o `_` + letras, digitos o `_` + `%`); o un acento
// grave. Se mira el texto crudo, con comillas y comentarios incluidos.
const RE_VARIABLE = /\$[A-Za-z_{(]|%[A-Za-z_][A-Za-z0-9_]*%|\u0060/;

function contieneVariable(comando) {
  return typeof comando === 'string' && RE_VARIABLE.test(comando);
}

// Seccion 2: ordenes de escritura que cuentan como palabra, sin distinguir
// mayusculas. Se permite `.exe` pegado al final.
const NOMBRES_ESCRITURA = [
  'mkdir',
  'touch',
  'rmdir',
  'rm',
  'tee',
  'truncate',
  'mv',
  'cp',
  'ln',
  'install',
  'del',
  'erase',
  'copy',
  'move',
  'xcopy',
  'robocopy',
  'md',
  'rd',
  'New-Item',
  'Remove-Item',
  'Copy-Item',
  'Move-Item',
  'Set-Content',
  'Add-Content',
  'Out-File',
];

// Una orden de escritura cuenta como palabra si antes hay un inicio de texto,
// un espacio, `;`, `&`, `|`, `(`, `{`, un acento grave, una comilla o una
// barra (`/usr/bin/mv`, `C:\Windows\System32\robocopy.exe`), y despues un fin
// de texto, un espacio, `;`, `&`, `|`, `)`, un acento grave o una comilla.
const RE_ORDEN_ESCRITURA = new RegExp(
  `(?:^|[\\s;&|({\u0060"'/\\\\])(?:${NOMBRES_ESCRITURA.join('|')})(?:\\.exe)?(?=$|[\\s;&|)\u0060"'])`,
  'i',
);

// `sed` como palabra; la opcion en sitio (`-i`, `-<letras>i<letras>` o
// `--in-place`, con o sin sufijo de respaldo: `-i.bak`, `--in-place=.bak`) se
// busca en la misma orden, antes de un salto de linea, `;`, `&` o `|`.
const RE_SED = /(?:^|[\s;&|({\u0060"'])sed(?=$|[\s;&|)\u0060"'])/i;
const RE_OPCION_SED_EN_SITIO =
  /(?:^|[\s;&|({\u0060"'])(?:--in-place(?:=[^\s;&|)\u0060"']*)?|-[A-Za-z]*i[^\s;&|)\u0060"']*)(?=$|[\s;&|)\u0060"'])/;

function sedEscribeEnSitio(comando) {
  // Cada `sed` se revisa en su propia orden: una opcion `-i` de otra orden no
  // cuenta, y un `sed` posterior con `-i` si.
  const buscar = new RegExp(RE_SED.source, 'gi');
  let sed = buscar.exec(comando);
  while (sed !== null) {
    const resto = comando.slice(sed.index + sed[0].length);
    const fin = resto.search(/[\n;&|]/);
    const orden = fin === -1 ? resto : resto.slice(0, fin);
    if (RE_OPCION_SED_EN_SITIO.test(orden)) return true;
    sed = buscar.exec(comando);
  }
  return false;
}

// Redireccion de salida `>`, `>>`, `>|`, `&>` o `N>`: no cuenta si forma
// parte de `=>`, `->` o `<>`, si va seguida de `&` (`2>&1`) o si el destino es
// `/dev/null` o `nul`.
const RE_FIN_DESTINO = /[\s;&|]/;
const DESTINOS_NULOS = new Set(['/dev/null', 'nul']);

function tieneRedireccionDeSalida(comando) {
  for (let i = 0; i < comando.length; i += 1) {
    if (comando[i] !== '>') continue;
    const anterior = i > 0 ? comando[i - 1] : '';
    if (anterior === '=' || anterior === '-' || anterior === '<') continue;
    let j = i + 1;
    if (comando[j] === '>' || comando[j] === '|') j += 1;
    if (comando[j] === '&') continue;
    let k = j;
    while (k < comando.length && (comando[k] === ' ' || comando[k] === '\t')) k += 1;
    let destino = '';
    while (k < comando.length && !RE_FIN_DESTINO.test(comando[k])) {
      destino += comando[k];
      k += 1;
    }
    destino = destino.replace(/^["']+|["']+$/g, '');
    if (DESTINOS_NULOS.has(destino.toLowerCase())) continue;
    return true;
  }
  return false;
}

const HERRAMIENTAS_ESCRITURA = new Set(['write', 'edit', 'patch', 'multiedit']);

// Marca de escritura: las herramientas de escritura siempre; la terminal si su
// texto crudo tiene una orden de escritura, un `sed` en sitio o una
// redireccion de salida. No depende del alcance ni de los `cd`.
function esEscritura(herramienta, input) {
  if (HERRAMIENTAS_ESCRITURA.has(herramienta)) return true;
  if (herramienta !== 'shell' && herramienta !== 'bash') return false;
  const comando = input.command;
  if (typeof comando !== 'string' || comando.trim().length === 0) return false;
  if (RE_ORDEN_ESCRITURA.test(comando)) return true;
  if (sedEscribeEnSitio(comando)) return true;
  return tieneRedireccionDeSalida(comando);
}

// Una carpeta temporal sirve solo si es absoluta y no es la raiz de una unidad.
function temporalValido(carpeta) {
  if (typeof carpeta !== 'string' || carpeta.trim().length === 0) return false;
  const ruta = carpeta.trim().replace(/\\/g, '/');
  if (!/^[A-Za-z]:[\\/]/.test(ruta) && !ruta.startsWith('/')) return false;
  const sinBarraFinal = ruta.replace(/\/+$/, '');
  return sinBarraFinal !== '' && !/^[A-Za-z]:$/.test(sinBarraFinal);
}

/**
 * Audita los tool_use de la salida de opencode: web, rutas fuera del repo y de
 * la carpeta del bloque, comandos de terminal que salen y permisos negados.
 * Cada acceso se clasifica como `fuera`, `temporal`, `negado` o `variable`, y
 * dice si la llamada contiene alguna escritura.
 */
export function auditarAccesosOpencode(eventos, { repo, bloqueDir, temporales = [] } = {}) {
  const accesos = [];
  if (!Array.isArray(eventos)) return accesos;
  const extra = (Array.isArray(temporales) ? temporales : []).filter(temporalValido);
  const alcance = { repo, bloqueDir };
  const alcanceExtra = { repo, bloqueDir, extra };
  // Sin `repo` de texto no hay base para rutas relativas: la regla del
  // temporal no se aplica y lo que se informa por rutas sale `fuera`.
  const tieneRepo = typeof repo === 'string' && repo.trim().length > 0;
  for (const evento of eventos) {
    if (!esObjetoPlano(evento)) continue;
    const part = esObjetoPlano(evento.part) ? evento.part : null;
    const esTool = evento.type === 'tool_use' || part?.type === 'tool';
    if (!esTool || !part) continue;
    const herramienta = typeof part.tool === 'string' ? part.tool : '';
    const state = esObjetoPlano(part.state) ? part.state : {};
    const input = esObjetoPlano(state.input) ? state.input : {};
    const detalle = detalleOpencode(input);
    const error = typeof state.error === 'string' ? state.error : '';
    const negado = /permission denied/i.test(error);
    const esWeb = herramienta === 'webfetch' || herramienta === 'websearch';
    const esTerminal = herramienta === 'shell' || herramienta === 'bash';
    // Sin base (evento sin `repo`) una ruta relativa no se puede resolver: se
    // informa como fuera en lugar de lanzar.
    const saleSeguro = (alcanceUsado) => {
      try {
        return saleDelAlcance(herramienta, input, alcanceUsado);
      } catch {
        return true;
      }
    };
    const saleBase = saleSeguro(alcance);
    const informaMain = esWeb || saleBase || negado;
    // Una variable en el texto crudo del comando informa el evento como
    // `variable` aunque `main` no lo informe.
    const variable = esTerminal && contieneVariable(input.command);
    if (!informaMain && !variable) continue;
    const saleConTemporales = tieneRepo ? saleSeguro(alcanceExtra) : saleBase;
    const escritura = esEscritura(herramienta, input);
    let clase;
    if (esWeb || saleConTemporales) clase = 'fuera';
    else if (saleBase) clase = 'temporal';
    else if (negado) clase = 'negado';
    else clase = 'variable';
    accesos.push({ herramienta, detalle, negado, escritura, clase });
  }
  return accesos;
}
