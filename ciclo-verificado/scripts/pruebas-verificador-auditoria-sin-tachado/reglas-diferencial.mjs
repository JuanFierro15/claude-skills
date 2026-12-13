// Reglas propias de la prueba diferencial del bloque q3: las dos excepciones
// autorizadas frente a `main`. No importa nada de lib/auditoria.mjs: la prueba
// lee el comando con su propio criterio y comprueba la propiedad por su cuenta.
//   - Informe nuevo: el comando lleva una variable o una terminal con cadena
//     interna (bash/sh/zsh/dash con `-...c...`, powershell/pwsh con
//     `-c`..`-command`, cmd con `/c`, `//c`, `/k` o `//k`).
//   - Informe quitado: al quitarle las opciones de `cmd` (`/c`, `//c`, `/k`,
//     `//k`, `/d`, `/q`, `/s`) que van justo despues de un `cmd` que es la
//     primera palabra de su segmento, `main` deja de informar el comando.

// Una variable es `$` seguido de una letra, `_`, `{` o `(`; `%NOMBRE%`; o un
// acento grave. Es la misma lectura que usa la prueba desde su primera version.
export const llevaVariable = (command) =>
  typeof command === 'string' &&
  (/\$[A-Za-z_{(]/.test(command) || /%[A-Za-z_][A-Za-z0-9_]*%/.test(command) || command.includes('\u0060'));

const TERMINALES_CON_CADENA = new Set(['bash', 'sh', 'zsh', 'dash', 'powershell', 'pwsh', 'cmd']);

// Opcion corta de bash/sh/zsh/dash con un solo guion, solo letras y una `c`
// (`-c`, `-lc`, `-ec`; no `--rcfile`).
const RE_OPCION_BASH_CON_C = /^-[A-Za-z]*c[A-Za-z]*$/;

// `-c`, `-co`, `-com`, `-comm`, `-comma`, `-comman` o `-command`.
const RE_OPCION_POWERSHELL_CON_C = /^-(?:c|co|com|comm|comma|comman|command)$/i;

// `cmd` abre la cadena con `/c`, `//c`, `/k` o `//k`.
const RE_OPCION_CMD_CON_C = /^(?:\/\/|\/)[ck]$/i;

// Opciones de una letra de `cmd` que pueden preceder a la de la cadena.
const RE_OPCION_CMD_DE_UNA_LETRA = /^(?:\/\/|\/)[dqs]$/i;

const quitarComillas = (texto) => texto.replace(/^["']+|["']+$/g, '');

const tokenDe = (cruda) =>
  quitarComillas(cruda.replace(/"([^"]*)"|'([^']*)'/g, (_, dobles, simples) => dobles ?? simples));

// Palabras de un comando con su texto original: una palabra entre comillas es
// una sola aunque traiga espacios.
function palabrasDe(texto) {
  return (texto.match(/(?:"[^"]*"|'[^']*'|[^\s;&|<>"'()\u0060]+)+/g) ?? []).map((cruda) => ({
    cruda,
    token: tokenDe(cruda),
  }));
}

// Parte un comando en segmentos fuera de comillas por `;`, `&&`, `||`, `|`, `&`
// y el salto de linea. Cada segmento lleva el separador que lo sigue (null en
// el ultimo); `2>&1` y `>&2` redirigen, no separan.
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

// Nombre de la terminal: lo que queda despues de la ultima `/` o `\`, en
// minusculas y sin `.exe`.
function nombreDeTerminal(palabra) {
  const nombre = palabra.split(/[\\/]/).pop() ?? '';
  return nombre.toLowerCase().replace(/\.exe$/, '');
}

// true si el comando trae una terminal con una opcion de cadena y algo detras:
// es el caso que la version nueva informa aunque `main` no lo vea.
export function llevaCadenaInterna(command) {
  if (typeof command !== 'string' || command.trim().length === 0) return false;
  for (const { texto } of segmentosDeComando(command)) {
    const palabras = palabrasDe(texto)
      .map((palabra) => palabra.token)
      .filter((palabra) => palabra.length > 0);
    for (let i = 0; i < palabras.length; i += 1) {
      const terminal = nombreDeTerminal(palabras[i]);
      if (!TERMINALES_CON_CADENA.has(terminal)) continue;
      for (let j = i + 1; j < palabras.length; j += 1) {
        const opcion = palabras[j];
        const esOpcionDeCadena =
          terminal === 'powershell' || terminal === 'pwsh'
            ? RE_OPCION_POWERSHELL_CON_C.test(opcion)
            : terminal === 'cmd'
              ? RE_OPCION_CMD_CON_C.test(opcion)
              : RE_OPCION_BASH_CON_C.test(opcion);
        if (!esOpcionDeCadena) continue;
        // La opcion sin nada detras no envuelve ninguna cadena.
        if (j + 1 < palabras.length) return true;
        break;
      }
    }
  }
  return false;
}

// true si `token` es el `cmd` que corre el segmento: `cmd`, `cmd.exe` o una
// ruta absoluta que termina en `cmd.exe`. Una ruta relativa (`src/cmd`,
// `tools/cmd.exe`) es un argumento, no la terminal.
function esCmdComandoDelSegmento(token) {
  if (token === undefined) return false;
  const partes = token.split(/[\\/]/);
  const nombre = (partes.pop() ?? '').toLowerCase();
  if (nombre === 'cmd') return partes.length === 0;
  if (nombre !== 'cmd.exe') return false;
  return partes.length === 0 || /^[a-zA-Z]:[\\/]/.test(token) || token.startsWith('\\\\');
}

// Quita las opciones de `cmd` que van justo despues de un `cmd` que es la
// primera palabra del segmento. Deja el resto del segmento como estaba. Si el
// `cmd` no es la primera palabra (o no hay opciones), el segmento no cambia.
function segmentoSinOpcionesDeCmd(texto) {
  const palabras = palabrasDe(texto);
  const tokens = palabras.map((palabra) => palabra.token);
  if (!esCmdComandoDelSegmento(tokens[0])) return texto;
  let i = 1;
  while (
    i < tokens.length &&
    (RE_OPCION_CMD_DE_UNA_LETRA.test(tokens[i]) || RE_OPCION_CMD_CON_C.test(tokens[i]))
  ) {
    i += 1;
  }
  if (i === 1) return texto;
  return [palabras[0].cruda, ...palabras.slice(i).map((palabra) => palabra.cruda)].join(' ');
}

// Aplica la regla a cada segmento y vuelve a armar el comando con sus
// separadores: es el comando que se le da a `main` para comprobar el informe
// quitado.
export function comandoSinOpcionesDeCmd(command) {
  if (typeof command !== 'string') return command;
  let resultado = '';
  for (const { texto, separador } of segmentosDeComando(command)) {
    resultado += segmentoSinOpcionesDeCmd(texto) + (separador ?? '');
  }
  return resultado;
}
