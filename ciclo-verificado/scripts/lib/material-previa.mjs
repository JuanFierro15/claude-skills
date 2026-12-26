// Material de la revision previa, sin modelo: las pruebas que ya existen y los
// archivos que nombra el encargo, copiados en la foto, y la decision que sale de
// comparar el veredicto con ese material.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { coincideAlgunGlob, ejecutarGit, estaEnCarpeta } from './archivos.mjs';
import { normalizarRuta } from './comun.mjs';

export const TOPE_ARCHIVO = 150 * 1024;

export const TOPE_TOTAL = 400 * 1024;

const CARPETA_COPIA = 'material';

// Ningun sistema abre una ruta mas larga: lo que pasa de aqui es relleno.
const LARGO_MAXIMO_RUTA = 4096;

const LARGO_MINIMO_CITA = 12;

const LIMITE_FALTAN = 5;

const PORQUE_SIN_PERMISO = 'la tarea obliga a cambiarlo y permitidos no lo cubre';

// `D:x.txt` es relativa a la carpeta actual de otra unidad.
const FUERA = /^(?:\/|[a-z]:|(?:~|\.\.)(?:\/|$))/i;
// Las variables que son lo mismo que `~` o la carpeta temporal: `$HOME`, `${HOME}`,
// `$env:TEMP` y `%TEMP%`. Otra (`$REPO`) puede apuntar adentro.
const FUERA_POR_VARIABLE = /^(?:\$\{?(?:env:)?|%)(?:HOME|USERPROFILE|TMPDIR|TMP|TEMP|APPDATA|LOCALAPPDATA)[}%]?(?:\/|$)/i;

const ES_ENLACE = 'es un enlace o esta en una carpeta enlazada';

const NOMBRE_DE_PRUEBA = /(?:\.(?:spec|test|e2e)\.[cm]?[jt]sx?|(?:^|\/)test_[^/]+\.py|_test\.(?:py|go))$/i;

// Con mayuscula: `latest.php` no es una prueba.
const PRUEBA_PHP = /Test\.php$/;

const SENSIBLE = new RegExp(
  [
    String.raw`(?:^|\/)(?:\.env[^/]*|[^/]*\.env|\.npmrc|\.netrc|\.pypirc|credentials(?:\.json)?|\.credentials[^/]*)$`,
    String.raw`(?:^|\/)id_(?:rsa|dsa|ecdsa|ed25519)[^/]*$`,
    String.raw`\.(?:pem|key|pfx|p12|p8|jks|keystore)$`,
    String.raw`(?:^|\/)(?:secrets|\.ssh|\.aws|\.credentials|\.gnupg)\/`,
  ].join('|'),
  'i',
);

function esPrueba(ruta) {
  return NOMBRE_DE_PRUEBA.test(ruta) || PRUEBA_PHP.test(ruta);
}

function conBarras(ruta) {
  return ruta.replace(/\\/g, '/');
}

// Con un bucle: `/[.]+$/` sobre un texto largo es cuadratico.
function sinFinal(texto, caracter) {
  let fin = texto.length;
  while (fin > 0 && texto[fin - 1] === caracter) fin -= 1;
  return texto.slice(0, fin);
}

// Windows no distingue mayusculas en las rutas.
function comparable(ruta) {
  return process.platform === 'win32' ? ruta.toLowerCase() : ruta;
}

// `ruta` relativa a `base` si es ella (`.`) o queda dentro; si no, null.
function relativaA(base, ruta) {
  const raiz = sinFinal(path.posix.normalize(conBarras(base)), '/');
  if (comparable(sinFinal(ruta, '/')) === comparable(raiz)) return '.';
  return comparable(ruta).startsWith(`${comparable(raiz)}/`) ? ruta.slice(raiz.length + 1) : null;
}

/**
 * La unica lectura de una ruta que alguien escribio: en el encargo, en
 * `comandoPrueba` o en el veredicto. Nadie mas quita barras ni compara textos.
 * - `clave`: con `/`, sin barra final y relativa a `bases` si queda dentro; la raiz
 *   del repositorio es `.`. Dos rutas son la misma si tienen la misma clave.
 * - `carpeta`: lo que diga `enDisco(clave)`; si no sabe (undefined), si un glob es
 *   `<clave>/**` o si se escribio con barra final.
 * - `fuera`: si queda fuera del repositorio. Ahi no se mira el disco.
 */
