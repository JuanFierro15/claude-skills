// Hook PreToolUse que impide commit, push y merge sobre main o master.
//
// La lectura del comando esta separada de la decision: `parsear` convierte el
// texto de Bash en segmentos (palabras ya sin comillas, sin redirecciones y
// sin prefijos, o un cambio de carpeta) y `decidir` recorre esos segmentos
// llevando la carpeta y la rama simulada de cada repo.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const RAMAS_PROTEGIDAS = new Set(['main', 'master']);
const SUBCOMANDOS_DE_RAMA = new Set([
  'commit',
  'merge',
  'cherry-pick',
  'revert',
  'am',
  'rebase',
]);
const OPCIONES_CON_VALOR_PUSH = new Set([
  '--repo',
  '--push-option',
  '--receive-pack',
  '--exec',
]);
const FRASE_TERMINAL = 'Si de verdad hace falta, lo corre una persona en su terminal.';

// ---------------------------------------------------------------------------
// Lectura del texto de Bash
// ---------------------------------------------------------------------------

function esAsignacion(palabra) {
  return /^[A-Za-z_][A-Za-z0-9_]*=/.test(palabra);
}

function esGit(palabra) {
  const base = palabra.replace(/\\/g, '/').split('/').pop().toLowerCase();
  return base === 'git' || base === 'git.exe';
}

/** Devuelve la primera linea no vacia de la salida de git. */
function primeraLinea(salida) {
  const lineas = String(salida ?? '').split(/\r?\n/);
  for (const linea of lineas) {
    const limpia = linea.trim();
    if (limpia) return limpia;
  }
  return null;
}

/** Salta un word de Bash desde `i` sin interpretarlo (para delimitadores y destinos). */
function saltarPalabraCruda(texto, i) {
  let j = i;
  while (j < texto.length) {
    const c = texto[j];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') break;
    if (c === ';' || c === '&' || c === '|' || c === '<' || c === '>') break;
    if (c === "'") {
      const fin = texto.indexOf("'", j + 1);
      j = fin < 0 ? texto.length : fin + 1;
      continue;
    }
    if (c === '"') {
      j = leerComillasDobles(texto, j + 1).fin;
      continue;
    }
    if (c === '\\' && texto[j + 1] === '\n') {
      j += 2;
      continue;
    }
    j += 1;
  }
  return j;
}

/** Lee el delimitador de un heredoc (`<<EOF`, `<<-EOF`, `<<'EOF'`, `<<"EOF"`). */
function leerDelimitador(texto, i) {
  let j = i;
  while (texto[j] === ' ' || texto[j] === '\t') j += 1;
  let delimitador = '';
  while (j < texto.length) {
    const c = texto[j];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') break;
    if (c === ';' || c === '&' || c === '|' || c === '<' || c === '>') break;
    if (c === '\\') {
      delimitador += texto[j + 1] ?? '';
      j += 2;
      continue;
    }
    if (c === "'") {
      const fin = texto.indexOf("'", j + 1);
      if (fin < 0) {
        delimitador += texto.slice(j + 1);
        j = texto.length;
      } else {
        delimitador += texto.slice(j + 1, fin);
        j = fin + 1;
      }
      continue;
    }
    if (c === '"') {
      const leido = leerComillasDobles(texto, j + 1);
      delimitador += leido.contenido;
      j = leido.fin;
      continue;
    }
    delimitador += c;
    j += 1;
  }
  return { delimitador, fin: j };
}

/** Lee una redireccion a partir del operador y devuelve donde sigue el texto. */
function leerRedireccion(texto, pos) {
  let i = pos;
  const operador = texto[i];
  i += 1;

  if (operador === '<' && texto[i] === '<' && texto[i + 1] !== '<') {
    i += 1;
    let sinTabs = false;
    if (texto[i] === '-') {
      sinTabs = true;
      i += 1;
    }
    const leido = leerDelimitador(texto, i);
    return { fin: leido.fin, heredoc: { delimitador: leido.delimitador, sinTabs } };
  }

  if (texto[i] === operador) i += 1;

  if (texto[i] === '&') {
    i += 1;
    while (i < texto.length && /[0-9-]/.test(texto[i])) i += 1;
    return { fin: i };
  }

  i = saltarDestino(texto, i);
  return { fin: i };
}

/** Salta el archivo o descriptor de una redireccion. */
function saltarDestino(texto, i) {
  let j = i;
  while (texto[j] === ' ' || texto[j] === '\t') j += 1;
  if (j >= texto.length) return j;
  const c = texto[j];
  if (c === '\n' || c === '\r' || c === ';' || c === '&' || c === '|') return j;
  return saltarPalabraCruda(texto, j);
}

/** Salta las lineas del cuerpo de los heredocs pendientes. */
function saltarCuerposHeredoc(texto, i, heredocs) {
  let j = i;
  for (const heredoc of heredocs) {
    while (j < texto.length) {
      const finLinea = texto.indexOf('\n', j);
      const fin = finLinea < 0 ? texto.length : finLinea;
      let linea = texto.slice(j, fin);
      if (linea.endsWith('\r')) linea = linea.slice(0, -1);
      const comparada = heredoc.sinTabs ? linea.replace(/^\t+/, '') : linea;
      j = finLinea < 0 ? texto.length : finLinea + 1;
      if (comparada === heredoc.delimitador) break;
    }
  }
  return j;
}

