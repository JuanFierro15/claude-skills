// Porcelain de git, globs, instantaneas del repositorio y HEAD.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { MARCADOR_BORRADO, normalizarRuta } from './comun.mjs';

/**
 * Extrae las rutas afectadas de la salida de `git status --porcelain=v1 -z -uall`.
 * Incluye rutas nuevas y viejas en renombres (R) y copias (C).
 */
export function parsearPorcelain(salida) {
  const texto = Buffer.isBuffer(salida) ? salida.toString('utf8') : String(salida ?? '');
  const tokens = texto.split('\0');
  const rutas = [];
  const vistas = new Set();

  const agregar = (rutaCruda) => {
    if (!rutaCruda) return;
    const norm = normalizarRuta(rutaCruda);
    if (!vistas.has(norm)) {
      vistas.add(norm);
      rutas.push(norm);
    }
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const entrada = tokens[i];
    if (!entrada || entrada.length < 4) continue;
    const x = entrada[0];
    const y = entrada[1];
    agregar(entrada.slice(3));
    if (x === 'R' || x === 'C' || y === 'R' || y === 'C') {
      i += 1;
      if (i < tokens.length && tokens[i]) {
        agregar(tokens[i]);
      }
    }
  }
  return rutas;
}

function compilarSegmentoGlob(seg) {
  let regexStr = '^';
  for (let i = 0; i < seg.length; i += 1) {
    const ch = seg[i];
    if (ch === '*') {
      while (i + 1 < seg.length && seg[i + 1] === '*') i += 1;
      regexStr += '.*';
    } else if (ch === '?') {
      regexStr += '.';
    } else {
      regexStr += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  regexStr += '$';
  return new RegExp(regexStr);
}

/**
 * Evalua si una ruta relativa coincide con un patron glob (sensible a mayusculas).
 * Soporta `**` (0 o mas segmentos), `*` (texto sin `/`) y `?` (1 caracter sin `/`).
 */
export function coincideGlob(patron, ruta) {
  if (typeof patron !== 'string' || typeof ruta !== 'string') return false;
  const patNorm = normalizarRuta(patron);
  const rutaNorm = normalizarRuta(ruta);
  if (!patNorm || !rutaNorm) return false;

  const patSegs = [];
  for (const s of patNorm.split('/')) {
    if (s === '**' && patSegs[patSegs.length - 1] === '**') continue;
    patSegs.push(s);
  }
  const rutaSegs = rutaNorm.split('/');
  const m = patSegs.length;
  const n = rutaSegs.length;
  const segmentRegex = patSegs.map((s) => (s === '**' ? null : compilarSegmentoGlob(s)));
  const memo = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(null));

  function match(i, j) {
    if (memo[i][j] !== null) return memo[i][j];
    let res = false;
    if (i === m && j === n) {
      res = true;
    } else if (i < m) {
      if (patSegs[i] === '**') {
        const esFinalConPrefijo = i === m - 1 && i > 0;
        if (esFinalConPrefijo) {
          res = j < n;
        } else {
          res = match(i + 1, j) || (j < n && match(i, j + 1));
        }
      } else if (j < n && segmentRegex[i].test(rutaSegs[j])) {
        res = match(i + 1, j + 1);
      }
    }
    memo[i][j] = res;
    return res;
  }

  return match(0, 0);
}

/**
 * Devuelve true si la ruta coincide con al menos un glob de la lista.
 */
export function coincideAlgunGlob(ruta, globs) {
  return Array.isArray(globs) && globs.some((g) => coincideGlob(g, ruta));
}

/**
 * Devuelve true si `ruta` es igual a `carpeta` o esta dentro de ella (`<carpeta>/...`).
 */
export function estaEnCarpeta(ruta, carpeta) {
  if (!carpeta || typeof ruta !== 'string') return false;
  const rutaNorm = normalizarRuta(ruta);
  const carpetaNorm = normalizarRuta(carpeta).replace(/\/+$/, '');
  if (!carpetaNorm) return false;
  return rutaNorm === carpetaNorm || rutaNorm.startsWith(`${carpetaNorm}/`);
}

/**
 * Calcula las rutas cuyo estado o sha1 difiere entre dos instantaneas del arbol.
 */
export function diferenciaInstantaneas(antes, despues) {
  const todas = new Set([...antes.keys(), ...despues.keys()]);
  const cambiadas = [];
  for (const ruta of todas) {
    if (antes.get(ruta) !== despues.get(ruta)) {
      cambiadas.push(ruta);
    }
  }
  cambiadas.sort();
  return cambiadas;
}

export function ejecutarGit(repo, args) {
  return spawnSync('git', ['-C', repo, ...args], {
    encoding: 'buffer',
    windowsHide: true,
    maxBuffer: 50 * 1024 * 1024,
    // Git lee GIT_DIFF_OPTS despues de las banderas y pisa -U0; vacia la ignora.
    env: { ...process.env, GIT_DIFF_OPTS: '' },
  });
}

export function calcularRutaExcluidaBloque(repo, bloqueDir) {
  const repoReal = fs.realpathSync.native(repo);
  const bloqueReal = fs.realpathSync.native(bloqueDir);
  const rel = path.relative(repoReal, bloqueReal);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return null;
  }
  return normalizarRuta(rel).replace(/\/+$/, '');
}

function estaEnCarpetaSistema(ruta, carpeta) {
  if (!carpeta) return false;
  if (process.platform === 'win32') {
    return estaEnCarpeta(ruta.toLowerCase(), carpeta.toLowerCase());
  }
  return estaEnCarpeta(ruta, carpeta);
}

export function leerHead(repo) {
  const shaRes = ejecutarGit(repo, ['rev-parse', 'HEAD']);
  const refRes = ejecutarGit(repo, ['rev-parse', '--abbrev-ref', 'HEAD']);
  if (shaRes.status !== 0 || refRes.status !== 0) {
    throw new Error('No se pudo leer HEAD del repositorio git');
  }
  return {
    sha: shaRes.stdout.toString('utf8').trim(),
    ref: refRes.stdout.toString('utf8').trim(),
  };
}

function hashArchivoEnDisco(rutaAbs) {
  try {
    const st = fs.lstatSync(rutaAbs);
    if (st.isFile()) {
      return createHash('sha1').update(fs.readFileSync(rutaAbs)).digest('hex');
    }
    if (st.isSymbolicLink()) {
      return `symlink:${createHash('sha1').update(fs.readlinkSync(rutaAbs)).digest('hex')}`;
    }
    if (st.isDirectory()) {
      return '<dir>';
    }
    return MARCADOR_BORRADO;
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') {
      return MARCADOR_BORRADO;
    }
    throw err;
  }
}

export function tomarInstantanea(repo, rutaExcluidaBloque, globsIgnorar = []) {
  const res = ejecutarGit(repo, ['status', '--porcelain=v1', '-z', '-uall']);
  if (res.error || res.status !== 0) {
    throw new Error('No se pudo ejecutar git status');
  }
  const rutas = parsearPorcelain(res.stdout);
  const mapa = new Map();
  for (const ruta of rutas) {
    if (estaEnCarpetaSistema(ruta, rutaExcluidaBloque)) continue;
    if (coincideAlgunGlob(ruta, globsIgnorar)) continue;
    mapa.set(ruta, hashArchivoEnDisco(path.join(repo, ruta)));
  }
  return mapa;
}