export function leerRuta(texto, { bases = [], globs = [], enDisco = () => undefined } = {}) {
  const barras = conBarras(texto);
  const normal = path.posix.normalize(barras);
  const relativa = bases.map((base) => relativaA(base, normal)).find((r) => r !== null) ?? normal;
  const clave = sinFinal(relativa, '/') || '/';
  const fuera = FUERA.test(clave) || FUERA_POR_VARIABLE.test(clave);
  const escrita = /\/\.{0,2}$/.test(barras) || globs.some((glob) => normalizarRuta(glob) === `${clave}/**`);
  return { clave, carpeta: (fuera ? undefined : enDisco(clave)) ?? escrita, fuera };
}

// Una carpeta se escribe con barra final: `src/**` cubre `src/` y no `src`.
function escribirRuta({ clave, carpeta }) {
  return carpeta && clave !== '.' && clave !== '/' ? `${clave}/` : clave;
}

// `coincideAlgunGlob` compila cada glob en cada llamada. Con miles de archivos solo
// se le pasan los globs cuyo principio fijo (`src/` en `src/**`) ya coincide.
function cubiertaPor(ruta, globs) {
  return coincideAlgunGlob(ruta, globs.filter((glob) => ruta.startsWith(normalizarRuta(glob).split(/[*?]/, 1)[0])));
}

// `carpetaBloque` es null si el bloque esta fuera del repositorio.
function esDelBloque(ruta, carpetaBloque) {
  return Boolean(carpetaBloque) && estaEnCarpeta(comparable(ruta), comparable(carpetaBloque));
}

function listarArchivos(repo) {
  const res = ejecutarGit(repo, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  // Con una lista que no cabe, `error` puede venir con `status` 0.
  if (res.error || res.status !== 0) throw new Error('no se pudo ejecutar git ls-files');
  // Un repositorio anidado sale como carpeta (`otro/`).
  const rutas = res.stdout.toString('utf8').split('\0').map((ruta) => sinFinal(ruta, '/'));
  return [...new Set(rutas.filter(Boolean))].sort();
}

function argumentosDe(comando, bases) {
  const argumentos = new Set();
  for (const [, dobles, simples, suelto] of comando.matchAll(/"([^"]*)"|'([^']*)'|([^\s"'&|;]+)/g)) {
    const crudo = dobles ?? simples ?? suelto;
    if (crudo !== '') argumentos.add(leerRuta(crudo, { bases }).clave);
  }
  return argumentos;
}

/**
 * Las pruebas de `archivos` que corre `comando`: por ruta, por carpeta o por
 * glob, o todas si ningun argumento da con una o si es `npm test` sin
 * argumentos. `bases` son las rutas absolutas del repositorio.
 */
export function pruebasDelComando(comando, archivos, bases = []) {
  const todas = archivos.filter(esPrueba);
  const halladas = new Set();
  for (const argumento of argumentosDe(comando, bases)) {
    const corre = (ruta) =>
      argumento === '.' || (/[*?]/.test(argumento) ? cubiertaPor(ruta, [argumento]) : estaEnCarpeta(ruta, argumento));
    for (const ruta of todas) if (corre(ruta)) halladas.add(ruta);
  }
  const suiteEntera = halladas.size === 0 || /\bnpm\s+(?:run\s+)?test(?=\s*(?:$|[&|;]|\d?>))/.test(comando);
  return { pruebas: suiteEntera ? todas : [...halladas], suiteEntera };
}

/**
 * Los archivos y las carpetas de `archivos` que nombra `texto`, enteros o por el
 * final de su ruta; los que se crearian en una carpeta que existe, y los nombres
 * que dan con mas de un archivo.
 */
