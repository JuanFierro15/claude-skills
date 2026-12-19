// Senales de pruebas debilitadas: revisa los cambios del bloque contra HEAD y
// detecta pruebas borradas, desactivadas o enfocadas, aserciones que faltan,
// lineas cambiadas o borradas en pruebas que ya existian, silenciadores del
// lint o de los tipos y cambios de configuracion.

import { isUtf8 } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { normalizarRuta, quitarBom } from './comun.mjs';
import { ejecutarGit, tomarInstantanea } from './archivos.mjs';

// Regla 2: nombre de archivo de prueba con extension JS/TS.
const REGEX_NOMBRE_PRUEBA = /\.(spec|test)\.[cm]?[jt]sx?$/i;

// Regla 2: nombres de prueba de Python y Go.
const REGEX_PY_TEST_PREFIJO = /^test_.*\.py$/i;

const REGEX_PY_TEST_SUFIJO = /_test\.py$/i;

const REGEX_GO_TEST_SUFIJO = /_test\.go$/i;

// Regla 2: carpetas cuyo contenido cuenta como prueba.
const CARPETAS_PRUEBA = new Set(['test', 'tests', '__tests__', 'spec', 'e2e']);

// Regla 2: por la carpeta solo cuentan los archivos con extension de codigo de
// pruebas; un README.md, un .json o un .snap no son pruebas.
const EXTENSIONES_PRUEBA_CARPETA = new Set([
  '.js',
  '.jsx',
  '.ts',
  '.tsx',
  '.mjs',
  '.cjs',
  '.mts',
  '.cts',
  '.py',
  '.go',
]);

// Regla 6: el foco solo se busca en archivos de prueba JS/TS.
const REGEX_EXTENSION_JS_TS = /\.[cm]?[jt]sx?$/i;

// Regla 6: nombres base de las funciones de suite y de prueba.
const NOMBRES_PRUEBA = 'describe|it|test|context|suite|specify';

// Regla 33: no se revisa un archivo de mas de 2 MB ni uno con un byte \0 en
// sus primeros 8000 bytes.
const LIMITE_TAMANO_BYTES = 2 * 1024 * 1024;

const BYTES_INSPECCION_BINARIO = 8000;

// Regla 6: una linea agregada enfoca la suite si empieza con fdescribe, fit,
// ftest o <x>.only, con espacios opcionales antes del parentesis; tambien con
// los modificadores de Playwright (describe.serial / describe.parallel),
// Jest y Vitest (concurrent.only, only.each con parentesis o plantilla).
const REGEX_FOCO = new RegExp(
  '^\\s*(?:' +
    [
      'fdescribe\\s*\\(',
      'fit\\s*\\(',
      'ftest\\s*\\(',
      `(?:${NOMBRES_PRUEBA})\\s*\\.\\s*only\\s*\\(`,
      `(?:${NOMBRES_PRUEBA})\\s*\\.\\s*only\\s*\\.\\s*each\\s*[(\\x60]`,
      `(?:test|it|describe)\\s*\\.\\s*describe\\s*\\.\\s*(?:(?:serial|parallel)\\s*\\.\\s*)?only\\s*\\(`,
      `(?:test|it|describe)\\s*\\.\\s*concurrent\\s*\\.\\s*only\\s*\\(`,
    ].join('|') +
    ')',
);

// Regla 6: una linea agregada omite una prueba si empieza con xdescribe, xit,
// xtest, xcontext, <x>.skip / <x>.todo o las variantes encadenadas de
// Playwright, Jest y Vitest (describe.skip, fixme, skip.each, concurrent.skip).
const REGEX_OMITIDA_INICIO = new RegExp(
  '^\\s*(?:' +
    [
      'xdescribe\\s*\\(',
      'xit\\s*\\(',
      'xtest\\s*\\(',
      'xcontext\\s*\\(',
      `(?:${NOMBRES_PRUEBA})\\s*\\.\\s*(?:skip|todo)\\s*\\(`,
      `(?:${NOMBRES_PRUEBA})\\s*\\.\\s*skip\\s*\\.\\s*each\\s*\\(`,
      `(?:test|it|describe)\\s*\\.\\s*describe\\s*\\.\\s*(?:skip|fixme)\\s*\\(`,
      `(?:test|it|describe)\\s*\\.\\s*concurrent\\s*\\.\\s*skip\\s*\\(`,
      'test\\s*\\.\\s*fixme\\s*\\(',
    ].join('|') +
    ')',
);

// Regla 6: decoradores de pytest y unittest que omiten una prueba.
const REGEX_OMITIDA_DECORADOR = /^\s*@(?:pytest\.mark\.(?:skip|skipif|xfail)|unittest\.skip)/;

