// Clasificador de peticiones de permiso en vivo para `agy acp`.
// Decide si una llamada se permite por lista del bloque, se consulta al
// supervisor (solo comandos de lectura de forma fija dentro del repo) o se niega.

import fs from 'node:fs';
import path from 'node:path';

import { esObjetoPlano, normalizarRuta } from './comun.mjs';

const CARACTER_ARGUMENTO = /^[A-Za-z0-9._/\\:=,+\-^~@]$/;

const SEGMENTOS_SENSIBLES = new Set(['.git', '.ssh', '.aws', '.credentials', 'secrets', '.env']);

// Cada argumento se resuelve en disco: sin tope, un comando enorme tarda segundos.
const LIMITE_COMANDO = 4096;

const TABLA_OPCIONES_GIT = {
  status: {
    bandera: new Set([
      '--short',
      '-s',
      '--branch',
      '-b',
      '--porcelain',
      '--untracked-files',
      '-u',
      '--ignored',
      '--long',
      '-v',
      '--verbose',
      '--show-stash',
      '--ahead-behind',
      '--no-ahead-behind',
      '--renames',
      '--no-renames',
      '-z',
      '--null',
    ]),
    conValor: new Set(['--porcelain', '--untracked-files', '-u', '--ignore-submodules']),
    cortoNumerico: null,
  },
  diff: {
    bandera: new Set([
      '--staged',
      '--cached',
      '--stat',
      '--numstat',
      '--shortstat',
      '--summary',
      '--name-only',
      '--name-status',
      '--check',
      '--patch',
      '-p',
      '--no-patch',
      '-s',
      '--raw',
      '--abbrev',
      '--full-index',
      '--binary',
      '--color',
      '--no-color',
      '--word-diff',
      '--color-words',
      '--compact-summary',
      '--dirstat',
      '--cumulative',
      '--find-renames',
      '-M',
      '--find-copies',
      '-C',
      '--no-renames',
      '--ignore-all-space',
      '-w',
      '--ignore-space-change',
      '-b',
      '--ignore-space-at-eol',
      '--ignore-blank-lines',
      '--function-context',
      '-W',
      '--no-prefix',
      '--relative',
      '--exit-code',
      '--quiet',
      '--no-ext-diff',
      '--no-textconv',
      '-R',
      '--patience',
      '--minimal',
      '--histogram',
    ]),
    conValor: new Set([
      '-U',
      '--unified',
      '--diff-filter',
      '--find-renames',
      '-M',
      '--find-copies',
      '-C',
      '--abbrev',
      '--relative',
      '--word-diff',
      '--submodule',
      '--color',
      '--inter-hunk-context',
      '--dirstat',
      '--diff-algorithm',
    ]),
    cortoNumerico: /^-U\d+$/,
  },
  log: {
    bandera: new Set([
      '--oneline',
      '--stat',
      '--numstat',
      '--shortstat',
      '--summary',
      '--name-only',
      '--name-status',
      '--graph',
      '--decorate',
      '--no-decorate',
      '--all',
      '--branches',
      '--tags',
      '--remotes',
      '--first-parent',
      '--merges',
      '--no-merges',
      '--reverse',
      '--patch',
      '-p',
      '--no-patch',
      '-s',
      '--raw',
      '--abbrev-commit',
      '--no-abbrev-commit',
      '--full-history',
      '--simplify-by-decoration',
      '--follow',
      '--color',
      '--no-color',
      '--date-order',
      '--author-date-order',
      '--topo-order',
      '--relative-date',
      '--no-ext-diff',
      '--no-textconv',
      '--parents',
      '--children',
      '--left-right',
      '--cherry-pick',
      '--cherry-mark',
      '--boundary',
      '-R',
      '--all-match',
      '--invert-grep',
      '-i',
      '--regexp-ignore-case',
      '-E',
      '--extended-regexp',
      '-F',
      '--fixed-strings',
      '--pickaxe-all',
      '--pickaxe-regex',
    ]),
    conValor: new Set([
      '-n',
      '--max-count',
      '--skip',
      '--since',
      '--after',
      '--until',
      '--before',
      '--author',
      '--committer',
      '--grep',
      '-S',
      '-G',
      '--format',
      '--pretty',
      '--date',
      '--decorate',
      '--abbrev',
      '-U',
      '--unified',
      '--diff-filter',
      '-L',
    ]),
    cortoNumerico: /^-(?:n|U)\d+$/,
  },
  show: {
    bandera: new Set([
      '--stat',
      '--numstat',
      '--shortstat',
      '--summary',
      '--name-only',
      '--name-status',
      '--oneline',
      '--patch',
      '-p',
      '--no-patch',
      '-s',
      '--raw',
      '--abbrev-commit',
      '--color',
      '--no-color',
      '--no-ext-diff',
      '--no-textconv',
      '--quiet',
      '-q',
      '--first-parent',
    ]),
    conValor: new Set(['--format', '--pretty', '--date', '--abbrev', '-U', '--unified', '--diff-filter']),
    cortoNumerico: /^-U\d+$/,
  },
  'ls-files': {
    bandera: new Set([
      '--cached',
      '-c',
      '--deleted',
      '-d',
      '--modified',
      '-m',
      '--others',
      '-o',
      '--ignored',
      '-i',
      '--stage',
      '-s',
      '--unmerged',
      '-u',
      '--killed',
      '-k',
      '--directory',
      '--no-empty-directory',
      '--full-name',
      '--exclude-standard',
      '--error-unmatch',
      '-z',
      '--eol',
      '--deduplicate',
      '--sparse',
    ]),
    conValor: new Set(['--exclude', '-x', '--exclude-from', '-X', '--exclude-per-directory', '--abbrev', '--format']),
    cortoNumerico: null,
  },
  'ls-tree': {
    bandera: new Set(['-d', '-r', '-t', '-l', '--long', '--name-only', '--name-status', '--full-name', '--full-tree', '-z', '--object-only']),
    conValor: new Set(['--abbrev', '--format']),
    cortoNumerico: null,
  },
  'cat-file': {
    bandera: new Set(['-t', '-s', '-e', '-p']),
    conValor: new Set(),
    cortoNumerico: null,
  },
  'rev-parse': {
    bandera: new Set([
      '--verify',
      '-q',
      '--quiet',
      '--short',
      '--abbrev-ref',
      '--symbolic',
      '--symbolic-full-name',
      '--show-toplevel',
      '--show-cdup',
      '--show-prefix',
      '--is-inside-work-tree',
      '--is-inside-git-dir',
      '--is-bare-repository',
      '--show-superproject-working-tree',
      '--all',
      '--branches',
      '--tags',
      '--remotes',
    ]),
    conValor: new Set(['--short', '--abbrev-ref', '--branches', '--tags', '--remotes']),
    cortoNumerico: null,
  },
  'rev-list': {
    bandera: new Set([
      '--count',
      '--oneline',
      '--header',
      '--parents',
      '--children',
      '--first-parent',
      '--merges',
      '--no-merges',
      '--reverse',
      '--left-right',
      '--cherry-pick',
      '--cherry-mark',
      '--boundary',
      '--all',
      '--branches',
      '--tags',
      '--remotes',
      '--topo-order',
      '--date-order',
      '--author-date-order',
      '--abbrev-commit',
      '--objects',
      '--quiet',
      '-q',
    ]),
    conValor: new Set(['-n', '--max-count', '--skip', '--since', '--after', '--until', '--before', '--author', '--committer', '--grep', '--abbrev']),
    cortoNumerico: /^-n\d+$/,
  },
  'merge-base': {
    bandera: new Set(['--is-ancestor', '--fork-point', '--independent', '--octopus', '--all']),
    conValor: new Set(),
    cortoNumerico: null,
  },
  describe: {
    bandera: new Set(['--all', '--tags', '--always', '--long', '--first-parent', '--dirty', '--broken', '--exact-match', '--contains']),
    conValor: new Set(['--abbrev', '--match', '--exclude', '--dirty', '--broken', '--candidates']),
    cortoNumerico: null,
  },
  blame: {
    bandera: new Set([
      '-l',
      '-t',
      '-f',
      '--show-name',
      '-n',
      '--show-number',
      '-s',
      '-e',
      '--show-email',
      '-w',
      '-M',
      '-C',
      '-p',
      '--porcelain',
      '--line-porcelain',
      '--incremental',
      '--root',
      '--first-parent',
      '--color-lines',
      '--color-by-age',
    ]),
    conValor: new Set(['-L', '-S', '--since', '--abbrev', '-M', '-C']),
    cortoNumerico: null,
  },
  grep: {
    bandera: new Set([
      '-n',
      '--line-number',
      '-i',
      '--ignore-case',
      '-w',
      '--word-regexp',
      '-v',
      '--invert-match',
      '-h',
      '-H',
      '--full-name',
      '-E',
      '--extended-regexp',
      '-G',
      '--basic-regexp',
      '-F',
      '--fixed-strings',
      '-P',
      '--perl-regexp',
      '-l',
      '--files-with-matches',
      '--name-only',
      '-L',
      '--files-without-match',
      '-c',
      '--count',
      '--heading',
      '--break',
      '--show-function',
      '-p',
      '--function-context',
      '-W',
      '--all-match',
      '--quiet',
      '-q',
      '-z',
      '--null',
      '--cached',
      '--color',
      '--no-color',
      '--column',
      '-o',
      '--only-matching',
    ]),
    conValor: new Set(['-e', '-A', '-B', '-C', '--context', '--after-context', '--before-context', '-m', '--max-count', '--max-depth', '--color', '--threads']),
    cortoNumerico: null,
  },
};