/** Lee el contenido de una cadena entre comillas dobles. */
function leerComillasDobles(texto, i) {
  let contenido = '';
  let j = i;
  while (j < texto.length) {
    const c = texto[j];
    if (c === '"') return { contenido, fin: j + 1 };
    if (c === '\\') {
      const siguiente = texto[j + 1];
      if (siguiente === '\n') {
        j += 2;
        continue;
      }
      if (siguiente === '\r' && texto[j + 2] === '\n') {
        j += 3;
        continue;
      }
      if (siguiente === '"' || siguiente === '\\' || siguiente === '$' || siguiente === '`') {
        contenido += siguiente;
        j += 2;
        continue;
      }
      contenido += c;
      j += 1;
      continue;
    }
    if (c === '$' && texto[j + 1] === '(') {
      const fin = consumirSubshell(texto, j + 2);
      contenido += texto.slice(j, fin);
      j = fin;
      continue;
    }
    if (c === '`') {
      const fin = consumirBacktick(texto, j + 1);
      contenido += texto.slice(j, fin);
      j = fin;
      continue;
    }
    contenido += c;
    j += 1;
  }
  return { contenido, fin: j };
}

/** Salta una cadena entre comillas dobles dentro de una sustitucion. */
function consumirDobleOpaco(texto, i) {
  let j = i;
  while (j < texto.length) {
    const c = texto[j];
    if (c === '\\') {
      j += 2;
      continue;
    }
    if (c === '"') return j + 1;
    j += 1;
  }
  return j;
}

/** Salta un bloque entre backticks y devuelve la posicion siguiente. */
function consumirBacktick(texto, i) {
  let j = i;
  while (j < texto.length) {
    const c = texto[j];
    if (c === '\\') {
      j += 2;
      continue;
    }
    if (c === '`') return j + 1;
    j += 1;
  }
  return j;
}

/** Salta un bloque `$(...)` y devuelve la posicion siguiente al parentesis de cierre. */
function consumirSubshell(texto, i) {
  let j = i;
  let profundidad = 1;
  let heredocs = [];
  while (j < texto.length) {
    const c = texto[j];
    if (c === '\n' || (c === '\r' && texto[j + 1] === '\n')) {
      j += c === '\r' ? 2 : 1;
      if (heredocs.length > 0) {
        j = saltarCuerposHeredoc(texto, j, heredocs);
        heredocs = [];
      }
      continue;
    }
    if (c === '\\') {
      j += 2;
      continue;
    }
    if (c === "'") {
      const fin = texto.indexOf("'", j + 1);
      j = fin < 0 ? texto.length : fin + 1;
      continue;
    }
    if (c === '"') {
      j = consumirDobleOpaco(texto, j + 1);
      continue;
    }
    if (c === '`') {
      j = consumirBacktick(texto, j + 1);
      continue;
    }
    if (c === '<' && texto[j + 1] === '<' && texto[j + 2] !== '<') {
      const leido = leerRedireccion(texto, j);
      if (leido.heredoc) heredocs.push(leido.heredoc);
      j = leido.fin;
      continue;
    }
    if (c === '(') {
      profundidad += 1;
      j += 1;
      continue;
    }
    if (c === ')') {
      profundidad -= 1;
      j += 1;
      if (profundidad === 0) return j;
      continue;
    }
    j += 1;
  }
  return j;
}

/** Quita asignaciones y prefijos (`env`, `command`, `exec`, `time`, `nohup`). */
function limpiarPrefijos(palabras) {
  let i = 0;
  while (i < palabras.length) {
    const palabra = palabras[i];
    if (esAsignacion(palabra)) {
      i += 1;
      continue;
    }
    if (palabra === 'env') {
      i += 1;
      while (i < palabras.length) {
        const siguiente = palabras[i];
        if (esAsignacion(siguiente) || (siguiente.startsWith('-') && siguiente.length > 1)) {
          i += 1;
          continue;
        }
        break;
      }
      continue;
    }
    if (palabra === 'command' || palabra === 'exec' || palabra === 'time' || palabra === 'nohup') {
      i += 1;
      while (i < palabras.length && /^-[A-Za-z]+$/.test(palabras[i])) i += 1;
      continue;
    }
    break;
  }
  return palabras.slice(i);
}

/** Convierte las palabras de un segmento en un comando, un cd o una carpeta desconocida. */
function crearSegmento(palabrasCrudas, textoRaw) {
  const palabras = limpiarPrefijos(palabrasCrudas);
  if (palabras.length === 0) return null;
  const primero = palabras[0];
  if (primero === 'cd') {
    return { tipo: 'cd', ruta: palabras.length > 1 ? palabras[1] : null, texto: textoRaw };
  }
  if (primero === 'pushd') {
    if (palabras.length > 1) return { tipo: 'cd', ruta: palabras[1], texto: textoRaw };
    return { tipo: 'cwd-desconocido', texto: textoRaw };
  }
  if (primero === 'popd') return { tipo: 'cwd-desconocido', texto: textoRaw };
  return { tipo: 'comando', palabras, texto: textoRaw };
}

/**
 * Convierte el texto de Bash en una lista de segmentos. Cada segmento es un
 * comando con sus palabras ya limpias, un `cd` o una carpeta desconocida.
 */
