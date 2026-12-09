// Auditoria de accesos de OpenCode.
// El analisis de `main` va copiado tal cual (segmentos, tokens, cambio de
// carpeta, rutas y variantes): las dos reglas que bajan avisos solo le
// cambian lo que se le pregunta, nunca como analiza.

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

function detalleOpencode(input) {
  const candidatos = [input?.command, input?.filePath, input?.path, input?.url, input?.query, input?.pattern];
  const elegido = candidatos.find((valor) => typeof valor === 'string' && valor.length > 0);
  const texto = elegido ?? (esObjetoPlano(input) && Object.keys(input).length > 0 ? JSON.stringify(input) : '');
  return texto.slice(0, 200);
}

// ---------------------------------------------------------------------------
// Clasificacion: rutas del evento, regla del temporal, regla del pedazo de
// raiz, regla de variables y marca de escritura.
// ---------------------------------------------------------------------------

// true si el evento sale del alcance por sus rutas (sin contar web ni negado).
function saleDelAlcance(herramienta, input, alcance) {
  const esTerminal = herramienta === 'shell' || herramienta === 'bash';
  const rutaFuera =
    rutaDeInputFuera(input.filePath, alcance) || rutaDeInputFuera(input.path, alcance);
  const workdir = esTerminal && typeof input.workdir === 'string' ? input.workdir.trim() : '';
  const base = (workdir && rutaDesdeToken(workdir, alcance.repo)) || alcance.repo;
  const comandoFuera =
    esTerminal && (rutaDeInputFuera(workdir, alcance) || comandoSaleDelRepo(input.command, alcance, base));
  return Boolean(rutaFuera || comandoFuera);
}

// Una variable opaca seguida de una ruta (`$OTRA/a`, `%USERPROFILE%\x`).
const RE_VARIABLE_DE_RUTA =
  /(?:\$\{[A-Za-z_][A-Za-z0-9_]*\}|\$[A-Za-z_][A-Za-z0-9_]*|%[A-Za-z_][A-Za-z0-9_]*%)[\\/]/;

// Un token con `$`, `%NOMBRE%` o acento grave no se resuelve como ruta.
function tieneSimboloDeVariable(token) {
  return /[$\u0060]/.test(token) || /%[^%]+%/.test(token);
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

// Regla de variables: un evento que `main` no informa sale `fuera` si su
// comando usa una variable en lugar de una ruta.
function variableDeRuta(comando) {
  if (typeof comando !== 'string' || comando.trim().length === 0) return false;
  for (const { texto } of segmentosDeComando(comando)) {
    const tokens = tokensDeComando(texto);
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      if (RE_VARIABLE_DE_RUTA.test(token)) return true;
      if (i > 0 && tokens[i - 1] === '-C' && tieneSimboloDeVariable(token)) return true;
      if (token.startsWith('-C') && token.length > 2 && tieneSimboloDeVariable(token.slice(2))) return true;
    }
    const palabras = palabrasDeSegmento(texto);
    for (const destino of destinosDelSegmento(palabras)) {
      if (destino.escritura && tieneSimboloDeVariable(destino.palabra.valor)) return true;
    }
  }
  return false;
}

const HERRAMIENTAS_ESCRITURA = new Set(['write', 'edit', 'patch', 'multiedit']);

// Bases de la marca de escritura: la del evento y la carpeta de cada `cd` del
// comando, resuelta desde esa base.
function basesDeEscritura(comando, base) {
  const bases = [base];
  for (const { texto } of segmentosDeComando(comando)) {
    const cambio = cambioDeCarpeta(texto);
    if (cambio === null || cambio.tipo !== 'carpeta') continue;
    for (const carpeta of cambio.carpetas) {
      const absoluta = rutaDesdeToken(carpeta, base);
      if (absoluta === null) continue;
      const normal = normalizarParaContener(absoluta);
      if (!bases.some((existente) => normalizarParaContener(existente) === normal)) bases.push(absoluta);
    }
  }
  return bases;
}

