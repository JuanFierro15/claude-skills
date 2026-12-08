// Auditoria de accesos de OpenCode.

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
  return rutaDentroDe(ruta, alcance.repo) || rutaDentroDe(ruta, alcance.bloqueDir);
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

function quitarComillasExtremas(texto) {
  return texto.replace(/^["']+|["']+$/g, '');
}

// Quita los comentarios de bash: `#` al principio de una palabra comenta el
// resto de la linea, fuera de comillas y sin contar las comillas escapadas.
function quitarComentarios(comando) {
  return comando
    .split(/\r?\n/)
    .map((linea) => {
      let comilla = null;
      for (let i = 0; i < linea.length; i += 1) {
        const caracter = linea[i];
        if (comilla) {
          if (caracter === comilla) comilla = null;
          continue;
        }
        if (caracter === '\\') {
          i += 1;
          continue;
        }
        if (caracter === '"' || caracter === "'") {
          comilla = caracter;
          continue;
        }
        if (caracter === '#') {
          const anterior = i === 0 ? '' : linea[i - 1];
          if (anterior === '' || /[\s;&|(]/.test(anterior)) return linea.slice(0, i);
        }
      }
      return linea;
    })
    .join('\n');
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
    // Un `\X` de bash es `X`: la comilla escapada no abre un literal.
    if (caracter === '\\' && i + 1 < comando.length) {
      actual += caracter + comando[i + 1];
      i += 1;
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

// Variables de entorno del temporal: con lo que les siga apuntan a la primera
// carpeta de `temporales`.
const RE_VARIABLE_TEMPORAL = /^(?:\$TMPDIR|\$TEMP|\$TMP|\$\{TMPDIR\}|\$\{TEMP\}|\$\{TMP\}|%TEMP%|%TMP%)/i;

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

// Marcadores de heredoc de una linea: `<<EOF`, `<<'EOF'`, `<<"EOF"` y `<<-EOF`.
// Solo abre heredoc un `<<` fuera de comillas cuyo cierre empieza con una letra
// o un guion bajo: `1<<2` y `$((1<<3))` no lo son.
function marcadoresDeHeredoc(linea) {
  const marcadores = [];
  let comilla = null;
  let i = 0;
  while (i < linea.length) {
    const caracter = linea[i];
    if (comilla) {
      if (caracter === comilla) comilla = null;
      i += 1;
      continue;
    }
    if (caracter === '\\') {
      i += 2;
      continue;
    }
    if (caracter === '"' || caracter === "'") {
      comilla = caracter;
      i += 1;
      continue;
    }
    if (caracter !== '<' || linea[i + 1] !== '<') {
      i += 1;
      continue;
    }
    // El `<<<` de un here-string no abre heredoc.
    if (linea[i - 1] === '<') {
      i += 1;
      continue;
    }
    let j = i + 2;
    const quitarTabs = linea[j] === '-';
    if (quitarTabs) j += 1;
    while (linea[j] === ' ' || linea[j] === '\t') j += 1;
    const comillaCierre = linea[j] === '"' || linea[j] === "'" ? linea[j] : null;
    if (comillaCierre) j += 1;
    const delimitador = /^[A-Za-z_][A-Za-z0-9_.-]*/.exec(linea.slice(j));
    if (!delimitador) {
      i += 1;
      continue;
    }
    if (comillaCierre && linea[j + delimitador[0].length] !== comillaCierre) {
      i += 1;
      continue;
    }
    marcadores.push({ delimitador: delimitador[0], quitarTabs });
    i = j + delimitador[0].length + (comillaCierre ? 1 : 0);
  }
  return marcadores;
}

// Quita el cuerpo de los heredocs: las lineas desde la siguiente a la que
// lanza el heredoc hasta la de cierre no se analizan como comandos. Sin linea
// de cierre, el resto no se analiza.
function quitarCuerposDeHeredoc(comando) {
  const lineas = comando.split(/\r?\n/);
  const salida = [];
  for (let i = 0; i < lineas.length; i += 1) {
    salida.push(lineas[i]);
    const marcadores = marcadoresDeHeredoc(lineas[i]);
    for (const { delimitador, quitarTabs } of marcadores) {
      let cerrado = false;
      while (i + 1 < lineas.length) {
        i += 1;
        const candidata = quitarTabs ? lineas[i].replace(/^\t+/, '') : lineas[i];
        if (candidata.trim() === delimitador) {
          cerrado = true;
          break;
        }
      }
      if (!cerrado) break;
    }
  }
  return salida.join('\n');
}

// Palabras de un segmento fuera de comillas, cada una con la redireccion que
// la precede (`escritura` para `>`, `>>`, `&>`, `1>`, `2>`; `lectura` para
// `<`). Sirve tanto para buscar rutas como para saber que se escribe.
function palabrasDeSegmento(texto) {
  const palabras = [];
  let actual = '';
  let comilla = null;
  let pendiente = null;
  const cerrar = () => {
    if (actual.length > 0) {
      const crudo = actual.replace(/"([^"]*)"|'([^']*)'/g, (_, dobles, simples) => dobles ?? simples);
      const valor = quitarComillasExtremas(crudo);
      if (valor.length > 0) palabras.push({ valor, redir: pendiente });
      pendiente = null;
      actual = '';
    }
  };
  let i = 0;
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
    // Un `\X` de bash es `X`: la comilla escapada no abre un literal.
    if (caracter === '\\' && i + 1 < texto.length) {
      actual += caracter + texto[i + 1];
      i += 2;
      continue;
    }
    // `#` al principio de una palabra comenta el resto de la linea.
    if (caracter === '#' && actual.length === 0) break;
    if (caracter === ' ' || caracter === '\t') {
      cerrar();
      i += 1;
      continue;
    }
    if (caracter === '(' || caracter === ')' || caracter === '\u0060') {
      cerrar();
      i += 1;
      continue;
    }
    if (caracter === '>' || caracter === '<') {
      // Un descriptor pegado (`2>`, `&>`) no es una palabra.
      if (/^[0-9]+$/.test(actual) || actual === '&') actual = '';
      else cerrar();
      let j = i + 1;
      if (texto[j] === caracter) j += 1;
      // Here-string `<<<`.
      if (caracter === '<' && texto[j] === '<') j += 1;
      if (texto[j] === '&') {
        // Duplicacion de descriptor: `2>&1`, `>&2`; no escribe un archivo.
        j += 1;
        while (j < texto.length && /[0-9-]/.test(texto[j])) j += 1;
        pendiente = null;
        i = j;
        continue;
      }
      pendiente = caracter === '>' ? 'escritura' : 'lectura';
      i = j;
      continue;
    }
    actual += caracter;
    i += 1;
  }
  cerrar();
  return palabras;
}

function rutaEnAlcance(valor, base, alcance, temporales) {
  const absoluta = rutaDesdeToken(valor, base);
  if (absoluta === null) return false;
  return rutaPermitida(absoluta, alcance) || temporales.some((temporal) => rutaDentroDe(absoluta, temporal));
}

// Una palabra se puede pegar a la ruta con espacios solo si, analizada sola,
// no se informaria: no es absoluta, no trae `..`, no empieza con `~`, no tiene
// variables ni acentos graves, no es una redireccion y no empieza con `-`.
function palabraQueNoSale(valor) {
  return (
    !pareceRutaAbsoluta(valor) &&
    !tieneSegmentoPadre(valor) &&
    !valor.startsWith('~') &&
    !/[$`]|%[^%]+%/.test(valor) &&
    !valor.startsWith('-')
  );
}

// Una ruta absoluta sin comillas con espacios que empieza como `repo`,
// `bloqueDir` o una carpeta de `temporales` se reconoce completa: se unen las
// palabras hasta la ultima que sigue quedando dentro del alcance. La union se
// corta antes de cualquier palabra que, sola, saldria del alcance; esa palabra
// se analiza aparte, como siempre.
function fusionarRutasConEspacios(palabras, alcance, temporales, bases) {
  const resultado = [];
  const enAlcance = (valor) => bases.some((base) => rutaEnAlcance(valor, base, alcance, temporales));
  let i = 0;
  while (i < palabras.length) {
    const primera = palabras[i];
    if (enAlcance(primera.valor) || !pareceRutaAbsoluta(primera.valor)) {
      resultado.push(primera);
      i += 1;
      continue;
    }
    let unido = primera.valor;
    let mejor = -1;
    for (let j = i + 1; j < palabras.length && j <= i + 12; j += 1) {
      const siguiente = palabras[j];
      if (siguiente.redir || !palabraQueNoSale(siguiente.valor)) break;
      unido += ` ${siguiente.valor}`;
      if (enAlcance(unido)) mejor = j;
    }
    if (mejor > i) {
      resultado.push({
        valor: palabras
          .slice(i, mejor + 1)
          .map((palabra) => palabra.valor)
          .join(' '),
        redir: primera.redir,
      });
      i = mejor + 1;
    } else {
      resultado.push(primera);
      i += 1;
    }
  }
  return resultado;
}

function nombreYArgumentos(palabras) {
  const apertura = /^(?:\$\(|[({\u0060])+/;
  let i = 0;
  while (i < palabras.length) {
    const palabra = palabras[i];
    if (palabra.redir) {
      i += 1;
      continue;
    }
    const limpia = palabra.valor.replace(apertura, '');
    if (limpia.length === 0) {
      i += 1;
      continue;
    }
    if (limpia === 'builtin' || limpia === 'command' || RE_ASIGNACION.test(limpia)) {
      i += 1;
      continue;
    }
    const nombre = limpia.split(/[\\/]/).pop().toLowerCase().replace(/\.exe$/, '');
    return { nombre, argumentos: palabras.slice(i + 1) };
  }
  return { nombre: '', argumentos: [] };
}

const COMANDOS_ESCRITURA_TODO = new Set(['mkdir', 'touch', 'rm', 'rmdir', 'tee', 'truncate', 'mv']);

const COMANDOS_ESCRITURA_DESTINO = new Set(['cp', 'ln', 'install']);

function argumentosSinOpciones(argumentos) {
  const salida = [];
  let finDeOpciones = false;
  for (const palabra of argumentos) {
    if (palabra.redir) continue;
    const valor = palabra.valor;
    if (!finDeOpciones && valor === '--') {
      finDeOpciones = true;
      continue;
    }
    if (!finDeOpciones && valor.startsWith('-') && valor !== '-') continue;
    salida.push(valor);
  }
  return salida;
}

// Rutas en las que escribe un comando de terminal segun la tabla de la
// auditoria; el resto de los argumentos solo se leen.
function destinosDeEscritura(nombre, argumentos) {
  if (!nombre) return [];
  if (COMANDOS_ESCRITURA_TODO.has(nombre)) return argumentosSinOpciones(argumentos);
  if (COMANDOS_ESCRITURA_DESTINO.has(nombre)) {
    for (let i = 0; i < argumentos.length; i += 1) {
      const valor = argumentos[i].valor;
      if (valor === '-t' || valor === '--target-directory') {
        const siguiente = argumentos.slice(i + 1).find((palabra) => !palabra.redir);
        return siguiente ? [siguiente.valor] : [];
      }
      if (valor.startsWith('--target-directory=')) return [valor.slice('--target-directory='.length)];
    }
    const sinOpciones = argumentosSinOpciones(argumentos);
    return sinOpciones.length > 0 ? [sinOpciones[sinOpciones.length - 1]] : [];
  }
  if (nombre === 'sed') {
    const enSitio = argumentos.some(
      (palabra) => !palabra.redir && (/^-[A-Za-z]*i/.test(palabra.valor) || /^--in-place(?:=|$)/.test(palabra.valor)),
    );
    if (!enSitio) return [];
    // El primer argumento posicional es el guion de `sed`, salvo que venga
    // con `-e`/`--expression` o `-f`/`--file`.
    const posicionales = [];
    let guionAparte = false;
    for (let i = 0; i < argumentos.length; i += 1) {
      const palabra = argumentos[i];
      if (palabra.redir) continue;
      const valor = palabra.valor;
      if (valor === '-e' || valor === '-f' || valor === '--expression' || valor === '--file') {
        guionAparte = true;
        i += 1;
        continue;
      }
      if (/^--(?:expression|file)=/.test(valor)) {
        guionAparte = true;
        continue;
      }
      if (valor.startsWith('-') && valor !== '-') continue;
      posicionales.push(valor);
    }
    if (!guionAparte) posicionales.shift();
    return posicionales;
  }
  return [];
}

function clasificarRuta(absoluta, alcance, temporales) {
  if (rutaPermitida(absoluta, alcance)) return 'dentro';
  if (temporales.some((temporal) => rutaDentroDe(absoluta, temporal))) return 'temporal';
  return 'fuera';
}

function clasesDeVariante(candidata, base, alcance, temporales, forzarRuta) {
  if (!candidata) return [];
  const variable = RE_VARIABLE_TEMPORAL.exec(candidata);
  if (variable) {
    if (temporales.length === 0) return ['fuera'];
    const resto = candidata.slice(variable[0].length).replace(/^[\\/]+/, '');
    const absoluta = resto ? path.join(temporales[0], resto) : temporales[0];
    return [clasificarRuta(absoluta, alcance, temporales)];
  }
  if (candidata === '/dev/null' || /^nul$/i.test(candidata)) return [];
  if (esOpcionWindowsConDobleBarra(candidata)) return [];
  // Una variable que no es del temporal y sigue con una ruta no se puede
  // resolver: cuenta como fuera (`cat $OTRA/a`, `cat $HOME/.ssh/id_rsa`).
  if (/\$(?:\{[A-Za-z_][A-Za-z0-9_]*\}|[A-Za-z_][A-Za-z0-9_]*)[\\/]/.test(candidata)) return ['fuera'];
  if (esTildeOpaca(candidata)) return ['fuera'];
  if (!forzarRuta && !pareceRutaAbsoluta(candidata) && !tieneSegmentoPadre(candidata)) return [];
  const absoluta = rutaDesdeToken(candidata, base);
  if (absoluta === null) return ['fuera'];
  return [clasificarRuta(absoluta, alcance, temporales)];
}

function clasesDeToken(token, base, alcance, temporales, { forzarRuta = false } = {}) {
  const clases = new Set();
  if (typeof token !== 'string' || token.length === 0) return clases;
  const variantes = variantesDePalabra(token);
  if (variantes === null) {
    clases.add('fuera');
    return clases;
  }
  for (const variante of variantes) {
    for (const clase of clasesDeVariante(variante, base, alcance, temporales, forzarRuta)) {
      clases.add(clase);
    }
  }
  return clases;
}

function marcarAnalisis(analisis, clases, escritura) {
  for (const clase of clases) {
    if (clase === 'fuera') {
      analisis.fuera = true;
      if (escritura) analisis.escrituraFuera = true;
    } else if (clase === 'temporal') {
      analisis.temporal = true;
      if (escritura) analisis.escrituraTemporal = true;
    }
  }
}

function analisisVacio() {
  return { fuera: false, temporal: false, escrituraFuera: false, escrituraTemporal: false };
}

// Analiza un comando de terminal: si toca rutas fuera del alcance, rutas de
// `temporales` y, en cada caso, si escribe en ellas.
function analizarComando(comando, alcance, base, temporales) {
  const analisis = analisisVacio();
  if (typeof comando !== 'string' || comando.trim().length === 0) return analisis;
  const segmentos = segmentosDeComando(quitarComentarios(quitarCuerposDeHeredoc(comando)));
  const bases = [base];
  const agregarBase = (nueva) => {
    const normal = normalizarParaContener(nueva);
    if (!bases.some((existente) => normalizarParaContener(existente) === normal)) bases.push(nueva);
  };
  const marcarEnBases = (valor, escritura, forzarRuta) => {
    for (const baseUsada of bases) {
      marcarAnalisis(analisis, clasesDeToken(valor, baseUsada, alcance, temporales, { forzarRuta }), escritura);
    }
  };
  const marcarPalabra = (palabra, escritura = false) => {
    if (!palabra) return;
    marcarEnBases(palabra, escritura, false);
    // En `NOMBRE=valor`, sola o tras `export`, el valor se lee como ruta.
    const asignacion = RE_ASIGNACION.exec(palabra);
    if (asignacion && asignacion[1]) marcarEnBases(asignacion[1], escritura, false);
  };
  const marcarCarpeta = (palabra) => {
    if (palabra) marcarEnBases(palabra, false, true);
  };
  const marcarDestino = (palabra) => {
    if (palabra) marcarEnBases(palabra, true, true);
  };

  for (const { texto } of segmentos) {
    const crudas = palabrasDeSegmento(texto);
    if (crudas.length === 0) continue;
    const palabras = fusionarRutasConEspacios(crudas, alcance, temporales, bases);

    for (let i = 0; i < palabras.length; i += 1) {
      const palabra = palabras[i].valor;
      if (esOpcionWindowsConDobleBarra(palabra)) continue;
      if (i > 0 && palabras[i - 1].valor === '-C') {
        marcarCarpeta(palabra);
        continue;
      }
      if (palabra.startsWith('-')) {
        // `-C<ruta>` pegado vale como `-C <ruta>`.
        if (palabra.startsWith('-C')) marcarCarpeta(palabra.slice(2));
        const igual = palabra.indexOf('=');
        if (igual !== -1) marcarPalabra(quitarComillasExtremas(palabra.slice(igual + 1)));
        continue;
      }
      marcarPalabra(palabra);
    }

    const { nombre, argumentos } = nombreYArgumentos(palabras);
    for (const destino of destinosDeEscritura(nombre, argumentos)) marcarDestino(destino);
    for (const palabra of palabras) {
      if (palabra.redir === 'escritura') marcarDestino(palabra.valor);
    }

    const cambio = cambioDeCarpeta(texto);
    if (cambio === null || cambio.tipo === 'ninguno') continue;
    if (cambio.tipo === 'sin-carpeta' || cambio.tipo === 'opaca') {
      analisis.fuera = true;
      continue;
    }
    const basesActuales = [...bases];
    for (const baseActual of basesActuales) {
      for (const carpeta of cambio.carpetas) {
        const absoluta = rutaDesdeToken(carpeta, baseActual);
        if (absoluta === null) {
          analisis.fuera = true;
          continue;
        }
        const clase = clasificarRuta(absoluta, alcance, temporales);
        if (clase === 'fuera') analisis.fuera = true;
        if (clase === 'temporal') analisis.temporal = true;
        agregarBase(absoluta);
      }
    }
    if (bases.length > MAX_BASES_COMANDO) analisis.fuera = true;
  }
  return analisis;
}

function detalleOpencode(input) {
  const candidatos = [input?.command, input?.filePath, input?.path, input?.url, input?.query, input?.pattern];
  const elegido = candidatos.find((valor) => typeof valor === 'string' && valor.length > 0);
  const texto = elegido ?? (esObjetoPlano(input) && Object.keys(input).length > 0 ? JSON.stringify(input) : '');
  return texto.slice(0, 200);
}

const HERRAMIENTAS_ESCRITURA = new Set(['write', 'edit', 'patch', 'multiedit']);

/**
 * Audita los tool_use de la salida de opencode: web, rutas fuera del repo y de
 * la carpeta del bloque, comandos de terminal que salen y permisos negados.
 * Cada acceso se clasifica como `fuera`, `temporal` o `negado`, y dice si la
 * llamada escribe en alguna ruta de su clase.
 */
export function auditarAccesosOpencode(eventos, { repo, bloqueDir, temporales = [] } = {}) {
  const accesos = [];
  if (!Array.isArray(eventos)) return accesos;
  const alcance = { repo, bloqueDir };
  const listaTemporales = Array.isArray(temporales)
    ? temporales.filter((temporal) => typeof temporal === 'string' && temporal.length > 0)
    : [];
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
    const esEscritura = HERRAMIENTAS_ESCRITURA.has(herramienta);
    const analisis = analisisVacio();

    if (esWeb) {
      analisis.fuera = true;
    } else {
      for (const valor of [input.filePath, input.path]) {
        if (typeof valor === 'string' && valor.trim().length > 0) {
          marcarAnalisis(
            analisis,
            clasesDeToken(valor, repo, alcance, listaTemporales, { forzarRuta: true }),
            esEscritura,
          );
        }
      }
      if (esTerminal) {
        const workdir = typeof input.workdir === 'string' ? input.workdir.trim() : '';
        const base = (workdir && rutaDesdeToken(workdir, repo)) || repo;
        if (workdir) {
          marcarAnalisis(analisis, clasesDeToken(workdir, repo, alcance, listaTemporales, { forzarRuta: true }), false);
        }
        const comando = analizarComando(input.command, alcance, base, listaTemporales);
        analisis.fuera = analisis.fuera || comando.fuera;
        analisis.temporal = analisis.temporal || comando.temporal;
        analisis.escrituraFuera = analisis.escrituraFuera || comando.escrituraFuera;
        analisis.escrituraTemporal = analisis.escrituraTemporal || comando.escrituraTemporal;
      }
    }

    let clase = null;
    if (esWeb || analisis.fuera) clase = 'fuera';
    else if (analisis.temporal) clase = 'temporal';
    else if (negado) clase = 'negado';
    if (!clase) continue;
    const escritura =
      clase === 'fuera' ? analisis.escrituraFuera : clase === 'temporal' ? analisis.escrituraTemporal : false;
    accesos.push({ herramienta, detalle, negado, escritura, clase });
  }
  return accesos;
}
