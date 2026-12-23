// Clasificador de peticiones de permiso en vivo para `agy acp`.
// Decide si una llamada se permite por lista del bloque, se consulta al
// supervisor (solo comandos de lectura de forma fija dentro del repo) o se niega.

import fs from 'node:fs';
import path from 'node:path';

import { esObjetoPlano, normalizarRuta } from './comun.mjs';

// `=` solo sirve para pegarle el valor a una opcion larga: ningun argumento lo lleva.
const CARACTER_ARGUMENTO = /^[A-Za-z0-9._/\\+\-~^@=]$/;

// El valor de una opcion con numero.
const NUMERO = /^\d{1,9}$/;

const SEGMENTOS_SENSIBLES = new Set(['.git', '.ssh', '.aws', '.credentials', 'secrets', '.env']);

// Cada argumento se resuelve en disco: sin tope, un comando enorme tarda segundos.
const LIMITE_COMANDO = 4096;

// Principio de la lista fija: un comando muestra solo nombres, conteos e
// identificadores del repositorio, o lee archivos nombrados uno por uno. Nunca
// recorre carpetas leyendo contenido ni muestra el contenido de una revision.
function opciones(bandera, conNumero = []) {
  return { bandera: new Set(bandera), conNumero: new Set(conNumero) };
}

// Sus argumentos son revisiones o rutas.
const TABLA_GIT = {
  status: opciones(['--short', '-s', '--branch', '-b', '--porcelain', '--long']),
  log: opciones(
    [
      '--oneline',
      '--stat',
      '--shortstat',
      '--numstat',
      '--name-only',
      '--name-status',
      '--graph',
      '--decorate',
      '--all',
      '--merges',
      '--no-merges',
      '--first-parent',
      '--reverse',
    ],
    ['-n', '--max-count', '--skip'],
  ),
  'ls-files': opciones([
    '--cached',
    '-c',
    '--modified',
    '-m',
    '--deleted',
    '-d',
    '--others',
    '-o',
    '--exclude-standard',
    '--stage',
    '-s',
  ]),
  'ls-tree': opciones(['-r', '-d', '-t', '-l', '--long', '--name-only', '--full-name']),
  'rev-parse': opciones(['--short', '--abbrev-ref', '--verify', '--show-toplevel', '--is-inside-work-tree']),
  'rev-list': opciones(['--count', '--all', '--merges', '--no-merges', '--first-parent', '--reverse'], ['-n', '--max-count']),
  'merge-base': opciones(['--is-ancestor', '--all']),
  describe: opciones(['--tags', '--always', '--long', '--all'], ['--abbrev']),
};

// `argumentos`: `archivos` (al menos uno) o `ninguno`. `guionNumero`: acepta `-<numero>`.
const TABLA_PROGRAMAS = {
  cat: { ...opciones([]), argumentos: 'archivos' },
  nl: { ...opciones([]), argumentos: 'archivos' },
  stat: { ...opciones([]), argumentos: 'archivos' },
  sha256sum: { ...opciones([]), argumentos: 'archivos' },
  file: { ...opciones(['-b', '--brief']), argumentos: 'archivos' },
  wc: { ...opciones(['-l', '-w', '-c', '-m']), argumentos: 'archivos' },
  head: { ...opciones([], ['-n', '-c']), argumentos: 'archivos', guionNumero: true },
  tail: { ...opciones([], ['-n', '-c']), argumentos: 'archivos', guionNumero: true },
  pwd: { ...opciones([]), argumentos: 'ninguno' },
};

function tieneSegmentoPadre(ruta) {
  return /(^|[\\/])\.\.([\\/]|$)/.test(ruta);
}

function esUnidadRelativaWindows(ruta) {
  return /^[A-Za-z]:(?![\\/])/.test(ruta);
}

function normalizarComparacionRuta(ruta) {
  const norm = normalizarRuta(ruta);
  const sinCola = norm.length > 1 && !/^[A-Za-z]:\/$/.test(norm) ? norm.replace(/\/+$/, '') : norm;
  return process.platform === 'win32' ? sinCola.toLowerCase() : sinCola;
}

function rutaDentroDe(objetivoReal, baseReal) {
  const obj = normalizarComparacionRuta(objetivoReal);
  const base = normalizarComparacionRuta(baseReal);
  if (!obj || !base) return false;
  if (obj === base) return true;
  return base.endsWith('/') ? obj.startsWith(base) : obj.startsWith(`${base}/`);
}