export function rutasNombradas(texto, archivos) {
  const existentes = new Set(archivos);
  const porFinal = new Map();
  const conocidas = new Set();
  for (const ruta of archivos) {
    for (let i = ruta.indexOf('/'); i !== -1; i = ruta.indexOf('/', i + 1)) {
      conocidas.add(ruta.slice(0, i));
      const final = ruta.slice(i + 1);
      if (porFinal.has(final)) porFinal.get(final).push(ruta);
      else porFinal.set(final, [ruta]);
    }
  }
  const nombrados = new Set();
  const carpetas = new Set();
  const nuevas = new Map();
  const ambiguos = new Map();
  for (const [crudo] of conBarras(texto).matchAll(/[\p{L}\p{N}_.@[\]/-]+/gu)) {
    // El punto final es de la frase, salvo en `docs/..`.
    const nombre = /(?:^|\/)\.\.$/.test(crudo) ? crudo : sinFinal(crudo, '.');
    if (nombre.length > LARGO_MAXIMO_RUTA || !/[./]/.test(nombre)) continue;
    const { clave, carpeta } = leerRuta(nombre);
    const conFinal = porFinal.get(clave) ?? [];
    if (existentes.has(clave)) nombrados.add(clave);
    else if (conFinal.length === 1) nombrados.add(conFinal[0]);
    else if (conFinal.length > 1) ambiguos.set(clave, conFinal);
    else if (!nombre.includes('/')) continue;
    else if (conocidas.has(clave)) carpetas.add(`${clave}/`);
    else if (conocidas.has(path.posix.dirname(clave)) && (carpeta || /\.[a-z]\w*$/i.test(clave))) {
      // Con que una vez se nombre con barra, es una carpeta.
      nuevas.set(clave, { clave, carpeta: carpeta || nuevas.get(clave)?.carpeta === true });
    }
  }
  return {
    nombrados: [...nombrados],
    carpetas: [...carpetas],
    nuevas: [...nuevas.values()].map(escribirRuta),
    ambiguos: [...ambiguos].map(([nombre, candidatas]) => ({ texto: nombre, candidatas })),
  };
}

function motivoPorTamano(bytes, total) {
  if (bytes > TOPE_ARCHIVO) return `pasa de ${TOPE_ARCHIVO} bytes`;
  if (total + bytes > TOPE_TOTAL) return 'no cabe en la foto';
  return null;
}

// Lee `ruta` si puede entrar en la foto: `{ contenido, texto }`, o
// `{ motivo, bytes? }`. `total` es lo que ya entro y `estado`, su `lstat`.
function leerArchivo({ repoReal, ruta, estado, total }) {
  if (SENSIBLE.test(ruta)) return { motivo: 'nombre sensible' };
  if (!estado) return { motivo: 'no esta en el disco o no se puede leer' };
  const absoluta = path.join(repoReal, ruta);
  let contenido;
  try {
    const real = conBarras(path.relative(repoReal, fs.realpathSync.native(absoluta)));
    if (SENSIBLE.test(real)) return { motivo: 'nombre sensible' };
    if (comparable(real) !== comparable(ruta)) return { motivo: ES_ENLACE };
    if (!estado.isFile()) return { motivo: 'no es un archivo normal' };
    const porTamano = motivoPorTamano(estado.size, total);
    if (porTamano) return { motivo: porTamano, bytes: estado.size };
    contenido = fs.readFileSync(absoluta);
  } catch (err) {
    // Un enlace roto no tiene ruta real.
    return { motivo: estado.isSymbolicLink() ? ES_ENLACE : `no se pudo leer (${err.code})` };
  }
  // El archivo pudo crecer despues del `lstat`.
  const alLeer = motivoPorTamano(contenido.length, total);
  if (alLeer) return { motivo: alLeer, bytes: contenido.length };
  if (contenido.includes(0)) return { motivo: 'binario', bytes: contenido.length };
  try {
    return { contenido, texto: new TextDecoder('utf-8', { fatal: true }).decode(contenido) };
  } catch {
    return { motivo: 'no es UTF-8', bytes: contenido.length };
  }
}

function lstatOnull(ruta) {
  try {
    return fs.lstatSync(ruta, { throwIfNoEntry: false }) ?? null;
  } catch {
    return null;
  }
}

function copiarEnFoto(copia, ruta, contenido) {
  const destino = path.join(copia.raiz, `${ruta}.txt`);
  let carpeta = copia.raiz;
  for (const parte of ['.', ...path.posix.dirname(ruta).split('/')]) {
    carpeta = path.join(carpeta, parte);
    if (fs.mkdirSync(carpeta, { recursive: true }) !== undefined) copia.carpetas.push(carpeta);
  }
  copia.archivos.push(destino);
  fs.writeFileSync(destino, contenido);
}

/**
 * Borra lo que creo `armarMaterial` y nada mas: sus archivos, uno por uno, y
 * despues sus carpetas vacias. Lo que ahora es un enlace, o queda dentro de uno,
 * no se toca; tampoco una carpeta cuyo estado no se pudo leer. Devuelve `errores`
 * (lo que no se pudo leer o borrar) y `ajenas` (las carpetas que quedan porque
 * tienen algo que el script no creo). No lanza.
 */