export function parsear(texto) {
  const segmentos = [];
  let palabras = [];
  let actual = '';
  let enPalabra = false;
  let inicioSegmento = -1;
  let heredocs = [];
  let i = 0;

  const empezarPalabra = (pos) => {
    if (!enPalabra) {
      enPalabra = true;
      actual = '';
      if (inicioSegmento < 0) inicioSegmento = pos;
    }
  };

  const cerrarPalabra = () => {
    if (enPalabra) {
      palabras.push(actual);
      actual = '';
      enPalabra = false;
    }
  };

  const cerrarSegmento = (fin) => {
    cerrarPalabra();
    if (palabras.length > 0) {
      const segmento = crearSegmento(palabras, texto.slice(inicioSegmento, fin).trim());
      if (segmento) segmentos.push(segmento);
      palabras = [];
    }
    inicioSegmento = -1;
  };

  while (i < texto.length) {
    const c = texto[i];

    if (c === '\\') {
      const siguiente = texto[i + 1];
      if (siguiente === '\n') {
        i += 2;
        continue;
      }
      if (siguiente === '\r' && texto[i + 2] === '\n') {
        i += 3;
        continue;
      }
      empezarPalabra(i);
      actual += c;
      i += 1;
      continue;
    }

    if (c === "'") {
      empezarPalabra(i);
      const fin = texto.indexOf("'", i + 1);
      if (fin < 0) {
        actual += texto.slice(i + 1);
        i = texto.length;
      } else {
        actual += texto.slice(i + 1, fin);
        i = fin + 1;
      }
      continue;
    }

    if (c === '"') {
      empezarPalabra(i);
      const leido = leerComillasDobles(texto, i + 1);
      actual += leido.contenido;
      i = leido.fin;
      continue;
    }

    if (c === '$' && texto[i + 1] === '(') {
      empezarPalabra(i);
      const fin = consumirSubshell(texto, i + 2);
      actual += texto.slice(i, fin);
      i = fin;
      continue;
    }

    if (c === '`') {
      empezarPalabra(i);
      const fin = consumirBacktick(texto, i + 1);
      actual += texto.slice(i, fin);
      i = fin;
      continue;
    }

    if (c === '#' && !enPalabra) {
      const fin = texto.indexOf('\n', i);
      i = fin < 0 ? texto.length : fin;
      continue;
    }

    if (c === '\n' || (c === '\r' && texto[i + 1] === '\n')) {
      const fin = i;
      cerrarSegmento(fin);
      i += c === '\r' ? 2 : 1;
      if (heredocs.length > 0) {
        i = saltarCuerposHeredoc(texto, i, heredocs);
        heredocs = [];
      }
      continue;
    }

    if (c === '&') {
      if (texto[i + 1] === '&') {
        cerrarSegmento(i);
        i += 2;
        continue;
      }
      if (texto[i + 1] === '>') {
        i += 2;
        if (texto[i] === '>') i += 1;
        i = saltarDestino(texto, i);
        continue;
      }
      cerrarSegmento(i);
      i += 1;
      continue;
    }

    if (c === '|' || c === ';') {
      cerrarSegmento(i);
      i += 1;
      continue;
    }

    if (c === '>' || c === '<') {
      cerrarPalabra();
      const leido = leerRedireccion(texto, i);
      if (leido.heredoc) heredocs.push(leido.heredoc);
      i = leido.fin;
      continue;
    }

    if (c >= '0' && c <= '9' && !enPalabra) {
      const coincidencia = /^\d+[<>]/.exec(texto.slice(i));
      if (coincidencia) {
        const posOperador = i + coincidencia[0].length - 1;
        const leido = leerRedireccion(texto, posOperador);
        if (leido.heredoc) heredocs.push(leido.heredoc);
        i = leido.fin;
        continue;
      }
      empezarPalabra(i);
      actual += c;
      i += 1;
      continue;
    }

    if (c === ' ' || c === '\t') {
      cerrarPalabra();
      i += 1;
      continue;
    }

    if (c === '(' || c === ')') {
      if (enPalabra) {
        actual += c;
        i += 1;
        continue;
      }
      cerrarSegmento(i);
      i += 1;
      continue;
    }

    empezarPalabra(i);
    actual += c;
    i += 1;
  }

  cerrarSegmento(texto.length);
  return segmentos;
}

// ---------------------------------------------------------------------------
// Lectura del texto de PowerShell
// ---------------------------------------------------------------------------

const CAMBIOS_POWERSHELL = new Set([
  'cd',
  'chdir',
  'sl',
  'set-location',
  'push-location',
  'pushd',
]);
const DESCONOCIDOS_POWERSHELL = new Set(['pop-location', 'popd']);

/** Lee una cadena de PowerShell entre comillas simples (`''` es una comilla). */
function leerComillasSimplesPowerShell(texto, i) {
  let contenido = '';
  let j = i;
  while (j < texto.length) {
    const c = texto[j];
    if (c === "'") {
      if (texto[j + 1] === "'") {
        contenido += "'";
        j += 2;
        continue;
      }
      return { contenido, fin: j + 1 };
    }
    contenido += c;
    j += 1;
  }
  return null;
}

/** Lee una cadena de PowerShell entre comillas dobles (el acento grave escapa). */
function leerComillasDoblesPowerShell(texto, i) {
  let contenido = '';
  let j = i;
  while (j < texto.length) {
    const c = texto[j];
    if (c === '"') {
      if (texto[j + 1] === '"') {
        contenido += '"';
        j += 2;
        continue;
      }
      return { contenido, fin: j + 1 };
    }
    if (c === '`') {
      const siguiente = texto[j + 1];
      if (siguiente === '\n') {
        j += 2;
        continue;
      }
      if (siguiente === '\r' && texto[j + 2] === '\n') {
        j += 3;
        continue;
      }
      if (siguiente !== undefined) {
        contenido += siguiente;
        j += 2;
        continue;
      }
      contenido += c;
      j += 1;
      continue;
    }
    contenido += c;
    j += 1;
  }
  return null;
}