// Resuelve una ruta absoluta siguiendo enlaces simbolicos. Si la punta no
// existe todavia, resuelve el ancestro mas cercano que existe y vuelve a pegar
// el resto. Un enlace roto, tambien en la punta, no se resuelve: da null.
function resolverRutaReal(rutaAbs, cache) {
  if (cache && cache.has(rutaAbs)) return cache.get(rutaAbs);
  const guardar = (valor) => {
    if (cache) cache.set(rutaAbs, valor);
    return valor;
  };
  try {
    return guardar(fs.realpathSync.native(rutaAbs));
  } catch (err) {
    if (err?.code !== 'ENOENT') return guardar(null);
  }
  const cola = [];
  let actual = rutaAbs;
  while (true) {
    try {
      fs.lstatSync(actual);
    } catch (err) {
      if (err?.code !== 'ENOENT') return guardar(null);
      const padre = path.dirname(actual);
      if (padre === actual) return guardar(null);
      cola.unshift(path.basename(actual));
      actual = padre;
      continue;
    }
    try {
      const baseReal = fs.realpathSync.native(actual);
      return guardar(path.join(baseReal, ...cola));
    } catch {
      return guardar(null);
    }
  }
}

function cumpleListaBloque({ accion, detalle, allow, repo, cache }) {
  if (!Array.isArray(allow) || allow.length === 0) return false;
  if (accion === 'run_command') {
    for (const regla of allow) {
      if (typeof regla !== 'string') continue;
      if (!regla.startsWith('command(') || !regla.endsWith(')')) continue;
      const cuerpo = regla.slice('command('.length, -1);
      if (cuerpo.startsWith('regex:')) {
        const expr = cuerpo.slice('regex:'.length);
        if (expr.length === 0) continue;
        try {
          // Sola tiene que ser valida: `a)|(b` envuelta compilaria y cubriria solo un extremo.
          new RegExp(expr);
          if (new RegExp(`^(?:${expr})$`).test(detalle)) return true;
        } catch {
          // Expresion invalida: no cubre nada
        }
      } else if (cuerpo.length > 0 && detalle === cuerpo) {
        return true;
      }
    }
    return false;
  }

  if (accion === 'read_file') {
    if (tieneSegmentoPadre(detalle) || esUnidadRelativaWindows(detalle)) return false;
    const tieneRepo = typeof repo === 'string' && repo.length > 0;
    const objetivoAbs = path.isAbsolute(detalle)
      ? path.resolve(detalle)
      : tieneRepo
        ? path.resolve(repo, detalle)
        : null;
    if (!objetivoAbs) return false;
    const objetivoReal = resolverRutaReal(objetivoAbs, cache);
    if (!objetivoReal) return false;

    for (const regla of allow) {
      if (typeof regla !== 'string') continue;
      if (!regla.startsWith('read_file(') || !regla.endsWith(')')) continue;
      const rutaRegla = regla.slice('read_file('.length, -1);
      if (rutaRegla.trim().length === 0) continue;
      if (tieneSegmentoPadre(rutaRegla) || esUnidadRelativaWindows(rutaRegla)) continue;
      const baseAbs = path.isAbsolute(rutaRegla)
        ? path.resolve(rutaRegla)
        : tieneRepo
          ? path.resolve(repo, rutaRegla)
          : null;
      if (!baseAbs) continue;
      const baseReal = resolverRutaReal(baseAbs, cache);
      if (baseReal && rutaDentroDe(objetivoReal, baseReal)) return true;
    }
    return false;
  }

  return false;
}

// Tokeniza un comando en una sola pasada O(n). Rechaza caracteres fuera del
// conjunto ASCII permitido, espacios multiples fuera de comillas, saltos de
// linea y comillas sin cerrar, vacias o que no encierran el argumento entero.
function tokenizarComando(comando) {
  const n = comando.length;
  if (n === 0 || comando[0] === ' ' || comando[n - 1] === ' ') return null;
  const tokens = [];
  let actual = '';
  let enComillas = false;
  let tuvoComillas = false;

  for (let i = 0; i < n; i += 1) {
    const ch = comando[i];
    if (ch === '"') {
      // PowerShell parte `"a".env` en dos argumentos.
      if (!enComillas && actual.length > 0) return null;
      if (enComillas && i + 1 < n && comando[i + 1] !== ' ') return null;
      // PowerShell 5.1 pasa `"a b\"` a un programa como comilla literal y lo une al siguiente.
      if (enComillas && actual.endsWith('\\')) return null;
      enComillas = !enComillas;
      tuvoComillas = true;
      continue;
    }
    if (ch === ' ') {
      if (enComillas) {
        actual += ' ';
        continue;
      }
      if (actual.length === 0) return null;
      tokens.push({ valor: actual, tuvoComillas });
      actual = '';
      tuvoComillas = false;
      continue;
    }
    if (!CARACTER_ARGUMENTO.test(ch)) return null;
    actual += ch;
  }

  if (enComillas || actual.length === 0) return null;
  tokens.push({ valor: actual, tuvoComillas });
  return tokens;
}

