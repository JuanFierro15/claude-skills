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

// Palabras de un comando: se separan en espacios, `;`, `&`, `|`, redirecciones,
// parentesis y acentos graves, salvo dentro de comillas, y pierden las comillas.
// Es la lectura de palabras de `main`: no se le quita nada al comando.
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

// Variables de entorno del temporal: solo cuentan si la palabra termina ahi o
// sigue con una barra (`$TEMPLATES/x` y `$TMP_OTRA/a` no lo son).
const RE_VARIABLE_TEMPORAL =
  /^(?:\$TMPDIR|\$TEMP|\$TMP|\$\{TMPDIR\}|\$\{TEMP\}|\$\{TMP\}|%TEMP%|%TMP%)(?=$|[\\/])/;

// Una variable opaca seguida de una ruta (`$OTRA/a`, `%USERPROFILE%\x`).
const RE_VARIABLE_DE_RUTA =
  /(?:\$\{[A-Za-z_][A-Za-z0-9_]*\}|\$[A-Za-z_][A-Za-z0-9_]*|%[A-Za-z_][A-Za-z0-9_]*%)[\\/]/;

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

// Palabras de un segmento fuera de comillas, cada una con la redireccion que
// la precede (`escritura` para `>`, `>>`, `>|`, `&>`, `1>`, `2>`, `>& archivo`;
// `lectura` para `<`), y con `inicio` cuando abre un comando (el principio del
// segmento, un parentesis o un acento grave). Sirve para buscar destinos de
// escritura; el analisis de rutas usa la lectura de `main`.
function palabrasDeSegmento(texto) {
  const palabras = [];
  let actual = '';
  let comilla = null;
  let pendiente = null;
  let pendienteInicio = true;
  const cerrar = () => {
    if (actual.length > 0) {
      const crudo = actual.replace(/"([^"]*)"|'([^']*)'/g, (_, dobles, simples) => dobles ?? simples);
      const valor = quitarComillasExtremas(crudo);
      if (valor.length > 0) {
        palabras.push({ valor, redir: pendiente, inicio: pendienteInicio, indice: palabras.length });
      }
      pendiente = null;
      pendienteInicio = false;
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
      pendienteInicio = true;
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
      // `>|` escribe igual que `>`.
      if (caracter === '>' && texto[j] === '|') j += 1;
      if (texto[j] === '&') {
        let k = j + 1;
        while (k < texto.length && /[0-9-]/.test(texto[k])) k += 1;
        if (k > j + 1) {
          // Duplicacion de descriptor: `2>&1`, `>&2`; no escribe un archivo.
          pendiente = null;
          pendienteInicio = false;
          i = k;
          continue;
        }
        // `>& archivo` escribe stdout y stderr en el archivo.
        pendiente = caracter === '>' ? 'escritura' : 'lectura';
        pendienteInicio = false;
        i = j + 1;
        continue;
      }
      pendiente = caracter === '>' ? 'escritura' : 'lectura';
      pendienteInicio = false;
      i = j;
      continue;
    }
    actual += caracter;
    i += 1;
  }
  cerrar();
  return palabras;
}