export function borrarCopia({ archivos, carpetas }) {
  const errores = [];
  const ajenas = [];
  // Lo que creo el script y sigue ahi: no hace ajena a su carpeta.
  const quedan = new Set();
  // Solo `ENOENT` es "ya no esta".
  const intentar = (ruta, accion) => {
    try {
      return accion(ruta);
    } catch (err) {
      if (err.code !== 'ENOENT') {
        errores.push(`${ruta}: ${err.code}`);
        quedan.add(ruta);
      }
      return null;
    }
  };
  const quitarCarpeta = (carpeta) => {
    try {
      fs.rmdirSync(carpeta);
    } catch (err) {
      if (err.code !== 'ENOTEMPTY') throw err;
      const soloPropio = fs.readdirSync(carpeta).every((nombre) => quedan.has(path.join(carpeta, nombre)));
      if (soloPropio) quedan.add(carpeta);
      else ajenas.push(carpeta);
    }
  };

  const intocables = carpetas.filter((carpeta) => {
    const estado = intentar(carpeta, fs.lstatSync);
    if (!estado) return true;
    if (estado.isDirectory()) return false;
    errores.push(`${carpeta}: ya no es una carpeta normal`);
    return true;
  });
  const intacta = (ruta) => !intocables.some((carpeta) => ruta === carpeta || ruta.startsWith(`${carpeta}${path.sep}`));
  for (const archivo of archivos.filter(intacta)) {
    const estado = intentar(archivo, fs.lstatSync);
    if (!estado) continue;
    if (estado.isFile()) intentar(archivo, fs.unlinkSync);
    else errores.push(`${archivo}: ya no es un archivo normal`);
  }
  for (const carpeta of carpetas.filter(intacta).reverse()) intentar(carpeta, quitarCarpeta);
  return { errores, ajenas };
}

/**
 * Arma el material en `destino`: `material/` con las copias (`<ruta>.txt`) y
 * `material.json`. Devuelve `datos` (lo de `material.json`), `textos` (ruta ->
 * texto), `copia`, que recibe `borrarCopia`, y `decidir`, que es
 * `decidirRevisionPrevia` con este material. `carpetaBloque` es la del bloque,
 * relativa a `repo`, o null si queda fuera. Lanza si no se puede armar, sin dejar
 * copias.
 */