// Sin expresion regular: con miles de puntos seguidos tardaria en proporcion al cuadrado.
function sinPuntosNiEspaciosFinales(texto) {
  let fin = texto.length;
  while (fin > 0 && (texto[fin - 1] === '.' || texto[fin - 1] === ' ')) fin -= 1;
  return texto.slice(0, fin);
}

function segmentoEsSensible(segmento) {
  if (segmento.length === 0) return false;
  const limpio = sinPuntosNiEspaciosFinales(segmento).toLowerCase();
  if (segmento !== '.' && limpio.length === 0) return true;
  if (limpio === '..') return true;
  if (SEGMENTOS_SENSIBLES.has(limpio)) return true;
  if (limpio.startsWith('.env.')) return true;
  return limpio.endsWith('.pem') || limpio.endsWith('.key');
}

function tieneSegmentoSensible(ruta) {
  return ruta.split(/[\\/]/).some(segmentoEsSensible);
}

function esArgumentoSeguro(valor, esGit) {
  if (valor.trim().length === 0 || valor.includes('=')) return false;
  if (valor.startsWith('@') || valor.startsWith('~')) return false;
  // `~`, `^` y `@` solo nombran revisiones de git.
  if (!esGit && /[~^@]/.test(valor)) return false;
  if (valor.startsWith('/') || valor.startsWith('\\')) return false;
  return !tieneSegmentoSensible(valor);
}

// Dentro del repositorio y sin segmentos sensibles, con los enlaces y los
// nombres cortos ya resueltos (`ENV~1` es `.env`).
function esRutaRealPermitida(rutaAbs, repoReal, cache) {
  const real = resolverRutaReal(rutaAbs, cache);
  if (!real || !rutaDentroDe(real, repoReal)) return false;
  return !tieneSegmentoSensible(path.relative(repoReal, real));
}

// Ademas de permitida, existe y en su ruta real es un archivo normal.
function esArchivoPermitido(rutaAbs, repoReal, cache) {
  if (!esRutaRealPermitida(rutaAbs, repoReal, cache)) return false;
  try {
    return fs.statSync(resolverRutaReal(rutaAbs, cache)).isFile();
  } catch {
    return false;
  }
}

// El `Cwd` de agy: sin el, o dentro del repositorio. Lo que no se entiende no vale.
function esCarpetaDentro(carpeta, repo, cache) {
  if (carpeta === undefined || carpeta === null || carpeta === '') return true;
  if (typeof carpeta !== 'string' || typeof repo !== 'string' || repo.length === 0) return false;
  if (tieneSegmentoPadre(carpeta) || esUnidadRelativaWindows(carpeta)) return false;
  const repoReal = resolverRutaReal(path.resolve(repo), cache);
  const real = resolverRutaReal(path.resolve(repo, carpeta), cache);
  return Boolean(repoReal && real && rutaDentroDe(real, repoReal));
}

// `-n5` en una opcion corta, `--max-count=5` en una larga.
function traeNumeroPegado(spec, valor) {
  const larga = valor.startsWith('--');
  const corte = larga ? valor.indexOf('=') : 2;
  if (corte === -1) return false;
  return spec.conNumero.has(valor.slice(0, corte)) && NUMERO.test(valor.slice(larga ? corte + 1 : corte));
}

// Separa las opciones de los argumentos. Devuelve los argumentos, o null si una
// opcion no esta en la tabla o le falta su numero.
function leerArgumentos(spec, tokens) {
  const argumentos = [];
  let despuesDeDobleGuion = false;
  // La opcion anterior espera su numero.
  let esperaNumero = false;

  for (const { valor, tuvoComillas } of tokens) {
    if (esperaNumero) {
      if (!NUMERO.test(valor)) return null;
      esperaNumero = false;
    } else if (!despuesDeDobleGuion && valor === '--') {
      if (tuvoComillas) return null;
      despuesDeDobleGuion = true;
    } else if (!despuesDeDobleGuion && valor.startsWith('-')) {
      if (tuvoComillas) return null;
      if (spec.conNumero.has(valor)) esperaNumero = true;
      else if (
        !spec.bandera.has(valor) &&
        !traeNumeroPegado(spec, valor) &&
        !(spec.guionNumero && NUMERO.test(valor.slice(1)))
      ) {
        return null;
      }
    } else {
      argumentos.push(valor);
    }
  }
  return esperaNumero ? null : argumentos;
}

