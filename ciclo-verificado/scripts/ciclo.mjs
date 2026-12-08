import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MARCADOR_BORRADO = '<borrado>';
const REGEX_CUOTA = /quota|cuota|RESOURCE_EXHAUSTED|rate.?limit/i;
const REGEX_CUOTA_CLAUDE = /usage limit|hit your limit|limit reached|rate.?limit|quota/i;
const REGEX_CUOTA_OPENCODE =
  /\b429\b|too many requests|rate.?limit|usage.?limit|quota|insufficient[_ -]?(balance|credits?|funds)/i;
const REGEX_CRITERIO_ID = /^\s*-\s+(C\d+):/;
const EFFORTS_CLAUDE = ['low', 'medium', 'high', 'xhigh', 'max'];
const CUOTA_MINIMA_DEFECTO = 0.1;
const ESPERA_CUOTA_MAX_MINUTOS_DEFECTO = 300;
const RESERVA_REVISION_DEFECTO = 0.15;
const COSTO_ESTIMADO_BLOQUE_DEFECTO = 0.02;
const MOTIVO_RESERVA_INVALIDA = 'configuracion: reservaRevision debe ser un numero > 0 y < 1';
const MOTIVO_COSTO_INVALIDO = 'configuracion: costoEstimadoBloque debe ser un numero > 0 y < 1';
const TOOL_PERMISSION_AGY_DEFECTO = 'request-review';
const TOOL_PERMISSIONS_AGY = [TOOL_PERMISSION_AGY_DEFECTO, 'strict'];
const MS_POR_DIA = 86400000;
const CANDADO_REINTENTO_MS = 50;
const CANDADO_EXPIRA_MS = 10000;
const CANDADO_ESPERA_MAX_MS = 30000;
const TEXTO_MODO_EJECUTOR_CLAUDE =
  'Modo ejecutor: te lanzo el script del ciclo verificado. Haz solo la tarea del mensaje. No delegues: no lances agy, subagentes, workflows ni otras sesiones. Git solo para leer: nada de commit, push, merge, rebase, reset, checkout, switch, stash ni worktree. No preguntes ni esperes respuesta. Modifica solo los archivos que la tarea permite y cierra todo servidor que levantes. Las reglas de delegacion y orquestacion de tus instrucciones globales no aplican aqui.';
export const TEXTO_TERMINAL_OPENCODE =
  'En la terminal no uses cd ni pushd: para correr un comando en otra carpeta, pasa esa carpeta en el parametro workdir de la herramienta de terminal. Las rutas del comando se leen desde esa carpeta.';

const RUTA_SCRIPT = fileURLToPath(import.meta.url);
const RAIZ_SKILL = path.resolve(path.dirname(RUTA_SCRIPT), '..');
const RUTA_PLANTILLA_VERIFICADOR = path.join(RAIZ_SKILL, 'plantillas', 'verificador.md');
const RUTA_ESQUEMA_VEREDICTO = path.join(RAIZ_SKILL, 'esquemas', 'veredicto.json');
const RUTA_ESTADO_CUOTA_DEFECTO = path.join(RAIZ_SKILL, 'estado', 'cuota-gemini.json');
const RUTA_CUPO_NAN_DEFECTO = path.join(RAIZ_SKILL, 'estado', 'cupo-nan.json');
const MARGEN_NAN_DEFECTO = 0.05;
const URL_NAN_DEFECTO = 'https://api.nan.builders';
const LIMITE_CONSULTA_NAN_MS = 15000;
const LIMITE_AUTH_NAN_MS = 60000;

function esObjetoPlano(valor) {
  return typeof valor === 'object' && valor !== null && !Array.isArray(valor);
}