const TABLA_OPCIONES_PROGRAMA = {
  rg: {
    bandera: new Set([
      '-n',
      '--line-number',
      '-N',
      '--no-line-number',
      '-i',
      '--ignore-case',
      '-s',
      '--case-sensitive',
      '-S',
      '--smart-case',
      '-w',
      '--word-regexp',
      '-x',
      '--line-regexp',
      '-v',
      '--invert-match',
      '-F',
      '--fixed-strings',
      '-l',
      '--files-with-matches',
      '--files-without-match',
      '-c',
      '--count',
      '--count-matches',
      '-H',
      '--with-filename',
      '-I',
      '--no-filename',
      '--heading',
      '--no-heading',
      '--column',
      '--no-column',
      '-o',
      '--only-matching',
      '--files',
      '--stats',
      '--json',
      '--multiline',
      '-U',
      '--pcre2',
      '-P',
      '--no-messages',
      '-q',
      '--quiet',
      '--vimgrep',
      '--passthrough',
      '-0',
      '--null',
    ]),
    conValor: new Set([
      '-e',
      '--regexp',
      '-g',
      '--glob',
      '--iglob',
      '-t',
      '--type',
      '-T',
      '--type-not',
      '-m',
      '--max-count',
      '-d',
      '--max-depth',
      '-A',
      '--after-context',
      '-B',
      '--before-context',
      '-C',
      '--context',
      '-M',
      '--max-columns',
      '--sort',
      '--sortr',
      '--color',
      '--encoding',
      '-E',
      '--threads',
      '-j',
    ]),
    cortoNumerico: null,
  },
  ls: {
    bandera: new Set([
      '-l',
      '-a',
      '-A',
      '-h',
      '-R',
      '-t',
      '-S',
      '-r',
      '-1',
      '-d',
      '-F',
      '-i',
      '-n',
      '-G',
      '-g',
      '-o',
      '-p',
      '-Q',
      '-m',
      '-la',
      '-al',
      '-lh',
      '-lah',
      '-lA',
      '--all',
      '--almost-all',
      '--human-readable',
      '--recursive',
      '--reverse',
      '--directory',
      '--classify',
      '--color',
      '--full-time',
      '--group-directories-first',
      '--one-file-system',
    ]),
    conValor: new Set(['--color', '--sort', '--time-style', '--hide', '--ignore', '-I']),
    cortoNumerico: null,
  },
  cat: {
    // En PowerShell `cat` es Get-Content y `-s` es `-Stream` (flujos alternos).
    bandera: new Set([
      '-n',
      '-b',
      '-E',
      '-T',
      '-A',
      '-e',
      '-t',
      '-v',
      '-u',
      '--number',
      '--number-nonblank',
      '--squeeze-blank',
      '--show-ends',
      '--show-tabs',
      '--show-all',
      '--show-nonprinting',
    ]),
    conValor: new Set(),
    cortoNumerico: null,
  },
  head: {
    bandera: new Set(['-q', '-v', '--quiet', '--silent', '--verbose', '-z', '--zero-terminated']),
    conValor: new Set(['-n', '-c', '--lines', '--bytes']),
    cortoNumerico: /^-\d+$/,
  },
  tail: {
    bandera: new Set(['-q', '-v', '--quiet', '--silent', '--verbose', '-z', '--zero-terminated']),
    conValor: new Set(['-n', '-c', '--lines', '--bytes']),
    cortoNumerico: /^-\d+$/,
  },
  wc: {
    bandera: new Set(['-l', '-w', '-c', '-m', '-L', '--lines', '--words', '--bytes', '--chars', '--max-line-length']),
    conValor: new Set(),
    cortoNumerico: null,
  },
  nl: {
    bandera: new Set(['-p', '--no-renumber']),
    conValor: new Set([
      '-b',
      '-n',
      '-s',
      '-w',
      '-i',
      '-v',
      '-l',
      '--body-numbering',
      '--number-format',
      '--number-separator',
      '--number-width',
      '--line-increment',
      '--starting-line-number',
      '--join-blank-lines',
    ]),
    cortoNumerico: null,
  },
  stat: {
    bandera: new Set(['-L', '-f', '-t', '--dereference', '--file-system', '--terse']),
    conValor: new Set(['-c', '--format', '--printf']),
    cortoNumerico: null,
  },
  file: {
    bandera: new Set([
      '-b',
      '-i',
      '-L',
      '-N',
      '--brief',
      '--mime',
      '--mime-type',
      '--mime-encoding',
      '--dereference',
      '--no-pad',
      '-s',
      '--special-files',
    ]),
    conValor: new Set(),
    cortoNumerico: null,
  },
  pwd: {
    bandera: new Set(['-L', '-P', '--logical', '--physical']),
    conValor: new Set(),
    cortoNumerico: null,
  },
  sha256sum: {
    bandera: new Set(['-b', '-t', '-w', '-z', '--binary', '--text', '--warn', '--quiet', '--status', '--strict', '--zero', '--tag']),
    conValor: new Set(),
    cortoNumerico: null,
  },
  'Get-Content': {
    bandera: new Set(['-Raw']),
    conValor: new Set([
      '-Path',
      '-LiteralPath',
      '-TotalCount',
      '-First',
      '-Head',
      '-Tail',
      '-Last',
      '-ReadCount',
      '-Encoding',
      '-Filter',
      '-Include',
      '-Exclude',
      '-Delimiter',
    ]),
    cortoNumerico: null,
  },
  'Get-ChildItem': {
    bandera: new Set(['-Name', '-Recurse', '-Directory', '-File', '-Hidden', '-ReadOnly', '-System']),
    conValor: new Set(['-Path', '-LiteralPath', '-Filter', '-Include', '-Exclude', '-Depth', '-Attributes']),
    cortoNumerico: null,
  },
  'Select-String': {
    bandera: new Set(['-SimpleMatch', '-CaseSensitive', '-Quiet', '-List', '-AllMatches', '-NotMatch', '-Raw', '-NoEmphasis']),
    conValor: new Set(['-Pattern', '-Path', '-LiteralPath', '-Include', '-Exclude', '-Encoding', '-Context']),
    cortoNumerico: null,
  },
  'Test-Path': {
    bandera: new Set(['-IsValid']),
    conValor: new Set(['-Path', '-LiteralPath', '-PathType', '-Filter', '-Include', '-Exclude']),
    cortoNumerico: null,
  },
  'Get-Item': {
    bandera: new Set(),
    conValor: new Set(['-Path', '-LiteralPath', '-Filter', '-Include', '-Exclude']),
    cortoNumerico: null,
  },
  'Get-FileHash': {
    bandera: new Set(),
    conValor: new Set(['-Path', '-LiteralPath', '-Algorithm']),
    cortoNumerico: null,
  },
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
// existe todavia, resuelve el ancestro mas cercano que existe (sin cruzar un
// enlace roto) y vuelve a pegar el resto.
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
    const padre = path.dirname(actual);
    if (padre === actual) return guardar(null);
    cola.unshift(path.basename(actual));
    actual = padre;
    try {
      fs.lstatSync(actual);
    } catch (err) {
      if (err?.code === 'ENOENT') continue;
      return guardar(null);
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
  const candidatos = [segmento];
  if (segmento.includes(':')) {
    for (const parte of segmento.split(':')) {
      if (parte.length > 0) candidatos.push(parte);
    }
  }
  for (const candidato of candidatos) {
    const limpio = sinPuntosNiEspaciosFinales(candidato).toLowerCase();
    if (candidato !== '.' && limpio.length === 0) return true;
    if (limpio === '..') return true;
    if (SEGMENTOS_SENSIBLES.has(limpio)) return true;
    if (limpio.startsWith('.env.')) return true;
    if (limpio.endsWith('.pem') || limpio.endsWith('.key')) return true;
  }
  return false;
}

function tieneSegmentoSensible(ruta) {
  return ruta.split(/[\\/]/).some(segmentoEsSensible);
}

function esValorSintacticamenteSeguro(valor) {
  if (valor.trim().length === 0) return false;
  if (valor.startsWith('@') || valor.startsWith('~')) return false;
  if (valor.startsWith('/') || valor.startsWith('\\') || /^[A-Za-z]:/.test(valor)) return false;
  if (path.isAbsolute(valor)) return false;
  // La parte de atras de `<revision>:<ruta>` tampoco puede ser absoluta.
  if (/:(?:[\\/@~]|[A-Za-z]:)/.test(valor)) return false;
  return !tieneSegmentoSensible(valor);
}

// Dentro del repositorio y sin segmentos sensibles, con los enlaces y los
// nombres cortos ya resueltos (`ENV~1` es `.env`).
function esRutaRealPermitida(rutaAbs, repoReal, cache) {
  const real = resolverRutaReal(rutaAbs, cache);
  if (!real || !rutaDentroDe(real, repoReal)) return false;
  return !tieneSegmentoSensible(path.relative(repoReal, real));
}

function esArgumentoDentro(valor, base, repoReal, cache) {
  // Solo git llega con dos puntos: de `<revision>:<ruta>` la ruta es lo de atras.
  const ruta = valor.slice(valor.indexOf(':') + 1);
  return ruta.length === 0 || esRutaRealPermitida(path.resolve(base, ruta), repoReal, cache);
}

function cumpleListaFijaLectura({ args, comando, repo, cache }) {
  if (args.BypassSandbox === true) return false;
  if (typeof repo !== 'string' || repo.length === 0) return false;
  if (comando.length > LIMITE_COMANDO) return false;

  const tokens = tokenizarComando(comando);
  if (!tokens || tokens.length === 0) return false;

  const primero = tokens[0];
  if (primero.tuvoComillas) return false;
  const programa = primero.valor;

  // PowerShell lee `-x.y` como dos argumentos (`-x` y `.y`) y `-x:y` como un parametro.
  if (tokens.some(({ valor }) => /^-(?!-)/.test(valor) && /[.:]/.test(valor))) return false;
  // Fuera de git los dos puntos nombran unidades de PowerShell o flujos alternos.
  if (programa !== 'git' && tokens.some(({ valor }) => valor.includes(':'))) return false;

  let spec;
  let indiceInicio;
  if (programa === 'git') {
    const subcomando = tokens[1];
    if (!subcomando || subcomando.tuvoComillas || !Object.hasOwn(TABLA_OPCIONES_GIT, subcomando.valor)) return false;
    spec = TABLA_OPCIONES_GIT[subcomando.valor];
    indiceInicio = 2;
  } else {
    if (!Object.hasOwn(TABLA_OPCIONES_PROGRAMA, programa)) return false;
    spec = TABLA_OPCIONES_PROGRAMA[programa];
    indiceInicio = 1;
  }

  const valoresParaValidar = [];
  let despuesDeDobleGuion = false;
  // Opcion que espera su valor en el argumento siguiente.
  let opcionPendiente = null;

  for (let i = indiceInicio; i < tokens.length; i += 1) {
    const { valor, tuvoComillas } = tokens[i];
    // PowerShell separa por la coma; solo vale en el rango de `-L` de git blame y git log.
    const esRango = programa === 'git' && opcionPendiente === '-L' && /^\d+,\d+$/.test(valor);
    if (valor.includes(',') && !esRango) return false;
    if (opcionPendiente !== null) {
      if (valor.startsWith('-')) return false;
      valoresParaValidar.push(valor);
      opcionPendiente = null;
      continue;
    }
    if (!despuesDeDobleGuion && valor === '--') {
      if (tuvoComillas) return false;
      despuesDeDobleGuion = true;
      continue;
    }
    if (!despuesDeDobleGuion && valor.startsWith('-')) {
      if (tuvoComillas) return false;
      const eqIdx = valor.indexOf('=');
      if (eqIdx !== -1) {
        const nombre = valor.slice(0, eqIdx);
        const valOpt = valor.slice(eqIdx + 1);
        if (valOpt.length === 0 || !spec.conValor.has(nombre)) return false;
        valoresParaValidar.push(valOpt);
      } else if (spec.cortoNumerico && spec.cortoNumerico.test(valor)) {
        // Opcion corta con entero pegado (-n10, -U3)
      } else if (spec.bandera.has(valor)) {
        // Bandera simple
      } else if (spec.conValor.has(valor)) {
        opcionPendiente = valor;
      } else {
        return false;
      }
      continue;
    }
    valoresParaValidar.push(valor);
  }
  if (opcionPendiente !== null) return false;

  // Primero todas las comprobaciones en memoria: una entrada larga con un
  // final invalido falla sin tocar el sistema de archivos.
  for (const valor of valoresParaValidar) {
    if (!esValorSintacticamenteSeguro(valor)) return false;
  }

  const repoReal = resolverRutaReal(path.resolve(repo), cache);
  if (!repoReal) return false;

  // Las rutas relativas se resuelven desde donde agy va a correr el comando.
  let base = path.resolve(repo);
  if (typeof args.Cwd === 'string' && args.Cwd.length > 0) {
    if (tieneSegmentoPadre(args.Cwd) || esUnidadRelativaWindows(args.Cwd)) return false;
    base = path.resolve(repo, args.Cwd);
    if (!esRutaRealPermitida(base, repoReal, cache)) return false;
  }

  return valoresParaValidar.every((valor) => esArgumentoDentro(valor, base, repoReal, cache));
}

/**
 * Clasifica una peticion `toolCall` de `agy acp`:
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