// Un destino de escritura con una ruta que no se puede dejar dentro.
function destinoEscribeFuera(valor, bases, alcance) {
  if (typeof valor !== 'string' || valor.length === 0) return false;
  if (tieneSimboloDeVariable(valor) || esTildeOpaca(valor)) return true;
  const variantes = variantesDePalabra(valor);
  if (variantes === null) return true;
  for (const variante of variantes) {
    if (!variante || variante === '/dev/null') continue;
    if (esOpcionWindowsConDobleBarra(variante)) continue;
    for (const base of bases) {
      const absoluta = rutaDesdeToken(variante, base);
      if (absoluta !== null && !rutaPermitida(absoluta, alcance)) return true;
    }
  }
  return false;
}

// Marca de mejor esfuerzo: dice si la llamada escribe en una ruta que no se
// puede dejar dentro. No decide si el evento se informa ni su clase.
function esEscritura(herramienta, input, alcance, base) {
  if (HERRAMIENTAS_ESCRITURA.has(herramienta)) {
    // Como en la terminal: solo cuenta si escribe fuera (el temporal cuenta).
    return rutaDeInputFuera(input.filePath, alcance) || rutaDeInputFuera(input.path, alcance);
  }
  if (herramienta !== 'shell' && herramienta !== 'bash') return false;
  const comando = input.command;
  if (typeof comando !== 'string' || comando.trim().length === 0) return false;
  const bases = basesDeEscritura(comando, base);
  for (const { texto } of segmentosDeComando(comando)) {
    const palabras = palabrasDeSegmento(texto);
    for (const destino of destinosDelSegmento(palabras)) {
      if (!destino.escritura) continue;
      if (destinoEscribeFuera(destino.palabra.valor, bases, alcance)) return true;
    }
  }
  return false;
}

// Una carpeta temporal sirve solo si es absoluta y no es la raiz de una unidad.
function temporalValido(carpeta) {
  if (typeof carpeta !== 'string' || carpeta.trim().length === 0) return false;
  const ruta = carpeta.trim().replace(/\\/g, '/');
  if (!/^[A-Za-z]:[\\/]/.test(ruta) && !ruta.startsWith('/')) return false;
  const sinBarraFinal = ruta.replace(/\/+$/, '');
  return sinBarraFinal !== '' && !/^[A-Za-z]:$/.test(sinBarraFinal);
}

const RE_PEDAZO = /^(?:[A-Za-z]:)?\/[\p{L}\p{N}\/._:-]*$/u;

// Formas de una raiz con espacios: la de siempre y la de Git Bash.
function formasDeRaiz(raiz) {
  if (typeof raiz !== 'string' || !raiz.includes(' ')) return [];
  const forma = raiz.replace(/\\/g, '/').replace(/\/+$/, '');
  const formas = [forma];
  const unidad = /^([A-Za-z]):(\/.*)$/.exec(forma);
  if (unidad) formas.push(`/${unidad[1].toLowerCase()}${unidad[2]}`);
  return formas;
}

function mismoCambioDeCarpeta(original, nuevo) {
  return JSON.stringify(cambioDeCarpeta(original)) === JSON.stringify(cambioDeCarpeta(nuevo));
}

// Comprueba, todo o nada, que tachar el pedazo solo cambio esos tokens y no
// cambio el cambio de carpeta de ningun segmento.
function tachadoSeguro(comando, tachado, textos) {
  const originales = segmentosDeComando(comando);
  const nuevos = segmentosDeComando(tachado);
  if (originales.length !== nuevos.length) return false;
  for (let s = 0; s < originales.length; s += 1) {
    if (originales[s].separador !== nuevos[s].separador) return false;
    const tokensOriginal = tokensDeComando(originales[s].texto);
    const tokensNuevo = tokensDeComando(nuevos[s].texto);
    if (tokensOriginal.length !== tokensNuevo.length) return false;
    for (let i = 0; i < tokensOriginal.length; i += 1) {
      if (tokensOriginal[i] === tokensNuevo[i]) continue;
      if (tokensNuevo[i] !== '.' || !textos.has(tokensOriginal[i])) return false;
    }
    if (!mismoCambioDeCarpeta(originales[s].texto, nuevos[s].texto)) return false;
  }
  return true;
}