function cumpleListaFijaLectura({ args, comando, repo, cache }) {
  if (typeof repo !== 'string' || repo.length === 0) return false;
  if (comando.length > LIMITE_COMANDO) return false;

  const tokens = tokenizarComando(comando);
  if (!tokens || tokens.length === 0) return false;

  const primero = tokens[0];
  if (primero.tuvoComillas) return false;
  const programa = primero.valor;

  // PowerShell lee `-x.y` como dos argumentos (`-x` y `.y`).
  if (tokens.some(({ valor }) => /^-(?!-)/.test(valor) && valor.includes('.'))) return false;

  const esGit = programa === 'git';
  let spec;
  let indiceInicio;
  if (esGit) {
    const subcomando = tokens[1];
    if (!subcomando || subcomando.tuvoComillas || !Object.hasOwn(TABLA_GIT, subcomando.valor)) return false;
    spec = TABLA_GIT[subcomando.valor];
    indiceInicio = 2;
  } else {
    if (!Object.hasOwn(TABLA_PROGRAMAS, programa)) return false;
    spec = TABLA_PROGRAMAS[programa];
    indiceInicio = 1;
  }

  const argumentos = leerArgumentos(spec, tokens.slice(indiceInicio));
  if (!argumentos) return false;
  if (spec.argumentos === 'ninguno' && argumentos.length > 0) return false;
  if (spec.argumentos === 'archivos' && argumentos.length === 0) return false;

  // Primero todas las comprobaciones en memoria: una entrada larga con un
  // final invalido falla sin tocar el sistema de archivos.
  if (!argumentos.every((valor) => esArgumentoSeguro(valor, esGit))) return false;

  const repoReal = resolverRutaReal(path.resolve(repo), cache);
  if (!repoReal) return false;

  // Las rutas relativas se resuelven desde donde agy va a correr el comando.
  let base = path.resolve(repo);
  if (typeof args.Cwd === 'string' && args.Cwd.length > 0) {
    base = path.resolve(repo, args.Cwd);
    if (!esRutaRealPermitida(base, repoReal, cache)) return false;
  }

  const permitido = spec.argumentos === 'archivos' ? esArchivoPermitido : esRutaRealPermitida;
  return argumentos.every((valor) => permitido(path.resolve(base, valor), repoReal, cache));
}

/**
 * Clasifica una peticion `toolCall` de `agy acp`:
 * 0) `negar` un `run_command` que pide correr fuera del sandbox o de `repo`;
 * 1) `permitir` si una regla de `allow` cubre la accion entera;
 * 2) `supervisor` si es `run_command` de lectura con la forma fija dentro de `repo`;
 * 3) `negar` en cualquier otro caso.
 */
export function clasificarPeticion({ toolCall, allow, repo } = {}) {
  if (!esObjetoPlano(toolCall) || typeof toolCall.name !== 'string' || toolCall.name.length === 0) {
    return {
      decision: 'negar',
      motivo: 'peticion sin nombre de herramienta',
      accion: 'desconocida',
      detalle: '',
    };
  }
  const accion = toolCall.name;
  if (!esObjetoPlano(toolCall.args)) {
    return {
      decision: 'negar',
      motivo: `${accion} sin argumentos`,
      accion,
      detalle: '',
    };
  }
  const args = toolCall.args;
  let detalle;
  if (accion === 'run_command') {
    if (typeof args.CommandLine !== 'string' || args.CommandLine.trim().length === 0) {
      return { decision: 'negar', motivo: 'run_command sin CommandLine', accion, detalle: '' };
    }
    detalle = args.CommandLine;
  } else if (accion === 'read_file') {
    if (typeof args.Path !== 'string' || args.Path.trim().length === 0) {
      return { decision: 'negar', motivo: 'read_file sin Path', accion, detalle: '' };
    }
    detalle = args.Path;
  } else {
    const crudo = args.CommandLine ?? args.Path ?? args.query;
    detalle = crudo !== undefined && crudo !== null ? String(crudo) : JSON.stringify(args);
    return { decision: 'negar', motivo: `herramienta no permitida: ${accion}`, accion, detalle };
  }

  const cache = new Map();
  // Antes de la lista del bloque: ninguna regla saca un comando del sandbox ni del repositorio.
  if (accion === 'run_command') {
    // Solo vale sin el o en `false`: lo que no se entiende se niega.
    if ((args.BypassSandbox ?? false) !== false) {
      return { decision: 'negar', motivo: 'pide correr fuera del sandbox', accion, detalle };
    }
    if (!esCarpetaDentro(args.Cwd, repo, cache)) {
      return { decision: 'negar', motivo: 'carpeta fuera del repositorio', accion, detalle };
    }
  }
  if (cumpleListaBloque({ accion, detalle, allow, repo, cache })) {
    return { decision: 'permitir', motivo: 'cubierto por la lista del bloque', accion, detalle };
  }
  if (accion === 'run_command' && cumpleListaFijaLectura({ args, comando: detalle, repo, cache })) {
    return {
      decision: 'supervisor',
      motivo: 'comando de lectura valido para consultar al supervisor',
      accion,
      detalle,
    };
  }
  return {
    decision: 'negar',
    motivo: accion === 'read_file' ? 'ruta fuera de la lista del bloque' : 'comando fuera de la lista fija',
    accion,
    detalle,
  };
}