export function armarMaterial({
  repo, instruccion, criterios, permitidos, pruebasVerificador, ignorar, comandoPrueba, carpetaBloque = null, destino,
}) {
  const repoReal = fs.realpathSync.native(repo);
  const excluida = (ruta) =>
    estaEnCarpeta(ruta, pruebasVerificador) || esDelBloque(ruta, carpetaBloque) || cubiertaPor(ruta, ignorar);
  const archivos = listarArchivos(repo).filter((ruta) => !excluida(ruta));
  const bases = [repo, repoReal];
  // De un enlace no se sabe a que apunta.
  const enDisco = (clave) => {
    const estado = lstatOnull(path.join(repoReal, clave));
    return estado && !estado.isSymbolicLink() ? estado.isDirectory() : undefined;
  };
  const { pruebas, suiteEntera } = pruebasDelComando(comandoPrueba, archivos, bases);
  const nombradas = rutasNombradas(`${instruccion}\n${criterios}`, archivos);
  // La carpeta nueva que el encargo escribio con barra lo es tambien sin ella.
  const deEncargoNuevas = nombradas.nuevas.filter((ruta) => ruta.endsWith('/')).map((ruta) => `${ruta}**`);
  const leer = (texto) => leerRuta(texto, { bases, globs: [...permitidos, ...ignorar, ...deEncargoNuevas], enDisco });

  const deComando = new Set(pruebas);
  const deEncargo = new Set(nombradas.nombrados);
  const estados = new Map([...deComando, ...deEncargo].map((ruta) => [ruta, lstatOnull(path.join(repoReal, ruta))]));
  const tamano = (ruta) => estados.get(ruta)?.size ?? 0;
  // Si no todo cabe, primero lo que nombra el encargo y despues lo mas chico.
  const orden = [
    ...pruebas.filter((ruta) => deEncargo.has(ruta)),
    ...nombradas.nombrados.filter((ruta) => !deComando.has(ruta)),
    ...pruebas.filter((ruta) => !deEncargo.has(ruta)).sort((a, b) => tamano(a) - tamano(b)),
  ];

  const textos = new Map();
  const entraron = [];
  const omitidos = [];
  const copia = { raiz: path.join(destino, CARPETA_COPIA), carpetas: [], archivos: [] };
  let total = 0;
  try {
    for (const ruta of orden) {
      const { contenido, texto, motivo, bytes } = leerArchivo({ repoReal, ruta, estado: estados.get(ruta), total });
      if (motivo) {
        omitidos.push({ ruta, motivo, prueba: esPrueba(ruta), ...(bytes === undefined ? {} : { bytes }) });
        continue;
      }
      copiarEnFoto(copia, ruta, contenido);
      total += contenido.length;
      textos.set(ruta, texto);
      entraron.push({ ruta, bytes: contenido.length, sha256: createHash('sha256').update(contenido).digest('hex') });
    }
    const datos = {
      suiteEntera,
      pruebas: entraron.map(({ ruta }) => ruta).filter(esPrueba),
      otros: entraron.map(({ ruta }) => ruta).filter((ruta) => !esPrueba(ruta)),
      archivos: entraron,
      fueraDePermitidos: [...nombradas.nombrados, ...nombradas.carpetas, ...nombradas.nuevas]
        .map((ruta) => escribirRuta(leer(ruta)))
        .filter((ruta) => !cubiertaPor(ruta, permitidos) && !excluida(ruta)),
      ambiguos: nombradas.ambiguos,
      pruebasSinMirar: archivos.filter((ruta) => esPrueba(ruta) && !deComando.has(ruta) && !deEncargo.has(ruta)).length,
      omitidos,
    };
    fs.writeFileSync(path.join(destino, 'material.json'), `${JSON.stringify(datos, null, 2)}\n`, 'utf8');
    const material = {
      datos,
      textos,
      permitidos,
      pruebasVerificador,
      ignorar,
      carpetaBloque,
      bases,
      leer,
      // Solo el 0 dice que la ignora: si git falla, la ruta cuenta como controlada.
      // Con un NUL en la ruta, `spawnSync` lanza.
      ignoradaPorGit: (ruta) => !ruta.includes('\0') && ejecutarGit(repo, ['check-ignore', '-q', '--', ruta]).status === 0,
    };
    return { datos, textos, copia, decidir: (juicio) => decidirRevisionPrevia({ ...juicio, material }) };
  } catch (err) {
    const { errores } = borrarCopia(copia);
    throw errores.length === 0 ? err : new Error(`${err.message}; quedaron copias: ${errores.join(', ')}`);
  }
}

function sinBlancos(texto) {
  return texto.replace(/\s+/g, '');
}

function largoSinRepetirBlancos(texto) {
  return texto.replace(/\s+/g, ' ').trim().length;
}

function resumirFaltan(rutas) {
  const mas = rutas.length > LIMITE_FALTAN ? ` y ${rutas.length - LIMITE_FALTAN} mas` : '';
  return `${rutas.slice(0, LIMITE_FALTAN).join(', ')}${mas}`;
}

// Por que el control de archivos del ciclo no mira `ruta`, o null si la mira. A
// git se le pregunta de ultimo: es un proceso por ruta.
function porqueNoSeControla(ruta, fuera, { pruebasVerificador, ignorar, carpetaBloque, ignoradaPorGit }) {
  if (fuera) return 'queda fuera del repositorio';
  if (estaEnCarpeta(ruta, pruebasVerificador)) return 'es de pruebasVerificador';
  if (esDelBloque(ruta, carpetaBloque)) return 'es de la carpeta del bloque';
  if (coincideAlgunGlob(ruta, ignorar)) return 'la cubre ignorar';
  return ignoradaPorGit(ruta) ? 'git la ignora' : null;
}

/**
 * Decide con las listas del veredicto, sin modelo. `material` trae `datos`,
 * `textos`, `permitidos`, `pruebasVerificador`, `ignorar`, `carpetaBloque`,
 * `bases` (las rutas absolutas del repositorio), `leer(texto)` (`leerRuta` con los
 * datos del repositorio) e `ignoradaPorGit(ruta)`.
 * `textosFoto` son los archivos de texto de la foto (nombre -> texto), con
 * `instruccion.md` y `criterios.md`.
 * Devuelve `choques` (los comprobados), `sinComprobar` y, en `valido: true`, la
 * `accion` que se aplica, o el `motivo` por el que el veredicto no vale.
 */
