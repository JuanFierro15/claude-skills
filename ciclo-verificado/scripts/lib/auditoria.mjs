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
  const grupo = /\{([^{}]*,[^{}]*)\}/.exec(palabra);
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
// de afuera tal cual (solo se neutraliza la opcion `/c` o `/k` de `cmd` en la
// misma posicion del texto, nunca se parte ni se rearma) y, aparte, cada cadena
// interna se construye desde los valores de las palabras que esa terminal
// recibe y se analiza como un comando suelto: rutas fuera del alcance y, otra
// vez, terminales anidadas. Se lee cada dialecto con sus comillas, escapes,
// separadores, redirecciones y heredocs. Las cadenas de `cmd` y PowerShell se
// leen ademas como POSIX: un `bash` de Git Bash lanzado desde ahi recibe sus
// comillas simples intactas. Ante cualquier duda (lector que no
// puede leer el texto, demasiada profundidad o demasiadas cadenas) se informa.
// Queda fuera `-EncodedCommand` de PowerShell, el codigo de un interprete
// (`node -e`, `python -c`), un script por archivo (`bash script.sh`) y las
// opciones de `cmd` distintas de `/c` y `/k` (issue #42).
// ---------------------------------------------------------------------------

const DIALECTO_POSIX = 'posix';
const DIALECTO_CMD = 'cmd';
const DIALECTO_POWERSHELL = 'powershell';

const TERMINALES_ANIDADAS = new Set(['bash', 'sh', 'zsh', 'dash', 'powershell', 'pwsh', 'cmd']);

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

// Opciones de `cmd` que pueden ir antes de la de la cadena: `/x` o `//x`, con
// `:valor` opcional.
const RE_OPCION_DE_CMD = /^(?:\/\/|\/)[A-Za-z](?::[\s\S]*)?$/;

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

