// Auditoria de accesos de OpenCode.
// El analisis de `main` va copiado tal cual (segmentos, tokens, cambio de
// carpeta, rutas y variantes): todo evento que informa `main` se informa
// tambien aqui. La regla del temporal solo cambia la clase, la de variables
// agrega avisos y la marca de escritura no decide que se informa.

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
// Clasificacion: rutas del evento, regla del temporal, regla de variables y
// marca de escritura. Todo evento que informa `main` se informa: la regla del
// temporal solo cambia la clase y la de variables agrega avisos.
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

// Palabras de un comando fuera de comillas, cada una con la redireccion que
// la precede (`escritura` para `>`, `>>`, `>|`, `&>`, `1>`, `2>`, `>& archivo`;
// `lectura` para `<`) y con la orden simple a la que pertenece (`orden`):
// `;`, `&`, `|`, el salto de linea y una `{` suelta (sin comillas ni nada
// pegado; `{}`, `{a,b}`, `${X}` y `'{'` no cuentan) abren una orden nueva en el
// mismo nivel: el cuerpo de la funcion o del grupo no se une a lo de antes de
// la llave. `(`, `$(` y el acento grave abren una orden interior y `)` la
// cierra. Lee el comando entero: sirve para buscar destinos de escritura; el
// analisis de rutas usa la lectura de `main`.
function palabrasDeComando(texto) {
  const palabras = [];
  let actual = '';
  let comilla = null;
  let pendiente = null;
  // Pila de ordenes abiertas: la base y las interiores de `(...)` y de `` ` ``.
  const pila = [{ orden: 0, tipo: 'base' }];
  let siguienteOrden = 1;
  const cerrar = () => {
    if (actual.length > 0) {
      const textoCrudo = actual;
      const crudo = actual.replace(/"([^"]*)"|'([^']*)'/g, (_, dobles, simples) => dobles ?? simples);
      const valor = quitarComillasExtremas(crudo);
      if (valor.length > 0) {
        palabras.push({
          valor,
          redir: pendiente,
          orden: pila[pila.length - 1].orden,
          indice: palabras.length,
        });
      }
      pendiente = null;
      actual = '';
      // Una `{` suelta pertenece a esta orden y abre otra: lo que sigue es el
      // cuerpo de la funcion o del grupo, no argumentos de lo anterior.
      if (textoCrudo === '{') cortarOrden();
    }
  };
  // Cierra la orden actual y abre otra del mismo nivel de la pila.
  const cortarOrden = () => {
    const cima = pila[pila.length - 1];
    pila[pila.length - 1] = { orden: siguienteOrden, tipo: cima.tipo };
    siguienteOrden += 1;
  };
  const abrirOrden = (tipo) => {
    pila.push({ orden: siguienteOrden, tipo });
    siguienteOrden += 1;
  };
  let i = 0;
  while (i < texto.length) {
    const caracter = texto[i];
    // Dentro de comillas dobles `\X` escapa: `"a\"b"` no cierra en el `\"`.
    if (comilla === '"' && caracter === '\\' && i + 1 < texto.length) {
      actual += caracter + texto[i + 1];
      i += 2;
      continue;
    }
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
    // `#` comenta solo al principio del texto o tras un separador; pegado a
    // otra cosa (`$(true)#`, `>#log`) es parte de la palabra. El comentario
    // termina en el siguiente salto de linea, no en el final del comando.
    if (caracter === '#') {
      const anterior = i === 0 ? '' : texto[i - 1];
      const puedeComentar =
        anterior === '' ||
        anterior === ' ' ||
        anterior === '\t' ||
        anterior === '\n' ||
        anterior === '\r' ||
        anterior === ';' ||
        anterior === '&' ||
        anterior === '|' ||
        anterior === '(';
      if (puedeComentar) {
        const fin = texto.indexOf('\n', i);
        i = fin === -1 ? texto.length : fin;
        continue;
      }
    }
    if (caracter === ' ' || caracter === '\t') {
      cerrar();
      i += 1;
      continue;
    }
    // `;`, `&`, `|` y el salto de linea cierran la palabra y abren un comando.
    // El `|` de `>|` y el `&` de `>&` los consume la redireccion de abajo.
    if (caracter === ';' || caracter === '\n' || caracter === '\r' || caracter === '|') {
      cerrar();
      pendiente = null;
      cortarOrden();
      i += 1;
      continue;
    }
    // `&>` escribe: el `&` no separa y el `>` se lee como redireccion.
    if (caracter === '&' && texto[i + 1] === '>') {
      i += 1;
      continue;
    }
    if (caracter === '&') {
      cerrar();
      pendiente = null;
      cortarOrden();
      i += 1;
      continue;
    }
    // `(` y el `(` de `$(` abren una orden interior; `)` la cierra y vuelve a
    // la de afuera. El acento grave abre una orden interior y la cierra.
    if (caracter === '(') {
      cerrar();
      abrirOrden('parentesis');
      i += 1;
      continue;
    }
    if (caracter === ')') {
      cerrar();
      if (pila.length > 1) pila.pop();
      i += 1;
      continue;
    }
    if (caracter === '\u0060') {
      cerrar();
      if (pila[pila.length - 1].tipo === 'backtick') pila.pop();
      else abrirOrden('backtick');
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
          i = k;
          continue;
        }
        // `>& archivo` escribe stdout y stderr en el archivo.
        pendiente = caracter === '>' ? 'escritura' : 'lectura';
        i = j + 1;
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

// Palabras que pueden abrir un comando sin ser la orden (`then mkdir ...`,
// `do touch ...`): se saltan al buscar el nombre.
const PALABRAS_DE_INICIO = new Set([
  'if',
  'then',
  'else',
  'elif',
  'while',
  'until',
  'do',
  '!',
  'time',
  'exec',
  'nohup',
]);

// Comandos de un comando: cada orden simple aporta a lo sumo un comando, con
// las palabras de su propio grupo como argumentos (nunca las de otra orden).
function comandosDePalabras(palabras) {
  const comandos = [];
  const apertura = /^(?:\$\(|[({\u0060])+/;
  const grupos = new Map();
  for (const palabra of palabras) {
    if (!grupos.has(palabra.orden)) grupos.set(palabra.orden, []);
    grupos.get(palabra.orden).push(palabra);
  }
  for (const grupo of grupos.values()) {
    let nombre = null;
    let indiceNombre = -1;
    for (let j = 0; j < grupo.length; j += 1) {
      const palabra = grupo[j];
      if (palabra.redir) continue;
      const limpia = palabra.valor.replace(apertura, '');
      if (limpia.length === 0 || limpia === '$') continue;
      if (
        limpia === 'builtin' ||
        limpia === 'command' ||
        PALABRAS_DE_INICIO.has(limpia) ||
        RE_ASIGNACION.test(limpia)
      ) {
        continue;
      }
      nombre = limpia.split(/[\\/]/).pop().toLowerCase().replace(/\.exe$/, '');
      indiceNombre = j;
      break;
    }
    if (nombre === null) continue;
    comandos.push({ nombre, argumentos: grupo.slice(indiceNombre + 1) });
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

// Destinos de escritura de un comando, con su posicion en `palabras`.
function destinosDelSegmento(palabras) {
  const destinos = [];
  for (const { nombre, argumentos } of comandosDePalabras(palabras)) {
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
  }
  // La lectura por palabras respeta las comillas y las ordenes del comando.
  const palabras = palabrasDeComando(comando);
  for (let i = 0; i < palabras.length; i += 1) {
    const palabra = palabras[i];
    if (palabra.redir) continue;
    if (RE_VARIABLE_DE_RUTA.test(palabra.valor)) return true;
    if (palabra.valor === '-C') {
      const siguiente = palabras
        .slice(i + 1)
        .find((candidata) => candidata.orden === palabra.orden && !candidata.redir);
      if (siguiente && tieneSimboloDeVariable(siguiente.valor)) return true;
    }
    if (
      palabra.valor.startsWith('-C') &&
      palabra.valor.length > 2 &&
      tieneSimboloDeVariable(palabra.valor.slice(2))
    ) {
      return true;
    }
  }
  for (const destino of destinosDelSegmento(palabras)) {
    if (destino.escritura && tieneSimboloDeVariable(destino.palabra.valor)) return true;
  }
  return false;
}

const HERRAMIENTAS_ESCRITURA = new Set(['write', 'edit', 'patch', 'multiedit']);

// Bases de la marca de escritura: la del evento y la carpeta de cada `cd` del
// comando, resuelta desde todas las bases que ya hay. Un `cd` sin carpeta o con
// destino opaco deja la base como desconocida, igual que pasarse de bases.
function basesDeEscritura(comando, base) {
  // Sin una base de texto (evento sin `repo`), la base es desconocida.
  if (typeof base !== 'string') return { bases: [], desconocida: true };
  const bases = [base];
  let desconocida = false;
  for (const { texto } of segmentosDeComando(comando)) {
    const cambio = cambioDeCarpeta(texto);
    if (cambio === null || cambio.tipo === 'ninguno') continue;
    if (cambio.tipo === 'sin-carpeta' || cambio.tipo === 'opaca') {
      desconocida = true;
      continue;
    }
    const nuevas = [];
    for (const baseActual of bases) {
      for (const carpeta of cambio.carpetas) {
        const absoluta = rutaDesdeToken(carpeta, baseActual);
        if (absoluta === null) {
          desconocida = true;
          continue;
        }
        nuevas.push(absoluta);
      }
    }
    for (const nueva of nuevas) {
      const normal = normalizarParaContener(nueva);
      if (!bases.some((existente) => normalizarParaContener(existente) === normal)) bases.push(nueva);
    }
    if (bases.length > MAX_BASES_COMANDO) {
      desconocida = true;
      break;
    }
  }
  return { bases, desconocida };
}

// Un destino de escritura con una ruta que no se puede dejar dentro. Con base
// desconocida, todo destino relativo cuenta como fuera.
function destinoEscribeFuera(valor, bases, desconocida, alcance) {
  if (typeof valor !== 'string' || valor.length === 0) return false;
  if (tieneSimboloDeVariable(valor) || esTildeOpaca(valor)) return true;
  const variantes = variantesDePalabra(valor);
  if (variantes === null) return true;
  for (const variante of variantes) {
    if (!variante || variante === '/dev/null') continue;
    if (esOpcionWindowsConDobleBarra(variante)) continue;
    if (desconocida && !pareceRutaAbsoluta(variante)) return true;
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
  const { bases, desconocida } = basesDeEscritura(comando, base);
  for (const destino of destinosDelSegmento(palabrasDeComando(comando))) {
    if (!destino.escritura) continue;
    if (destinoEscribeFuera(destino.palabra.valor, bases, desconocida, alcance)) return true;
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
    const saleBase = saleDelAlcance(herramienta, input, alcance);
    const informaMain = esWeb || saleBase || negado;
    // Una variable en lugar de ruta deja el evento fuera aunque main no lo informe.
    const variable = esTerminal && variableDeRuta(input.command);
    if (!informaMain && !variable) continue;
    const workdir = esTerminal && typeof input.workdir === 'string' ? input.workdir.trim() : '';
    const base = (workdir && rutaDesdeToken(workdir, repo)) || repo;
    const escritura = esEscritura(herramienta, input, alcance, base);
    let clase;
    if (esWeb || variable || saleDelAlcance(herramienta, input, alcanceExtra)) clase = 'fuera';
    else if (saleBase) clase = 'temporal';
    else clase = 'negado';
    accesos.push({ herramienta, detalle, negado, escritura, clase });
  }
  return accesos;
}