/** Indica si en `i` empieza un here-string (`@'` o `@"` al final de una linea). */
function pareceHereStringPowerShell(texto, i) {
  const marca = texto[i + 1];
  if (marca !== "'" && marca !== '"') return false;
  let j = i + 2;
  if (texto[j] === '\r') j += 1;
  return j >= texto.length || texto[j] === '\n';
}

/**
 * Lee el cuerpo de un here-string de PowerShell. El cuerpo es una sola palabra.
 * Devuelve null si no encuentra la linea de cierre.
 */
function leerHereStringPowerShell(texto, i) {
  const cierre = `${texto[i + 1]}@`;
  let j = i + 2;
  if (texto[j] === '\r') j += 1;
  if (j >= texto.length || texto[j] !== '\n') return null;
  j += 1;
  const inicioCuerpo = j;
  while (j <= texto.length) {
    const finLinea = texto.indexOf('\n', j);
    const fin = finLinea < 0 ? texto.length : finLinea;
    const linea = texto.slice(j, fin).replace(/\r$/, '');
    if (linea.startsWith(cierre)) {
      return { contenido: texto.slice(inicioCuerpo, j), fin: j + cierre.length };
    }
    if (finLinea < 0) return null;
    j = finLinea + 1;
  }
  return null;
}

/** Salta una palabra cruda de PowerShell (para el destino de una redireccion). */
function saltarPalabraCrudaPowerShell(texto, i) {
  let j = i;
  while (j < texto.length) {
    const c = texto[j];
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') break;
    if (c === ';' || c === '|' || c === '&' || c === '>' || c === '<') break;
    if (c === "'") {
      const leido = leerComillasSimplesPowerShell(texto, j + 1);
      j = leido ? leido.fin : texto.length;
      continue;
    }
    if (c === '"') {
      const leido = leerComillasDoblesPowerShell(texto, j + 1);
      j = leido ? leido.fin : texto.length;
      continue;
    }
    if (c === '`') {
      j += 2;
      continue;
    }
    j += 1;
  }
  return j;
}

/** Salta el destino de una redireccion de PowerShell. */
function saltarDestinoPowerShell(texto, i) {
  let j = i;
  while (texto[j] === ' ' || texto[j] === '\t') j += 1;
  if (j >= texto.length) return j;
  const c = texto[j];
  if (c === '\n' || c === '\r' || c === ';' || c === '|' || c === '&' || c === '>') return j;
  return saltarPalabraCrudaPowerShell(texto, j);
}

/**
 * Lee una redireccion de PowerShell (`>`, `>>`, `2>`, `2>&1`, `*>`, `*>&1`)
 * desde el prefijo y devuelve donde sigue el texto.
 */
function leerRedireccionPowerShell(texto, i) {
  let j = i;
  while (texto[j] >= '0' && texto[j] <= '9') j += 1;
  if (texto[j] === '*') j += 1;
  if (texto[j] !== '>') return j;
  j += 1;
  if (texto[j] === '>') j += 1;
  if (texto[j] === '&') {
    j += 1;
    while (texto[j] >= '0' && texto[j] <= '9') j += 1;
    return j;
  }
  return saltarDestinoPowerShell(texto, j);
}

/** Devuelve la ruta de un cambio de carpeta de PowerShell, o null si falta. */
function rutaDeCambioPowerShell(args) {
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const bajo = arg.toLowerCase();
    if (bajo === '-path' || bajo === '-literalpath') {
      return i + 1 < args.length ? args[i + 1] : null;
    }
    if (arg.startsWith('-') && arg.length > 1) continue;
    return arg;
  }
  return null;
}

/** Convierte las palabras de un segmento de PowerShell en cd, desconocido o comando. */
function crearSegmentoPowerShell(palabras, textoRaw) {
  if (palabras.length === 0) return null;
  const nombre = palabras[0].toLowerCase();
  if (DESCONOCIDOS_POWERSHELL.has(nombre)) {
    return { tipo: 'cwd-desconocido', texto: textoRaw };
  }
  if (CAMBIOS_POWERSHELL.has(nombre)) {
    const ruta = rutaDeCambioPowerShell(palabras.slice(1));
    if (ruta === null) return { tipo: 'cwd-desconocido', texto: textoRaw };
    return { tipo: 'cd', ruta, texto: textoRaw, shell: 'powershell' };
  }
  return { tipo: 'comando', palabras, texto: textoRaw };
}

/**
 * Convierte el texto de PowerShell en una lista de segmentos con los mismos
 * tipos que la lectura de Bash. Devuelve null si no puede leerlo (comillas o
 * here-string sin cerrar), para fallar abierto.
 */