function normalizarRuta(ruta) {
  return ruta.replace(/\\/g, '/').replace(/^\.\//, '');
}

function quitarBom(texto) {
  return texto.charCodeAt(0) === 0xfeff ? texto.slice(1) : texto;
}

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

const POLL_PROCESOS_MS_DEFECTO = 3000;
const REGLA_DESCENDIENTE = 'descendiente';
const REGLA_HUERFANO = 'huerfano';
const NOMBRES_NAVEGADOR_HEADLESS = new Set(['chrome', 'msedge', 'chromium', 'headless_shell']);
let contadorObservadores = 0;

/**
 * Resuelve cada cuantos milisegundos se observan los procesos del equipo.
 * Un valor ausente, no numerico, 0 o negativo usa 3000 por defecto.
 */
export function resolverPollProcesosMs(valor = process.env.CICLO_POLL_PROCESOS_MS) {
  if (valor === undefined || valor === null || valor === '') return POLL_PROCESOS_MS_DEFECTO;
  const numero = Number(valor);
  if (!Number.isFinite(numero) || numero <= 0) return POLL_PROCESOS_MS_DEFECTO;
  const entero = Math.floor(numero);
  return entero > 0 ? entero : POLL_PROCESOS_MS_DEFECTO;
}

function procesoValido(proceso) {
  return (
    esObjetoPlano(proceso) &&
    Number.isInteger(proceso.pid) &&
    proceso.pid >= 0 &&
    Number.isInteger(proceso.ppid) &&
    proceso.ppid >= 0 &&
    typeof proceso.nombre === 'string' &&
    typeof proceso.comando === 'string' &&
    typeof proceso.inicioMs === 'number' &&
    Number.isFinite(proceso.inicioMs) &&
    proceso.inicioMs >= 0
  );
}

/**
 * Parsea una lista de procesos como la escribe el observador: un JSON con un
 * arreglo (o un objeto si trae uno solo). Devuelve null si no se entiende.
 */
export function parsearListaProcesos(salida) {
  const texto = typeof salida === 'string' ? salida.trim() : '';
  if (!texto) return null;
  let valor;
  try {
    valor = JSON.parse(texto);
  } catch {
    return null;
  }
  if (valor === null || valor === undefined) return null;
  const lista = Array.isArray(valor) ? valor : [valor];
  if (lista.length === 0) return [];
  const procesos = [];
  for (const proceso of lista) {
    if (!procesoValido(proceso)) return null;
    procesos.push({
      pid: proceso.pid,
      ppid: proceso.ppid,
      nombre: proceso.nombre,
      comando: proceso.comando,
      inicioMs: proceso.inicioMs,
    });
  }
  return procesos;
}

function normalizarComparacion(texto) {
  return String(texto ?? '')
    .replace(/\\/g, '/')
    .toLowerCase();
}

function nombreSinExtension(nombre) {
  return String(nombre ?? '')
    .replace(/^.*[\\/]/, '')
    .replace(/\.exe$/i, '')
    .toLowerCase();
}

function esNavegadorHeadless(proceso) {
  if (!NOMBRES_NAVEGADOR_HEADLESS.has(nombreSinExtension(proceso.nombre))) return false;
  return String(proceso.comando ?? '').toLowerCase().includes('--headless');
}

function indiceInstancias(procesos) {
  const mapa = new Map();
  for (const proceso of procesos) {
    if (!procesoValido(proceso)) continue;
    let instancias = mapa.get(proceso.pid);
    if (!instancias) {
      instancias = [];
      mapa.set(proceso.pid, instancias);
    }
    if (!instancias.some((p) => p.inicioMs === proceso.inicioMs)) {
      instancias.push(proceso);
    }
  }
  return mapa;
}

// Instancia de `pid` que pudo haber sido el padre de un proceso nacido en `inicioMax`.
function buscarInstancia(mapa, pid, inicioMax) {
  const instancias = mapa.get(pid);
  if (!instancias) return null;
  let mejor = null;
  for (const proceso of instancias) {
    if (proceso.inicioMs > inicioMax) continue;
    if (!mejor || proceso.inicioMs > mejor.inicioMs) mejor = proceso;
  }
  return mejor;
}

function pidAncestros(mapa) {
  const ancestros = new Set([process.pid]);
  if (Number.isInteger(process.ppid) && process.ppid > 0) ancestros.add(process.ppid);
  let actual = buscarInstancia(mapa, process.pid, Number.POSITIVE_INFINITY);
  for (let vueltas = 0; actual && actual.ppid > 0 && vueltas < 1000; vueltas += 1) {
    if (ancestros.has(actual.ppid)) break;
    ancestros.add(actual.ppid);
    actual = buscarInstancia(mapa, actual.ppid, actual.inicioMs);
  }
  return ancestros;
}

function esDescendienteDe(proceso, raizPid, mapa, desdeMs) {
  if (proceso.pid === raizPid) return false;
  let actual = proceso;
  const visitados = new Set([`${proceso.pid}:${proceso.inicioMs}`]);
  for (let vueltas = 0; vueltas < 1000; vueltas += 1) {
    if (actual.ppid === raizPid) return true;
    const padre = buscarInstancia(mapa, actual.ppid, actual.inicioMs);
    if (!padre) return false;
    if (padre.inicioMs < desdeMs) return false;
    const clave = `${padre.pid}:${padre.inicioMs}`;
    if (visitados.has(clave)) return false;
    visitados.add(clave);
    actual = padre;
  }
  return false;
}

function padreSigueVivo(proceso, finales) {
  const padre = finales.find((p) => p.pid === proceso.ppid);
  return padre !== undefined && padre.inicioMs <= proceso.inicioMs;
}

// Despues de la ruta del repo solo puede venir un separador de ruta, una comilla,
// un espacio o el final del texto. Asi `convite` no coincide con `convite-worktrees`
// ni con `convite2`, aunque sean worktrees hermanos del mismo repo.
const LIMITES_RUTA_REPO = new Set(['', '/', '"', "'", ' ']);

function comandoNombraRutaDeRepo(comando, repoNormalizado) {
  if (!repoNormalizado) return false;
  const texto = normalizarComparacion(comando);
  let desde = 0;
  for (;;) {
    const indice = texto.indexOf(repoNormalizado, desde);
    if (indice === -1) return false;
    const siguiente = texto[indice + repoNormalizado.length] ?? '';
    if (LIMITES_RUTA_REPO.has(siguiente)) return true;
    desde = indice + 1;
  }
}

function esHuerfanoDeEsteRepo(proceso, finales, repoNormalizado) {
  if (padreSigueVivo(proceso, finales)) return false;
  if (comandoNombraRutaDeRepo(proceso.comando, repoNormalizado)) {
    return true;
  }
  return esNavegadorHeadless(proceso);
}

/**
 * Elige, entre los procesos vivos al terminar un turno, los que nacieron desde
 * `desdeMs` y son descendientes de `raizPid` o huerfanos de este repositorio.
 * Nunca devuelve el proceso del script ni sus ancestros.
 */
export function elegirProcesosACerrar({ vistos, finales, raizPid, desdeMs, repo }) {
  const listaVistos = Array.isArray(vistos) ? vistos : [];
  const listaFinales = Array.isArray(finales) ? finales.filter(procesoValido) : [];
  const mapa = indiceInstancias([...listaVistos.filter(procesoValido), ...listaFinales]);
  const ancestros = pidAncestros(mapa);
  const desde = typeof desdeMs === 'number' && Number.isFinite(desdeMs) ? desdeMs : 0;
  const raiz = Number.isInteger(raizPid) && raizPid > 0 ? raizPid : null;
  const repoNormalizado = normalizarComparacion(repo).replace(/\/+$/, '');
  const elegidos = [];
  const yaElegidos = new Set();

  for (const proceso of listaFinales) {
    if (proceso.pid <= 0 || yaElegidos.has(proceso.pid)) continue;
    if (proceso.inicioMs < desde) continue;
    if (ancestros.has(proceso.pid)) continue;

    let regla = null;
    if (raiz !== null && esDescendienteDe(proceso, raiz, mapa, desde)) {
      regla = REGLA_DESCENDIENTE;
    } else if (esHuerfanoDeEsteRepo(proceso, listaFinales, repoNormalizado)) {
      regla = REGLA_HUERFANO;
    }
    if (regla !== null) {
      elegidos.push({ ...proceso, regla });
      yaElegidos.add(proceso.pid);
    }
  }
  return elegidos;
}

function encontrarFinObjetoJson(texto, inicio) {
  let profundidad = 0;
  let enCadena = false;
  let escapado = false;

  for (let i = inicio; i < texto.length; i += 1) {
    const ch = texto[i];
    if (enCadena) {
      if (escapado) {
        escapado = false;
      } else if (ch === '\\') {
        escapado = true;
      } else if (ch === '"') {
        enCadena = false;
      }
      continue;
    }
    if (ch === '"') {
      enCadena = true;
    } else if (ch === '{') {
      profundidad += 1;
    } else if (ch === '}') {
      profundidad -= 1;
      if (profundidad === 0) return i;
    }
  }
  return -1;
}

/**
 * Busca en `texto` el ultimo objeto JSON valido y devuelve tambien donde empieza
 * y termina, para poder separar lo que queda fuera de el.
 */
function ultimoObjetoJsonConSpan(texto) {
  if (typeof texto !== 'string') return null;
  const limpio = texto.trim();
  if (!limpio) return null;

  try {
    const directo = JSON.parse(limpio);
    if (esObjetoPlano(directo)) {
      const inicio = texto.indexOf(limpio);
      return { objeto: directo, inicio, fin: inicio + limpio.length - 1 };
    }
  } catch {
    // Seguir buscando el ultimo bloque JSON
  }

  let ultimo = null;
  let i = 0;
  while (i < texto.length) {
    if (texto[i] !== '{') {
      i += 1;
      continue;
    }
    const fin = encontrarFinObjetoJson(texto, i);
    if (fin !== -1) {
      const candidato = texto.slice(i, fin + 1);
      try {
        const parsed = JSON.parse(candidato);
        if (esObjetoPlano(parsed)) {
          ultimo = { objeto: parsed, inicio: i, fin };
          i = fin + 1;
          continue;
        }
      } catch {
        // Ignorar bloque no valido
      }
    }
    i += 1;
  }
  return ultimo;
}

/**
 * Parsea la salida de stdout de agy intentando primero todo el texto y luego
 * el ultimo bloque que empiece con `{` y parsee como objeto JSON.
 */
export function parsearSalidaAgy(stdout) {
  return ultimoObjetoJsonConSpan(stdout)?.objeto ?? null;
}

function extraerObjetoVeredicto(salidaAgy) {
  if (!esObjetoPlano(salidaAgy)) return null;
  if (salidaAgy.structured_output !== undefined && salidaAgy.structured_output !== null) {
    if (esObjetoPlano(salidaAgy.structured_output)) return salidaAgy.structured_output;
    if (typeof salidaAgy.structured_output === 'string') {
      return parsearSalidaAgy(salidaAgy.structured_output);
    }
    return null;
  }
  if (esObjetoPlano(salidaAgy.response)) return salidaAgy.response;
  if (typeof salidaAgy.response === 'string') return parsearSalidaAgy(salidaAgy.response);
  return null;
}

function validarVeredictoCore(salidaAgy, requeridos, conocidos) {
  const obj = extraerObjetoVeredicto(salidaAgy);
  if (!obj) {
    return { valido: false, motivo: 'sin JSON' };
  }
  if (
    (obj.veredicto !== 'APROBADO' && obj.veredicto !== 'CAMBIOS') ||
    !Array.isArray(obj.criterios) ||
    !Array.isArray(obj.hallazgos)
  ) {
    return { valido: false, motivo: 'veredicto ausente o invalido' };
  }

  const porId = new Map();
  for (const item of obj.criterios) {
    if (esObjetoPlano(item) && typeof item.id === 'string' && typeof item.cumple === 'boolean') {
      porId.set(item.id, {
        id: item.id,
        cumple: item.cumple,
        evidencia: typeof item.evidencia === 'string' ? item.evidencia : '',
      });
    }
  }

  const faltantes = requeridos.filter((id) => !porId.has(id));
  if (faltantes.length > 0) {
    return { valido: false, motivo: `faltan criterios: ${faltantes.join(', ')}` };
  }

  const criterios = conocidos.filter((id) => porId.has(id)).map((id) => porId.get(id));
  const hallazgos = obj.hallazgos.map((h) => {
    const item = {
      archivo: typeof h?.archivo === 'string' ? h.archivo : '',
      criterio: typeof h?.criterio === 'string' ? h.criterio : '',
      bloqueante: Boolean(h?.bloqueante),
      descripcion: typeof h?.descripcion === 'string' ? h.descripcion : '',
    };
    if (Number.isInteger(h?.linea) && h.linea > 0) {
      item.linea = h.linea;
    }
    return item;
  });

  return {
    valido: true,
    veredicto: {
      veredicto: obj.veredicto,
      criterios,
      hallazgos,
      resumen: typeof obj.resumen === 'string' ? obj.resumen : '',
    },
  };
}

/**
 * Valida que la salida de agy contenga un veredicto valido cubriendo todos los ids esperados.
 */
export function validarVeredicto(salidaAgy, criteriosEsperados) {
  return validarVeredictoCore(salidaAgy, criteriosEsperados, criteriosEsperados);
}

/**
 * Valida el veredicto de una re-verificacion acotada: exige solo los ids a revisar
 * y conserva, de los criterios reportados, los que estan en `criteriosConocidos`
 * (los ids desconocidos se ignoran).
 */
export function validarVeredictoParcial(salidaAgy, idsARevisar, criteriosConocidos) {
  return validarVeredictoCore(salidaAgy, idsARevisar, criteriosConocidos);
}

/**
 * Calcula la decision efectiva del ciclo a partir de un veredicto valido.
 */
export function decidirVeredicto(veredicto) {
  if (veredicto.veredicto === 'CAMBIOS') return 'CAMBIOS';
  if (veredicto.criterios.some((c) => c.cumple === false)) return 'CAMBIOS';
  if (veredicto.hallazgos.some((h) => h.bloqueante === true)) return 'CAMBIOS';
  return 'APROBADO';
}

function formatearHallazgo(h) {
  const partes = [];
  if (h.archivo) {
    const ubicacion = Number.isInteger(h.linea) && h.linea > 0 ? `${h.archivo}:${h.linea}` : h.archivo;
    partes.push(`\`${ubicacion}\``);
  }
  if (h.criterio) {
    partes.push(`(${h.criterio})`);
  }
  const prefijo = partes.join(' ');
  return prefijo ? `- ${prefijo}: ${h.descripcion}` : `- ${h.descripcion}`;
}

/**
 * Construye el contenido de `hallazgos-r<n>.md` omitiendo secciones vacias.
 */
export function generarHallazgosMd({ ronda, permitidos, pruebasVerificador, criterios, hallazgos }) {
  const globsTexto = permitidos.map((g) => `\`${g}\``).join(', ');
  const reglaPruebas = pruebasVerificador ? ` No modifiques \`${pruebasVerificador}\`.` : '';
  const bloques = [
    `[MODO EJECUTOR]\n\n# Hallazgos de la verificación (ronda ${ronda})\n\nCorrige solo esto. Archivos permitidos: ${globsTexto}.${reglaPruebas}`,
  ];

  const criteriosFallidos = (criterios ?? []).filter((c) => c.cumple === false);
  if (criteriosFallidos.length > 0) {
    const lineas = criteriosFallidos.map((c) => `- ${c.id}: ${c.evidencia}`);
    bloques.push(`## Criterios que no se cumplen\n${lineas.join('\n')}`);
  }

  const bloqueantes = (hallazgos ?? []).filter((h) => h.bloqueante === true);
  if (bloqueantes.length > 0) {
    bloques.push(`## Hallazgos bloqueantes\n${bloqueantes.map(formatearHallazgo).join('\n')}`);
  }

  const detalles = (hallazgos ?? []).filter((h) => !h.bloqueante);
  if (detalles.length > 0) {
    bloques.push(`## Detalles (corrige solo si es barato)\n${detalles.map(formatearHallazgo).join('\n')}`);
  }

  return `${bloques.join('\n\n')}\n`;
}

/**
 * Genera el contenido de `verificacion.md` a partir de la plantilla del verificador.
 */
export function generarVerificacionMd({
  plantilla,
  bloque,
  rutaInstruccion,
  pruebasVerificador,
  permitidos,
  comandoPrueba,
  criteriosContenido,
}) {
  const reglaArchivos = pruebasVerificador
    ? `No modificas ningún archivo fuera de \`${pruebasVerificador}\`. Ahí puedes crear tus propias pruebas para comprobar los criterios y los casos que pueden fallar.`
    : 'No modificas ningún archivo del repositorio: solo lees y ejecutas.';

  const mapa = {
    BLOQUE: bloque,
    INSTRUCCION: rutaInstruccion,
    REGLA_ARCHIVOS: reglaArchivos,
    PERMITIDOS: permitidos.map((g) => `\`${g}\``).join(', '),
    COMANDO_PRUEBA: comandoPrueba,
    CRITERIOS: quitarBom(criteriosContenido).trimEnd(),
  };

  const resultado = plantilla.replace(
    /\{\{(BLOQUE|INSTRUCCION|REGLA_ARCHIVOS|PERMITIDOS|COMANDO_PRUEBA|CRITERIOS)\}\}/g,
    (_, clave) => mapa[clave],
  );

  if (resultado.includes('{{')) {
    throw new Error('configuracion: la plantilla del verificador tiene marcadores sin reemplazar');
  }
  return resultado;
}

/**
 * Extrae los ids de criterios (- C1: ...) y detecta repetidos.
 */
export function extraerIdsCriterios(criteriosContenido) {
  const lineas = quitarBom(criteriosContenido).split(/\r?\n/);
  const ids = [];
  const vistos = new Set();
  const repetidos = [];
  const repetidosSet = new Set();

  for (const linea of lineas) {
    const m = linea.match(REGEX_CRITERIO_ID);
    if (!m) continue;
    const id = m[1];
    if (vistos.has(id)) {
      if (!repetidosSet.has(id)) {
        repetidosSet.add(id);
        repetidos.push(id);
      }
    } else {
      vistos.add(id);
      ids.push(id);
    }
  }
  return { ids, repetidos };
}

/**
 * Devuelve, por id, el texto completo del criterio: la linea `- Cn:` y las lineas
 * con sangria que la siguen.
 */
export function extraerTextoCriterios(criteriosContenido) {
  const lineas = quitarBom(criteriosContenido).split(/\r?\n/);
  const textos = new Map();
  let actual = null;
  for (const linea of lineas) {
    const m = linea.match(REGEX_CRITERIO_ID);
    if (m) {
      actual = m[1];
      if (!textos.has(actual)) textos.set(actual, [linea.trimEnd()]);
      else actual = null;
    } else if (actual && /^\s+\S/.test(linea)) {
      textos.get(actual).push(linea.trimEnd());
    } else {
      actual = null;
    }
  }
  return new Map([...textos].map(([id, partes]) => [id, partes.join('\n')]));
}

/**
 * Genera `reverificacion-r<n>.md`: la re-verificacion acotada de una ronda de correccion.
 */
export function generarReverificacionMd({
  ronda,
  rutaVerificacion,
  rutaHallazgos,
  criteriosARevisar,
  archivosCambiados,
  comandoPrueba,
}) {
  const listaCriterios =
    criteriosARevisar.length > 0 ? criteriosARevisar.map((c) => c.texto).join('\n') : 'ninguno';
  const listaArchivos =
    archivosCambiados.length > 0 ? archivosCambiados.map((a) => `- \`${a}\``).join('\n') : 'ninguno';
  return `[MODO EJECUTOR]

# Re-verificacion acotada (ronda ${ronda})

Las reglas de \`${rutaVerificacion}\` siguen vigentes. El implementador corrigio los hallazgos de \`${rutaHallazgos}\`.

## Criterios a comprobar de nuevo

${listaCriterios}

## Archivos que el implementador cambio en esta ronda

${listaArchivos}

## Tareas

1. Comprueba de nuevo, con pruebas reales, solo los criterios de la lista de arriba.
2. Revisa el diff de los archivos cambiados y, si la correccion rompio otro criterio, incluyelo en \`criterios\` con \`cumple: false\` y agrega un hallazgo bloqueante.
3. Confirma que se corrigieron los hallazgos bloqueantes.
4. Corre el comando de prueba: \`${comandoPrueba}\`

## Respuesta

El mismo formato JSON de siempre, pero en \`criterios\` van solo los criterios que comprobaste en esta ronda.
`;
}

function ejecutarGit(repo, args) {
  return spawnSync('git', ['-C', repo, ...args], {
    encoding: 'buffer',
    windowsHide: true,
    maxBuffer: 50 * 1024 * 1024,
  });
}

/**
 * Normaliza `implementador` / `verificador` de ciclo.json: un texto (modelo de agy)
 * o un objeto { motor, modelo, effort }.
 */
function parsearRol(valor, campo) {
  if (typeof valor === 'string') {
    if (valor.trim().length === 0) return { ok: false, motivo: `configuracion: falta el campo ${campo}` };
    return { ok: true, rol: { motor: 'agy', modelo: valor, effort: null } };
  }
  if (!esObjetoPlano(valor)) {
    return { ok: false, motivo: `configuracion: falta el campo ${campo}` };
  }
  const motor = valor.motor === undefined ? 'agy' : valor.motor;
  if (motor !== 'agy' && motor !== 'claude' && motor !== 'opencode') {
    return { ok: false, motivo: `configuracion: motor de ${campo} debe ser agy, claude u opencode` };
  }
  if (typeof valor.modelo !== 'string' || valor.modelo.trim().length === 0) {
    return { ok: false, motivo: `configuracion: modelo de ${campo} debe ser un texto no vacio` };
  }
  let effort = null;
  if (valor.effort !== undefined && valor.effort !== null) {
    if (motor !== 'claude') {
      return { ok: false, motivo: `configuracion: effort de ${campo} solo vale con motor claude` };
    }
    if (!EFFORTS_CLAUDE.includes(valor.effort)) {
      return {
        ok: false,
        motivo: `configuracion: effort de ${campo} debe ser uno de ${EFFORTS_CLAUDE.join(', ')}`,
      };
    }
    effort = valor.effort;
  }
  return { ok: true, rol: { motor, modelo: valor.modelo, effort } };
}

function etiquetaRol(rol) {
  return rol.motor === 'claude'
    ? `claude:${rol.modelo}${rol.effort ? `@${rol.effort}` : ''}`
    : `${rol.motor}:${rol.modelo}`;
}

function etiquetasPar(par) {
  return {
    implementador: etiquetaRol(par.implementador),
    verificador: etiquetaRol(par.verificador),
  };
}

// En opencode lo que va desde el `#` es la variante: el modelo es el mismo.
function modeloComparable({ motor, modelo }) {
  const enMinusculas = modelo.toLowerCase();
  return motor === 'opencode' ? enMinusculas.split('#')[0] : enMinusculas;
}

function mismoModelo({ implementador, verificador }) {
  return (
    implementador.motor === verificador.motor &&
    modeloComparable(implementador) === modeloComparable(verificador)
  );
}

function esFraccionValida(valor) {
  return typeof valor === 'number' && valor > 0 && valor < 1;
}

/**
 * Valida el par de respaldo de ciclo.json: dos roles con motor claude y distinto modelo.
 */
function parsearRespaldo(valor) {
  if (!esObjetoPlano(valor)) {
    return { ok: false, motivo: 'configuracion: respaldo debe ser un objeto con implementador y verificador' };
  }
  const par = {};
  for (const campo of ['implementador', 'verificador']) {
    const nombre = `respaldo.${campo}`;
    const rol = parsearRol(valor[campo], nombre);
    if (!rol.ok) return rol;
    if (rol.rol.motor !== 'claude') {
      return { ok: false, motivo: `configuracion: ${nombre} debe usar motor claude` };
    }
    par[campo] = rol.rol;
  }
  if (mismoModelo(par)) {
    return {
      ok: false,
      motivo: 'configuracion: el verificador de respaldo no puede ser el mismo modelo que el implementador de respaldo',
    };
  }
  return { ok: true, par };
}

// Las rutas relativas de permisosAgy cuelgan de la carpeta del bloque.
function resolverRutaPermisosAgy(valor, bloqueDir) {
  return typeof valor === 'string' && valor.trim().length > 0 ? path.resolve(bloqueDir, valor) : null;
}

// Ruta declarada en ciclo.json, para que resultado.json la traiga aunque la configuracion falle.
function leerRutaPermisosAgy(bloqueDir) {
  try {
    const cfg = JSON.parse(quitarBom(fs.readFileSync(path.join(bloqueDir, 'ciclo.json'), 'utf8')));
    return resolverRutaPermisosAgy(cfg?.permisosAgy, bloqueDir);
  } catch {
    return null;
  }
}

/**
 * Valida el archivo de `permisosAgy` y devuelve las claves de settings.json que recibe agy.
 * Solo se aceptan permissions.allow y toolPermission: cualquier otra clave (por ejemplo
 * permissions.deny) reemplazaria ajustes globales del usuario.
 */
function parsearPermisosAgy(valor, bloqueDir) {
  const fallo = (motivo) => ({ ok: false, motivo: `configuracion: ${motivo}` });
  const ruta = resolverRutaPermisosAgy(valor, bloqueDir);
  if (ruta === null) return fallo('permisosAgy debe ser la ruta de un archivo JSON');
  if (!fs.existsSync(ruta) || !fs.statSync(ruta).isFile()) {
    return fallo(`permisosAgy no es un archivo: ${ruta}`);
  }

  let datos;
  try {
    datos = JSON.parse(quitarBom(fs.readFileSync(ruta, 'utf8')));
  } catch (err) {
    return fallo(`permisosAgy no es JSON valido: ${err.message}`);
  }

  const allow = datos?.permissions?.allow;
  if (
    !esObjetoPlano(datos) ||
    !esObjetoPlano(datos.permissions) ||
    !Array.isArray(allow) ||
    allow.length === 0 ||
    allow.some((p) => typeof p !== 'string' || p.trim().length === 0)
  ) {
    return fallo('permisosAgy debe tener permissions.allow con al menos un texto');
  }
  if (Object.hasOwn(datos, 'toolPermission') && !TOOL_PERMISSIONS_AGY.includes(datos.toolPermission)) {
    return fallo('permisosAgy.toolPermission debe ser request-review o strict');
  }
  const sobrantes = [
    ...Object.keys(datos).filter((clave) => clave !== 'permissions' && clave !== 'toolPermission'),
    ...Object.keys(datos.permissions)
      .filter((clave) => clave !== 'allow')
      .map((clave) => `permissions.${clave}`),
  ];
  if (sobrantes.length > 0) return fallo(`permisosAgy no acepta la clave ${sobrantes[0]}`);

  // toolPermission va siempre: con always-proceed global la lista no restringiria nada.
  const toolPermission = datos.toolPermission ?? TOOL_PERMISSION_AGY_DEFECTO;
  return { ok: true, ruta, ajustes: { toolPermission, permissions: { allow: [...allow] } } };
}

function validarYLeerConfiguracion(bloqueDir, bloqueNombre) {
  const archivos = ['ciclo.json', 'instruccion.md', 'criterios.md'];
  for (const nombre of archivos) {
    const ruta = path.join(bloqueDir, nombre);
    if (!fs.existsSync(ruta) || !fs.statSync(ruta).isFile()) {
      return { ok: false, motivo: `configuracion: falta ${nombre} en ${bloqueDir}` };
    }
  }

  let cfg;
  try {
    const crudo = quitarBom(fs.readFileSync(path.join(bloqueDir, 'ciclo.json'), 'utf8'));
    cfg = JSON.parse(crudo);
    if (!esObjetoPlano(cfg)) {
      return { ok: false, motivo: 'configuracion: ciclo.json no es JSON valido: debe ser un objeto' };
    }
  } catch (err) {
    return { ok: false, motivo: `configuracion: ciclo.json no es JSON valido: ${err.message}` };
  }

  for (const campo of ['repo', 'comandoPrueba']) {
    if (typeof cfg[campo] !== 'string' || cfg[campo].trim().length === 0) {
      return { ok: false, motivo: `configuracion: falta el campo ${campo}` };
    }
  }

  const roles = {};
  for (const campo of ['implementador', 'verificador']) {
    const rol = parsearRol(cfg[campo], campo);
    if (!rol.ok) return { ok: false, motivo: rol.motivo };
    roles[campo] = rol.rol;
  }
  if (mismoModelo(roles)) {
    return {
      ok: false,
      motivo: 'configuracion: el verificador no puede ser el mismo modelo que el implementador',
    };
  }

  if (
    !Array.isArray(cfg.permitidos) ||
    cfg.permitidos.length === 0 ||
    cfg.permitidos.some((p) => typeof p !== 'string' || p.trim().length === 0)
  ) {
    return { ok: false, motivo: 'configuracion: falta el campo permitidos' };
  }

  let maxCorrecciones = 2;
  if (cfg.maxCorrecciones !== undefined) {
    if (!Number.isInteger(cfg.maxCorrecciones) || cfg.maxCorrecciones < 0) {
      return { ok: false, motivo: 'configuracion: maxCorrecciones debe ser un entero >= 0' };
    }
    maxCorrecciones = cfg.maxCorrecciones;
  }

  let timeoutMinutos = 60;
  if (cfg.timeoutMinutos !== undefined) {
    if (!Number.isInteger(cfg.timeoutMinutos) || cfg.timeoutMinutos <= 0) {
      return { ok: false, motivo: 'configuracion: timeoutMinutos debe ser un entero > 0' };
    }
    timeoutMinutos = cfg.timeoutMinutos;
  }

  let respaldo = null;
  if (cfg.respaldo !== undefined) {
    const parseado = parsearRespaldo(cfg.respaldo);
    if (!parseado.ok) return { ok: false, motivo: parseado.motivo };
    respaldo = parseado.par;
  }

  let reservaRevision = RESERVA_REVISION_DEFECTO;
  if (cfg.reservaRevision !== undefined) {
    if (!esFraccionValida(cfg.reservaRevision)) {
      return { ok: false, motivo: MOTIVO_RESERVA_INVALIDA };
    }
    reservaRevision = cfg.reservaRevision;
  }

  let costoEstimadoBloque = COSTO_ESTIMADO_BLOQUE_DEFECTO;
  if (cfg.costoEstimadoBloque !== undefined) {
    if (!esFraccionValida(cfg.costoEstimadoBloque)) {
      return { ok: false, motivo: MOTIVO_COSTO_INVALIDO };
    }
    costoEstimadoBloque = cfg.costoEstimadoBloque;
  }

  let cuotaMinima = CUOTA_MINIMA_DEFECTO;
  if (cfg.cuotaMinima !== undefined) {
    if (!esFraccionValida(cfg.cuotaMinima)) {
      return { ok: false, motivo: 'configuracion: cuotaMinima debe ser un numero > 0 y < 1' };
    }
    cuotaMinima = cfg.cuotaMinima;
  }

  let esperaCuotaMaxMinutos = ESPERA_CUOTA_MAX_MINUTOS_DEFECTO;
  if (cfg.esperaCuotaMaxMinutos !== undefined) {
    if (!Number.isInteger(cfg.esperaCuotaMaxMinutos) || cfg.esperaCuotaMaxMinutos < 0) {
      return { ok: false, motivo: 'configuracion: esperaCuotaMaxMinutos debe ser un entero >= 0' };
    }
    esperaCuotaMaxMinutos = cfg.esperaCuotaMaxMinutos;
  }

  let pruebasVerificador = null;
  if (cfg.pruebasVerificador !== undefined && cfg.pruebasVerificador !== null) {
    if (typeof cfg.pruebasVerificador !== 'string') {
      return { ok: false, motivo: 'configuracion: pruebasVerificador debe ser texto o null' };
    }
    const norm = normalizarRuta(cfg.pruebasVerificador.trim()).replace(/\/+$/, '');
    pruebasVerificador = norm || null;
  }

  let ignorar = [];
  if (cfg.ignorar !== undefined) {
    if (
      !Array.isArray(cfg.ignorar) ||
      cfg.ignorar.some((p) => typeof p !== 'string' || p.trim().length === 0)
    ) {
      return { ok: false, motivo: 'configuracion: ignorar debe ser un arreglo de globs' };
    }
    ignorar = cfg.ignorar;
  }

  let permisosAgy = null;
  let ajustesAgy = null;
  if (cfg.permisosAgy !== undefined) {
    const parseado = parsearPermisosAgy(cfg.permisosAgy, bloqueDir);
    if (!parseado.ok) return { ok: false, motivo: parseado.motivo };
    permisosAgy = parseado.ruta;
    ajustesAgy = parseado.ajustes;
  }

  const instruccionCruda = fs.readFileSync(path.join(bloqueDir, 'instruccion.md'), 'utf8');
  if (!quitarBom(instruccionCruda).trimStart().startsWith('[MODO EJECUTOR]')) {
    return { ok: false, motivo: 'configuracion: instruccion.md no empieza con [MODO EJECUTOR]' };
  }

  const criteriosContenido = fs.readFileSync(path.join(bloqueDir, 'criterios.md'), 'utf8');
  const { ids, repetidos } = extraerIdsCriterios(criteriosContenido);
  if (ids.length === 0) {
    return { ok: false, motivo: 'configuracion: criterios.md no tiene criterios con id (- C1: ...)' };
  }
  if (repetidos.length > 0) {
    return { ok: false, motivo: `configuracion: ids de criterios repetidos: ${repetidos.join(', ')}` };
  }

  const repoAbs = path.resolve(cfg.repo);
  if (!fs.existsSync(repoAbs) || !fs.statSync(repoAbs).isDirectory()) {
    return { ok: false, motivo: `configuracion: repo no es un repositorio git: ${cfg.repo}` };
  }
  const topRes = ejecutarGit(repoAbs, ['rev-parse', '--show-toplevel']);
  if (topRes.error || topRes.status !== 0) {
    return { ok: false, motivo: `configuracion: repo no es un repositorio git: ${cfg.repo}` };
  }
  const headRes = ejecutarGit(repoAbs, ['rev-parse', 'HEAD']);
  if (headRes.error || headRes.status !== 0) {
    return { ok: false, motivo: `configuracion: repo sin commits (no hay HEAD): ${cfg.repo}` };
  }

  const rutaInstruccion = path.join(bloqueDir, 'instruccion.md');
  const plantilla = fs.readFileSync(RUTA_PLANTILLA_VERIFICADOR, 'utf8');
  let verificacionMd;
  try {
    verificacionMd = generarVerificacionMd({
      plantilla,
      bloque: bloqueNombre,
      rutaInstruccion,
      pruebasVerificador,
      permitidos: cfg.permitidos,
      comandoPrueba: cfg.comandoPrueba,
      criteriosContenido,
    });
  } catch (err) {
    return { ok: false, motivo: err.message };
  }

  return {
    ok: true,
    config: {
      repo: repoAbs,
      implementador: roles.implementador,
      verificador: roles.verificador,
      respaldo,
      reservaRevision,
      costoEstimadoBloque,
      cuotaMinima,
      esperaCuotaMaxMinutos,
      permitidos: cfg.permitidos,
      ignorar,
      permisosAgy,
      ajustesAgy,
      pruebasVerificador,
      comandoPrueba: cfg.comandoPrueba,
      maxCorrecciones,
      timeoutMinutos,
      criteriosIds: ids,
      criteriosTextos: extraerTextoCriterios(criteriosContenido),
      verificacionMd,
    },
  };
}

function calcularRutaExcluidaBloque(repo, bloqueDir) {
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

function leerHead(repo) {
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

function tomarInstantanea(repo, rutaExcluidaBloque, globsIgnorar = []) {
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

export function resolverComando(nombreEnv, comandoDefecto, args) {
  const valor = process.env[nombreEnv];
  if (!valor) {
    return { ok: true, cmd: comandoDefecto, args };
  }
  const esScript = /\.(mjs|js|cjs)$/i.test(valor);
  const pareceRuta = path.isAbsolute(valor) || valor.includes('/') || valor.includes('\\');
  if (esScript || pareceRuta) {
    // Relativa a la carpeta desde donde se lanzo ciclo.mjs, no al repo del
    // bloque: el proceso se lanza con cwd en el repo, que es otro directorio.
    const ruta = path.resolve(valor);
    if (!fs.existsSync(ruta)) {
      return { ok: false, motivo: `${nombreEnv} apunta a un archivo inexistente: ${ruta}` };
    }
    if (esScript) return { ok: true, cmd: process.execPath, args: [ruta, ...args] };
    return { ok: true, cmd: ruta, args };
  }
  return { ok: true, cmd: valor, args };
}

function resolverComandoAgy(argsAgy) {
  return resolverComando('CICLO_AGY', 'agy', argsAgy);
}

function resolverComandoClaude(argsClaude) {
  return resolverComando('CICLO_CLAUDE', 'claude', argsClaude);
}

function rutaOpencodePorDefecto() {
  if (process.platform === 'win32' && process.env.APPDATA) {
    const exe = path.join(
      process.env.APPDATA,
      'npm',
      'node_modules',
      '@opencode',
      'cli',
      'bin',
      'opencode.exe',
    );
    if (fs.existsSync(exe)) return exe;
  }
  return 'opencode';
}

function resolverComandoOpencode(argsOpencode) {
  if (process.env.CICLO_OPENCODE) return resolverComando('CICLO_OPENCODE', 'opencode', argsOpencode);
  return { ok: true, cmd: rutaOpencodePorDefecto(), args: argsOpencode };
}

// ---------------------------------------------------------------------------
// Cupo de NaN: configuracion, periodo, key, consulta y evaluacion
// ---------------------------------------------------------------------------

function resolverRutaCupoNan() {
  return process.env.CICLO_CUPO_NAN || RUTA_CUPO_NAN_DEFECTO;
}

function motivoCupoInvalido(campo) {
  return `cupo NaN: configuracion invalida (${campo})`;
}

const HORA_RENOVACION_NAN_DEFECTO = '00:00';

function esHoraUtcValida(valor) {
  return typeof valor === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(valor);
}

/**
 * Lee y valida el archivo de cupo de NaN (CICLO_CUPO_NAN o estado/cupo-nan.json).
 */
export function leerConfiguracionCupoNan() {
  const ruta = resolverRutaCupoNan();
  let esArchivo = false;
  try {
    esArchivo = fs.statSync(ruta).isFile();
  } catch {
    esArchivo = false;
  }
  if (!esArchivo) return { ok: false, motivo: `cupo NaN: no existe ${ruta}` };

  let datos;
  try {
    datos = JSON.parse(quitarBom(fs.readFileSync(ruta, 'utf8')));
  } catch {
    return { ok: false, motivo: `cupo NaN: ${ruta} no es JSON valido` };
  }

  if (
    !esObjetoPlano(datos) ||
    !Number.isInteger(datos.diaRenovacion) ||
    datos.diaRenovacion < 1 ||
    datos.diaRenovacion > 31
  ) {
    return { ok: false, motivo: motivoCupoInvalido('diaRenovacion') };
  }

  let margen = MARGEN_NAN_DEFECTO;
  if (datos.margen !== undefined) {
    if (!esFraccionValida(datos.margen)) return { ok: false, motivo: motivoCupoInvalido('margen') };
    margen = datos.margen;
  }

  let horaRenovacionUtc = HORA_RENOVACION_NAN_DEFECTO;
  if (datos.horaRenovacionUtc !== undefined) {
    if (!esHoraUtcValida(datos.horaRenovacionUtc)) {
      return { ok: false, motivo: motivoCupoInvalido('horaRenovacionUtc') };
    }
    horaRenovacionUtc = datos.horaRenovacionUtc;
  }

  if (!esObjetoPlano(datos.modelos) || Object.keys(datos.modelos).length === 0) {
    return { ok: false, motivo: motivoCupoInvalido('modelos') };
  }

  const modelos = {};
  for (const [id, limite] of Object.entries(datos.modelos)) {
    if (!Number.isInteger(limite) || limite <= 0) {
      return { ok: false, motivo: motivoCupoInvalido(`modelos.${id}`) };
    }
    modelos[id] = limite;
  }

  return {
    ok: true,
    ruta,
    config: { diaRenovacion: datos.diaRenovacion, margen, modelos },
    horaRenovacionUtc,
  };
}

function formatearFechaUtc(anio, mes, dia) {
  const dos = (n) => String(n).padStart(2, '0');
  return `${anio}-${dos(mes)}-${dos(dia)}`;
}

function diasEnMesUtc(anio, mes) {
  return new Date(Date.UTC(anio, mes, 0)).getUTCDate();
}

function diaRenovacionEnMes(anio, mes, diaRenovacion) {
  return Math.min(diaRenovacion, diasEnMesUtc(anio, mes));
}

// Instante (ms) de la renovacion de un mes: el dia recortado al ultimo del mes,
// a la hora configurada, en UTC.
function instanteRenovacionUtc(anio, mes, diaRenovacion, horaRenovacionUtc) {
  const [horas, minutos] = horaRenovacionUtc.split(':').map(Number);
  return Date.UTC(anio, mes - 1, diaRenovacionEnMes(anio, mes, diaRenovacion), horas, minutos, 0, 0);
}

/**
 * Devuelve en AAAA-MM-DD (UTC) la renovacion del cupo de NaN mas reciente que
 * no es posterior a ahora. Un dia 31 se recorta al ultimo dia de cada mes. La
 * renovacion ocurre a la hora indicada (por defecto, medianoche UTC).
 */
export function inicioPeriodoNan(ahoraMs, diaRenovacion, horaRenovacionUtc = HORA_RENOVACION_NAN_DEFECTO) {
  const fecha = new Date(ahoraMs);
  let anio = fecha.getUTCFullYear();
  let mes = fecha.getUTCMonth() + 1;
  if (ahoraMs >= instanteRenovacionUtc(anio, mes, diaRenovacion, horaRenovacionUtc)) {
    return formatearFechaUtc(anio, mes, diaRenovacionEnMes(anio, mes, diaRenovacion));
  }
  mes -= 1;
  if (mes === 0) {
    mes = 12;
    anio -= 1;
  }
  return formatearFechaUtc(anio, mes, diaRenovacionEnMes(anio, mes, diaRenovacion));
}

export function proximaRenovacionNan(ahoraMs, diaRenovacion, horaRenovacionUtc = HORA_RENOVACION_NAN_DEFECTO) {
  const fecha = new Date(ahoraMs);
  let anio = fecha.getUTCFullYear();
  let mes = fecha.getUTCMonth() + 1;
  if (ahoraMs >= instanteRenovacionUtc(anio, mes, diaRenovacion, horaRenovacionUtc)) {
    mes += 1;
    if (mes === 13) {
      mes = 1;
      anio += 1;
    }
  }
  return formatearFechaUtc(anio, mes, diaRenovacionEnMes(anio, mes, diaRenovacion));
}

// El primer texto que empieza con sk- en el arbol JSON, en orden de aparicion.
function buscarKeyNan(valor) {
  if (typeof valor === 'string') return valor.startsWith('sk-') ? valor : null;
  if (Array.isArray(valor)) {
    for (const item of valor) {
      const key = buscarKeyNan(item);
      if (key) return key;
    }
    return null;
  }
  if (esObjetoPlano(valor)) {
    for (const item of Object.values(valor)) {
      const key = buscarKeyNan(item);
      if (key) return key;
    }
  }
  return null;
}

// Credenciales de NaN de la lista de auth export, primero las activas y en el orden recibido.
function credencialesNanDeLista(datos) {
  const deNan = datos.filter((item) => esObjetoPlano(item) && item.integrationID === 'nan');
  if (deNan.length === 0) return null;
  return [...deNan.filter((item) => item.active === true), ...deNan.filter((item) => item.active !== true)];
}

async function leerKeyNan() {
  const envKey = process.env.NAN_API_KEY;
  if (typeof envKey === 'string' && envKey.trim() !== '') {
    return { ok: true, key: envKey.trim() };
  }

  const resuelto = resolverComandoOpencode(['auth', 'export', '--standalone']);
  if (!resuelto.ok) {
    return { ok: false, motivo: `cupo NaN: no se pudo leer la key de NaN (${resuelto.motivo})` };
  }
  const proc = await ejecutarProcesoConLimite({
    cmd: resuelto.cmd,
    args: resuelto.args,
    shell: false,
    cwd: process.cwd(),
    limiteMs: LIMITE_AUTH_NAN_MS,
  });
  if (proc.spawnError) {
    return { ok: false, motivo: `cupo NaN: no se pudo leer la key de NaN (${proc.spawnError})` };
  }
  if (proc.timedOut) return { ok: false, motivo: 'cupo NaN: opencode auth export no respondio a tiempo' };
  if (proc.exitCode !== 0) {
    return { ok: false, motivo: `cupo NaN: opencode auth export termino con codigo ${proc.exitCode}` };
  }

  let datos;
  try {
    datos = JSON.parse(quitarBom(proc.stdout).trim());
  } catch {
    return { ok: false, motivo: 'cupo NaN: opencode auth export no devolvio JSON valido' };
  }
  let credenciales;
  if (Array.isArray(datos)) {
    credenciales = credencialesNanDeLista(datos);
    if (!credenciales) {
      return { ok: false, motivo: 'cupo NaN: opencode auth export no trae una credencial de nan' };
    }
  } else if (esObjetoPlano(datos) && Object.hasOwn(datos, 'nan')) {
    credenciales = [datos.nan];
  } else {
    return { ok: false, motivo: 'cupo NaN: opencode auth export no trae una credencial de nan' };
  }
  for (const credencial of credenciales) {
    const key = buscarKeyNan(credencial);
    if (key) return { ok: true, key };
  }
  return { ok: false, motivo: 'cupo NaN: opencode auth export no trae una key sk-' };
}

function urlBaseNan() {
  const valor = process.env.CICLO_NAN_URL;
  const base = typeof valor === 'string' && valor.trim() !== '' ? valor.trim() : URL_NAN_DEFECTO;
  return base.replace(/\/+$/, '');
}

function limiteConsultaNanMs() {
  const crudo = process.env.CICLO_TIMEOUT_CUPO_NAN_MS;
  if (crudo !== undefined && crudo !== '') {
    const ms = Number(crudo);
    if (Number.isFinite(ms) && ms > 0) return Math.min(Math.floor(ms), LIMITE_CONSULTA_NAN_MS);
  }
  return LIMITE_CONSULTA_NAN_MS;
}

async function consultarUsoNan(key, periodoDesde) {
  const url = `${urlBaseNan()}/v1/usage?start_date=${encodeURIComponent(periodoDesde)}`;
  const limiteMs = limiteConsultaNanMs();
  const controlador = new AbortController();
  const temporizador = setTimeout(() => controlador.abort(), limiteMs);
  try {
    const respuesta = await fetch(url, {
      headers: { Authorization: `Bearer ${key}` },
      signal: controlador.signal,
    });
    if (respuesta.status !== 200) {
      return { ok: false, motivo: `cupo NaN: la consulta respondio HTTP ${respuesta.status}` };
    }
    let datos;
    try {
      datos = await respuesta.json();
    } catch {
      return { ok: false, motivo: 'cupo NaN: la respuesta no es JSON valido' };
    }
    if (!esObjetoPlano(datos)) {
      return { ok: false, motivo: 'cupo NaN: la respuesta no es un objeto JSON' };
    }
    return { ok: true, respuesta: datos };
  } catch (err) {
    if (controlador.signal.aborted) {
      return { ok: false, motivo: `cupo NaN: la consulta supero ${limiteMs / 1000} s` };
    }
    return { ok: false, motivo: `cupo NaN: error de red (${err?.name ?? 'Error'})` };
  } finally {
    clearTimeout(temporizador);
  }
}

function tokensUsadosNan(respuesta, id) {
  const porModelo = respuesta?.totals?.by_model;
  if (Array.isArray(porModelo)) {
    let total = 0;
    for (const item of porModelo) {
      if (item?.model === id && Number.isFinite(item.total_tokens)) total += item.total_tokens;
    }
    return total;
  }
  const datos = Array.isArray(respuesta?.data) ? respuesta.data : [];
  let total = 0;
  for (const item of datos) {
    if (item?.model === id && Number.isFinite(item.total_tokens)) total += item.total_tokens;
  }
  return total;
}

function idNanDesdeValor(valor) {
  if (typeof valor === 'string') {
    const id = valor.replace(/^nan\//, '').split('#')[0];
    return id || null;
  }
  if (esObjetoPlano(valor) && typeof valor.modelo === 'string') return idNanDesdeValor(valor.modelo);
  return null;
}

function idsNanParaEvaluar(modelos) {
  const crudos = Array.isArray(modelos)
    ? modelos
    : esObjetoPlano(modelos)
      ? [modelos.implementador, modelos.verificador]
      : [];
  const ids = [];
  for (const crudo of crudos) {
    const id = idNanDesdeValor(crudo);
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/**
 * Evalua el cupo de los modelos `nan/<id>` del par contra el uso que informa NaN.
 * Usa respaldo si a algun modelo le queda menos que el margen, o si falta su limite.
 */
export function evaluarCupoNan({ respuesta = null, config, modelos }) {
  const margen = config?.margen ?? MARGEN_NAN_DEFECTO;
  const ids = idsNanParaEvaluar(modelos);
  const porModelo = {};
  const bajos = [];

  for (const id of ids) {
    const limite = config?.modelos?.[id];
    if (!Number.isInteger(limite) || limite <= 0) {
      return {
        margen,
        modelos: porModelo,
        usarRespaldo: true,
        motivo: `cupo NaN: sin limite para ${id}`,
      };
    }
    const usados = tokensUsadosNan(respuesta, id);
    const restante = 1 - usados / limite;
    porModelo[id] = { usados, limite, restante };
    if (restante < margen) bajos.push({ id, restante });
  }

  const motivo =
    bajos.length > 0
      ? `cupo NaN: ${bajos[0].id} con ${porcentaje(bajos[0].restante)} restante (margen ${porcentaje(margen)})`
      : '';
  return { margen, modelos: porModelo, usarRespaldo: bajos.length > 0, motivo };
}

function modelosNanDelPar(par) {
  const ids = [];
  for (const campo of ['implementador', 'verificador']) {
    const rol = par?.[campo];
    if (rol?.motor !== 'opencode' || typeof rol.modelo !== 'string' || !rol.modelo.startsWith('nan/')) {
      continue;
    }
    const id = rol.modelo.slice('nan/'.length).split('#')[0];
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

async function leerCupoNan(modelos) {
  const conf = leerConfiguracionCupoNan();
  if (!conf.ok) return { ok: false, motivo: conf.motivo };

  const ahoraMs = resolverAhoraMs();
  const periodoDesde = inicioPeriodoNan(
    ahoraMs,
    conf.config.diaRenovacion,
    conf.horaRenovacionUtc,
  );
  const key = await leerKeyNan();
  if (!key.ok) return { ok: false, motivo: key.motivo };

  const uso = await consultarUsoNan(key.key, periodoDesde);
  if (!uso.ok) return { ok: false, motivo: uso.motivo };

  const ids = modelos === null ? Object.keys(conf.config.modelos) : modelos;
  const evaluacion = evaluarCupoNan({ respuesta: uso.respuesta, config: conf.config, modelos: ids });
  return { ok: true, periodoDesde, horaRenovacionUtc: conf.horaRenovacionUtc, config: conf.config, evaluacion };
}


/**
 * Arma el JSON de OPENCODE_CONFIG_CONTENT: niega todo acceso externo y solo
 * deja leer la carpeta del bloque, y niega la web. Se suma a la configuracion
 * global (la ultima regla que coincide gana).
 */
export function contenidoConfigOpencode(bloqueDir) {
  const carpeta = normalizarRuta(bloqueDir).replace(/\/+$/, '');
  return JSON.stringify({
    permissions: [
      { action: 'external_directory', resource: '*', effect: 'deny' },
      { action: 'external_directory', resource: `${carpeta}/*`, effect: 'allow' },
      { action: 'webfetch', resource: '*', effect: 'deny' },
      { action: 'websearch', resource: '*', effect: 'deny' },
    ],
  });
}

function resolverLimiteMs(nombreEnv, minutos) {
  const crudo = process.env[nombreEnv];
  if (crudo !== undefined && crudo !== '') {
    const ms = Number(crudo);
    if (Number.isFinite(ms) && ms > 0) {
      return Math.min(Math.floor(ms), 2147483647);
    }
  }
  return Math.min(minutos * 60 * 1000, 2147483647);
}

function matarArbolPid(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  } else {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Ignorar si ya termino
    }
  }
}

function matarArbolProceso(child) {
  if (!child || child.pid === undefined) return;
  matarArbolPid(child.pid);
}

function escaparComillasSimplesPowerShell(texto) {
  return String(texto).replace(/'/g, "''");
}

function cuerpoListaPowerShell() {
  return [
    'function ListaProcesos {',
    '  $lista = @(Get-CimInstance Win32_Process | ForEach-Object {',
    '    [pscustomobject]@{',
    '      pid = [int]$_.ProcessId;',
    '      ppid = [int]$_.ParentProcessId;',
    '      nombre = [string]$_.Name;',
    '      comando = if ($_.CommandLine) { [string]$_.CommandLine } else { "" };',
    '      inicioMs = if ($_.CreationDate) { [long]([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } else { 0 }',
    '    }',
    '  })',
    '  return (ConvertTo-Json -InputObject $lista -Compress -Depth 3)',
    '}',
  ].join('\n');
}

function scriptObservadorPowerShell(pollMs, rutaDisparo) {
  const disparo = escaparComillasSimplesPowerShell(rutaDisparo);
  return `${cuerpoListaPowerShell()}
$trigger = '${disparo}'
$ErrorActionPreference = 'Stop'
while ($true) {
  $fin = [DateTimeOffset]::Now.AddMilliseconds(${pollMs})
  while ([DateTimeOffset]::Now -lt $fin) {
    if (Test-Path -LiteralPath $trigger) {
      [Console]::Out.WriteLine("FINAL " + (ListaProcesos))
      [Console]::Out.Flush()
      exit 0
    }
    Start-Sleep -Milliseconds 25
  }
  [Console]::Out.WriteLine((ListaProcesos))
  [Console]::Out.Flush()
}`;
}

function scriptObservadorUnix() {
  return String.raw`const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const trigger = process.argv[1];
const pollMs = Number(process.argv[2]);
function lista() {
  let salida = '';
  try {
    salida = execFileSync('ps', ['-eo', 'pid=,ppid=,comm=,args=,etimes='], {
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 10 * 1024 * 1024,
    });
  } catch {
    return null;
  }
  const ahora = Date.now();
  const procesos = [];
  for (const linea of salida.split(/\r?\n/)) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*?)\s+(\d+)\s*$/.exec(linea);
    if (!m) continue;
    procesos.push({
      pid: Number(m[1]),
      ppid: Number(m[2]),
      nombre: m[3],
      comando: m[4],
      inicioMs: ahora - Number(m[5]) * 1000,
    });
  }
  return procesos;
}
function escribir(procesos) {
  if (procesos === null) return;
  process.stdout.write(JSON.stringify(procesos) + '\n');
}
while (true) {
  const fin = Date.now() + pollMs;
  let terminar = false;
  while (Date.now() < fin) {
    if (fs.existsSync(trigger)) {
      terminar = true;
      break;
    }
    const pausa = Math.max(5, Math.min(25, fin - Date.now()));
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pausa);
  }
  if (terminar) {
    const finales = lista();
    if (finales !== null) process.stdout.write('FINAL ' + JSON.stringify(finales) + '\n');
    process.exit(0);
  }
  escribir(lista());
}`;
}

// CICLO_PROCESOS_CMD permite sustituir el observador en las pruebas: un .mjs se
// ejecuta con node y cualquier otro valor se usa tal cual, siempre con la ruta
// de disparo y el intervalo como argumentos. El valor `ninguno` apaga el
// observador: no se arranca ningun proceso y no se cierra nada.
function observacionProcesosDesactivada() {
  return process.env.CICLO_PROCESOS_CMD === 'ninguno';
}

function resolverComandoObservadorProcesos(pollMs, rutaDisparo) {
  const override = process.env.CICLO_PROCESOS_CMD;
  if (override !== undefined && override !== '') {
    if (/\.(mjs|js|cjs)$/i.test(override)) {
      if (!fs.existsSync(override)) {
        return { ok: false, motivo: `CICLO_PROCESOS_CMD apunta a un archivo inexistente: ${override}` };
      }
      return { ok: true, cmd: process.execPath, args: [override, rutaDisparo, String(pollMs)] };
    }
    return { ok: true, cmd: override, args: [rutaDisparo, String(pollMs)] };
  }
  if (process.platform === 'win32') {
    return {
      ok: true,
      cmd: 'powershell.exe',
      args: ['-NoProfile', '-NonInteractive', '-Command', scriptObservadorPowerShell(pollMs, rutaDisparo)],
    };
  }
  return { ok: true, cmd: process.execPath, args: ['-e', scriptObservadorUnix(), rutaDisparo, String(pollMs)] };
}

function esperarConLimite(promesa, limiteMs) {
  return new Promise((resolve) => {
    let resuelto = false;
    const timer = setTimeout(() => {
      if (resuelto) return;
      resuelto = true;
      resolve(null);
    }, limiteMs);
    promesa.then((valor) => {
      if (resuelto) return;
      resuelto = true;
      clearTimeout(timer);
      resolve(valor);
    });
  });
}

/**
 * Arranca el observador de procesos: un solo proceso que repite la consulta y
 * escribe una linea JSON por vuelta. `finalizar` le pide la ultima foto y lo cierra.
 */
function iniciarObservadorProcesos(pollMs) {
  if (observacionProcesosDesactivada()) {
    return {
      ok: true,
      desactivado: true,
      motivo: () => '',
      vistos: [],
      finalizar: async () => null,
      detener: async () => {},
    };
  }

  contadorObservadores += 1;
  const rutaDisparo = path.join(
    os.tmpdir(),
    `ciclo-procesos-${process.pid}-${Date.now()}-${contadorObservadores}.trigger`,
  );
  try {
    fs.rmSync(rutaDisparo, { force: true });
  } catch {
    // No existia
  }

  const resuelto = resolverComandoObservadorProcesos(pollMs, rutaDisparo);
  if (!resuelto.ok) {
    return {
      ok: false,
      motivo: () => resuelto.motivo,
      vistos: [],
      finalizar: async () => null,
      detener: async () => {},
    };
  }

  let child;
  try {
    child = spawn(resuelto.cmd, resuelto.args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    return {
      ok: false,
      motivo: () => err.message,
      vistos: [],
      finalizar: async () => null,
      detener: async () => {},
    };
  }

  const vistos = [];
  const clavesVistas = new Set();
  const agregarLista = (lista) => {
    for (const proceso of lista) {
      const clave = `${proceso.pid}:${proceso.inicioMs}`;
      if (clavesVistas.has(clave)) continue;
      clavesVistas.add(clave);
      vistos.push(proceso);
    }
  };

  let buffer = '';
  let stderr = '';
  let motivoFallo = null;
  let finales = null;
  let finalRecibido = false;
  let cerrado = false;
  let resolverFinal = null;
  let resolverCierre = null;
  const promesaFinal = new Promise((resolve) => {
    resolverFinal = resolve;
  });
  const promesaCierre = new Promise((resolve) => {
    resolverCierre = resolve;
  });

  child.stdout?.setEncoding('utf8');
  child.stdout?.on('data', (chunk) => {
    buffer += chunk;
    let corte;
    while ((corte = buffer.indexOf('\n')) !== -1) {
      const linea = buffer.slice(0, corte).replace(/\r$/, '');
      buffer = buffer.slice(corte + 1);
      if (!linea.trim()) continue;
      if (linea.startsWith('FINAL ')) {
        const lista = parsearListaProcesos(linea.slice(6));
        if (lista === null) {
          if (!motivoFallo) motivoFallo = 'la lista final de procesos no se entiende';
        } else {
          finales = lista;
          finalRecibido = true;
          if (resolverFinal) resolverFinal(finales);
        }
        continue;
      }
      const lista = parsearListaProcesos(linea);
      if (lista === null) {
        if (!motivoFallo) motivoFallo = 'la lista de procesos no se entiende';
        continue;
      }
      agregarLista(lista);
    }
  });

  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (chunk) => {
    stderr += chunk;
    if (stderr.length > 4000) stderr = stderr.slice(-4000);
  });

  child.on('error', (err) => {
    if (!motivoFallo) motivoFallo = err.message;
  });

  child.on('close', () => {
    cerrado = true;
    if (!finalRecibido && resolverFinal) {
      finalRecibido = true;
      resolverFinal(null);
    }
    if (resolverCierre) resolverCierre();
  });

  const motivo = () => {
    if (motivoFallo) return motivoFallo;
    const ultima = stderr.trim().split(/\r?\n/).filter(Boolean).at(-1);
    return ultima ?? '';
  };

  const detener = async () => {
    try {
      fs.rmSync(rutaDisparo, { force: true });
    } catch {
      // Se borra al salir
    }
    if (!cerrado && child.pid) matarArbolPid(child.pid);
    await esperarConLimite(promesaCierre, 2500);
  };

  const finalizar = async () => {
    if (cerrado) {
      await detener();
      return finalRecibido ? finales : null;
    }
    try {
      fs.writeFileSync(rutaDisparo, 'fin', 'utf8');
    } catch (err) {
      if (!motivoFallo) motivoFallo = err.message;
      await detener();
      return null;
    }
    const limite = Math.max(10000, pollMs * 2 + 5000);
    const recibido = await esperarConLimite(promesaFinal, limite);
    await detener();
    if (recibido === null) {
      if (!motivoFallo) motivoFallo = 'el observador no respondio';
      return null;
    }
    return recibido;
  };

  return { ok: true, vistos, finalizar, detener, motivo };
}

function ejecutarProcesoConLimite({ cmd, args, shell = false, cwd, limiteMs, env }) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let combinada = '';
    let settled = false;
    let timedOut = false;
    let timer = null;
    let forceTimer = null;

    const finalizar = (resultado) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (forceTimer) clearTimeout(forceTimer);
      resolve(resultado);
    };

    let child;
    try {
      const opciones = { shell, cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] };
      if (env !== undefined) opciones.env = env;
      child = args ? spawn(cmd, args, opciones) : spawn(cmd, opciones);
    } catch (err) {
      finalizar({
        spawnError: err.message,
        timedOut: false,
        exitCode: null,
        stdout: '',
        stderr: '',
        combinada: '',
        pid: null,
      });
      return;
    }

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');

    timer = setTimeout(() => {
      timedOut = true;
      matarArbolProceso(child);
      forceTimer = setTimeout(() => {
        child.stdout?.destroy();
        child.stderr?.destroy();
        finalizar({
          spawnError: null,
          timedOut: true,
          exitCode: null,
          stdout,
          stderr,
          combinada,
          pid: child.pid ?? null,
        });
      }, 500);
      forceTimer.unref();
    }, limiteMs);

    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      combinada += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
      combinada += chunk;
    });

    child.on('error', (err) => {
      finalizar({
        spawnError: err.message,
        timedOut,
        exitCode: null,
        stdout,
        stderr,
        combinada,
        pid: child.pid ?? null,
      });
    });

    child.on('close', (code) => {
      finalizar({
        spawnError: null,
        timedOut,
        exitCode: timedOut ? null : (code ?? 1),
        stdout,
        stderr,
        combinada,
        pid: child.pid ?? null,
      });
    });
  });
}

function ejecutarMotor({ motor, args, cwd, timeoutMinutos, env }) {
  const resuelto =
    motor === 'claude'
      ? resolverComandoClaude(args)
      : motor === 'opencode'
        ? resolverComandoOpencode(args)
        : resolverComandoAgy(args);
  if (!resuelto.ok) {
    return Promise.resolve({
      spawnError: resuelto.motivo,
      timedOut: false,
      exitCode: null,
      stdout: '',
      stderr: '',
    });
  }
  return ejecutarProcesoConLimite({
    cmd: resuelto.cmd,
    args: resuelto.args,
    shell: false,
    cwd,
    env,
    limiteMs: resolverLimiteMs('CICLO_TIMEOUT_AGY_MS', timeoutMinutos + 10),
  });
}

function dormir(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function porcentaje(fraccion) {
  return `${Math.round(fraccion * 1000) / 10} %`;
}

function numeroOnull(valor) {
  return typeof valor === 'number' && Number.isFinite(valor) ? valor : null;
}

/**
 * Convierte la salida JSON de `claude -p --output-format json` a la forma interna
 * que el script usa con agy.
 */
export function normalizarSalidaClaude(crudo) {
  if (!esObjetoPlano(crudo)) return null;
  const exito = crudo.is_error === false && crudo.subtype === 'success';
  const normalizada = {
    status: exito ? 'SUCCESS' : 'ERROR',
    conversation_id: typeof crudo.session_id === 'string' ? crudo.session_id : undefined,
    response: typeof crudo.result === 'string' ? crudo.result : undefined,
  };
  if (crudo.structured_output !== undefined && crudo.structured_output !== null) {
    normalizada.structured_output = crudo.structured_output;
  }
  return normalizada;
}

// Una linea JSON valida por evento; las lineas vacias, las que no son JSON y la
// ultima linea cortada a la mitad se ignoran.
function parsearEventosOpencode(stdout) {
  if (typeof stdout !== 'string' || stdout.length === 0) return [];
  const eventos = [];
  for (const linea of stdout.split(/\r?\n/)) {
    const limpia = linea.trim();
    if (!limpia) continue;
    try {
      const evento = JSON.parse(limpia);
      if (esObjetoPlano(evento)) eventos.push(evento);
    } catch {
      // Linea no JSON o ultima linea cortada: se ignora
    }
  }
  return eventos;
}

function sumarTokensOpencode(tokens, entrada) {
  const sumar = (clave, valor) => {
    if (typeof valor === 'number' && Number.isFinite(valor)) tokens[clave] += valor;
  };
  sumar('input', entrada?.input);
  sumar('output', entrada?.output);
  sumar('reasoning', entrada?.reasoning);
  sumar('cacheRead', entrada?.cache?.read);
}

function resumirEventosOpencode(eventos) {
  let sessionID = null;
  let texto = null;
  const tokens = { input: 0, output: 0, reasoning: 0, cacheRead: 0 };
  const errores = [];
  for (const evento of eventos) {
    const sesion =
      typeof evento.sessionID === 'string'
        ? evento.sessionID
        : typeof evento.part?.sessionID === 'string'
          ? evento.part.sessionID
          : null;
    if (sessionID === null && sesion) sessionID = sesion;
    if (evento.type === 'text' && typeof evento.part?.text === 'string') texto = evento.part.text;
    if (evento.type === 'step_finish') sumarTokensOpencode(tokens, evento.part?.tokens);
    if (evento.type === 'error') errores.push(evento);
  }
  return { sessionID, texto, tokens, errores };
}

/**
 * Parsea el JSONL de `opencode run --format json`: sesion, ultimo texto, tokens
 * sumados de los step_finish y eventos de error.
 */
export function parsearSalidaOpencode(stdout) {
  return resumirEventosOpencode(parsearEventosOpencode(stdout));
}

/**
 * Decide si un turno de opencode se corto por cuota. Solo mira el contenido de
 * cada error y el stderr: los metadatos del evento (timestamp, sessionID) traen
 * numeros que se confunden con un 429.
 */
export function sinCuotaOpencode({ errores, texto, stderr, exitCode }) {
  if (errores.length === 0 && !(exitCode !== 0 && !texto)) return false;
  const contenidos = errores
    .flatMap((evento) => [evento.error, evento.part?.error])
    .filter((valor) => valor !== undefined && valor !== null)
    .map((valor) => (typeof valor === 'string' ? valor : JSON.stringify(valor)));
  return REGEX_CUOTA_OPENCODE.test([...contenidos, stderr ?? ''].join('\n'));
}

function normalizarSalidaOpencode(resumen, proc) {
  return {
    status: proc.exitCode === 0 && resumen.errores.length === 0 ? 'SUCCESS' : 'ERROR',
    conversation_id: resumen.sessionID ?? undefined,
    response: resumen.texto ?? undefined,
  };
}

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
  return rutaDentroDe(ruta, alcance.repo) || rutaDentroDe(ruta, alcance.bloqueDir);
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

/**
 * Audita los tool_use de la salida de opencode: web, rutas fuera del repo y de
 * la carpeta del bloque, comandos de terminal que salen y permisos negados.
 */
export function auditarAccesosOpencode(eventos, { repo, bloqueDir } = {}) {
  const accesos = [];
  if (!Array.isArray(eventos)) return accesos;
  const alcance = { repo, bloqueDir };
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
    const rutaFuera =
      rutaDeInputFuera(input.filePath, alcance) || rutaDeInputFuera(input.path, alcance);
    const workdir = esTerminal && typeof input.workdir === 'string' ? input.workdir.trim() : '';
    const base = (workdir && rutaDesdeToken(workdir, repo)) || repo;
    const comandoFuera =
      esTerminal && (rutaDeInputFuera(workdir, alcance) || comandoSaleDelRepo(input.command, alcance, base));
    if (esWeb || rutaFuera || comandoFuera || negado) {
      accesos.push({ herramienta, detalle, negado });
    }
  }
  return accesos;
}

function extraerConsumo({
  turno,
  rol,
  proc,
  salidaCrudo,
  salidaNormalizada,
  duracionMs,
  costosPorSesion,
  tokensOpencode,
}) {
  const esClaude = rol.motor === 'claude';
  const esOpencode = rol.motor === 'opencode';
  const uso = esObjetoPlano(salidaCrudo?.usage) ? salidaCrudo.usage : {};
  let tokensEntrada;
  let tokensCache;
  let tokensSalida;
  let costoUsd = null;
  if (esOpencode) {
    tokensEntrada = tokensOpencode ? tokensOpencode.input : null;
    tokensCache = tokensOpencode ? tokensOpencode.cacheRead : null;
    tokensSalida = tokensOpencode ? tokensOpencode.output + tokensOpencode.reasoning : null;
  } else if (esClaude) {
    const a = numeroOnull(uso.input_tokens);
    const b = numeroOnull(uso.cache_creation_input_tokens);
    tokensEntrada = a === null && b === null ? null : (a ?? 0) + (b ?? 0);
    tokensCache = numeroOnull(uso.cache_read_input_tokens);
    costoUsd = numeroOnull(salidaCrudo?.total_cost_usd);
    const sesion = typeof salidaCrudo?.session_id === 'string' ? salidaCrudo.session_id : null;
    if (costoUsd !== null && sesion) {
      // total_cost_usd es acumulado por sesion: se resta el ultimo total visto.
      const previo = costosPorSesion.get(sesion);
      costosPorSesion.set(sesion, costoUsd);
      if (previo !== undefined) {
        const delta = Math.round((costoUsd - previo) * 1e7) / 1e7;
        if (delta >= 0) costoUsd = delta;
      }
    }
  } else {
    const fuente = Object.keys(uso).length > 0 ? uso : (salidaCrudo ?? {});
    tokensEntrada = numeroOnull(fuente.input_tokens);
    tokensCache = numeroOnull(fuente.cache_read_tokens);
  }
  if (!esOpencode) {
    const fuenteSalida = esClaude || Object.keys(uso).length > 0 ? uso : (salidaCrudo ?? {});
    tokensSalida = numeroOnull(fuenteSalida.output_tokens);
  }
  return {
    turno,
    motor: rol.motor,
    modelo: rol.modelo,
    effort: rol.effort ?? null,
    estado: proc.timedOut ? null : (salidaNormalizada?.status ?? null),
    tokensEntrada,
    tokensCache,
    tokensSalida,
    costoUsd,
    duracionSegundos: Math.round(duracionMs / 100) / 10,
    accionesNegadas: esClaude || esOpencode ? null : copiarAccionesNegadas(salidaCrudo),
  };
}

function copiarAccionesNegadas(salidaAgy) {
  return Array.isArray(salidaAgy?.denied_actions) ? structuredClone(salidaAgy.denied_actions) : [];
}

function nombreAccionNegada(accion) {
  const nombre = [accion?.display_name, accion?.action].find((v) => typeof v === 'string' && v.length > 0);
  return nombre ?? '?';
}

function resumenAccionesNegadas(negadas) {
  return `${negadas.length} (${negadas.map(nombreAccionNegada).join(', ')})`;
}

// Los comandos negados son texto libre: no deben leerse como un mensaje de cuota.
// Solo se excluye el contenido de `denied_actions`; el resto del stdout sigue contando.
export function textoParaCuotaAgy(stdout, stderr, salidaAgy) {
  const texto = typeof stdout === 'string' ? stdout : '';
  const error = typeof stderr === 'string' ? stderr : '';
  if (!esObjetoPlano(salidaAgy) || !Object.hasOwn(salidaAgy, 'denied_actions')) return `${texto}\n${error}`;
  const { denied_actions: _negadas, ...resto } = salidaAgy;
  const restoJson = JSON.stringify(resto);
  const ubicado = ultimoObjetoJsonConSpan(texto);
  if (!ubicado) return `${texto}\n${restoJson}\n${error}`;
  const exterior = `${texto.slice(0, ubicado.inicio)}\n${texto.slice(ubicado.fin + 1)}`;
  return `${exterior}\n${restoJson}\n${error}`;
}

/**
 * Lee `agy usage` y devuelve las fracciones del grupo que corresponde al modelo.
 */
async function leerCuotaAgy(modelo) {
  const resuelto = resolverComandoAgy(['usage', '--output-format', 'json']);
  if (!resuelto.ok) return { ok: false, motivo: resuelto.motivo };
  const proc = await ejecutarProcesoConLimite({
    cmd: resuelto.cmd,
    args: resuelto.args,
    shell: false,
    cwd: process.cwd(),
    limiteMs: 60000,
  });
  if (proc.spawnError) return { ok: false, motivo: proc.spawnError };
  if (proc.timedOut) return { ok: false, motivo: 'agy usage no respondio en 60 s' };
  if (proc.exitCode !== 0) return { ok: false, motivo: `agy usage termino con codigo ${proc.exitCode}` };
  const json = parsearSalidaAgy(proc.stdout);
  const grupos = json?.command?.data?.groups;
  if (!Array.isArray(grupos)) return { ok: false, motivo: 'agy usage sin grupos' };
  const clave = /^(claude-|gpt-)/i.test(modelo) ? 'claude' : 'gemini';
  const grupo = grupos.find((g) => typeof g?.name === 'string' && g.name.toLowerCase().includes(clave));
  if (!grupo) return { ok: false, motivo: `agy usage sin grupo ${clave}` };
  const buckets = Array.isArray(grupo.buckets) ? grupo.buckets : [];
  const buscar = (ventana) => {
    const b = buckets.find((x) => x?.window === ventana);
    if (!b || numeroOnull(b.remaining_fraction) === null) return null;
    return { fraccion: b.remaining_fraction, reset: typeof b.reset_time === 'string' ? b.reset_time : null };
  };
  const semanal = buscar('weekly');
  const cincoHoras = buscar('5h');
  if (!semanal && !cincoHoras) return { ok: false, motivo: `agy usage sin buckets en ${grupo.name}` };
  return { ok: true, grupo: grupo.name, semanal, cincoHoras };
}

function fechaLocal(ms) {
  const fecha = new Date(ms);
  const dos = (n) => String(n).padStart(2, '0');
  return `${fecha.getFullYear()}-${dos(fecha.getMonth() + 1)}-${dos(fecha.getDate())}`;
}

/**
 * Decide si el bloque corre con el par de respaldo segun el presupuesto diario de
 * Gemini: (cuota semanal al empezar el dia - reserva) / dias que faltan para el reset.
 * Los numeros que una regla no alcanza a calcular quedan en null.
 */
export function evaluarPresupuestoGemini({
  lectura,
  ahoraMs,
  reserva,
  minima,
  estadoDia,
  reservado = 0,
  costoEstimado = 0,
}) {
  const resultado = {
    usarRespaldo: false,
    motivo: '',
    presupuestoDia: null,
    gastadoHoy: null,
    reservado,
    costoEstimado,
    disponible: null,
    estadoDia,
  };
  const semanal = lectura?.semanal ?? null;
  if (!semanal) {
    return { ...resultado, motivo: 'presupuesto diario de Gemini: la lectura no trae cuota semanal' };
  }

  const fecha = fechaLocal(ahoraMs);
  if (!estadoDia || estadoDia.fecha !== fecha || estadoDia.reset !== semanal.reset) {
    const resetMs = typeof semanal.reset === 'string' ? Date.parse(semanal.reset) : Number.NaN;
    const nuevo = {
      fecha,
      reset: semanal.reset,
      inicioDia: semanal.fraccion,
      diasRestantes: Number.isFinite(resetMs) ? Math.max(1, Math.ceil((resetMs - ahoraMs) / MS_POR_DIA)) : null,
    };
    if (Array.isArray(estadoDia?.reservas)) {
      nuevo.reservas = [...estadoDia.reservas];
    }
    resultado.estadoDia = nuevo;
  }

  const { cincoHoras } = lectura;
  if (cincoHoras && cincoHoras.fraccion < minima) {
    return {
      ...resultado,
      usarRespaldo: true,
      motivo: `cuota de 5 h de Gemini en ${porcentaje(cincoHoras.fraccion)} (minimo ${porcentaje(minima)})`,
    };
  }

  resultado.disponible = semanal.fraccion - reserva;
  if (resultado.disponible <= 0) {
    return {
      ...resultado,
      usarRespaldo: true,
      motivo: `cuota semanal de Gemini en ${porcentaje(semanal.fraccion)}, dentro de la reserva de ${porcentaje(reserva)} para revisar PR`,
    };
  }

  const { inicioDia, diasRestantes } = resultado.estadoDia;
  if (diasRestantes === null) {
    return { ...resultado, motivo: 'presupuesto diario de Gemini: sin fecha de renovacion valida' };
  }

  resultado.presupuestoDia = (inicioDia - reserva) / diasRestantes;
  resultado.gastadoHoy = inicioDia - semanal.fraccion;
  const proyectado = resultado.gastadoHoy + reservado + costoEstimado;
  const cifras = `gastado hoy ${porcentaje(resultado.gastadoHoy)}, reservado ${porcentaje(reservado)} y este bloque ${porcentaje(costoEstimado)} de ${porcentaje(resultado.presupuestoDia)}`;
  if (proyectado >= resultado.presupuestoDia - 1e-9) {
    return { ...resultado, usarRespaldo: true, motivo: `presupuesto diario de Gemini agotado: ${cifras}` };
  }
  return { ...resultado, motivo: `presupuesto diario de Gemini: ${cifras}` };
}

function esReservaValida(valor) {
  return (
    esObjetoPlano(valor) &&
    typeof valor.bloque === 'string' &&
    valor.bloque.length > 0 &&
    Number.isInteger(valor.pid) &&
    valor.pid > 0 &&
    typeof valor.inicioMs === 'number' &&
    Number.isFinite(valor.inicioMs) &&
    esFraccionValida(valor.fraccion)
  );
}

function procesoExiste(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

/**
 * Descarta reservas mal formadas, de procesos muertos o con mas de 24 h de antiguedad.
 */
export function limpiarReservas(reservas, ahoraMs, existeProceso = procesoExiste) {
  if (reservas === undefined) return { activas: [], cambio: false };
  if (!Array.isArray(reservas)) return { activas: [], cambio: true };
  const activas = [];
  let cambio = false;
  for (const r of reservas) {
    if (!esReservaValida(r) || ahoraMs - r.inicioMs > MS_POR_DIA || !existeProceso(r.pid)) {
      cambio = true;
      continue;
    }
    activas.push({
      bloque: r.bloque,
      pid: r.pid,
      inicioMs: r.inicioMs,
      fraccion: r.fraccion,
    });
  }
  return { activas, cambio };
}

function estadoConReservas(estadoBase, reservas) {
  const { reservas: _prev, ...base } = estadoBase;
  return reservas.length > 0 ? { ...base, reservas } : base;
}

function resolverRutaEstadoCuota() {
  return process.env.CICLO_ESTADO_CUOTA || RUTA_ESTADO_CUOTA_DEFECTO;
}

function resolverAhoraMs() {
  const ahoraCrudo = process.env.CICLO_AHORA_MS;
  return ahoraCrudo && Number.isFinite(Number(ahoraCrudo)) ? Number(ahoraCrudo) : Date.now();
}

function resolverEnteroEnv(nombreEnv, defecto) {
  const crudo = process.env[nombreEnv];
  if (crudo !== undefined && crudo !== '') {
    const n = Number(crudo);
    if (Number.isFinite(n) && n > 0) return Math.floor(n);
  }
  return defecto;
}

async function adquirirCandado(rutaCandado, { esperaMaxMs, expiraMs, reintentoMs }) {
  try {
    fs.mkdirSync(path.dirname(rutaCandado), { recursive: true });
  } catch {
    return null;
  }
  const token = `${process.pid}:${Date.now()}:${Math.random().toString(36).slice(2)}`;
  const limite = Date.now() + esperaMaxMs;

  while (true) {
    try {
      const fd = fs.openSync(rutaCandado, 'wx');
      try {
        fs.writeSync(fd, token);
      } finally {
        fs.closeSync(fd);
      }
      return token;
    } catch (err) {
      if (err?.code !== 'EEXIST' && err?.code !== 'EPERM' && err?.code !== 'EACCES') {
        return null;
      }
      let borroAbandonado = false;
      try {
        const st = fs.statSync(rutaCandado);
        if (st.isFile() && Date.now() - st.mtimeMs > expiraMs) {
          try {
            fs.unlinkSync(rutaCandado);
            borroAbandonado = true;
          } catch {
            // Otro proceso pudo borrarlo o retenerlo; seguir esperando hasta el limite
          }
        }
      } catch (statErr) {
        if (err.code === 'EEXIST' && statErr?.code === 'ENOENT' && Date.now() < limite) {
          continue;
        }
      }
      if (borroAbandonado && Date.now() < limite) {
        continue;
      }
      const restante = limite - Date.now();
      if (restante <= 0) return null;
      await dormir(Math.min(reintentoMs, restante));
    }
  }
}

function soltarCandado(rutaCandado, token) {
  try {
    if (fs.readFileSync(rutaCandado, 'utf8') === token) {
      fs.unlinkSync(rutaCandado);
    }
  } catch {
    // El candado ya no existe o no se pudo quitar
  }
}

/**
 * Ejecuta `fn` bajo el candado exclusivo `<rutaEstado>.lock`.
 * Reintenta cada 50 ms hasta 30 s, borra candados abandonados (> 10 s) y lo suelta siempre.
 */
export async function conCandadoEstado(rutaEstado, fn, opciones = {}) {
  const rutaCandado = `${rutaEstado}.lock`;
  const esperaMaxMs = opciones.esperaMaxMs ?? resolverEnteroEnv('CICLO_CANDADO_ESPERA_MS', CANDADO_ESPERA_MAX_MS);
  const expiraMs = opciones.expiraMs ?? resolverEnteroEnv('CICLO_CANDADO_EXPIRA_MS', CANDADO_EXPIRA_MS);
  const reintentoMs = opciones.reintentoMs ?? CANDADO_REINTENTO_MS;
  const token = await adquirirCandado(rutaCandado, { esperaMaxMs, expiraMs, reintentoMs });
  if (token === null) {
    return { tomado: false, valor: undefined };
  }
  try {
    const valor = await fn();
    return { tomado: true, valor };
  } finally {
    soltarCandado(rutaCandado, token);
  }
}

// Un archivo que falta, ilegible o sin la forma esperada cuenta como "sin estado".
function leerEstadoCuota(ruta) {
  try {
    const estado = JSON.parse(quitarBom(fs.readFileSync(ruta, 'utf8')));
    const diasValidos =
      estado?.diasRestantes === null || (Number.isInteger(estado?.diasRestantes) && estado.diasRestantes >= 1);
    return esObjetoPlano(estado) && Number.isFinite(estado.inicioDia) && diasValidos ? estado : null;
  } catch {
    return null;
  }
}

// Escribe por renombre: otro ciclo en paralelo nunca lee un archivo a medias.
function guardarEstadoCuota(ruta, estado) {
  const temporal = `${ruta}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(ruta), { recursive: true });
    fs.writeFileSync(temporal, `${JSON.stringify(estado, null, 2)}\n`, 'utf8');
    fs.renameSync(temporal, ruta);
    return null;
  } catch (err) {
    try {
      fs.rmSync(temporal, { force: true });
    } catch {
      // El temporal no se llego a crear
    }
    return err.message;
  }
}

/**
 * Evalua el presupuesto contra el estado del dia en disco dentro del candado,
 * limpia reservas vencidas, agrega la reserva si corresponde y guarda si cambio.
 * CICLO_AHORA_MS fija la hora (solo para el presupuesto).
 */
async function evaluarPresupuestoConEstado({ lectura, reserva, minima, costoEstimado = 0, reservar = null }) {
  const ruta = resolverRutaEstadoCuota();
  const ahoraMs = resolverAhoraMs();

  const dentro = await conCandadoEstado(ruta, () => {
    const previo = leerEstadoCuota(ruta);
    const { activas, cambio: cambioReservas } = limpiarReservas(previo?.reservas, ahoraMs);
    const reservado = activas.reduce((acc, r) => acc + r.fraccion, 0);
    const estadoParaEval = previo && cambioReservas ? estadoConReservas(previo, activas) : previo;
    const evaluacion = evaluarPresupuestoGemini({
      lectura,
      ahoraMs,
      reserva,
      minima,
      estadoDia: estadoParaEval,
      reservado,
      costoEstimado,
    });

    let activasFinal = activas;
    let reservo = false;
    if (reservar && !evaluacion.usarRespaldo && evaluacion.estadoDia) {
      activasFinal = [
        ...activas,
        {
          bloque: reservar.bloque,
          pid: reservar.pid,
          inicioMs: ahoraMs,
          fraccion: costoEstimado,
        },
      ];
      reservo = true;
    }

    const cambioEstado = evaluacion.estadoDia !== null && (evaluacion.estadoDia !== previo || cambioReservas || reservo);
    let errorEstado = null;
    if (cambioEstado) {
      errorEstado = guardarEstadoCuota(ruta, estadoConReservas(evaluacion.estadoDia, activasFinal));
      if (errorEstado) reservo = false;
    }

    return {
      evaluacion,
      bloquesEnCurso: activas.length,
      reservo,
      avisos: errorEstado ? [`no se pudo guardar el estado de la cuota en ${ruta}: ${errorEstado}`] : [],
    };
  });

  if (!dentro.tomado) {
    const previo = leerEstadoCuota(ruta);
    const evaluacion = evaluarPresupuestoGemini({
      lectura,
      ahoraMs,
      reserva,
      minima,
      estadoDia: previo,
      reservado: 0,
      costoEstimado,
    });
    return {
      evaluacion,
      bloquesEnCurso: 0,
      reservo: false,
      avisos: ['presupuesto de Gemini: no se pudo tomar el candado del estado; evaluo sin reservas'],
    };
  }

  return dentro.valor;
}

async function quitarReservaEstado({ bloque, pid }) {
  const ruta = resolverRutaEstadoCuota();
  const res = await conCandadoEstado(ruta, () => {
    const estado = leerEstadoCuota(ruta);
    if (!estado || !Array.isArray(estado.reservas)) return null;
    const restantes = estado.reservas.filter((r) => !(esObjetoPlano(r) && r.bloque === bloque && r.pid === pid));
    if (restantes.length === estado.reservas.length) return null;
    const errorEstado = guardarEstadoCuota(ruta, estadoConReservas(estado, restantes));
    return errorEstado ? `no se pudo guardar el estado de la cuota al quitar la reserva en ${ruta}: ${errorEstado}` : null;
  });
  if (!res.tomado) {
    return `no se pudo quitar la reserva del estado de la cuota en ${ruta}: no se pudo tomar el candado`;
  }
  return res.valor;
}

// Modo `--presupuesto [--reserva <fraccion>] [--costo <fraccion>]`: informa el presupuesto del dia sin correr un bloque.
async function mostrarPresupuesto(args) {
  const responder = (objeto, exitCode) => {
    process.stdout.write(`${JSON.stringify(objeto, null, 2)}\n`);
    process.exitCode = exitCode;
  };

  let reserva = RESERVA_REVISION_DEFECTO;
  let costoEstimado = COSTO_ESTIMADO_BLOQUE_DEFECTO;
  for (let i = 0; i < args.length; i += 2) {
    if (args[i] === '--reserva') {
      if (i + 1 >= args.length) return responder({ error: MOTIVO_RESERVA_INVALIDA }, 2);
      reserva = Number(args[i + 1]);
      if (!esFraccionValida(reserva)) return responder({ error: MOTIVO_RESERVA_INVALIDA }, 2);
    } else if (args[i] === '--costo') {
      if (i + 1 >= args.length) return responder({ error: MOTIVO_COSTO_INVALIDO }, 2);
      costoEstimado = Number(args[i + 1]);
      if (!esFraccionValida(costoEstimado)) return responder({ error: MOTIVO_COSTO_INVALIDO }, 2);
    } else {
      return responder({ error: `configuracion: argumento no reconocido: ${args[i]}` }, 2);
    }
  }

  const [lectura, cupoLectura] = await Promise.all([leerCuotaAgy('gemini'), leerCupoNan(null)]);
  const cupoNan = cupoLectura.ok
    ? {
        periodoDesde: cupoLectura.periodoDesde,
        renueva: proximaRenovacionNan(
          resolverAhoraMs(),
          cupoLectura.config.diaRenovacion,
          cupoLectura.horaRenovacionUtc,
        ),
        horaRenovacionUtc: cupoLectura.horaRenovacionUtc,
        margen: cupoLectura.config.margen,
        modelos: cupoLectura.evaluacion.modelos,
      }
    : { error: cupoLectura.motivo };
  if (!lectura.ok) return responder({ error: lectura.motivo, cupoNan }, 1);

  const { evaluacion, bloquesEnCurso, avisos } = await evaluarPresupuestoConEstado({
    lectura,
    reserva,
    minima: CUOTA_MINIMA_DEFECTO,
    costoEstimado,
    reservar: null,
  });
  for (const aviso of avisos) process.stderr.write(`[ciclo ] ${aviso}\n`);
  return responder(
    {
      semanal: lectura.semanal?.fraccion ?? null,
      cincoHoras: lectura.cincoHoras?.fraccion ?? null,
      reset: lectura.semanal?.reset ?? null,
      reserva,
      costoEstimado,
      presupuestoDia: evaluacion.presupuestoDia,
      gastadoHoy: evaluacion.gastadoHoy,
      reservado: evaluacion.reservado,
      bloquesEnCurso,
      disponible: evaluacion.disponible,
      usarRespaldo: evaluacion.usarRespaldo,
      motivo: evaluacion.motivo,
      cupoNan,
    },
    0,
  );
}

async function ejecutarComandoPrueba(comando, cwd, timeoutMinutos) {
  const res = await ejecutarProcesoConLimite({
    cmd: comando,
    args: null,
    shell: true,
    cwd,
    limiteMs: resolverLimiteMs('CICLO_TIMEOUT_PRUEBA_MS', timeoutMinutos),
  });
  if (res.spawnError) {
    return {
      codigo: res.timedOut ? null : 1,
      salida: `${res.combinada}${res.spawnError}\n`,
      timedOut: res.timedOut,
      pid: res.pid ?? null,
    };
  }
  return {
    codigo: res.timedOut ? null : res.exitCode,
    salida: res.combinada,
    timedOut: res.timedOut,
    pid: res.pid ?? null,
  };
}

function ultimasLineas(texto, n = 40) {
  const limpio = texto.replace(/\r?\n$/, '');
  if (!limpio) return '';
  return limpio.split(/\r?\n/).slice(-n).join('\n');
}

function guardarLogsTurno(logsDir, baseNombre, stdout, stderr) {
  fs.mkdirSync(logsDir, { recursive: true });
  fs.writeFileSync(path.join(logsDir, `${baseNombre}.json`), stdout ?? '', 'utf8');
  if (stderr && stderr.length > 0) {
    fs.writeFileSync(path.join(logsDir, `${baseNombre}.err`), stderr, 'utf8');
  }
}

// Linea del stderr que resume el error de un turno: la primera que contiene
// "error" sin distinguir mayusculas; si no hay, la ultima linea no vacia.
function lineaDeErrorStderr(stderr) {
  const texto = typeof stderr === 'string' ? stderr : '';
  const lineas = texto.split(/\r?\n/);
  let elegida = lineas.find((linea) => /error/i.test(linea));
  if (elegida === undefined) {
    elegida = [...lineas].reverse().find((linea) => linea.trim().length > 0);
  }
  if (elegida === undefined) return 'sin stderr';
  return elegida.trim().slice(0, 300);
}

export async function main() {
  const inicioMs = Date.now();
  const argBloque = process.argv[2];
  if (argBloque === '--presupuesto') {
    await mostrarPresupuesto(process.argv.slice(3));
    return;
  }

  const escribirYFinalizar = ({ bloqueDir, resultado, exitCode }) => {
    if (bloqueDir) {
      fs.writeFileSync(path.join(bloqueDir, 'resultado.json'), `${JSON.stringify(resultado, null, 2)}\n`, 'utf8');
    }
    process.stdout.write(`${JSON.stringify(resultado, null, 2)}\n`);
    process.exitCode = exitCode;
  };

  if (!argBloque) {
    const res = {
      bloque: '',
      estado: 'ERROR',
      codigo: 'CONFIGURACION',
      motivo: 'configuracion: falta la ruta de la carpeta del bloque',
      correcciones: 0,
      criterios: [],
      detalles: [],
      hallazgosPendientes: [],
      resumenVerificador: '',
      archivosImplementador: [],
      archivosVerificador: [],
      pruebaFinal: null,
      conversaciones: { implementador: null, verificador: null },
      duracionSegundos: 0,
      consumo: [],
      cuotaGemini: { inicio: null, fin: null },
      modelos: null,
      parUsado: null,
      presupuestoGemini: null,
      permisosAgy: null,
      accesosFuera: [],
      procesosCerrados: [],
      cupoNan: null,
    };
    process.stderr.write(`[ciclo ] ERROR: ${res.motivo}\n`);
    escribirYFinalizar({ bloqueDir: null, resultado: res, exitCode: 2 });
    return;
  }

  const bloqueDir = path.resolve(argBloque);
  const bloqueNombre = path.basename(bloqueDir);
  const log = (msg) => process.stderr.write(`[ciclo ${bloqueNombre}] ${msg}\n`);
  if (observacionProcesosDesactivada()) {
    log('procesos: observacion desactivada (CICLO_PROCESOS_CMD=ninguno)');
  }

  const estadoCiclo = {
    correcciones: 0,
    ultimoVeredicto: null,
    hallazgosPendientes: [],
    archivosImplementador: new Set(),
    archivosVerificador: new Set(),
    pruebaFinal: null,
    conversaciones: { implementador: null, verificador: null },
    consumo: [],
    cuotaInicio: null,
    cuotaFin: null,
    cicloIniciado: false,
    modelos: null,
    parUsado: null,
    presupuestoGemini: null,
    permisosAgy: leerRutaPermisosAgy(bloqueDir),
    accesosFuera: [],
    procesosCerrados: [],
    cupoNan: null,
  };

  let usaAgy = false;
  let reservaActiva = false;

  const construirResultado = (estado, codigo, motivo) => ({
    bloque: bloqueNombre,
    estado,
    codigo,
    motivo,
    correcciones: estadoCiclo.correcciones,
    criterios: estadoCiclo.ultimoVeredicto ? estadoCiclo.ultimoVeredicto.criterios : [],
    detalles: estadoCiclo.ultimoVeredicto
      ? estadoCiclo.ultimoVeredicto.hallazgos.filter((h) => !h.bloqueante)
      : [],
    hallazgosPendientes: estado === 'APROBADO' ? [] : estadoCiclo.hallazgosPendientes,
    resumenVerificador: estadoCiclo.ultimoVeredicto ? estadoCiclo.ultimoVeredicto.resumen : '',
    archivosImplementador: [...estadoCiclo.archivosImplementador].sort(),
    archivosVerificador: [...estadoCiclo.archivosVerificador].sort(),
    pruebaFinal: estadoCiclo.pruebaFinal,
    conversaciones: { ...estadoCiclo.conversaciones },
    duracionSegundos: Math.round((Date.now() - inicioMs) / 1000),
    consumo: estadoCiclo.consumo,
    cuotaGemini: { inicio: estadoCiclo.cuotaInicio, fin: estadoCiclo.cuotaFin },
    modelos: estadoCiclo.modelos,
    parUsado: estadoCiclo.parUsado,
    presupuestoGemini: estadoCiclo.presupuestoGemini,
    permisosAgy: estadoCiclo.permisosAgy,
    accesosFuera: estadoCiclo.accesosFuera,
    procesosCerrados: estadoCiclo.procesosCerrados,
    cupoNan: estadoCiclo.cupoNan,
  });

  const fraccionesGemini = (lectura) =>
    lectura?.ok
      ? { semanal: lectura.semanal?.fraccion ?? null, cincoHoras: lectura.cincoHoras?.fraccion ?? null }
      : null;

  const finalizar = async (estado, codigo, motivo, exitCode, escribirArchivo = true) => {
    if (reservaActiva) {
      reservaActiva = false;
      try {
        const avisoQuitar = await quitarReservaEstado({ bloque: bloqueDir, pid: process.pid });
        if (avisoQuitar) log(avisoQuitar);
      } catch (err) {
        log(`no se pudo quitar la reserva del estado de la cuota: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (estadoCiclo.cicloIniciado && usaAgy) {
      try {
        estadoCiclo.cuotaFin = fraccionesGemini(await leerCuotaAgy('gemini'));
      } catch {
        estadoCiclo.cuotaFin = null;
      }
    }
    const res = construirResultado(estado, codigo, motivo);
    escribirYFinalizar({ bloqueDir: escribirArchivo ? bloqueDir : null, resultado: res, exitCode });
  };

  if (!fs.existsSync(bloqueDir) || !fs.statSync(bloqueDir).isDirectory()) {
    const motivo = `configuracion: no existe la carpeta del bloque: ${bloqueDir}`;
    log(`ERROR: ${motivo}`);
    await finalizar('ERROR', 'CONFIGURACION', motivo, 2, false);
    return;
  }

  const validacion = validarYLeerConfiguracion(bloqueDir, bloqueNombre);
  if (!validacion.ok) {
    log(`ERROR: ${validacion.motivo}`);
    await finalizar('ERROR', 'CONFIGURACION', validacion.motivo, 2, true);
    return;
  }

  const cfg = validacion.config;
  estadoCiclo.modelos = etiquetasPar(cfg);
  estadoCiclo.parUsado = 'principal';
  estadoCiclo.permisosAgy = cfg.permisosAgy;
  usaAgy = cfg.implementador.motor === 'agy' || cfg.verificador.motor === 'agy';

  const modelosNan = modelosNanDelPar(cfg);
  if (modelosNan.length > 0) {
    const lecturaCupo = await leerCupoNan(modelosNan);
    if (lecturaCupo.ok) {
      const { evaluacion, periodoDesde, config } = lecturaCupo;
      const usarRespaldo = Boolean(cfg.respaldo) && evaluacion.usarRespaldo;
      estadoCiclo.cupoNan = {
        periodoDesde,
        margen: config.margen,
        modelos: evaluacion.modelos,
        usarRespaldo,
        motivo: evaluacion.motivo,
      };
      if (usarRespaldo) {
        Object.assign(cfg, cfg.respaldo);
        estadoCiclo.modelos = etiquetasPar(cfg);
        estadoCiclo.parUsado = 'respaldo';
        log(`uso el par de respaldo: ${evaluacion.motivo}`);
      } else if (cfg.respaldo) {
        log('uso el par principal: cupo NaN disponible');
      } else {
        log('sin respaldo: este bloque no tiene respaldo; uso el par principal');
      }
    } else {
      const usarRespaldo = Boolean(cfg.respaldo);
      estadoCiclo.cupoNan = { error: lecturaCupo.motivo, usarRespaldo };
      if (usarRespaldo) {
        Object.assign(cfg, cfg.respaldo);
        estadoCiclo.modelos = etiquetasPar(cfg);
        estadoCiclo.parUsado = 'respaldo';
        log(`uso el par de respaldo: ${lecturaCupo.motivo}`);
      } else {
        log(`sin respaldo: no se pudo leer el cupo NaN (${lecturaCupo.motivo}); uso el par principal`);
      }
    }
  }

  try {
    let lecturaInicial = null;
    if (usaAgy) {
      lecturaInicial = await leerCuotaAgy('gemini');
      estadoCiclo.cuotaInicio = fraccionesGemini(lecturaInicial);
    }
    estadoCiclo.cicloIniciado = true;

    // El par se elige una sola vez, antes del primer turno.
    if (cfg.respaldo && usaAgy && estadoCiclo.parUsado !== 'respaldo') {
      if (!lecturaInicial.ok) {
        log(`presupuesto de Gemini: no se pudo leer la cuota (${lecturaInicial.motivo}); uso el par principal`);
      } else {
        const { evaluacion, reservo, avisos } = await evaluarPresupuestoConEstado({
          lectura: lecturaInicial,
          reserva: cfg.reservaRevision,
          minima: cfg.cuotaMinima,
          costoEstimado: cfg.costoEstimadoBloque,
          reservar: { bloque: bloqueDir, pid: process.pid },
        });
        reservaActiva = reservo;
        for (const aviso of avisos) log(aviso);
        const { usarRespaldo, motivo, presupuestoDia, gastadoHoy, reservado, costoEstimado, disponible } = evaluacion;
        estadoCiclo.presupuestoGemini = { presupuestoDia, gastadoHoy, reservado, costoEstimado, disponible, motivo };
        if (usarRespaldo) {
          Object.assign(cfg, cfg.respaldo);
          estadoCiclo.modelos = etiquetasPar(cfg);
          estadoCiclo.parUsado = 'respaldo';
          log(`uso el par de respaldo: ${motivo}`);
        } else {
          log(`uso el par principal: ${motivo}`);
        }
      }
    } else if (usaAgy && !cfg.respaldo) {
      log('sin respaldo: este bloque no cuenta en el presupuesto diario de Gemini');
    }

    const logsDir = path.join(bloqueDir, 'logs');
    const rutaExcluidaBloque = calcularRutaExcluidaBloque(cfg.repo, bloqueDir);
    const rutaInstruccion = path.join(bloqueDir, 'instruccion.md');
    const rutaCriterios = path.join(bloqueDir, 'criterios.md');
    const rutaVerificacion = path.join(bloqueDir, 'verificacion.md');
    const rutaAjustesAgy = path.join(logsDir, 'agy-settings.json');

    const promptVerificadorR0 = `[MODO EJECUTOR] Lee el archivo ${rutaVerificacion} (UTF-8) y ejecuta al pie de la letra la verificacion que contiene. Ese archivo es tu unica tarea.`;

    const esquemaVeredictoLinea = JSON.stringify(JSON.parse(fs.readFileSync(RUTA_ESQUEMA_VEREDICTO, 'utf8')));
    const configOpencodeContent = contenidoConfigOpencode(bloqueDir);
    const instruccionVeredictoOpencode = `\n\nResponde solo con un objeto JSON valido, sin texto antes ni despues, que cumpla este esquema JSON:\n${esquemaVeredictoLinea}`;
    const pollCuotaMs = (() => {
      const crudo = Number(process.env.CICLO_POLL_CUOTA_MS);
      return Number.isFinite(crudo) && crudo > 0 ? crudo : 10 * 60 * 1000;
    })();

    // Revisa la cuota de agy antes de lanzar el turno. Devuelve un escalado o null.
    const revisarCuotaAgy = async (modelo, rol, ronda, lecturaPrevia) => {
      const minima = cfg.cuotaMinima;
      const maxMs = cfg.esperaCuotaMaxMinutos * 60 * 1000;
      let esperaInicio = null;
      let usarPrevia = lecturaPrevia !== null;
      while (true) {
        const lec = usarPrevia ? lecturaPrevia : await leerCuotaAgy(modelo);
        usarPrevia = false;
        if (!lec.ok) {
          log(`r${ronda} ${rol}: no se pudo leer la cuota (${lec.motivo}); sigo sin revisar`);
          return null;
        }
        if (lec.semanal && lec.semanal.fraccion < minima) {
          return {
            codigo: 'SIN_CUOTA',
            motivo: `cuota semanal de ${lec.grupo} en ${porcentaje(lec.semanal.fraccion)} (minimo ${porcentaje(minima)}); se renueva ${lec.semanal.reset ?? 'en fecha desconocida'}`,
          };
        }
        if (!lec.cincoHoras || lec.cincoHoras.fraccion >= minima) return null;

        const ahora = Date.now();
        const resetMs = lec.cincoHoras.reset ? Date.parse(lec.cincoHoras.reset) : Number.NaN;
        const resetValido = Number.isFinite(resetMs);
        const hastaReset = resetValido ? resetMs + 60000 - ahora : null;
        const pct = porcentaje(lec.cincoHoras.fraccion);
        if (esperaInicio === null) {
          esperaInicio = ahora;
          if (resetValido && hastaReset > maxMs) {
            return {
              codigo: 'SIN_CUOTA',
              motivo: `cuota de 5 h de ${lec.grupo} en ${pct} (minimo ${porcentaje(minima)}); se renueva ${lec.cincoHoras.reset}, mas alla de la espera maxima de ${cfg.esperaCuotaMaxMinutos} minutos`,
            };
          }
          const hasta = resetValido
            ? new Date(resetMs + 60000).toISOString()
            : `${cfg.esperaCuotaMaxMinutos} minutos como maximo`;
          log(`cuota de 5 h en ${pct}: espero hasta ${hasta}`);
        }
        const transcurrido = ahora - esperaInicio;
        if (transcurrido > maxMs || (!resetValido && transcurrido >= maxMs)) {
          return {
            codigo: 'SIN_CUOTA',
            motivo: `cuota de 5 h de ${lec.grupo} en ${pct} (minimo ${porcentaje(minima)}) tras esperar ${cfg.esperaCuotaMaxMinutos} minutos`,
          };
        }
        await dormir(resetValido && hastaReset > 0 ? Math.min(pollCuotaMs, hastaReset) : pollCuotaMs);
      }
    };

    let lecturaPendiente = lecturaInicial;
    const costosPorSesion = new Map();

    const cerrarProcesosDeTurno = async ({ observador, raizPid, desdeMs, turno }) => {
      if (observador?.desactivado) return;
      let finales = null;
      let motivo = observador?.motivo?.() ?? '';
      try {
        finales = observador ? await observador.finalizar() : null;
      } catch (err) {
        motivo = err instanceof Error ? err.message : String(err);
      }
      if (!Array.isArray(finales)) {
        const detalle = motivo || 'no se pudo leer la lista de procesos';
        log(`${turno}: no se pudo obtener la lista de procesos (${detalle}); sigo sin cerrar procesos`);
        return;
      }

      const seleccion = elegirProcesosACerrar({
        vistos: observador?.vistos ?? [],
        finales,
        raizPid: Number.isInteger(raizPid) ? raizPid : null,
        desdeMs,
        repo: cfg.repo,
      });
      for (const proceso of seleccion) {
        matarArbolPid(proceso.pid);
        const registro = {
          turno,
          pid: proceso.pid,
          nombre: proceso.nombre,
          comando: String(proceso.comando ?? '').slice(0, 200),
          regla: proceso.regla,
        };
        estadoCiclo.procesosCerrados.push(registro);
        log(`procesos: ${turno} cerre PID ${proceso.pid} (${proceso.nombre}) con regla ${proceso.regla}`);
      }
    };

    const correrTurno = async ({ rol, ronda, prompt, conversacionId, esVerificador, logBase }) => {
      const motorCfg = esVerificador ? cfg.verificador : cfg.implementador;
      const esClaude = motorCfg.motor === 'claude';
      const esOpencode = motorCfg.motor === 'opencode';
      log(`r${ronda} ${rol}: inicio`);

      if (motorCfg.motor === 'agy') {
        const previa = lecturaPendiente && !/^(claude-|gpt-)/i.test(motorCfg.modelo) ? lecturaPendiente : null;
        lecturaPendiente = null;
        const sinCuota = await revisarCuotaAgy(motorCfg.modelo, rol, ronda, previa);
        if (sinCuota) {
          log(`r${ronda} ${rol}: ${sinCuota.motivo}`);
          return { escalado: sinCuota };
        }
      } else {
        lecturaPendiente = null;
      }

      const headAntes = leerHead(cfg.repo);
      const snapAntes = tomarInstantanea(cfg.repo, rutaExcluidaBloque, cfg.ignorar);

      const promptTurno = esOpencode
        ? esVerificador
          ? `${prompt}\n\n${TEXTO_TERMINAL_OPENCODE}${instruccionVeredictoOpencode}`
          : `${prompt}\n\n${TEXTO_TERMINAL_OPENCODE}`
        : prompt;

      let args;
      if (esClaude) {
        args = ['-p', promptTurno, '--model', motorCfg.modelo];
        if (motorCfg.effort) args.push('--effort', motorCfg.effort);
        // Sin --mcp-config, --strict-mcp-config evita que Claude Code arranque
        // los servidores MCP del usuario, que el turno no necesita.
        args.push('--strict-mcp-config');
        args.push(
          '--permission-mode',
          'auto',
          '--output-format',
          'json',
          '--append-system-prompt',
          TEXTO_MODO_EJECUTOR_CLAUDE,
        );
        if (conversacionId) args.push('--resume', conversacionId);
        if (esVerificador) args.push('--json-schema', esquemaVeredictoLinea);
      } else if (esOpencode) {
        args = [
          'run',
          '--standalone',
          '--archived',
          '--auto',
          '--format',
          'json',
          '-m',
          motorCfg.modelo,
          '--title',
          `${bloqueNombre} r${ronda} ${rol}`,
        ];
        if (conversacionId) args.push('--session', conversacionId);
        args.push(promptTurno);
      } else {
        args = [
          '-p',
          promptTurno,
          '--model',
          motorCfg.modelo,
          '--mode',
          'accept-edits',
          '--output-format',
          'json',
          '--print-timeout',
          `${cfg.timeoutMinutos}m`,
        ];
        if (conversacionId) args.push('--conversation', conversacionId);
        if (esVerificador) args.push('--json-schema', RUTA_ESQUEMA_VEREDICTO);
        if (cfg.permisosAgy) {
          // Va como archivo y no en linea (en Windows un JSON en un argumento se puede danar),
          // y se reescribe antes de cada turno por si un agente lo cambio o lo borro.
          fs.mkdirSync(logsDir, { recursive: true });
          fs.writeFileSync(rutaAjustesAgy, `${JSON.stringify(cfg.ajustesAgy, null, 2)}\n`, 'utf8');
          args.push('--settings', rutaAjustesAgy);
        }
      }

      const envTurno = esOpencode
        ? {
            ...process.env,
            OPENCODE_DISABLE_CLAUDE_CODE: '1',
            OPENCODE_CONFIG_CONTENT: configOpencodeContent,
          }
        : undefined;

      const inicioTurno = Date.now();
      const observador = iniciarObservadorProcesos(resolverPollProcesosMs());
      let proc;
      try {
        proc = await ejecutarMotor({
          motor: motorCfg.motor,
          args,
          cwd: cfg.repo,
          timeoutMinutos: cfg.timeoutMinutos,
          env: envTurno,
        });
      } finally {
        await cerrarProcesosDeTurno({
          observador,
          raizPid: proc?.pid ?? null,
          desdeMs: inicioTurno,
          turno: logBase,
        });
      }

      if (proc.spawnError) {
        log(`r${ronda} ${rol}: error al arrancar ${motorCfg.motor} (${proc.spawnError})`);
        if (esClaude) {
          return {
            escalado: {
              codigo: 'CLAUDE_NO_DISPONIBLE',
              motivo: `no se pudo ejecutar claude: ${proc.spawnError}`,
            },
          };
        }
        if (esOpencode) {
          return {
            escalado: {
              codigo: 'OPENCODE_NO_DISPONIBLE',
              motivo: `no se pudo ejecutar opencode: ${proc.spawnError}`,
            },
          };
        }
        return {
          escalado: {
            codigo: 'AGY_NO_DISPONIBLE',
            motivo: `no se pudo ejecutar agy: ${proc.spawnError}`,
          },
        };
      }

      guardarLogsTurno(logsDir, logBase, proc.stdout, proc.stderr);

      let salidaCrudo = null;
      let salidaJson = null;
      let resumenOpencode = null;
      let eventosOpencode = [];
      if (esOpencode) {
        const eventos = parsearEventosOpencode(proc.stdout);
        eventosOpencode = eventos;
        resumenOpencode = resumirEventosOpencode(eventos);
        salidaJson = normalizarSalidaOpencode(resumenOpencode, proc);
        const accesos = auditarAccesosOpencode(eventos, { repo: cfg.repo, bloqueDir });
        for (const acceso of accesos) {
          estadoCiclo.accesosFuera.push({ turno: logBase, ...acceso });
        }
        if (accesos.length > 0) {
          log(
            `r${ronda} ${rol}: ${accesos.length} acceso(s) fuera de la carpeta (${accesos
              .map((a) => a.herramienta)
              .join(', ')})`,
          );
        }
      } else {
        salidaCrudo = parsearSalidaAgy(proc.stdout);
        salidaJson = esClaude ? normalizarSalidaClaude(salidaCrudo) : salidaCrudo;
      }

      const consumoTurno = extraerConsumo({
        turno: logBase,
        rol: motorCfg,
        proc,
        salidaCrudo,
        salidaNormalizada: salidaJson,
        duracionMs: Date.now() - inicioTurno,
        costosPorSesion,
        tokensOpencode: esOpencode ? resumenOpencode.tokens : null,
      });
      estadoCiclo.consumo.push(consumoTurno);
      const negadas = motorCfg.motor === 'agy' ? (consumoTurno.accionesNegadas ?? []) : [];
      if (negadas.length > 0) {
        log(`r${ronda} ${rol}: acciones negadas por agy: ${resumenAccionesNegadas(negadas)}`);
      }

      if (proc.timedOut) {
        log(`r${ronda} ${rol}: tiempo agotado`);
        return {
          escalado: {
            codigo: 'TIEMPO_AGOTADO',
            motivo: `el turno del ${rol} supero el limite de ${cfg.timeoutMinutos + 10} minutos`,
          },
        };
      }

      if (salidaJson?.conversation_id && typeof salidaJson.conversation_id === 'string') {
        estadoCiclo.conversaciones[rol] = salidaJson.conversation_id;
      }

      const status = salidaJson?.status ?? null;
      const textoCompleto = `${proc.stdout}\n${proc.stderr}`;
      const falloSinJson = salidaJson === null && proc.exitCode !== 0;
      let sinCuotaMotor;
      if (esClaude) {
        const esError = salidaCrudo?.is_error === true;
        const textoClaude = `${typeof salidaCrudo?.result === 'string' ? salidaCrudo.result : ''}\n${textoCompleto}`;
        sinCuotaMotor =
          (esError && (salidaCrudo.api_error_status === 429 || REGEX_CUOTA_CLAUDE.test(textoClaude))) ||
          (falloSinJson && REGEX_CUOTA_CLAUDE.test(textoClaude));
      } else if (esOpencode) {
        sinCuotaMotor = sinCuotaOpencode({
          errores: resumenOpencode.errores,
          texto: resumenOpencode.texto,
          stderr: proc.stderr,
          exitCode: proc.exitCode,
        });
      } else {
        sinCuotaMotor =
          status !== 'SUCCESS' &&
          (salidaJson !== null || falloSinJson) &&
          REGEX_CUOTA.test(textoParaCuotaAgy(proc.stdout, proc.stderr, salidaCrudo));
      }
      if (sinCuotaMotor) {
        log(`r${ronda} ${rol}: sin cuota`);
        const motivo = esOpencode
          ? `cuota de NaN/OpenCode agotada en turno del ${rol} (r${ronda})`
          : `cuota agotada en turno del ${rol} (r${ronda})`;
        return { escalado: { codigo: 'SIN_CUOTA', motivo } };
      }

      if (!esVerificador && status !== 'SUCCESS') {
        log(`r${ronda} ${rol}: termino con status=${status ?? 'sin-json'} (codigo ${proc.exitCode}), continuando a controles`);
      }

      const headDespues = leerHead(cfg.repo);
      if (headDespues.sha !== headAntes.sha || headDespues.ref !== headAntes.ref) {
        const motivo = `HEAD o la rama cambio durante el turno del ${rol} (antes ${headAntes.ref} ${headAntes.sha}, despues ${headDespues.ref} ${headDespues.sha})`;
        log(`r${ronda} ${rol}: ${motivo}`);
        return { escalado: { codigo: 'HEAD_CAMBIO', motivo } };
      }

      const snapDespues = tomarInstantanea(cfg.repo, rutaExcluidaBloque, cfg.ignorar);
      const cambios = diferenciaInstantaneas(snapAntes, snapDespues);
      const destinoSet = esVerificador ? estadoCiclo.archivosVerificador : estadoCiclo.archivosImplementador;
      for (const c of cambios) destinoSet.add(c);

      if (!esVerificador) {
        if (cfg.pruebasVerificador !== null) {
          const enPruebas = cambios.filter((r) => estaEnCarpeta(r, cfg.pruebasVerificador));
          if (enPruebas.length > 0) {
            const motivo = `el implementador modifico pruebas del verificador: ${enPruebas.join(', ')}`;
            log(`r${ronda} ${rol}: ${motivo}`);
            return { escalado: { codigo: 'TOCO_PRUEBAS_VERIFICADOR', motivo } };
          }
        }
        const fuera = cambios.filter((r) => !coincideAlgunGlob(r, cfg.permitidos));
        if (fuera.length > 0) {
          const motivo = `el implementador modifico archivos fuera de permitidos: ${fuera.join(', ')}`;
          log(`r${ronda} ${rol}: ${motivo}`);
          return { escalado: { codigo: 'FUERA_DE_PERMITIDOS', motivo } };
        }
      } else {
        const fuera =
          cfg.pruebasVerificador !== null
            ? cambios.filter((r) => !estaEnCarpeta(r, cfg.pruebasVerificador))
            : cambios;
        if (fuera.length > 0) {
          const motivo = `el verificador modifico archivos fuera de su carpeta: ${fuera.join(', ')}`;
          log(`r${ronda} ${rol}: ${motivo}`);
          return { escalado: { codigo: 'VERIFICADOR_FUERA_DE_CARPETA', motivo } };
        }
      }

      if (motorCfg.motor === 'agy' && negadas.length > 0) {
        const motivo = `acciones negadas por agy en el turno del ${rol} (r${ronda}): ${resumenAccionesNegadas(negadas)}`;
        log(`ESCALADO PERMISO_NEGADO: ${motivo}`);
        return { escalado: { codigo: 'PERMISO_NEGADO', motivo } };
      }

      // Un turno que se cae sin salida y sin tocar el arbol es un motor que no
      // arranco de verdad; escalar aqui evita seguir al siguiente turno con la
      // causa perdida.
      const sinSalidaTurno = esOpencode
        ? eventosOpencode.length === 0
        : salidaCrudo === null;
      if (proc.exitCode !== 0 && sinSalidaTurno && cambios.length === 0) {
        const codigoNoDisponible = esClaude
          ? 'CLAUDE_NO_DISPONIBLE'
          : esOpencode
            ? 'OPENCODE_NO_DISPONIBLE'
            : 'AGY_NO_DISPONIBLE';
        const extension = proc.stderr && proc.stderr.length > 0 ? '.err' : '.json';
        const rutaLog = path.join(logsDir, `${logBase}${extension}`);
        const motivo = `${motorCfg.motor} termino con codigo ${proc.exitCode}, sin salida y sin cambios, en el turno del ${rol} (r${ronda}): ${lineaDeErrorStderr(proc.stderr)}. Log: ${rutaLog}`;
        log(`r${ronda} ${rol}: ${motivo}`);
        return { escalado: { codigo: codigoNoDisponible, motivo } };
      }

      log(`r${ronda} ${rol}: fin (${cambios.length} archivos cambiados)`);
      return { escalado: null, salidaJson, cambios };
    };

    let verificacionEscrita = false;

    while (true) {
      const k = estadoCiclo.correcciones;
      const rutaHallazgosActual = path.join(bloqueDir, `hallazgos-r${k}.md`);

      let promptImpl;
      let convImpl = null;
      if (k === 0) {
        promptImpl = `[MODO EJECUTOR] Lee el archivo ${rutaInstruccion} (UTF-8) y ejecuta al pie de la letra la instruccion completa que contiene. Ese archivo es tu unica tarea.`;
      } else {
        if (!estadoCiclo.conversaciones.implementador) {
          const motivo = `no hay conversation_id del implementador para retomar en la ronda ${k}`;
          log(`ESCALADO SIN_CONVERSACION: ${motivo}`);
          await finalizar('ESCALADO', 'SIN_CONVERSACION', motivo, 1);
          return;
        }
        convImpl = estadoCiclo.conversaciones.implementador;
        promptImpl = `[MODO EJECUTOR] El verificador encontro fallas en tu entrega. Lee el archivo ${rutaHallazgosActual} (UTF-8) y corrige solo lo que dice. Termina con tu reporte corto.`;
      }

      const resImpl = await correrTurno({
        rol: 'implementador',
        ronda: k,
        prompt: promptImpl,
        conversacionId: convImpl,
        esVerificador: false,
        logBase: `r${k}-implementador`,
      });
      if (resImpl.escalado) {
        await finalizar('ESCALADO', resImpl.escalado.codigo, resImpl.escalado.motivo, 1);
        return;
      }

      if (!verificacionEscrita) {
        fs.writeFileSync(rutaVerificacion, cfg.verificacionMd, 'utf8');
        verificacionEscrita = true;
      }

      let promptVerif;
      let convVerif = null;
      let idsARevisar = null;
      if (k === 0) {
        promptVerif = promptVerificadorR0;
      } else {
        if (!estadoCiclo.conversaciones.verificador) {
          const motivo = `no hay conversation_id del verificador para retomar en la ronda ${k}`;
          log(`ESCALADO SIN_CONVERSACION: ${motivo}`);
          await finalizar('ESCALADO', 'SIN_CONVERSACION', motivo, 1);
          return;
        }
        convVerif = estadoCiclo.conversaciones.verificador;

        const fallidos = new Set(
          (estadoCiclo.ultimoVeredicto?.criterios ?? []).filter((c) => c.cumple === false).map((c) => c.id),
        );
        for (const h of estadoCiclo.hallazgosPendientes) {
          if (h.bloqueante && cfg.criteriosIds.includes(h.criterio)) fallidos.add(h.criterio);
        }
        idsARevisar = cfg.criteriosIds.filter((id) => fallidos.has(id));

        const rutaReverificacion = path.join(bloqueDir, `reverificacion-r${k}.md`);
        fs.writeFileSync(
          rutaReverificacion,
          generarReverificacionMd({
            ronda: k,
            rutaVerificacion,
            rutaHallazgos: rutaHallazgosActual,
            criteriosARevisar: idsARevisar.map((id) => ({ id, texto: cfg.criteriosTextos.get(id) ?? `- ${id}:` })),
            archivosCambiados: resImpl.cambios,
            comandoPrueba: cfg.comandoPrueba,
          }),
          'utf8',
        );
        promptVerif = `[MODO EJECUTOR] El implementador corrigio los hallazgos de ${rutaHallazgosActual}. Lee el archivo ${rutaReverificacion} (UTF-8) y haz la nueva verificacion que pide. Ese archivo es tu unica tarea.`;
      }

      const validarSalida = (salida) =>
        k === 0
          ? validarVeredicto(salida, cfg.criteriosIds)
          : validarVeredictoParcial(salida, idsARevisar, cfg.criteriosIds);

      const resVerif = await correrTurno({
        rol: 'verificador',
        ronda: k,
        prompt: promptVerif,
        conversacionId: convVerif,
        esVerificador: true,
        logBase: `r${k}-verificador`,
      });
      if (resVerif.escalado) {
        await finalizar('ESCALADO', resVerif.escalado.codigo, resVerif.escalado.motivo, 1);
        return;
      }

      let validacionVer = validarSalida(resVerif.salidaJson);
      if (!validacionVer.valido) {
        log(`r${k} verificador: veredicto invalido (${validacionVer.motivo}), reintentando`);
        const convReintento = estadoCiclo.conversaciones.verificador;
        const pedido =
          k === 0
            ? `con un elemento en criterios por cada id de ${rutaCriterios}`
            : `con un elemento en criterios por cada uno de estos ids: ${idsARevisar.join(', ') || 'ninguno'}`;
        const promptReintento = convReintento
          ? `[MODO EJECUTOR] Tu respuesta anterior no tiene un veredicto valido: ${validacionVer.motivo}. Responde de nuevo con el formato pedido, ${pedido}.`
          : promptVerif;

        const resReintento = await correrTurno({
          rol: 'verificador',
          ronda: k,
          prompt: promptReintento,
          conversacionId: convReintento,
          esVerificador: true,
          logBase: `r${k}-verificador-reintento`,
        });
        if (resReintento.escalado) {
          await finalizar('ESCALADO', resReintento.escalado.codigo, resReintento.escalado.motivo, 1);
          return;
        }

        validacionVer = validarSalida(resReintento.salidaJson);
        if (!validacionVer.valido) {
          const motivo = `el verificador no devolvio un veredicto valido: ${validacionVer.motivo}`;
          log(`ESCALADO VEREDICTO_INVALIDO: ${motivo}`);
          await finalizar('ESCALADO', 'VEREDICTO_INVALIDO', motivo, 1);
          return;
        }
      }

      let veredictoActual = validacionVer.veredicto;
      if (k > 0 && estadoCiclo.ultimoVeredicto) {
        const previos = new Map(estadoCiclo.ultimoVeredicto.criterios.map((c) => [c.id, c]));
        const nuevos = new Map(veredictoActual.criterios.map((c) => [c.id, c]));
        veredictoActual = {
          veredicto: veredictoActual.veredicto,
          criterios: cfg.criteriosIds.map((id) => nuevos.get(id) ?? previos.get(id)),
          hallazgos: veredictoActual.hallazgos,
          resumen: veredictoActual.resumen,
        };
      }
      estadoCiclo.ultimoVeredicto = veredictoActual;

      let decision = decidirVeredicto(veredictoActual);
      let bloqueantes = veredictoActual.hallazgos.filter((h) => h.bloqueante);

      if (decision === 'APROBADO') {
        log(`r${k} prueba: ejecutando ${cfg.comandoPrueba}`);
        const inicioPrueba = Date.now();
        const observadorPrueba = iniciarObservadorProcesos(resolverPollProcesosMs());
        let resPrueba;
        try {
          resPrueba = await ejecutarComandoPrueba(cfg.comandoPrueba, cfg.repo, cfg.timeoutMinutos);
        } finally {
          await cerrarProcesosDeTurno({
            observador: observadorPrueba,
            raizPid: resPrueba?.pid ?? null,
            desdeMs: inicioPrueba,
            turno: `r${k}-prueba`,
          });
        }
        fs.mkdirSync(logsDir, { recursive: true });
        const logRel = `logs/r${k}-prueba.log`;
        fs.writeFileSync(path.join(bloqueDir, logRel), resPrueba.salida, 'utf8');
        estadoCiclo.pruebaFinal = {
          comando: cfg.comandoPrueba,
          codigo: resPrueba.codigo,
          log: logRel,
        };

        if (!resPrueba.timedOut && resPrueba.codigo === 0) {
          log(`r${k} prueba: paso (codigo 0)`);
          estadoCiclo.hallazgosPendientes = [];
          await finalizar('APROBADO', 'OK', '', 0);
          return;
        }

        const descripcionFallo = resPrueba.timedOut
          ? `El verificador aprobo pero \`${cfg.comandoPrueba}\` no termino en ${cfg.timeoutMinutos} minutos y se detuvo. Ultimas lineas:\n${ultimasLineas(resPrueba.salida, 40)}`
          : `El verificador aprobo pero \`${cfg.comandoPrueba}\` termino con codigo ${resPrueba.codigo}. Ultimas lineas:\n${ultimasLineas(resPrueba.salida, 40)}`;
        log(resPrueba.timedOut ? `r${k} prueba: tiempo agotado` : `r${k} prueba: fallo (codigo ${resPrueba.codigo})`);

        const sintetico = {
          archivo: '',
          criterio: '',
          bloqueante: true,
          descripcion: descripcionFallo,
        };
        bloqueantes = [...bloqueantes, sintetico];
        decision = 'CAMBIOS';
      } else {
        log(`r${k} verificador: CAMBIOS`);
      }

      estadoCiclo.hallazgosPendientes = bloqueantes;

      if (estadoCiclo.correcciones < cfg.maxCorrecciones) {
        estadoCiclo.correcciones += 1;
        const n = estadoCiclo.correcciones;
        const detalles = veredictoActual.hallazgos.filter((h) => !h.bloqueante);
        const contenidoHallazgos = generarHallazgosMd({
          ronda: n,
          permitidos: cfg.permitidos,
          pruebasVerificador: cfg.pruebasVerificador,
          criterios: veredictoActual.criterios,
          hallazgos: [...bloqueantes, ...detalles],
        });
        fs.writeFileSync(path.join(bloqueDir, `hallazgos-r${n}.md`), contenidoHallazgos, 'utf8');
        continue;
      }

      const motivo = `no aprobo tras ${estadoCiclo.correcciones} correcciones`;
      log(`ESCALADO NO_CONVERGE: ${motivo}`);
      await finalizar('ESCALADO', 'NO_CONVERGE', motivo, 1);
      return;
    }
  } catch (err) {
    const mensaje = err instanceof Error ? err.message : String(err);
    const motivo = `error interno: ${mensaje}`;
    log(`ESCALADO ERROR_INTERNO: ${motivo}`);
    await finalizar('ESCALADO', 'ERROR_INTERNO', motivo, 1);
  }
}

const esPrincipal =
  typeof process.argv[1] === 'string' &&
  (import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href ||
    (process.platform === 'win32' &&
      import.meta.url.toLowerCase() === pathToFileURL(path.resolve(process.argv[1])).href.toLowerCase()));

if (esPrincipal) {
  await main();
}
