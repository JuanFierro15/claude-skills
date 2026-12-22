// Corre las pruebas del repositorio, enteras o una parte.
//
//   npm test                              todo
//   SUITE_PARTE='archivos 1/2' npm test   la mitad de los archivos, sin ciclo.test.mjs
//   SUITE_PARTE='ciclo 2/4' npm test      la parte 2 de 4 de ciclo.test.mjs
//
// ciclo.test.mjs corre en serie y tarda más que todos los demás juntos: por eso
// se reparte por sus grupos (los `describe` de la raíz). La última parte corre
// todo lo que no está en las otras, así que un grupo nuevo, renombrado o que
// este script no reconozca corre ahí. Los archivos los da git, sin lista a mano.
//
// SUITE_TAP=<archivo> guarda además el .tap, con el código de salida de cada
// archivo.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPARTIDO = 'ciclo-verificado/scripts/ciclo.test.mjs';

export function listarArchivos(raiz) {
  const res = spawnSync(
    'git',
    ['-C', raiz, 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.test.mjs'],
    { encoding: 'utf8', windowsHide: true },
  );
  if (res.status !== 0) throw new Error(`git ls-files falló: ${res.error?.message ?? res.stderr}`);
  const archivos = [...new Set(res.stdout.split('\0').filter(Boolean))].sort();
  return archivos.filter((archivo) => fs.existsSync(path.join(raiz, archivo)));
}

const escapar = (texto) => texto.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');

// Solo nombres escritos tal cual en una línea. Con un escape o una expresión, el
// texto no es el nombre que ve node: ese grupo queda sin repartir. Tampoco se
// reparte un nombre que aparece otra vez entre comillas: los filtros de node miran
// también las subpruebas, y la última parte se saltaría una que se llame igual.
export function gruposDe(texto) {
  const grupos = [];
  for (const linea of texto.split(/\r?\n/)) {
    const m = /^describe\((['"`])(.+?)\1,/.exec(linea);
    if (!m || /\\|\$\{/.test(m[2])) continue;
    const apariciones = texto.match(new RegExp(`['"\`]${escapar(m[2])}['"\`]`, 'g'));
    if (apariciones.length === 1) grupos.push(m[2]);
  }
  return grupos;
}

const deParte = (i, total) => (i % total) + 1;
const patronExacto = (nombre) => `^${escapar(nombre)}$`;

export function filtrosDeParte(grupos, parte, total) {
  if (parte < total) {
    return grupos.filter((_, i) => deParte(i, total) === parte).map((g) => `--test-name-pattern=${patronExacto(g)}`);
  }
  return grupos.filter((_, i) => deParte(i, total) !== total).map((g) => `--test-skip-pattern=${patronExacto(g)}`);
}

export function planificar(raiz, pedido) {
  const archivos = listarArchivos(raiz);
  if (!pedido) return { archivos, filtros: [] };
  const m = /^(archivos|ciclo) ([1-9]\d*)\/([1-9]\d*)$/.exec(pedido);
  const [parte, total] = [Number(m?.[2]), Number(m?.[3])];
  if (!m || parte > total) {
    throw new Error(`SUITE_PARTE no se entiende: "${pedido}". Usa "archivos 1/2" o "ciclo 1/4".`);
  }
  if (m[1] === 'archivos') {
    const demas = archivos.filter((a) => a !== REPARTIDO);
    return { archivos: demas.filter((_, i) => deParte(i, total) === parte), filtros: [] };
  }
  if (!archivos.includes(REPARTIDO)) throw new Error(`No está ${REPARTIDO}: actualiza REPARTIDO en .github/suite.mjs.`);
  const grupos = gruposDe(fs.readFileSync(path.join(raiz, REPARTIDO), 'utf8'));
  const filtros = filtrosDeParte(grupos, parte, total);
  if (parte < total && filtros.length === 0) throw new Error(`La parte "${pedido}" no tiene grupos.`);
  return { archivos: [REPARTIDO], filtros };
}

// Node da por buena una corrida en la que un archivo no corrió ninguna prueba: lo
// anota en la raíz del .tap como una prueba con el nombre del archivo.
export function archivosSinPruebas(tap, archivos) {
  const nombres = new Set(archivos);
  const vacios = [];
  for (const linea of tap.split(/\r?\n/)) {
    const m = /^ok \d+ - (.*)$/.exec(linea);
    const nombre = m?.[1].replace(/\\(.)/g, '$1').replace(/\\/g, '/');
    if (nombres.has(nombre)) vacios.push(nombre);
  }
  return vacios;
}

function principal() {
  const raiz = process.cwd();
  const { archivos, filtros } = planificar(raiz, process.env.SUITE_PARTE);
  if (archivos.length === 0) throw new Error('No hay archivos de prueba en esta parte.');

  const temporal = fs.mkdtempSync(path.join(os.tmpdir(), 'suite-'));
  const tap = path.resolve(process.env.SUITE_TAP || path.join(temporal, 'suite.tap'));
  try {
    fs.rmSync(tap, { force: true });
    const res = spawnSync(
      process.execPath,
      [
        '--test',
        '--test-reporter=spec',
        '--test-reporter-destination=stdout',
        '--test-reporter=tap',
        `--test-reporter-destination=${tap}`,
        ...filtros,
        ...archivos,
      ],
      { cwd: raiz, stdio: 'inherit', windowsHide: true },
    );
    if (res.error) throw res.error;
    if (!fs.existsSync(tap)) throw new Error(`node --test no escribió el .tap (código ${res.status}).`);
    const texto = fs.readFileSync(tap, 'utf8');
    const vacios = archivosSinPruebas(texto, archivos);
    if (vacios.length > 0) throw new Error(`No corrió ninguna prueba de: ${vacios.join(', ')}`);
    if (res.status === 0 && !/^# pass [1-9]/m.test(texto)) throw new Error('No pasó ninguna prueba: todas se saltaron o no hay.');
    return res.status ?? 1;
  } finally {
    fs.rmSync(temporal, { recursive: true, force: true });
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  try {
    process.exitCode = principal();
  } catch (error) {
    console.error(`suite: ${error.message}`);
    process.exitCode = 1;
  }
}