export function parsearPowerShell(texto) {
  const segmentos = [];
  let palabras = [];
  let actual = '';
  let enPalabra = false;
  let inicioSegmento = -1;
  let i = 0;

  const marcarInicio = (pos) => {
    if (inicioSegmento < 0) inicioSegmento = pos;
  };

  const empezarPalabra = (pos) => {
    if (!enPalabra) {
      enPalabra = true;
      actual = '';
      if (inicioSegmento < 0) inicioSegmento = pos;
    }
  };

  const cerrarPalabra = () => {
    if (enPalabra) {
      palabras.push(actual);
      actual = '';
      enPalabra = false;
    }
  };

  const cerrarSegmento = (fin) => {
    cerrarPalabra();
    if (palabras.length > 0) {
      const segmento = crearSegmentoPowerShell(palabras, texto.slice(inicioSegmento, fin).trim());
      if (segmento) segmentos.push(segmento);
      palabras = [];
    }
    inicioSegmento = -1;
  };

  while (i < texto.length) {
    const c = texto[i];

    if (c === ' ' || c === '\t' || c === '\f' || c === '\v') {
      cerrarPalabra();
      i += 1;
      continue;
    }

    if (c === '\n' || c === '\r') {
      cerrarSegmento(i);
      i += c === '\r' && texto[i + 1] === '\n' ? 2 : 1;
      continue;
    }

    if (c === '`') {
      const siguiente = texto[i + 1];
      if (siguiente === '\n') {
        cerrarPalabra();
        i += 2;
        continue;
      }
      if (siguiente === '\r' && texto[i + 2] === '\n') {
        cerrarPalabra();
        i += 3;
        continue;
      }
      if (siguiente === undefined) {
        i += 1;
        continue;
      }
      empezarPalabra(i);
      actual += siguiente;
      i += 2;
      continue;
    }

    if (c === "'") {
      const leido = leerComillasSimplesPowerShell(texto, i + 1);
      if (!leido) return null;
      empezarPalabra(i);
      actual += leido.contenido;
      i = leido.fin;
      continue;
    }

    if (c === '"') {
      const leido = leerComillasDoblesPowerShell(texto, i + 1);
      if (!leido) return null;
      empezarPalabra(i);
      actual += leido.contenido;
      i = leido.fin;
      continue;
    }

    if (c === '@' && pareceHereStringPowerShell(texto, i)) {
      const leido = leerHereStringPowerShell(texto, i);
      if (!leido) return null;
      empezarPalabra(i);
      actual += leido.contenido;
      i = leido.fin;
      continue;
    }

    if (c === '<' && texto[i + 1] === '#' && !enPalabra) {
      const fin = texto.indexOf('#>', i + 2);
      if (fin < 0) return null;
      i = fin + 2;
      continue;
    }

    if (c === '#' && !enPalabra) {
      const fin = texto.indexOf('\n', i);
      i = fin < 0 ? texto.length : fin;
      continue;
    }

    if (c === '&') {
      if (texto[i + 1] === '&') {
        cerrarSegmento(i);
        i += 2;
        continue;
      }
      if (palabras.length === 0 && !enPalabra) {
        marcarInicio(i);
        i += 1;
        continue;
      }
      cerrarSegmento(i);
      i += 1;
      continue;
    }

    if (c === '|') {
      cerrarSegmento(i);
      i += texto[i + 1] === '|' ? 2 : 1;
      continue;
    }

    if (c === ';') {
      cerrarSegmento(i);
      i += 1;
      continue;
    }

    if (c === '>') {
      cerrarPalabra();
      marcarInicio(i);
      i = leerRedireccionPowerShell(texto, i);
      continue;
    }

    if ((c >= '0' && c <= '9') || c === '*') {
      if (!enPalabra && /^(?:\d+|\*)?>>?/.test(texto.slice(i))) {
        cerrarPalabra();
        marcarInicio(i);
        i = leerRedireccionPowerShell(texto, i);
        continue;
      }
      empezarPalabra(i);
      actual += c;
      i += 1;
      continue;
    }

    empezarPalabra(i);
    actual += c;
    i += 1;
  }

  cerrarSegmento(texto.length);
  return segmentos;
}

// ---------------------------------------------------------------------------
// Rutas
// ---------------------------------------------------------------------------

function unirConHome(resto) {
  return path.resolve(os.homedir(), String(resto).replace(/^[\\/]+/, ''));
}

/**
 * Resuelve una ruta de `cd` relativa a `cwd`. Devuelve null cuando no se puede
 * saber (otra variable, `cd -`, `popd`, ruta unix que no es de Git Bash).
 */
export function resolverRuta(ruta, cwd) {
  if (ruta === null || ruta === undefined) return path.resolve(os.homedir());
  const texto = String(ruta);
  if (texto === '') return cwd;
  if (texto === '-') return null;
  if (texto === '~') return path.resolve(os.homedir());
  if (texto.startsWith('~/') || texto.startsWith('~\\')) return unirConHome(texto.slice(2));
  if (texto === '$HOME' || texto === '${HOME}') return path.resolve(os.homedir());
  if (texto.startsWith('$HOME/') || texto.startsWith('$HOME\\')) return unirConHome(texto.slice(6));
  if (texto.startsWith('${HOME}/') || texto.startsWith('${HOME}\\')) return unirConHome(texto.slice(7));
  if (texto.includes('$')) return null;
  if (texto.includes('`')) return null;

  const gitBash = /^\/([A-Za-z])(\/.*)?$/.exec(texto);
  if (gitBash) {
    const unidad = gitBash[1].toUpperCase();
    const resto = gitBash[2] ?? '/';
    return path.resolve(`${unidad}:${resto}`);
  }
  if (/^[A-Za-z]:[\\/]/.test(texto)) return path.resolve(texto);
  if (/^[A-Za-z]:/.test(texto)) return null;
  if (texto.startsWith('/')) return null;
  if (cwd === null || cwd === undefined) return null;
  return path.resolve(cwd, texto);
}