// Tacha el pedazo de una raiz con espacios que bash corta en el primer espacio
// y devuelve el comando tachado; null si no se puede tachar con seguridad.
function tacharPedazo(comando, alcance) {
  if (typeof comando !== 'string' || comando.length === 0) return null;
  const raices = [...formasDeRaiz(alcance.repo), ...formasDeRaiz(alcance.bloqueDir)];
  const textos = new Set();
  const posiciones = new Map();
  let tachado = comando;
  for (const raiz of raices) {
    const pedazo = raiz.slice(0, raiz.indexOf(' '));
    if (!RE_PEDAZO.test(pedazo)) continue;
    const objetivo = raiz.toLowerCase();
    for (let p = 0; p + raiz.length <= comando.length; p += 1) {
      if (comando.slice(p, p + raiz.length).toLowerCase() !== objetivo) continue;
      if (p > 0 && comando[p - 1] !== ' ' && comando[p - 1] !== '\t') continue;
      const siguiente = p + raiz.length;
      if (siguiente < comando.length) {
        const caracter = comando[siguiente];
        if (caracter !== '/' && caracter !== ' ' && caracter !== '\t') continue;
      }
      let anterior = p - 1;
      while (anterior >= 0 && (comando[anterior] === ' ' || comando[anterior] === '\t')) anterior -= 1;
      if (anterior >= 0 && comando[anterior] === '>') continue;
      textos.add(comando.slice(p, p + pedazo.length));
      posiciones.set(p, pedazo.length);
    }
  }
  if (posiciones.size === 0) return null;
  for (const inicio of [...posiciones.keys()].sort((a, b) => b - a)) {
    const largo = posiciones.get(inicio);
    tachado = `${tachado.slice(0, inicio)}.${tachado.slice(inicio + largo)}`;
  }
  return tachadoSeguro(comando, tachado, textos) ? tachado : null;
}

/**
 * Audita los tool_use de la salida de opencode: web, rutas fuera del repo y de
 * la carpeta del bloque, comandos de terminal que salen y permisos negados.
 * Cada acceso se clasifica como `fuera`, `temporal` o `negado`, y dice si la
 * llamada escribe en alguna ruta.
 */
export function auditarAccesosOpencode(eventos, { repo, bloqueDir, temporales = [] } = {}) {
  const accesos = [];
  if (!Array.isArray(eventos)) return accesos;
  const extra = (Array.isArray(temporales) ? temporales : []).filter(temporalValido);
  const alcance = { repo, bloqueDir };
  const alcanceExtra = { repo, bloqueDir, extra };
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
    const informaMain = esWeb || saleDelAlcance(herramienta, input, alcance) || negado;
    // Una variable en lugar de ruta siempre deja el evento fuera, aunque las
    // dos reglas lo bajarian.
    const variable = esTerminal && variableDeRuta(input.command);
    if (!informaMain && !variable) continue;
    const workdir = esTerminal && typeof input.workdir === 'string' ? input.workdir.trim() : '';
    const base = (workdir && rutaDesdeToken(workdir, repo)) || repo;
    const escritura = esEscritura(herramienta, input, alcance, base);
    let clase;
    if (esWeb || variable) {
      clase = 'fuera';
    } else {
      const tachado = esTerminal && !escritura ? tacharPedazo(input.command, alcance) : null;
      const input2 = tachado === null ? input : { ...input, command: tachado };
      const saleExt = saleDelAlcance(herramienta, input2, alcanceExtra);
      const saleBase = saleDelAlcance(herramienta, input2, alcance);
      if (saleExt) clase = 'fuera';
      else if (saleBase) clase = 'temporal';
      else if (negado) clase = 'negado';
      else continue;
    }
    accesos.push({ herramienta, detalle, negado, escritura, clase });
  }
  return accesos;
}
