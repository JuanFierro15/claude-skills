// Traslado de los logs que el verificador deja en salidas/ de la raiz del
// repositorio a la carpeta del bloque (issue #68). Se mueve solo lo que cumple
// entera la forma permitida; todo lo demas escala como antes.
import fs from 'node:fs';
import path from 'node:path';

// Cada parte de la ruta debajo de salidas/: letras sin tilde, numeros, punto,
// guion y guion bajo, sin empezar con punto ni guion y sin terminar en punto
// (Windows lo recorta). Deja fuera `..`, `.`, las partes vacias, `\`,
// espacios y todo caracter que no sea ASCII.
const PARTE_VALIDA = /^[A-Za-z0-9_](?:[A-Za-z0-9._-]*[A-Za-z0-9_-])?$/;

export function esRutaDeLogValida(ruta) {
  if (typeof ruta !== 'string' || !ruta.startsWith('salidas/')) return false;
  return ruta
    .slice('salidas/'.length)
    .split('/')
    .every((parte) => PARTE_VALIDA.test(parte));
}

// Entradas de `git status --porcelain=v1 -z` tal como las escribe git, sin
// normalizar: { xy, ruta }. En un renombre o una copia la ruta vieja va como
// otra entrada con el mismo xy.
export function entradasEstadoCrudas(salida) {
  const texto = Buffer.isBuffer(salida) ? salida.toString('utf8') : String(salida ?? '');
  const tokens = texto.split('\0');
  const entradas = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (!token) continue;
    const xy = token.slice(0, 2);
    entradas.push({ xy, ruta: token.slice(3) });
    if (xy.includes('R') || xy.includes('C')) {
      i += 1;
      if (tokens[i]) entradas.push({ xy, ruta: tokens[i] });
    }
  }
  return entradas;
}

function estaDentro(base, ruta) {
  const rel = path.relative(base, ruta);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

// La ruta es un archivo normal y cada carpeta entre salidas/ y el archivo es
// una carpeta de verdad, no un enlace ni un junction.
function esArchivoSinEnlaces(repo, ruta) {
  const partes = ruta.split('/');
  try {
    for (let n = 1; n < partes.length; n += 1) {
      const st = fs.lstatSync(path.join(repo, ...partes.slice(0, n)));
      if (st.isSymbolicLink() || !st.isDirectory()) return false;
    }
    return fs.lstatSync(path.join(repo, ...partes)).isFile();
  } catch {
    return false;
  }
}

/**
 * Decide si los archivos que el verificador cambio fuera de su carpeta son
 * logs nuevos que se pueden mover. Se mueven solo si se cumple todo:
 * - todos estan en salidas/;
 * - `git status -- salidas/` respondio y todas sus entradas son `??` (nada
 *   modificado, borrado, agregado al indice ni sacado de el);
 * - toda entrada de salidas/ cumple la forma de esRutaDeLogValida, tal como
 *   la escribe git;
 * - cada archivo es una de esas entradas, no existia antes del turno y es un
 *   archivo normal sin enlaces en el camino desde salidas/.
 * Que el origen y el destino no salgan de su carpeta lo vuelve a comprobar
 * moverLogsRaiz con la ruta resuelta.
 * Devuelve { mover: true } o { mover: false, razon } con razon null cuando el
 * motivo de siempre basta.
 */
export function elegirLogsMovibles({ repo, fuera, snapAntes, estadoSalidas }) {
  if (fuera.length === 0 || !fuera.every((r) => r.startsWith('salidas/'))) {
    return { mover: false, razon: null };
  }
  if (estadoSalidas.error || estadoSalidas.status !== 0) {
    return {
      mover: false,
      razon: `no se pudo consultar git status (codigo ${estadoSalidas.status ?? 'sin codigo'}), asi que no se movio nada`,
    };
  }
  const entradas = entradasEstadoCrudas(estadoSalidas.stdout);
  if (!entradas.every((e) => e.xy === '??')) {
    return { mover: false, razon: null };
  }
  const invalidas = entradas.filter((e) => !esRutaDeLogValida(e.ruta)).map((e) => JSON.stringify(e.ruta));
  if (invalidas.length > 0) {
    return {
      mover: false,
      razon: `solo se mueven nombres con letras sin tilde, numeros, punto, guion y guion bajo, y no cumplen: ${invalidas.join(', ')}`,
    };
  }
  const crudas = new Set(entradas.map((e) => e.ruta));
  const movibles = fuera.every((r) => crudas.has(r) && !snapAntes.has(r) && esArchivoSinEnlaces(repo, r));
  return movibles ? { mover: true } : { mover: false, razon: null };
}

// Borra, de la mas profunda hacia arriba, las carpetas de los archivos movidos
// que quedaron vacias, hasta `salidas/` incluida. No toca otras carpetas.
export function borrarCarpetasVaciasDe(repo, rutas) {
  const carpetas = new Set();
  for (const ruta of rutas) {
    let dir = path.posix.dirname(ruta);
    while (dir === 'salidas' || dir.startsWith('salidas/')) {
      carpetas.add(dir);
      dir = path.posix.dirname(dir);
    }
  }
  const ordenadas = [...carpetas].sort((a, b) => b.split('/').length - a.split('/').length);
  for (const dir of ordenadas) {
    const abs = path.join(repo, ...dir.split('/'));
    try {
      if (fs.readdirSync(abs).length === 0) fs.rmdirSync(abs);
    } catch {
      // Una carpeta que no se puede leer o borrar se deja: no cambia el traslado
    }
  }
}

// Hay algo en la ruta, aunque sea un enlace roto.
function existeEntrada(ruta) {
  try {
    fs.lstatSync(ruta);
    return true;
  } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return false;
    throw err;
  }
}