export function decidirRevisionPrevia({ accion, listas, material, textosFoto }) {
  const { datos, permitidos, bases, leer } = material;
  const claveDe = (texto) => leerRuta(texto, { bases }).clave;
  const textos = new Map([...material.textos].map(([ruta, texto]) => [claveDe(ruta), texto]));
  const citables = new Map();
  for (const [nombre, texto] of [...textosFoto, ...textos]) {
    citables.set(nombre, [...(citables.get(nombre) ?? []), sinBlancos(texto)]);
  }
  const aparece = (cita, lugares) =>
    cita !== undefined && largoSinRepetirBlancos(cita) >= LARGO_MINIMO_CITA && lugares.some((texto) => texto.includes(sinBlancos(cita)));
  const encargo = ['instruccion.md', 'criterios.md'].map((nombre) => sinBlancos(textosFoto.get(nombre) ?? ''));
  const todos = [...citables.values()].flat();

  const choques = [];
  const sinComprobar = [];
  for (const { archivo, cita, pide, porque } of listas.choques) {
    const nombre = claveDe(archivo);
    const comprobado = aparece(cita, citables.get(nombre) ?? []) && aparece(pide, encargo);
    (comprobado ? choques : sinComprobar).push({ archivo: nombre, cita, pide, porque });
  }
  const vistas = new Set();
  for (const { ruta, seCambia, cita } of listas.rutas) {
    const leida = leer(ruta);
    vistas.add(leida.clave);
    const completa = escribirRuta(leida);
    if (!seCambia || coincideAlgunGlob(completa, permitidos)) continue;
    const comprobada = aparece(cita, todos);
    const sinControl = comprobada ? porqueNoSeControla(completa, leida.fuera, material) : null;
    (comprobada && sinControl === null ? choques : sinComprobar).push({
      archivo: completa,
      ...(cita === undefined ? {} : { cita }),
      porque: sinControl === null ? PORQUE_SIN_PERMISO : `permitidos no la controla: ${sinControl}`,
    });
  }
  if (choques.length > 0 || accion === 'avisar') return { valido: true, accion: 'avisar', choques, sinComprobar };

  const revisadas = new Set();
  const malCitadas = new Set();
  for (const { archivo, cita } of listas.revisadas) {
    const nombre = claveDe(archivo);
    revisadas.add(nombre);
    // Una prueba casi vacia no tiene de donde sacar una cita.
    const casiVacia = textos.has(nombre) && largoSinRepetirBlancos(textos.get(nombre)) < LARGO_MINIMO_CITA;
    if (!casiVacia && !aparece(cita, citables.get(nombre) ?? [])) malCitadas.add(nombre);
  }
  const faltan = [
    ...datos.pruebas.filter((ruta) => !revisadas.has(claveDe(ruta))),
    ...datos.fueraDePermitidos.filter((ruta) => !vistas.has(claveDe(ruta))),
  ];
  const motivos = [];
  if (faltan.length > 0) motivos.push(`falta revisar ${resumirFaltan(faltan)}`);
  if (malCitadas.size > 0) motivos.push(`la cita no aparece en ${resumirFaltan([...malCitadas])}`);
  if (motivos.length > 0) return { valido: false, motivo: motivos.join('; '), choques, sinComprobar };
  return { valido: true, accion: 'continuar', choques, sinComprobar };
}

/** Una linea con `archivo: porque` de cada choque. */
export function describirChoques(choques) {
  return choques.map(({ archivo, porque }) => `${archivo}: ${porque}`.replace(/\s+/g, ' ')).join('; ');
}

/** Lo que entro en la foto y lo que no se pudo mirar, en una linea del log. */
export function describirMaterial({ pruebas, otros, pruebasSinMirar, omitidos, ambiguos }) {
  const sinRevisar = [
    ...omitidos.map(({ ruta, motivo }) => `${ruta} (${motivo})`),
    ...ambiguos.map(({ texto, candidatas }) => `${texto} (nombra ${candidatas.length} archivos)`),
  ];
  const lista = sinRevisar.length > 0 ? `: ${sinRevisar.join(', ')}` : '';
  return `material: ${pruebas.length} pruebas y ${otros.length} archivos; comandoPrueba no corre otras ${pruebasSinMirar} pruebas; sin revisar ${sinRevisar.length}${lista}`;
}