/**
 * Resuelve una ruta de un cambio de carpeta de PowerShell. Devuelve null
 * cuando no se puede saber (sin ruta, `-`, otra variable, `Pop-Location`).
 */
export function resolverRutaPowerShell(ruta, cwd) {
  if (ruta === null || ruta === undefined) return null;
  const texto = String(ruta);
  if (texto === '') return null;
  if (texto === '-') return null;

  const casa =
    /^(\$env:USERPROFILE|\$env:HOME|\$\{env:USERPROFILE\}|\$\{HOME\}|\$HOME|~)([\\/].*)?$/i.exec(
      texto,
    );
  if (casa) {
    const resto = casa[2];
    return resto ? unirConHome(resto.slice(1)) : path.resolve(os.homedir());
  }

  if (texto.includes('$')) return null;
  if (texto.includes('`')) return null;
  if (/^[A-Za-z]:[\\/]/.test(texto)) return path.resolve(texto);
  if (/^[A-Za-z]:/.test(texto)) return null;
  if (texto.startsWith('/')) return path.resolve(texto);
  if (cwd === null || cwd === undefined) return null;
  return path.resolve(cwd, texto);
}

// ---------------------------------------------------------------------------
// Decision
// ---------------------------------------------------------------------------

/** Separa opciones globales de git y devuelve el subcomando. */
export function analizarGit(palabras, cwd) {
  let i = 1;
  let dir = cwd;
  const opciones = [];

  while (i < palabras.length) {
    const palabra = palabras[i];
    if (palabra === '-C') {
      if (i + 1 >= palabras.length) return null;
      dir = resolverRuta(palabras[i + 1], dir);
      if (dir === null) return { carpetaDesconocida: true };
      i += 2;
      continue;
    }
    if (palabra.startsWith('-C') && palabra.length > 2) {
      dir = resolverRuta(palabra.slice(2), dir);
      if (dir === null) return { carpetaDesconocida: true };
      i += 1;
      continue;
    }
    if (palabra === '-c') {
      i += 2;
      continue;
    }
    if (palabra.startsWith('-c') && palabra.length > 2) {
      i += 1;
      continue;
    }
    if (palabra === '--git-dir' || palabra === '--work-tree') {
      if (i + 1 >= palabras.length) return null;
      const ruta = resolverRuta(palabras[i + 1], dir);
      if (ruta === null) return { carpetaDesconocida: true };
      opciones.push(`${palabra}=${ruta}`);
      i += 2;
      continue;
    }
    if (palabra.startsWith('--git-dir=') || palabra.startsWith('--work-tree=')) {
      const separador = palabra.indexOf('=');
      const clave = palabra.slice(0, separador);
      const valor = palabra.slice(separador + 1);
      const ruta = resolverRuta(valor, dir);
      if (ruta === null) return { carpetaDesconocida: true };
      opciones.push(`${clave}=${ruta}`);
      i += 1;
      continue;
    }
    if (
      palabra === '--no-pager' ||
      palabra === '-p' ||
      palabra === '-P' ||
      palabra === '--paginate' ||
      palabra === '--bare' ||
      palabra === '--no-optional-locks' ||
      palabra === '--literal-pathspecs'
    ) {
      i += 1;
      continue;
    }
    if (palabra.startsWith('--config-env=')) {
      i += 1;
      continue;
    }
    if (palabra.startsWith('-')) {
      i += 1;
      continue;
    }
    return { subcomando: palabra, args: palabras.slice(i + 1), dir, opciones };
  }
  return null;
}

function normalizarRepo(ruta) {
  let resultado;
  try {
    resultado = path.resolve(ruta);
  } catch {
    resultado = String(ruta);
  }
  return process.platform === 'win32' ? resultado.toLowerCase() : resultado;
}

function repoToplevel(dir, opciones, ctx) {
  if (!dir) return null;
  const clave = `${dir}\u0000${opciones.join('\u0000')}`;
  if (ctx.toplevel.has(clave)) return ctx.toplevel.get(clave);
  const resultado = ctx.ejecutarGit([...opciones, 'rev-parse', '--show-toplevel'], dir);
  let repo = null;
  if (resultado && resultado.codigo === 0) {
    const linea = primeraLinea(resultado.salida);
    if (linea) repo = normalizarRepo(linea);
  }
  ctx.toplevel.set(clave, repo);
  return repo;
}

function ramaDe(repo, dir, opciones, ctx) {
  if (ctx.simuladas.has(repo)) return ctx.simuladas.get(repo).rama;
  if (ctx.ramas.has(repo)) return ctx.ramas.get(repo);
  let rama = null;
  const resultado = ctx.ejecutarGit([...opciones, 'rev-parse', '--abbrev-ref', 'HEAD'], dir);
  if (resultado && resultado.codigo === 0) {
    const linea = primeraLinea(resultado.salida);
    if (linea && linea !== 'HEAD') rama = linea;
  }
  ctx.ramas.set(repo, rama);
  return rama;
}

function ramaAnterior(dir, opciones, ctx) {
  const resultado = ctx.ejecutarGit([...opciones, 'rev-parse', '--abbrev-ref', '@{-1}'], dir);
  if (resultado && resultado.codigo === 0) {
    const linea = primeraLinea(resultado.salida);
    if (linea && linea !== 'HEAD') return linea;
  }
  return null;
}

function existeRuta(dir, relativa) {
  try {
    return fs.existsSync(path.resolve(dir, relativa));
  } catch {
    return false;
  }
}