// Si existe, tiene que ser una carpeta de verdad, no un enlace ni un junction.
function exigirCarpetaReal(ruta) {
  if (!existeEntrada(ruta)) return;
  const st = fs.lstatSync(ruta);
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new Error(`no es una carpeta: ${ruta.replace(/\\/g, '/')}`);
  }
}

export function moverLogsRaiz({ repo, bloqueDir, logBase, rutas }) {
  const salidasBloque = path.join(bloqueDir, 'salidas');
  const destinoCarpeta = path.join(salidasBloque, `raiz-${logBase}`);
  const baseOrigen = path.resolve(repo, 'salidas');
  const movidas = [];
  try {
    const planes = rutas.map((desde) => {
      const origen = path.resolve(repo, ...desde.split('/'));
      const destino = path.resolve(destinoCarpeta, ...desde.slice('salidas/'.length).split('/'));
      if (!estaDentro(baseOrigen, origen) || !estaDentro(destinoCarpeta, destino)) {
        throw new Error(`la ruta sale de su carpeta: ${desde}`);
      }
      return { desde, origen, destino, hacia: destino.replace(/\\/g, '/') };
    });
    // Cada carpeta desde salidas/ del bloque hasta la del archivo, si ya
    // existe, es una carpeta de verdad: un junction o un enlace en cualquiera
    // de ellas llevaria la copia fuera del bloque.
    for (const plan of planes) {
      let carpeta = salidasBloque;
      exigirCarpetaReal(carpeta);
      for (const parte of path.relative(salidasBloque, path.dirname(plan.destino)).split(path.sep)) {
        carpeta = path.join(carpeta, parte);
        exigirCarpetaReal(carpeta);
      }
    }
    for (const plan of planes) {
      if (existeEntrada(plan.destino)) {
        throw new Error(`el destino ya existe: ${plan.hacia}`);
      }
    }
    for (const plan of planes) {
      fs.mkdirSync(path.dirname(plan.destino), { recursive: true });
      fs.copyFileSync(plan.origen, plan.destino, fs.constants.COPYFILE_EXCL);
      try {
        fs.unlinkSync(plan.origen);
      } catch (err) {
        throw new Error(`${err.message}; quedo copia en ${plan.hacia}`);
      }
      movidas.push({ turno: logBase, desde: plan.desde, hacia: plan.hacia });
    }
    borrarCarpetasVaciasDe(repo, rutas);
    return { ok: true, movidas, destinoCarpeta: destinoCarpeta.replace(/\\/g, '/') };
  } catch (err) {
    return { ok: false, movidas, causa: err.message };
  }
}
