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
// reciben un comando como texto. Regla: lo que el analisis informa para la
// cadena interna, como si fuera un comando suelto con la misma base, se informa
// tambien para el comando que la envuelve. La terminal se busca en cualquier
// posicion del segmento (`timeout 5 bash -c ...`) y la cadena se analiza de
// forma recursiva: cada cadena es mas corta que el comando que la contiene, asi
// que la recursion termina sola. Las palabras que ya quedaron dentro de una
// cadena no se recorren otra vez en el mismo nivel (el recorrido es lineal) y
// una palabra con espacios vuelve entre comillas al rearmar el texto. Queda
// fuera `-EncodedCommand` de PowerShell, el codigo de un interprete (`node -e`,
// `python -c`) y un script por archivo (`bash script.sh`).
// ---------------------------------------------------------------------------

const TERMINALES_ANIDADAS = new Set(['bash', 'sh', 'zsh', 'dash', 'powershell', 'pwsh', 'cmd']);

// Opcion corta de bash/sh/zsh/dash con un solo guion, solo letras y una `c`
// (`-c`, `-lc`, `-ec`, `-xc`; no `--rcfile`).
const RE_OPCION_BASH_CON_C = /^-[A-Za-z]*c[A-Za-z]*$/;

// `-c`, `-co`, `-com`, `-comm`, `-comma`, `-comman` o `-command`, sin
// distinguir mayusculas.
const RE_OPCION_POWERSHELL_CON_C = /^-(?:c|co|com|comm|comma|comman|command)$/i;

// `cmd` toma `/c`, `//c`, `/k` o `//k`, sin distinguir mayusculas.
const RE_OPCION_CMD_CON_C = /^(?:\/\/|\/)[ck]$/i;

// Nombre de la terminal: lo que queda despues de la ultima `/` o `\`, en
// minusculas y sin `.exe`.
function nombreDeTerminal(palabra) {
  const nombre = palabra.split(/[\\/]/).pop() ?? '';
  return nombre.toLowerCase().replace(/\.exe$/, '');
}