/** Traduce un `git switch` o `git checkout` a un cambio de rama simulado. */
export function interpretarCambio(subcomando, args, dir) {
  if (args.length === 0) return null;

  if (subcomando === 'switch') {
    if (args.includes('--detach') || args.includes('-d')) return { tipo: 'detach' };
    const indiceCreacion = args.findIndex(
      (arg) => arg === '-c' || arg === '-C' || arg === '--create' || arg === '--force-create',
    );
    if (indiceCreacion >= 0) {
      const rama = args[indiceCreacion + 1];
      return rama === undefined ? null : { tipo: 'rama', rama };
    }
    const posicional = args.find((arg) => arg === '-' || !arg.startsWith('-'));
    if (posicional === undefined) return null;
    return { tipo: 'rama', rama: posicional };
  }

  if (args.includes('--')) return null;
  if (args.includes('--detach')) return { tipo: 'detach' };
  const indiceCreacion = args.findIndex((arg) => arg === '-b' || arg === '-B');
  if (indiceCreacion >= 0) {
    const rama = args[indiceCreacion + 1];
    return rama === undefined ? null : { tipo: 'rama', rama };
  }
  const posicionales = args.filter((arg) => arg === '-' || !arg.startsWith('-'));
  if (posicionales.length !== 1) return null;
  const arg = posicionales[0];
  if (arg === '-') return { tipo: 'rama', rama: '-' };
  if (arg === 'HEAD' || /^[0-9a-f]{7,40}$/i.test(arg)) return { tipo: 'detach' };
  if (dir && existeRuta(dir, arg)) return null;
  return { tipo: 'rama', rama: arg };
}

function simularCambio(subcomando, args, dir, opciones, ctx) {
  const repo = repoToplevel(dir, opciones, ctx);
  if (!repo) return;
  const anterior = ramaDe(repo, dir, opciones, ctx);
  const cambio = interpretarCambio(subcomando, args, dir);
  if (!cambio) return;
  if (cambio.tipo === 'detach') {
    ctx.simuladas.set(repo, { rama: null, anterior });
    return;
  }
  let rama = cambio.rama;
  if (rama === '-') {
    const simulada = ctx.simuladas.get(repo);
    if (simulada && simulada.anterior !== undefined) rama = simulada.anterior;
    else rama = ramaAnterior(dir, opciones, ctx);
  }
  ctx.simuladas.set(repo, { rama, anterior });
}

function esRamaProtegida(nombre) {
  return RAMAS_PROTEGIDAS.has(String(nombre).toLowerCase());
}

function limpiarRef(ref) {
  let limpia = String(ref);
  if (limpia.startsWith('+')) limpia = limpia.slice(1);
  if (limpia.startsWith('refs/heads/')) limpia = limpia.slice('refs/heads/'.length);
  return limpia;
}

function normalizarDestino(nombre) {
  return String(nombre).toLowerCase() === 'master' ? 'master' : 'main';
}

/** Analiza los argumentos de `git push` y devuelve el destino protegido o null. */
export function destinoPush(args) {
  const datos = {
    repoVisto: false,
    repoPorOpcion: false,
    repo: null,
    refspecs: [],
    all: false,
    branches: false,
    mirror: false,
    delete: false,
  };

  let i = 0;
  while (i < args.length) {
    const arg = args[i];
    if (arg === '--') {
      i += 1;
      continue;
    }
    if (arg.startsWith('--')) {
      const igual = arg.indexOf('=');
      const nombre = igual === -1 ? arg : arg.slice(0, igual);
      const conValor = igual !== -1;
      if (nombre === '--all') datos.all = true;
      else if (nombre === '--branches') datos.branches = true;
      else if (nombre === '--mirror') datos.mirror = true;
      else if (nombre === '--delete') datos.delete = true;
      else if (OPCIONES_CON_VALOR_PUSH.has(nombre)) {
        if (nombre === '--repo') datos.repoPorOpcion = true;
        if (!conValor) i += 1;
      }
      i += 1;
      continue;
    }
    if (arg.startsWith('-') && arg.length > 1) {
      if (arg === '-o') {
        i += 2;
        continue;
      }
      if (arg.startsWith('-o') && arg.length > 2) {
        i += 1;
        continue;
      }
      if (arg === '-d') datos.delete = true;
      i += 1;
      continue;
    }
    if (datos.repoPorOpcion || datos.repoVisto) {
      datos.refspecs.push(arg);
    } else {
      datos.repo = arg;
      datos.repoVisto = true;
    }
    i += 1;
  }

  if (datos.all || datos.branches || datos.mirror) return { tipo: 'push', destino: 'main' };

  for (const refspec of datos.refspecs) {
    const sinMas = refspec.startsWith('+') ? refspec.slice(1) : refspec;
    const dosPuntos = sinMas.lastIndexOf(':');
    if (dosPuntos >= 0) {
      const destino = limpiarRef(sinMas.slice(dosPuntos + 1));
      if (destino && esRamaProtegida(destino)) {
        return { tipo: 'push', destino: normalizarDestino(destino) };
      }
    } else {
      const nombre = limpiarRef(sinMas);
      if (esRamaProtegida(nombre)) {
        return { tipo: 'push', destino: normalizarDestino(nombre) };
      }
    }
  }

  if (datos.delete && datos.refspecs.length === 0 && datos.repo && esRamaProtegida(datos.repo)) {
    return { tipo: 'push', destino: normalizarDestino(datos.repo) };
  }

  const necesitaRama = datos.refspecs.some((refspec) => {
    const sinMas = refspec.startsWith('+') ? refspec.slice(1) : refspec;
    return sinMas === 'HEAD' || sinMas === '@';
  });

  if (datos.refspecs.length > 0 && !necesitaRama) return null;
  return { tipo: 'push', consultarRama: true };
}