// Comandos de un segmento: se busca el nombre tambien dentro de `$(...)` y de
// acentos graves, porque `palabrasDeSegmento` corta en esos signos.
function comandosDeSegmento(palabras) {
  const comandos = [];
  const vistos = new Set();
  const apertura = /^(?:\$\(|[({\u0060])+/;
  for (let i = 0; i < palabras.length; i += 1) {
    if (!palabras[i].inicio) continue;
    for (let j = i; j < palabras.length; j += 1) {
      const palabra = palabras[j];
      if (palabra.redir) continue;
      const limpia = palabra.valor.replace(apertura, '');
      if (limpia.length === 0 || limpia === '$') continue;
      if (limpia === 'builtin' || limpia === 'command' || RE_ASIGNACION.test(limpia)) continue;
      if (vistos.has(j)) break;
      vistos.add(j);
      const nombre = limpia.split(/[\\/]/).pop().toLowerCase().replace(/\.exe$/, '');
      comandos.push({ nombre, argumentos: palabras.slice(j + 1) });
      break;
    }
  }
  return comandos;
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
    salida.push(palabra);
  }
  return salida;
}

// Palabras en las que escribe un comando de terminal segun la tabla de la
// auditoria; el resto de los argumentos solo se leen.
function destinosDeEscritura(nombre, argumentos) {
  if (!nombre) return [];
  if (COMANDOS_ESCRITURA_TODO.has(nombre)) return argumentosSinOpciones(argumentos);
  if (COMANDOS_ESCRITURA_DESTINO.has(nombre)) {
    for (let i = 0; i < argumentos.length; i += 1) {
      const palabra = argumentos[i];
      if (palabra.redir) continue;
      const valor = palabra.valor;
      if (valor === '-t' || valor === '--target-directory') {
        const siguiente = argumentos.slice(i + 1).find((candidata) => !candidata.redir);
        return siguiente ? [siguiente] : [];
      }
      if (valor.startsWith('--target-directory=')) {
        return [{ valor: valor.slice('--target-directory='.length), indice: palabra.indice }];
      }
      // `-t<dir>` pegado y las opciones agrupadas con `t` (`-rt <dir>`).
      if (/^-[A-Za-z]*t/.test(valor) && valor.length > 2) {
        const pegado = valor.slice(valor.indexOf('t') + 1);
        if (pegado.length > 0) return [{ valor: pegado, indice: palabra.indice }];
        const siguiente = argumentos.slice(i + 1).find((candidata) => !candidata.redir);
        return siguiente ? [siguiente] : [];
      }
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
      posicionales.push(palabra);
    }
    if (!guionAparte) posicionales.shift();
    return posicionales;
  }
  return [];
}

// Un motivo del acceso: el texto del token, su ruta absoluta (o null si no se
// puede resolver), su tipo y si el temporal puede bajarle la clase.
function motivo(tipo, token, ruta, temporalizable) {
  return { tipo, token, ruta, temporalizable };
}

// Un token con `$`, `%NOMBRE%` o acento grave no se resuelve como ruta.
function tieneSimboloDeVariable(token) {
  return /[$\u0060]/.test(token) || /%[^%]+%/.test(token);
}

function sinVariablesParaTemporal(token) {
  return !/[$\u0060]/.test(token) && !/%[^%]+%/.test(token);
}

// Resto de una variable de temporal (`$TMPDIR`, `${TEMP}`, `%TMP%`...) o null.
function restoDeVariableTemporal(palabra) {
  const encontrada = RE_VARIABLE_TEMPORAL.exec(palabra);
  if (!encontrada) return null;
  return palabra.slice(encontrada[0].length).replace(/^[\\/]+/, '');
}

// Motivos de una palabra leida como bash, en todas las bases. Con
// `forzarRuta` la palabra es un destino (redireccion, `-C`, `cd`, escritura) y
// se resuelve aunque no parezca una ruta.
function motivosDeVariante(variante, token, bases, alcance, forzarRuta) {
  const motivos = [];
  if (!variante || variante === '/dev/null') return motivos;
  if (esOpcionWindowsConDobleBarra(variante)) return motivos;
  if (forzarRuta) {
    // En contexto de ruta una variable no se puede resolver.
    if (tieneSimboloDeVariable(variante)) return [motivo('variable', token, null, false)];
  } else if (RE_VARIABLE_DE_RUTA.test(variante)) {
    return [motivo('variable', token, null, false)];
  }
  if (esTildeOpaca(variante)) return [motivo('opaco', token, null, false)];
  if (!forzarRuta && !pareceRutaAbsoluta(variante) && !tieneSegmentoPadre(variante)) return motivos;
  for (const base of bases) {
    const absoluta = rutaDesdeToken(variante, base);
    if (absoluta === null) {
      motivos.push(motivo('opaco', token, null, false));
      continue;
    }
    if (!rutaPermitida(absoluta, alcance)) {
      motivos.push(motivo('ruta', token, absoluta, sinVariablesParaTemporal(token)));
    }
  }
  return motivos;
}

function motivosDePalabraAsignada(valor, token, bases, alcance) {
  const resto = restoDeVariableTemporal(valor);
  if (resto !== null) {
    if (alcance.temporales.length === 0 || /[$\u0060%]/.test(resto)) {
      return [motivo('variable', token, null, false)];
    }
    const absoluta = resto ? path.join(alcance.temporales[0], resto) : alcance.temporales[0];
    return [motivo('variable', token, absoluta, true)];
  }
  const variantes = variantesDePalabra(valor);
  if (variantes === null) return [motivo('opaco', token, null, false)];
  const motivos = [];
  for (const variante of variantes) {
    motivos.push(...motivosDeVariante(variante, token, bases, alcance, false));
  }
  return motivos;
}

// Motivos de una palabra: la variable de temporal primero, despues las
// variantes de bash y, en `NOMBRE=valor`, tambien su valor.
function motivosDePalabra(palabra, bases, alcance, { forzarRuta = false } = {}) {
  const motivos = [];
  if (typeof palabra !== 'string' || palabra.length === 0) return motivos;
  if (esOpcionWindowsConDobleBarra(palabra)) return motivos;
  const resto = restoDeVariableTemporal(palabra);
  if (resto !== null) {
    if (alcance.temporales.length === 0 || /[$\u0060%]/.test(resto)) {
      motivos.push(motivo('variable', palabra, null, false));
    } else {
      const absoluta = resto ? path.join(alcance.temporales[0], resto) : alcance.temporales[0];
      motivos.push(motivo('variable', palabra, absoluta, true));
    }
    return motivos;
  }
  const variantes = variantesDePalabra(palabra);
  if (variantes === null) return [motivo('opaco', palabra, null, false)];
  for (const variante of variantes) {
    motivos.push(...motivosDeVariante(variante, palabra, bases, alcance, forzarRuta));
  }
  const asignacion = RE_ASIGNACION.exec(palabra);
  if (asignacion && asignacion[1]) {
    motivos.push(...motivosDePalabraAsignada(asignacion[1], palabra, bases, alcance));
  }
  return motivos;
}

// Motivos de un token segun su posicion: lo que sigue a `-C` y el valor de
// `--opcion=valor` tambien se leen como rutas, como en `main`.
function motivosDeToken(i, tokens, bases, alcance) {
  const token = tokens[i];
  if (esOpcionWindowsConDobleBarra(token)) return [];
  if (i > 0 && tokens[i - 1] === '-C') {
    return motivosDePalabra(token, bases, alcance, { forzarRuta: true });
  }
  if (token.startsWith('-')) {
    const motivos = [];
    // `-C<ruta>` pegado vale como `-C <ruta>`.
    if (token.startsWith('-C')) {
      motivos.push(...motivosDePalabra(token.slice(2), bases, alcance, { forzarRuta: true }));
    }
    const igual = token.indexOf('=');
    if (igual !== -1) {
      const valor = quitarComillasExtremas(token.slice(igual + 1));
      motivos.push(...motivosDePalabra(valor, bases, alcance));
    }
    return motivos;
  }
  return motivosDePalabra(token, bases, alcance);
}

// Si el token es el primer pedazo de una raiz cortada en un espacio y las
// palabras que siguen completan una ruta dentro de esa raiz, el motivo se
// descarta (o pasa a temporal si la raiz es del temporal).
function fragmentoDeRaiz(token, siguientes, alcance, temporales) {
  if (!pareceRutaAbsoluta(token)) return null;
  const absoluta = rutaDesdeToken(token, alcance.repo);
  const tokenNorm = normalizarParaContener(absoluta ?? token);
  if (!tokenNorm) return null;
  const raices = [];
  if (alcance.repo) raices.push({ raiz: alcance.repo, temporal: false });
  if (alcance.bloqueDir) raices.push({ raiz: alcance.bloqueDir, temporal: false });
  for (const temporal of temporales) raices.push({ raiz: temporal, temporal: true });
  for (const { raiz, temporal } of raices) {
    const raizNorm = normalizarParaContener(raiz);
    if (!raizNorm || !raizNorm.startsWith(`${tokenNorm} `)) continue;
    let unido = token;
    for (const siguiente of siguientes) {
      unido += ` ${siguiente}`;
      const unidoAbsoluta = rutaDesdeToken(unido, alcance.repo);
      const unidoNorm = normalizarParaContener(unidoAbsoluta ?? unido);
      if (unidoNorm === raizNorm || unidoNorm.startsWith(`${raizNorm}/`)) {
        if (!temporal) return { descartar: true };
        return { temporal: true, ruta: unidoAbsoluta };
      }
    }
  }
  return null;
}

function aplicarFragmento(candidato, token, siguientes, alcance, temporales) {
  if (candidato.tipo !== 'ruta') return candidato;
  const fragmento = fragmentoDeRaiz(token, siguientes, alcance, temporales);
  if (!fragmento) return candidato;
  if (fragmento.descartar) return null;
  if (fragmento.temporal) return { ...candidato, ruta: fragmento.ruta ?? candidato.ruta, temporalizable: true };
  return candidato;
}

// Destinos de escritura de un segmento, con su posicion en `palabras`.
function destinosDelSegmento(palabras) {
  const destinos = [];
  for (const { nombre, argumentos } of comandosDeSegmento(palabras)) {
    for (const palabra of destinosDeEscritura(nombre, argumentos)) {
      destinos.push({ palabra, escritura: true });
    }
  }
  for (const palabra of palabras) {
    if (palabra.redir === 'escritura') destinos.push({ palabra, escritura: true });
    if (palabra.redir === 'lectura') destinos.push({ palabra, escritura: false });
  }
  return destinos;
}

// Analiza un comando de terminal: junta todos los motivos del acceso, tanto
// los de la lectura de `main` como los destinos de escritura.
function analizarComando(comando, alcance, base) {
  const motivos = [];
  const motivosEscritura = [];
  if (typeof comando !== 'string' || comando.trim().length === 0) return { motivos, motivosEscritura };
  const bases = [base];
  const agregarBase = (nueva) => {
    const normal = normalizarParaContener(nueva);
    if (!bases.some((existente) => normalizarParaContener(existente) === normal)) bases.push(nueva);
  };

  for (const { texto } of segmentosDeComando(comando)) {
    const tokens = tokensDeComando(texto);
    for (let i = 0; i < tokens.length; i += 1) {
      const candidatos = motivosDeToken(i, tokens, bases, alcance);
      const siguientes = tokens.slice(i + 1, i + 13);
      for (const candidato of candidatos) {
        const aplicado = aplicarFragmento(candidato, tokens[i], siguientes, alcance, alcance.temporales);
        if (aplicado) motivos.push(aplicado);
      }
    }

    const palabras = palabrasDeSegmento(texto);
    for (const { palabra, escritura } of destinosDelSegmento(palabras)) {
      const candidatos = motivosDePalabra(palabra.valor, bases, alcance, { forzarRuta: true });
      const siguientes = palabras.slice(palabra.indice + 1, palabra.indice + 13).map((otra) => otra.valor);
      for (const candidato of candidatos) {
        const aplicado = aplicarFragmento(candidato, palabra.valor, siguientes, alcance, alcance.temporales);
        if (!aplicado) continue;
        motivos.push(aplicado);
        if (escritura) motivosEscritura.push(aplicado);
      }
    }

    const cambio = cambioDeCarpeta(texto);
    if (cambio === null || cambio.tipo === 'ninguno') continue;
    if (cambio.tipo === 'sin-carpeta' || cambio.tipo === 'opaca') {
      motivos.push(motivo('opaco', texto, null, false));
      continue;
    }
    const basesActuales = [...bases];
    for (const baseActual of basesActuales) {
      for (const carpeta of cambio.carpetas) {
        const absoluta = rutaDesdeToken(carpeta, baseActual);
        if (absoluta === null) {
          motivos.push(motivo('opaco', carpeta, null, false));
          continue;
        }
        if (!rutaPermitida(absoluta, alcance)) {
          motivos.push(motivo('cd', carpeta, absoluta, sinVariablesParaTemporal(carpeta)));
        }
        agregarBase(absoluta);
      }
    }
    if (bases.length > MAX_BASES_COMANDO) {
      motivos.push(motivo('opaco', texto, null, false));
    }
  }
  return { motivos, motivosEscritura };
}

// La clase de un motivo: una ruta dentro del temporal es `temporal` solo si el
// token no trae variables (salvo la variable exacta del temporal); el resto es
// `fuera`.
function claseDeMotivo(candidato, temporales) {
  if (candidato.tipo === 'opaco' || candidato.tipo === 'web') return 'fuera';
  if (!candidato.ruta || !candidato.temporalizable) return 'fuera';
  return temporales.some((temporal) => rutaDentroDe(candidato.ruta, temporal)) ? 'temporal' : 'fuera';
}

// Motivo de un `filePath`, `path` o `workdir`: se resuelve literalmente, como
// en `main`, sin las variantes de bash.
function motivosDeCampo(valor, tipo, alcance) {
  if (typeof valor !== 'string' || valor.trim().length === 0) return [];
  const absoluta = rutaDesdeToken(valor, alcance.repo);
  if (absoluta === null) return [motivo(tipo, valor, null, false)];
  if (rutaPermitida(absoluta, alcance)) return [];
  return [motivo(tipo, valor, absoluta, sinVariablesParaTemporal(valor))];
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
  const listaTemporales = Array.isArray(temporales)
    ? temporales.filter((temporal) => typeof temporal === 'string' && temporal.length > 0)
    : [];
  const alcance = { repo, bloqueDir, temporales: listaTemporales };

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
    const escribeConHerramienta = HERRAMIENTAS_ESCRITURA.has(herramienta);
    const motivos = [];
    const motivosEscritura = [];

    if (esWeb) {
      motivos.push(motivo('web', detalle, null, false));
    } else {
      for (const campo of [input.filePath, input.path]) {
        const delCampo = motivosDeCampo(campo, 'input', alcance);
        motivos.push(...delCampo);
        if (escribeConHerramienta) motivosEscritura.push(...delCampo);
      }
      if (esTerminal) {
        const workdir = typeof input.workdir === 'string' ? input.workdir.trim() : '';
        const base = (workdir && rutaDesdeToken(workdir, repo)) || repo;
        motivos.push(...motivosDeCampo(workdir, 'workdir', alcance));
        const comando = analizarComando(input.command, alcance, base);
        motivos.push(...comando.motivos);
        motivosEscritura.push(...comando.motivosEscritura);
      }
    }

    const clases = motivos.map((candidato) => claseDeMotivo(candidato, listaTemporales));
    let clase = null;
    if (clases.includes('fuera')) clase = 'fuera';
    else if (clases.includes('temporal')) clase = 'temporal';
    else if (negado) clase = 'negado';
    if (!clase) continue;
    const escritura =
      clase === 'negado'
        ? false
        : motivosEscritura.some((candidato) => claseDeMotivo(candidato, listaTemporales) === clase);
    accesos.push({ herramienta, detalle, negado, escritura, clase });
  }
  return accesos;
}