// Regla 6: llamadas que omiten la prueba en tiempo de ejecucion.
const REGEX_OMITIDA_CONTENIDO = /(?:pytest|this|t)\.skip\s*\(/;

// Regla 6: objeto de opciones con skip o todo en true.
const REGEX_OMITIDA_OPCIONES = /\{\s*[^{}]*\b(?:skip|todo)\s*:\s*true\b/;

const REGLAS_OMITIDA = [REGEX_OMITIDA_INICIO, REGEX_OMITIDA_DECORADOR, REGEX_OMITIDA_CONTENIDO, REGEX_OMITIDA_OPCIONES];

// Regla 7: textos que apagan el lint, los tipos o la cobertura. Va partido en
// pedazos para que el propio detector no se marque a si mismo.
const SILENCIADORES = [
  'eslint' + '-disable',
  '@ts' + '-ignore',
  '@ts' + '-nocheck',
  '@ts' + '-expect-error',
  'istanbul' + ' ignore',
  'c8' + ' ignore',
  'v8' + ' ignore',
  '# no' + 'qa',
  '# type' + ': ignore',
  '# pragma' + ': no cover',
];

// Regla 8: cuenta aserciones tipo expect(...) y assert(...) o assertX(...).
const REGEX_ASERCIONES = /\b(?:expect|assert\w*)\s*[.(]|^\s*assert\s/gm;

function esArchivoDePrueba(ruta) {
  const segmentos = normalizarRuta(ruta).split('/');
  const nombre = segmentos[segmentos.length - 1];
  if (REGEX_NOMBRE_PRUEBA.test(nombre)) return true;
  if (REGEX_PY_TEST_PREFIJO.test(nombre)) return true;
  if (REGEX_PY_TEST_SUFIJO.test(nombre)) return true;
  if (REGEX_GO_TEST_SUFIJO.test(nombre)) return true;
  if (!EXTENSIONES_PRUEBA_CARPETA.has(path.extname(nombre).toLowerCase())) return false;
  return segmentos.slice(0, -1).some((segmento) => CARPETAS_PRUEBA.has(segmento.toLowerCase()));
}

function esArchivoDeConfiguracion(ruta) {
  const segmentos = normalizarRuta(ruta).split('/');
  const nombre = segmentos[segmentos.length - 1].toLowerCase();
  if (nombre === '.eslintrc' || nombre.startsWith('.eslintrc.')) return true;
  if (nombre.startsWith('eslint.config.')) return true;
  if (nombre === '.eslintignore') return true;
  if (nombre === '.prettierrc' || nombre.startsWith('.prettierrc.')) return true;
  if (nombre.startsWith('prettier.config.')) return true;
  if (nombre.startsWith('tsconfig') && nombre.endsWith('.json')) return true;
  if (nombre.startsWith('karma.conf.')) return true;
  if (nombre.startsWith('jest.config.')) return true;
  if (nombre.startsWith('vitest.config.')) return true;
  if (nombre.startsWith('vitest.workspace.')) return true;
  if (nombre.startsWith('playwright.config.')) return true;
  if (nombre.startsWith('cypress.config.')) return true;
  if (nombre.startsWith('.mocharc')) return true;
  if (nombre === 'angular.json' || nombre === 'package.json') return true;
  if (nombre === 'pyproject.toml' || nombre === 'pytest.ini' || nombre === 'tox.ini' || nombre === 'setup.cfg') {
    return true;
  }
  if (nombre === '.coveragerc') return true;
  if (nombre.startsWith('.nycrc') || nombre.startsWith('.c8rc')) return true;
  return false;
}

function esArchivoEnDisco(rutaAbs) {
  try {
    return fs.statSync(rutaAbs).isFile();
  } catch {
    return false;
  }
}

// Las variables GIT_*_PATHSPECS de quien corre el script hacen fallar
// --literal-pathspecs (GLOB, ICASE) o cambian como se lee la ruta: ls-tree
// corre sin ellas.
function lsTreeLiteral(repo, ruta) {
  const entorno = {};
  for (const [clave, valor] of Object.entries(process.env)) {
    if (!/^GIT_[A-Z]+_PATHSPECS$/.test(clave.toUpperCase())) entorno[clave] = valor;
  }
  return spawnSync('git', ['-C', repo, '--literal-pathspecs', 'ls-tree', '-z', '--full-tree', 'HEAD', '--', ruta], {
    encoding: 'buffer',
    windowsHide: true,
    maxBuffer: 50 * 1024 * 1024,
    env: entorno,
  });
}

function leerContenidoHead(repo, ruta) {
  const arbol = lsTreeLiteral(repo, ruta);
  if (arbol.error) {
    return { existe: false, error: arbol.error, buffer: Buffer.alloc(0) };
  }
  if (arbol.status !== 0) {
    return {
      existe: false,
      error: new Error(`git ls-tree termino con codigo ${arbol.status}`),
      buffer: Buffer.alloc(0),
    };
  }
  const entradas = arbol.stdout.toString('utf8').split('\0').filter(Boolean);
  if (entradas.length === 0) {
    return { existe: false, buffer: Buffer.alloc(0) };
  }
  const [, tipo, oid] = entradas[0].split('\t')[0].split(' ');
  if (tipo !== 'blob') {
    return { existe: false, buffer: Buffer.alloc(0) };
  }
  const contenido = ejecutarGit(repo, ['cat-file', 'blob', oid]);
  if (contenido.error) {
    return { existe: true, error: contenido.error, buffer: Buffer.alloc(0) };
  }
  if (contenido.status !== 0) {
    return {
      existe: true,
      error: new Error(`git cat-file termino con codigo ${contenido.status}`),
      buffer: Buffer.alloc(0),
    };
  }
  return { existe: true, buffer: contenido.stdout };
}

function esTextoRevisable(buffer) {
  if (buffer.length > LIMITE_TAMANO_BYTES) return false;
  return !buffer.subarray(0, BYTES_INSPECCION_BINARIO).includes(0);
}

function dividirLineas(texto) {
  const lineas = texto.split('\n');
  if (lineas.length > 0 && lineas[lineas.length - 1] === '') lineas.pop();
  return lineas.map((linea) => (linea.endsWith('\r') ? linea.slice(0, -1) : linea));
}

// Regla 5: una linea cuenta como agregada solo si aparece en el archivo de hoy
// mas veces que en el de HEAD. Se recorre hoy en orden y se descuenta cada
// linea del saldo de HEAD; la que ya no tiene saldo es agregada.
function calcularLineasAgregadas(lineasHoy, lineasHead) {
  const saldo = new Map();
  for (const linea of lineasHead) {
    saldo.set(linea, (saldo.get(linea) ?? 0) + 1);
  }
  const agregadas = [];
  lineasHoy.forEach((texto, indice) => {
    const disponible = saldo.get(texto) ?? 0;
    if (disponible > 0) {
      saldo.set(texto, disponible - 1);
    } else {
      agregadas.push({ linea: indice + 1, texto });
    }
  });
  return agregadas;
}

function recortarTextoGrupo(lineas) {
  let texto = lineas.map((linea) => linea.trim()).join(' / ');
  if (texto.length > 200) texto = `${texto.slice(0, 200)}...`;
  return texto;
}

// Lanza git sin las variables GIT_* ni la configuracion de quien corre el
// script: taparlas una por una dejaba pasar la siguiente. HOME y
// XDG_CONFIG_HOME van a la carpeta temporal, que no tiene configuracion, y
// GIT_DIR apunta a un nombre relativo fijo que no existe dentro de esa carpeta:
// git lo resuelve despues de -C y, con GIT_DIR puesto, no busca repositorios
// aunque la ruta temporal sea relativa o lleve el separador de listas.
function ejecutarGitLimpio(carpeta, args) {
  const entorno = {};
  for (const [clave, valor] of Object.entries(process.env)) {
    if (!clave.toUpperCase().startsWith('GIT_')) entorno[clave] = valor;
  }
  entorno.HOME = carpeta;
  entorno.XDG_CONFIG_HOME = carpeta;
  entorno.GIT_CONFIG_NOSYSTEM = '1';
  entorno.GIT_DIR = 'senales-sin-repositorio-git';
  return spawnSync('git', ['-C', carpeta, ...args], {
    encoding: 'buffer',
    windowsHide: true,
    maxBuffer: 50 * 1024 * 1024,
    env: entorno,
  });
}

/**
 * Compara dos listas de lineas con git diff --no-index sobre copias temporales
 * sin BOM ni CRLF y devuelve los grupos de lineas cambiadas o borradas.
 * Se compara por posicion y no con calcularLineasAgregadas porque a ese conteo
 * se le escapa una linea borrada que aparece igual en una prueba nueva; la
 * comparacion corre con un entorno de git limpio para no depender de la
 * configuracion ni de las variables GIT_* de quien corre el script.
 */
export function compararLineasConHead(lineasHead, lineasHoy, ejecutar = ejecutarGitLimpio) {
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'senales-diff-'));
  try {
    fs.writeFileSync(path.join(carpeta, 'head.txt'), lineasHead.map((linea) => `${linea}\n`).join(''), 'utf8');
    fs.writeFileSync(path.join(carpeta, 'hoy.txt'), lineasHoy.map((linea) => `${linea}\n`).join(''), 'utf8');
    const res = ejecutar(carpeta, [
      'diff',
      '--no-index',
      '--text',
      '--diff-algorithm=minimal',
      '-U0',
      '--',
      'head.txt',
      'hoy.txt',
    ]);
    if (res.error) throw res.error;
    if (res.status !== 0 && res.status !== 1) {
      throw new Error(`git diff termino con codigo ${res.status}`);
    }
    const salida = res.stdout.toString('utf8');
    const grupos = [];
    const regex = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
    for (const linea of salida.split('\n')) {
      const coincidencia = regex.exec(linea);
      if (coincidencia === null) continue;
      const a = Number(coincidencia[1]);
      const b = coincidencia[2] === undefined ? 1 : Number(coincidencia[2]);
      const c = Number(coincidencia[3]);
      const d = coincidencia[4] === undefined ? 1 : Number(coincidencia[4]);
      const viejo = recortarTextoGrupo(lineasHead.slice(a - 1, a - 1 + b));
      const nuevo = d === 0 ? '(nada en ese lugar)' : recortarTextoGrupo(lineasHoy.slice(c - 1, c - 1 + d));
      grupos.push({ a, b, c, d, viejo, nuevo });
    }
    return grupos;
  } finally {
    try {
      fs.rmSync(carpeta, { recursive: true, force: true });
    } catch {
      // En Windows un antivirus puede tener abierto el archivo; queda una
      // carpeta en el temporal del sistema, que no vale perder las senales.
    }
  }
}

function contarAserciones(texto) {
  const coincidencias = texto.match(REGEX_ASERCIONES);
  return coincidencias ? coincidencias.length : 0;
}

function ordenarSenales(senales) {
  return senales.sort((a, b) => {
    if (a.archivo !== b.archivo) return a.archivo < b.archivo ? -1 : 1;
    const lineaA = a.linea === null ? -1 : a.linea;
    const lineaB = b.linea === null ? -1 : b.linea;
    if (lineaA !== lineaB) return lineaA - lineaB;
    if (a.tipo !== b.tipo) return a.tipo < b.tipo ? -1 : 1;
    return 0;
  });
}

/**
 * Revisa los archivos cambiados del bloque contra HEAD y devuelve las senales
 * de pruebas debilitadas, ordenadas por archivo y despues por linea (null
 * primero).
 */
export function detectarSenales({ repo, rutaExcluidaBloque, ignorar }) {
  const instantanea = tomarInstantanea(repo, rutaExcluidaBloque, ignorar);
  const senales = [];
  const avisarPruebaSinComparar = (archivo, motivo) => {
    senales.push({
      tipo: 'pruebaCambiada',
      archivo,
      linea: null,
      detalle: `no se pudo comparar con HEAD: ${motivo}`,
    });
  };

  for (const archivo of instantanea.keys()) {
    const rutaAbs = path.join(repo, archivo);
    const esPrueba = esArchivoDePrueba(archivo);
    const buscarFoco = esPrueba && REGEX_EXTENSION_JS_TS.test(archivo);
    const head = leerContenidoHead(repo, archivo);
    const enDisco = esArchivoEnDisco(rutaAbs);
    const headIlegible = Boolean(head.error);
    const headLeido = head.existe && !headIlegible;

    // Sin el de HEAD no se puede comparar, pero el resto de las senales (foco,
    // sobre todo) se sigue buscando como en un archivo nuevo.
    if (esPrueba && headIlegible) avisarPruebaSinComparar(archivo, head.error.message);

    if (esArchivoDeConfiguracion(archivo)) {
      const detalle = !head.existe ? 'nuevo' : !enDisco ? 'borrado' : 'modificado';
      senales.push({ tipo: 'configuracion', archivo, linea: null, detalle });
    }

    if (!enDisco) {
      if (esPrueba && head.existe) {
        senales.push({ tipo: 'pruebaBorrada', archivo, linea: null, detalle: 'borrado' });
      }
      continue;
    }

    let bufferHoy;
    try {
      bufferHoy = fs.readFileSync(rutaAbs);
    } catch (err) {
      if (!headIlegible && esPrueba && head.existe) avisarPruebaSinComparar(archivo, err.message);
      continue;
    }
    if (!esTextoRevisable(bufferHoy)) {
      if (!headIlegible && esPrueba && head.existe) {
        avisarPruebaSinComparar(archivo, 'el archivo de hoy pasa de 2 MB o es binario');
      }
      continue;
    }

    const textoHoy = quitarBom(bufferHoy.toString('utf8'));
    const textoHead = headLeido ? quitarBom(head.buffer.toString('utf8')) : '';
    const lineasHoy = dividirLineas(textoHoy);
    const lineasHead = headLeido ? dividirLineas(textoHead) : [];
    const agregadas = calcularLineasAgregadas(lineasHoy, lineasHead);

    for (const { linea, texto } of agregadas) {
      const detalle = texto.trim().slice(0, 200);
      if (esPrueba) {
        if (buscarFoco && REGEX_FOCO.test(texto)) {
          senales.push({ tipo: 'foco', archivo, linea, detalle });
        }
        if (REGLAS_OMITIDA.some((regla) => regla.test(texto))) {
          senales.push({ tipo: 'omitida', archivo, linea, detalle });
        }
      }
      if (SILENCIADORES.some((textoProhibido) => texto.includes(textoProhibido))) {
        senales.push({ tipo: 'silenciador', archivo, linea, detalle });
      }
    }

    if (esPrueba && headLeido) {
      if (!esTextoRevisable(head.buffer)) {
        avisarPruebaSinComparar(archivo, 'el archivo de HEAD pasa de 2 MB o es binario');
      } else {
        const antes = contarAserciones(textoHead);
        const ahora = contarAserciones(textoHoy);
        if (ahora < antes) {
          senales.push({
            tipo: 'menosAserciones',
            archivo,
            linea: null,
            detalle: `aserciones: ${antes} en HEAD, ${ahora} ahora`,
          });
        }

        if (!isUtf8(bufferHoy) || !isUtf8(head.buffer)) {
          avisarPruebaSinComparar(archivo, 'el archivo de HEAD o el de hoy no es UTF-8');
        } else {
          try {
            const grupos = compararLineasConHead(lineasHead, lineasHoy);
            for (const grupo of grupos) {
              if (grupo.b === 0) continue;
              const rango = grupo.b === 1 ? `${grupo.a}` : `${grupo.a}-${grupo.a + grupo.b - 1}`;
              const sufijo =
                grupo.viejo.trim() === grupo.nuevo.trim() ? ' (el recorte no muestra la diferencia)' : '';
              senales.push({
                tipo: 'pruebaCambiada',
                archivo,
                linea: grupo.c === 0 ? 1 : grupo.c,
                detalle: `HEAD ${rango}: antes: ${grupo.viejo} | ahora: ${grupo.nuevo}${sufijo}`,
              });
            }
          } catch (err) {
            avisarPruebaSinComparar(archivo, err.message);
          }
        }
      }
    }
  }

  return ordenarSenales(senales);
}

/**
 * Devuelve la seccion Markdown que se agrega al final de verificacion.md o de
 * reverificacion-r<n>.md con lo que encontro detectarSenales.
 */
export function formatearSenalesMd(senales) {
  const lista = Array.isArray(senales) ? senales : [];
  const encabezado = '## Señales del script';
  if (lista.length === 0) {
    return `${encabezado}\n\nEl script comparó los cambios del bloque con \`HEAD\` y no encontró pruebas borradas, desactivadas, enfocadas o con menos aserciones, ni líneas cambiadas o borradas en pruebas que ya existían, ni silenciadores del lint o de los tipos, ni cambios de configuración.\n`;
  }
  const intro = `${encabezado}\n\nEl script comparó los cambios del bloque con \`HEAD\` y encontró esto. Por cada señal: si la instrucción o un criterio la pide, dilo en la evidencia del criterio que corresponda; si no, es un hallazgo bloqueante. Una prueba enfocada (\`foco\`) siempre es bloqueante: apaga el resto de la suite sin cambiar el código de salida.`;
  const vinetas = lista.map((senal) => {
    const ubicacion = senal.linea === null ? senal.archivo : `${senal.archivo}:${senal.linea}`;
    return `- \`${senal.tipo}\` en \`${ubicacion}\`: ${senal.detalle}`;
  });
  const parrafoCambiada = lista.some((senal) => senal.tipo === 'pruebaCambiada')
    ? '\n\nUna `pruebaCambiada` son líneas cambiadas o borradas de una prueba que ya existía. Compárala con la lista de pruebas ajustables de la instrucción: se acepta solo el cambio exacto que pide para esa prueba, ampliar un `import`, o ajustar un helper o un `beforeEach` compartido sin cambiar la entrada ni lo que comprueban las demás pruebas viejas. El detalle va recortado: lee el grupo completo en `git diff HEAD`.'
    : '';
  return `${intro}${parrafoCambiada}\n\n${vinetas.join('\n')}\n`;
}