function decidir(segmentos, ctx) {
  for (const segmento of segmentos) {
    if (segmento.tipo === 'cd') {
      const resolver = segmento.shell === 'powershell' ? resolverRutaPowerShell : resolverRuta;
      ctx.cwd = resolver(segmento.ruta, ctx.cwd);
      continue;
    }
    if (segmento.tipo === 'cwd-desconocido') {
      ctx.cwd = null;
      continue;
    }
    if (!esGit(segmento.palabras[0])) continue;

    const analisis = analizarGit(segmento.palabras, ctx.cwd);
    if (!analisis || analisis.carpetaDesconocida) continue;
    const { subcomando, args, dir, opciones } = analisis;

    if (SUBCOMANDOS_DE_RAMA.has(subcomando)) {
      if (args.includes('--abort') || args.includes('--quit')) continue;
      const repo = repoToplevel(dir, opciones, ctx);
      if (!repo) continue;
      const rama = ramaDe(repo, dir, opciones, ctx);
      if (rama && esRamaProtegida(rama)) return motivoRama(rama, segmento.texto);
      continue;
    }

    if (subcomando === 'push') {
      const resultado = destinoPush(args);
      if (!resultado) continue;
      const repo = repoToplevel(dir, opciones, ctx);
      if (!repo) continue;
      if (!resultado.consultarRama) return motivoPush(resultado.destino, segmento.texto);
      const rama = ramaDe(repo, dir, opciones, ctx);
      if (rama && esRamaProtegida(rama)) return motivoPush(normalizarDestino(rama), segmento.texto);
      continue;
    }

    if (subcomando === 'switch' || subcomando === 'checkout') {
      simularCambio(subcomando, args, dir, opciones, ctx);
    }
  }
  return null;
}

function motivoRama(rama, texto) {
  return `Estás en ${rama}: crea una rama (feat/, fix/, docs/ o chore/) antes del cambio. Bloqueado: \`${texto}\`. No busques otra forma de correrlo. ${FRASE_TERMINAL}`;
}

function motivoPush(destino, texto) {
  return `Este push apunta a ${destino}: sube tu rama y abre un PR. Bloqueado: \`${texto}\`. No busques otra forma de correrlo. ${FRASE_TERMINAL}`;
}

// ---------------------------------------------------------------------------
// Ejecucion de git
// ---------------------------------------------------------------------------

function gitPorDefecto(args, cwd) {
  try {
    const resultado = spawnSync('git', args, {
      cwd,
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true,
      shell: false,
      maxBuffer: 1024 * 1024,
    });
    return {
      codigo: typeof resultado.status === 'number' ? resultado.status : 1,
      salida: typeof resultado.stdout === 'string' ? resultado.stdout : '',
    };
  } catch {
    return { codigo: 1, salida: '' };
  }
}

/**
 * Decide si la entrada del hook se bloquea.
 *
 * @param {object} entrada Objeto del hook (`tool_name`, `tool_input.command`, `cwd`).
 * @param {{ ejecutarGit?: (args: string[], cwd: string) => { codigo: number, salida: string } }} [opciones]
 * @returns {null | { motivo: string }} null si pasa, el motivo si bloquea.
 */
export function evaluar(entrada, opciones = {}) {
  try {
    if (!entrada || typeof entrada !== 'object') return null;
    const esBash = entrada.tool_name === 'Bash';
    const esPowerShell = entrada.tool_name === 'PowerShell';
    if (!esBash && !esPowerShell) return null;
    const comando = entrada.tool_input && entrada.tool_input.command;
    if (typeof comando !== 'string' || comando.trim() === '') return null;
    if (typeof entrada.cwd !== 'string' || entrada.cwd === '') return null;

    const ejecutarGit =
      opciones && typeof opciones.ejecutarGit === 'function' ? opciones.ejecutarGit : gitPorDefecto;

    const ctx = {
      cwd: entrada.cwd,
      ejecutarGit,
      simuladas: new Map(),
      toplevel: new Map(),
      ramas: new Map(),
    };
    const segmentos = esPowerShell ? parsearPowerShell(comando) : parsear(comando);
    if (!segmentos) return null;
    const motivo = decidir(segmentos, ctx);
    return motivo ? { motivo } : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Modo script
// ---------------------------------------------------------------------------

function esScriptPrincipal() {
  if (!process.argv[1]) return false;
  try {
    const esperado = pathToFileURL(path.resolve(process.argv[1])).href;
    if (process.platform === 'win32') return esperado.toLowerCase() === import.meta.url.toLowerCase();
    return esperado === import.meta.url;
  } catch {
    return false;
  }
}

function ejecutarComoScript() {
  let texto = '';
  try {
    texto = fs.readFileSync(0, 'utf8');
  } catch {
    return;
  }
  let entrada;
  try {
    entrada = JSON.parse(texto);
  } catch {
    return;
  }
  const resultado = evaluar(entrada);
  if (resultado && resultado.motivo) {
    const salida = {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: resultado.motivo,
      },
    };
    process.stdout.write(`${JSON.stringify(salida)}\n`);
  }
}

if (esScriptPrincipal()) ejecutarComoScript();