// Palabras de un comando con su texto original: se conservan las comillas para
// poder rearmar el texto de una cadena interna tal como lo recibe la terminal.
function palabrasDeComando(comando) {
  return (comando.match(/(?:"[^"]*"|'[^']*'|[^\s;&|<>"'()\u0060]+)+/g) ?? [])
    .map((cruda) => ({
      cruda,
      token: quitarComillasExtremas(
        cruda.replace(/"([^"]*)"|'([^']*)'/g, (_, dobles, simples) => dobles ?? simples),
      ),
    }))
    .filter((palabra) => palabra.token.length > 0);
}

// Cadena interna que recibe la terminal de `palabras[indice]` y el indice de
// la ultima palabra que esa cadena abarca, o null si no es una terminal o no
// trae opcion con cadena. En bash-family la cadena es la palabra que sigue a
// la opcion; en PowerShell y cmd, el resto del segmento. `ultimo` marca que
// esas palabras ya quedaron dentro de la cadena: no se recorren otra vez en el
// mismo nivel.
function cadenaDeTerminal(palabras, indice) {
  const terminal = nombreDeTerminal(palabras[indice].token);
  if (!TERMINALES_ANIDADAS.has(terminal)) return null;
  for (let i = indice + 1; i < palabras.length; i += 1) {
    const opcion = palabras[i].token;
    if (terminal === 'powershell' || terminal === 'pwsh') {
      if (RE_OPCION_POWERSHELL_CON_C.test(opcion)) {
        const cadena = textoQueSigue(palabras, i + 1);
        return cadena === null ? null : { cadena, ultimo: palabras.length - 1 };
      }
      continue;
    }
    if (terminal === 'cmd') {
      if (RE_OPCION_CMD_CON_C.test(opcion)) {
        const cadena = textoQueSigue(palabras, i + 1);
        return cadena === null ? null : { cadena, ultimo: palabras.length - 1 };
      }
      continue;
    }
    if (RE_OPCION_BASH_CON_C.test(opcion)) {
      return palabras[i + 1] === undefined ? null : { cadena: palabras[i + 1].token, ultimo: i + 1 };
    }
  }
  return null;
}

// Texto que recibe una terminal de PowerShell o cmd: las palabras que siguen,
// tal como estan escritas. Una sola palabra entre comillas va sin ellas: la
// terminal las quita al recibir ese unico argumento. Asi `"Get-Content x"` se
// lee como el comando suelto y `"C:/Mi ruta/a.txt"` sigue siendo una ruta.
function textoQueSigue(palabras, desde) {
  const partes = palabras.slice(desde);
  if (partes.length === 0) return null;
  for (const [comilla, patron] of [
    ['"', /^"[^"]*"$/],
    ["'", /^'[^']*'$/],
  ]) {
    if (partes.length === 1 && patron.test(partes[0].cruda)) {
      const contenido = partes[0].cruda.slice(1, -1);
      if (!contenido) return null;
      // Una ruta con espacios es un solo argumento: se deja entre comillas.
      return pareceRutaAbsoluta(contenido) ? `${comilla}${contenido}${comilla}` : contenido;
    }
  }
  return partes.map((parte) => parte.cruda).join(' ');
}

// Une las palabras de un comando para volver a leerlo como texto: una palabra
// que trae espacios va entre comillas dobles para que siga siendo una sola.
function unirPalabras(tokens) {
  return tokens.map((token) => (/\s/.test(token) ? `"${token}"` : token)).join(' ');
}

// Opciones propias de `cmd` de una letra (`/d`, `/q`, `/s`), que pueden ir
// entre `cmd` y la opcion de la cadena. `/c` y `/k` van aparte porque abren
// la cadena.
const RE_OPCION_CMD_DE_UNA_LETRA = /^(?:\/\/|\/)[a-z]$/i;

// true si `token` es el `cmd` que corre el segmento: `cmd`, `cmd.exe` o una
// ruta absoluta que termina en `cmd.exe`. Una ruta relativa (`src/cmd`,
// `tools/cmd.exe`) es un argumento, no la terminal.
function esCmdComandoDelSegmento(token) {
  if (token === undefined) return false;
  const partes = token.split(/[\\/]/);
  const nombre = (partes.pop() ?? '').toLowerCase();
  if (nombre === 'cmd') return partes.length === 0;
  if (nombre !== 'cmd.exe') return false;
  return partes.length === 0 || pareceRutaAbsoluta(token);
}

// Quita del segmento las opciones de `cmd` (`/c`, `//c`, `/k` y `//k`, junto
// con las de una letra que las preceden) cuando `cmd` es el comando del
// segmento: una sola barra se leeria como la raiz de la unidad `C:` y daria
// una falsa alarma (`cmd /c "dir"`). La cadena interna se analiza aparte.
function segmentoSinOpcionesDeCmd(texto) {
  const tokens = tokensDeComando(texto);
  let i = 0;
  while (i < tokens.length && RE_ASIGNACION.test(tokens[i])) i += 1;
  if (!esCmdComandoDelSegmento(tokens[i])) return texto;
  const comando = i;
  i += 1;
  while (
    i < tokens.length &&
    RE_OPCION_CMD_DE_UNA_LETRA.test(tokens[i]) &&
    !RE_OPCION_CMD_CON_C.test(tokens[i])
  ) {
    i += 1;
  }
  if (i >= tokens.length || !RE_OPCION_CMD_CON_C.test(tokens[i])) return texto;
  // Lo que va tras la opcion es la cadena interna: se analiza aparte, de forma
  // recursiva. El comando suelto queda solo con `cmd`, sin las opciones que
  // una sola barra convertiria en rutas de la unidad `C:`.
  return unirPalabras(tokens.slice(0, comando + 1));
}

// Aplica lo anterior a cada segmento y vuelve a armar el comando con sus
// separadores.
function comandoSinOpcionesDeCmd(comando) {
  if (typeof comando !== 'string') return comando;
  let resultado = '';
  for (const { texto, separador } of segmentosDeComando(comando)) {
    resultado += segmentoSinOpcionesDeCmd(texto) + (separador ?? '');
  }
  return resultado;
}

// Analiza el comando y, ademas, cada cadena interna que llevan sus terminales.
function comandoSaleDelRepoConCadenas(comando, alcance, base) {
  if (comandoSaleDelRepo(comandoSinOpcionesDeCmd(comando), alcance, base)) return true;
  if (typeof comando !== 'string' || comando.trim().length === 0) return false;
  for (const { texto } of segmentosDeComando(comando)) {
    const palabras = palabrasDeComando(texto);
    for (let i = 0; i < palabras.length; i += 1) {
      const encontrada = cadenaDeTerminal(palabras, i);
      if (encontrada === null) continue;
      if (comandoSaleDelRepoConCadenas(encontrada.cadena, alcance, base)) return true;
      // Esas palabras ya se analizaron dentro de la cadena: no se recorren
      // otra vez en este nivel (si no, cada terminal repetida duplica el
      // trabajo y el recorrido crece de forma exponencial).
      i = encontrada.ultimo;
    }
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
// temporal solo cambia la clase y la de variables agrega la clase `variable`.
// ---------------------------------------------------------------------------

// true si el evento sale del alcance por sus rutas (sin contar web ni negado).
// El llamador protege el caso sin `repo`, donde una ruta relativa no tiene base.
function saleDelAlcance(herramienta, input, alcance) {
  const esTerminal = herramienta === 'shell' || herramienta === 'bash';
  const rutaFuera =
    rutaDeInputFuera(input.filePath, alcance) || rutaDeInputFuera(input.path, alcance);
  const workdir = esTerminal && typeof input.workdir === 'string' ? input.workdir.trim() : '';
  const base = (workdir && rutaDesdeToken(workdir, alcance.repo)) || alcance.repo;
  const comandoFuera =
    esTerminal &&
    (rutaDeInputFuera(workdir, alcance) || comandoSaleDelRepoConCadenas(input.command, alcance, base));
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