// Lee la redireccion que empieza en `posicion`, si la hay. Devuelve el fin del
// operador, si la palabra que sigue es su destino y, en POSIX, si abre un
// heredoc. `2>&1` y `>&2` no llevan destino.
function leerRedireccion(texto, posicion, dialecto) {
  let i = posicion;
  if (dialecto === DIALECTO_POSIX && texto[i] === '&' && texto[i + 1] === '>') {
    i += 2;
    return { fin: i, destino: true };
  }
  if (dialecto === DIALECTO_POWERSHELL && texto[i] === '*') i += 1;
  while (i < texto.length && texto[i] >= '0' && texto[i] <= '9') i += 1;
  const operador = texto[i];
  if (operador !== '>' && operador !== '<') return null;
  if (operador === '>') {
    let j = i + 1;
    if (texto[j] === '>') j += 1;
    if (texto[j] === '&') {
      let k = j + 1;
      while (k < texto.length && texto[k] >= '0' && texto[k] <= '9') k += 1;
      if (k > j + 1) return { fin: k, destino: false };
      return { fin: j + 1, destino: true };
    }
    return { fin: j, destino: true };
  }
  // `<`: `<<<` entrega una palabra y `<<`/`<<-` abren un heredoc.
  let j = i + 1;
  if (texto[j] === '<') {
    j += 1;
    if (texto[j] === '<') return { fin: j + 1, destino: true };
    if (texto[j] === '-') return { fin: j + 1, destino: false, heredoc: true, quitarTabs: true };
    return { fin: j, destino: false, heredoc: true, quitarTabs: false };
  }
  if (texto[j] === '>') j += 1;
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

// Lector de palabras por dialecto. Devuelve `{ segmentos }` donde cada segmento
// trae su texto crudo y sus palabras `{ valor, crudo, inicio, fin,
// esDestinoDeRedireccion }`, o `{ error: true }` si no puede leer el texto
// (comilla sin cerrar, heredoc sin su delimitador).
function leerSegmentos(texto, dialecto) {
  const esPosix = dialecto === DIALECTO_POSIX;
  const esCmd = dialecto === DIALECTO_CMD;
  const segmentos = [];
  let palabras = [];
  let inicioSegmento = 0;
  let heredocs = [];
  let i = 0;

  const cerrarSegmento = (fin) => {
    segmentos.push({ texto: texto.slice(inicioSegmento, fin), palabras });
    palabras = [];
  };

  const finDePalabra = (caracter, posicion) => {
    if (esEspacioDeTexto(caracter) || caracter === '\n' || caracter === '\r') return true;
    if (caracter === '<' || caracter === '>') return true;
    if (esPosix) {
      return ';&|(){}'.includes(caracter) || caracter === '\u0060' ||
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
    while (j < texto.length) {
      const caracter = texto[j];
      if (finDePalabra(caracter, j)) break;
      if (esPosix) {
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
              if (siguiente === '"' || siguiente === '\\' || siguiente === '$' || siguiente === '\u0060') {
                valor += siguiente;
                k += 2;
                continue;
              }
              if (siguiente === '\n') {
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
          if (siguiente === undefined) return null;
          if (siguiente !== '\n') valor += siguiente;
          j += 2;
          continue;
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
    return { valor, crudo: texto.slice(inicio, j), inicio, fin: j, esDestinoDeRedireccion: false };
  };

  const saltarEspacios = (posicion) => {
    let j = posicion;
    while (j < texto.length && (texto[j] === ' ' || texto[j] === '\t')) j += 1;
    return j;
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
    if (esPosix && caracter === '#') {
      const fin = texto.indexOf('\n', i);
      i = fin === -1 ? texto.length : fin;
      continue;
    }
    const redireccion = leerRedireccion(texto, i, dialecto);
    if (redireccion !== null) {
      i = redireccion.fin;
      const objetivo = saltarEspacios(i);
      const hayPalabra =
        objetivo < texto.length && texto[objetivo] !== '\n' && texto[objetivo] !== '\r';
      if (hayPalabra) {
        const palabra = leerPalabra(objetivo);
        if (palabra === null) return { error: true };
        palabra.esDestinoDeRedireccion = Boolean(redireccion.destino);
        palabras.push(palabra);
        i = palabra.fin;
        if (redireccion.heredoc) {
          heredocs.push({ delimitador: palabra.valor, quitarTabs: Boolean(redireccion.quitarTabs) });
        }
      }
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
    if (esPosix && ';'.includes(caracter)) {
      cerrarSegmento(i);
      i += 1;
      inicioSegmento = i;
      continue;
    }
    if (!esCmd && ';'.includes(caracter)) {
      cerrarSegmento(i);
      i += 1;
      inicioSegmento = i;
      continue;
    }
    if ((esPosix || dialecto === DIALECTO_POWERSHELL) && '(){}'.includes(caracter)) {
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
      cerrarSegmento(i);
      i += 2;
      inicioSegmento = i;
      continue;
    }
    if (esPosix && caracter === '\u0060') {
      cerrarSegmento(i);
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

// true si `texto` nombra una terminal. Solo se usa cuando el lector no puede
// leer: ahi se informa salvo que no haya ninguna terminal que analizar.
const RE_NOMBRA_TERMINAL = /\b(?:bash|sh|zsh|dash|pwsh|powershell|cmd)(?:\.exe)?\b/i;

function nombraUnaTerminal(texto) {
  return RE_NOMBRA_TERMINAL.test(texto);
}

// true si la palabra es el `cmd` que corre el segmento: `cmd`, `cmd.exe` o una
// ruta absoluta que termina en `cmd.exe`. Una ruta relativa (`src/cmd`,
// `tools/cmd.exe`) es un argumento, no la terminal.
function esCmdComandoDeLaPalabra(palabra) {
  for (const forma of [palabra.valor, palabra.crudo]) {
    const limpio = forma.replace(/^["']+|["']+$/g, '');
    const partes = limpio.split(/[\\/]/);
    const nombre = (partes.pop() ?? '').toLowerCase();
    if (nombre === 'cmd') return partes.length === 0;
    if (nombre === 'cmd.exe' && (partes.length === 0 || pareceRutaAbsoluta(limpio))) return true;
  }
  return false;
}

// Cambia cada `/c` o `/k` exento (criterio C2) por `-c` o `-k` en la misma
// posicion del texto: no se parte ni se rearma el comando. El dialecto es el
// del texto que se lee (el de afuera es POSIX; una cadena de `cmd`, `cmd`).
export function neutralizarOpcionesDeCmd(texto, dialecto = DIALECTO_POSIX) {
  if (typeof texto !== 'string' || texto.length === 0) return texto;
  const leido = leerSegmentos(texto, dialecto);
  if (leido.error) return texto;
  const posiciones = [];
  for (const segmento of leido.segmentos) {
    const palabras = segmento.palabras;
    let i = 0;
    while (i < palabras.length && RE_ASIGNACION.test(palabras[i].valor)) i += 1;
    if (i >= palabras.length || !esCmdComandoDeLaPalabra(palabras[i])) continue;
    for (let j = i + 1; j < palabras.length; j += 1) {
      const palabra = palabras[j];
      // El destino de una redireccion se salta sin cortar la tanda y nunca se
      // exime.
      if (palabra.esDestinoDeRedireccion) continue;
      // Una palabra entre comillas no es una opcion de `cmd`.
      if (palabra.crudo !== palabra.valor) break;
      if (/^\/[ck]$/i.test(palabra.valor)) {
        posiciones.push(palabra.inicio);
        break;
      }
      if (!RE_OPCION_DE_CMD.test(palabra.valor)) break;
    }
  }
  if (posiciones.length === 0) return texto;
  let resultado = texto;
  for (const posicion of posiciones) {
    resultado = `${resultado.slice(0, posicion)}-${resultado.slice(posicion + 1)}`;
  }
  return resultado;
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
    const valores = palabras.slice(indice + 1).map((otra) => otra.valor);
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
    for (let k = indice + 1; k < palabras.length; k += 1) valores.push(palabras[k].valor);
    if (valores.length === 0) return cadenas;
    cadenas.push(valores.join(' '));
    cadenas.push(lineaDeWindows(valores));
    return cadenas;
  }
  if (RE_OPCION_POSIX_CON_C.test(palabra.valor) && palabras[indice + 1] !== undefined) {
    cadenas.push(palabras[indice + 1].valor);
  }
  return cadenas;
}

// Nombre de la terminal de una palabra, si lo es.
function terminalDePalabra(palabra) {
  for (const forma of [palabra.valor, palabra.crudo]) {
    const nombre = nombreDeTerminalDeTexto(forma);
    if (TERMINALES_ANIDADAS.has(nombre)) return nombre;
  }
  return null;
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
// informa `main`), solo no agrega base.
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
    if (resultado.length >= MAX_BASES_COMANDO) break;
  }
  return resultado;
}

function claveDeAnalisis(dialecto, texto, bases) {
  const llavesBases = bases.map((baseActual) => normalizarParaContener(baseActual)).join('\u0001');
  return `${dialecto}\u0000${texto}\u0000${llavesBases}`;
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
  const leido = leerSegmentos(texto, dialecto);
  if (leido.error) {
    const resultado = nombraUnaTerminal(texto);
    estado.memo.set(clave, resultado);
    return resultado;
  }
  let basesActuales = bases;
  for (const segmento of leido.segmentos) {
    // Familias de terminal ya vistas en el segmento: una opcion de cadena que
    // las sigue se abre una sola vez, no una vez por cada terminal.
    const dialectosHijos = new Set();
    for (let i = 0; i < segmento.palabras.length; i += 1) {
      const palabra = segmento.palabras[i];
      const terminal = terminalDePalabra(palabra);
      if (terminal !== null) {
        dialectosHijos.add(familiaDeTerminal(terminal));
        continue;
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
            if (!estado.memo.has(claveCadena)) {
              estado.cadenas += 1;
              if (estado.cadenas > MAX_CADENAS_ANIDADAS) {
                estado.memo.set(clave, true);
                return true;
              }
            }
            const neutralizada = neutralizarOpcionesDeCmd(cadena, dialectoLectura);
            for (const baseActual of basesActuales) {
              if (comandoSaleDelRepo(neutralizada, alcance, baseActual)) {
                estado.memo.set(clave, true);
                return true;
              }
            }
            if (analizarCadenas(cadena, dialectoLectura, basesActuales, alcance, estado, profundidad + 1)) {
              estado.memo.set(clave, true);
              return true;
            }
          }
        }
      }
    }
    basesActuales = basesTrasSegmento(basesActuales, segmento.texto, alcance);
  }
  estado.memo.set(clave, false);
  return false;
}

// Revisiones de la ultima auditoria anidada: cuantas candidatas se abrieron y
// cuantas se neutralizaron y revisaron de verdad (las que no estaban ya
// revisadas en la llamada). Lo usan las pruebas de C7 para comprobar que no se
// repite el trabajo. Es informacion de las pruebas: no cambia el resultado.
let ultimasCuentasAnidadas = { candidatas: 0, revisiones: 0 };

export function cuentasDeUltimaAuditoriaAnidada() {
  return { ...ultimasCuentasAnidadas };
}

// Analiza las cadenas internas del comando. El memo y el conteo de cadenas son
// por llamada de nivel superior: dos auditorias seguidas no se contaminan.
function analisisAnidado(comando, alcance, base) {
  if (typeof comando !== 'string' || comando.trim().length === 0) return false;
  const bases = typeof base === 'string' && base.length > 0 ? [base] : [];
  if (bases.length === 0) return false;
  const estado = { memo: new Map(), cadenas: 0, revisadas: new Set(), candidatas: 0, revisiones: 0 };
  ultimasCuentasAnidadas = { candidatas: 0, revisiones: 0 };
  try {
    const resultado = analizarCadenas(comando, DIALECTO_POSIX, bases, alcance, estado, 0);
    ultimasCuentasAnidadas = { candidatas: estado.candidatas, revisiones: estado.revisiones };
    return resultado;
  } catch {
    // Ante la duda, informa: ninguna excepcion sale del analisis anidado.
    ultimasCuentasAnidadas = { candidatas: estado.candidatas, revisiones: estado.revisiones };
    return true;
  }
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
  // La auditoria de `main` ve el comando con cada `/c` o `/k` exento cambiado
  // por `-c` o `-k` en la misma posicion; el analisis anidado agrega las cadenas
  // internas. La union nunca pierde un informe de `main`.
  const neutralizado = esTerminal ? neutralizarOpcionesDeCmd(input.command) : input.command;
  const base = (workdir && rutaDesdeToken(workdir, alcance.repo)) || alcance.repo;
  const comandoFuera =
    esTerminal &&
    (rutaDeInputFuera(workdir, alcance) ||
      comandoSaleDelRepo(neutralizado, alcance, base) ||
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
