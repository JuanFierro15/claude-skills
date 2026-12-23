// Preguntas del implementador al supervisor: formato de la pregunta, archivos
// de consulta y respuesta, espera de la respuesta, aclaraciones del bloque y
// prompts con que el implementador sigue. El bucle esta en `ciclo.mjs`.

import fs from 'node:fs';
import path from 'node:path';

import { dormir as dormirReal, esObjetoPlano, quitarBom } from './comun.mjs';

export const MARCA_PREGUNTA = 'PREGUNTA AL SUPERVISOR';

export const LIMITE_PREGUNTA = 4000;

export const TEXTO_PREGUNTAR =
  'Excepcion a la regla de no preguntar: en este bloque un supervisor si te contesta. Si la instruccion se contradice con un criterio, le falta un dato que no puedes deducir o pide algo que no puedes hacer con tus permisos, no adivines: haz primero todo lo que no dependa de la duda y termina tu respuesta con una linea que diga exactamente PREGUNTA AL SUPERVISOR y, debajo, la pregunta concreta. Te contestan en esta misma conversacion. No preguntes por gusto ni lo que puedas averiguar leyendo los archivos.';

export const LIMITE_PREGUNTAS_RONDA = 3;

const SIGUE_SIN_RESPUESTA =
  'Sigue con todo lo que no dependa de esa duda, no toques ese punto y nombralo en tu reporte como pendiente.';

export const PROMPT_SIN_RESPUESTA = `[MODO EJECUTOR] Nadie pudo contestar tu pregunta. ${SIGUE_SIN_RESPUESTA}\n\n${TEXTO_PREGUNTAR}`;

export const PROMPT_SIN_MAS_PREGUNTAS = `[MODO EJECUTOR] Ya hiciste ${LIMITE_PREGUNTAS_RONDA} preguntas en este turno y no quedan mas. ${SIGUE_SIN_RESPUESTA}`;

/**
 * El prompt con la respuesta del `supervisor` o del `orquestador`. Con `cambios`
 * le pide al agente leer de nuevo la instruccion.
 */
export function promptRespuesta({ quien, respuesta, cambios = [], rutaInstruccion }) {
  const partes = [`[MODO EJECUTOR] El ${quien} contesta tu pregunta:`, respuesta];
  if (cambios.length > 0) {
    partes.push(`Cambio el encargo (${cambios.join(', ')}). Lee de nuevo ${rutaInstruccion} antes de seguir.`);
  }
  partes.push('Sigue donde ibas y termina la tarea.', TEXTO_PREGUNTAR);
  return partes.join('\n\n');
}

/** La nota de `avisos.md` cuando nadie contesto: minutos enteros hacia abajo. */
export function notaSinRespuesta(esperaMs) {
  return `sin respuesta en ${Math.floor(esperaMs / 60000)} min`;
}

/**
 * La seccion que `verificacion.md` y `reverificacion-r<n>.md` llevan antes de
 * las senales cuando hay `aclaraciones.md`; si no existe o no es un archivo,
 * texto vacio.
 */
export function seccionAclaracionesMd(bloqueDir) {
  const ruta = path.join(bloqueDir, 'aclaraciones.md');
  if (!fs.statSync(ruta, { throwIfNoEntry: false })?.isFile()) return '';
  return [
    '## Aclaraciones del bloque',
    '',
    `El implementador pregunto y le contestaron en \`${ruta}\`: leelo. Lo que contesta el orquestador vale como parte de la instruccion. Lo que contesta el supervisor aclara la instruccion, pero no puede cambiar un criterio ni permitir que se debilite una prueba: si lo hace, es un hallazgo bloqueante.`,
    '',
    '',
  ].join('\n');
}

const SUFIJO_CORTE = '\n[pregunta cortada]';

const NOMBRE_CONSULTA = /^(?:consulta-([1-9]\d*)\.md|respuesta-([1-9]\d*)\.json)$/;

// Quita el `\r`, los espacios y los tabuladores del final de una linea. Cuenta
// desde el final, sin expresiones regulares que retrocedan.
function sinBlancosFinales(linea) {
  let fin = linea.length;
  while (fin > 0 && (linea[fin - 1] === ' ' || linea[fin - 1] === '\t' || linea[fin - 1] === '\r')) fin -= 1;
  return linea.slice(0, fin);
}

/**
 * Busca la pregunta al final de la respuesta de un agente. Devuelve
 * `{ tipo: 'ninguna' }`, `{ tipo: 'invalida', motivo }` o
 * `{ tipo: 'pregunta', pregunta }`.
 */
export function leerPregunta(texto) {
  if (typeof texto !== 'string') return { tipo: 'ninguna' };
  const lineas = texto.split('\n');
  let marca = -1;
  for (let i = 0; i < lineas.length; i += 1) {
    if (sinBlancosFinales(lineas[i]) !== MARCA_PREGUNTA) continue;
    if (marca !== -1) return { tipo: 'invalida', motivo: 'la marca de la pregunta esta repetida' };
    marca = i;
  }
  if (marca === -1) return { tipo: 'ninguna' };
  let pregunta = lineas.slice(marca + 1).join('\n').trim();
  if (pregunta.length === 0) return { tipo: 'invalida', motivo: 'la pregunta esta vacia' };
  if (pregunta.length > LIMITE_PREGUNTA) {
    pregunta = `${pregunta.slice(0, LIMITE_PREGUNTA - SUFIJO_CORTE.length)}${SUFIJO_CORTE}`;
  }
  return { tipo: 'pregunta', pregunta };
}

/** El numero de la proxima consulta: uno mas que el mas alto que haya en la carpeta. */
export function siguienteConsulta(bloqueDir) {
  let mayor = 0;
  for (const nombre of fs.readdirSync(bloqueDir)) {
    const partes = NOMBRE_CONSULTA.exec(nombre);
    if (partes) mayor = Math.max(mayor, Number(partes[1] ?? partes[2]));
  }
  return mayor + 1;
}

function citar(texto) {
  return String(texto)
    .split(/\r\n|\n|\r/)
    .map((linea) => (linea.length > 0 ? `> ${linea}` : '>'))
    .join('\n');
}

function enUnaLinea(texto) {
  return String(texto).replace(/\r\n|\n|\r/g, ' ');
}

function listaEnUnaLinea(elementos) {
  return elementos.map(enUnaLinea).join(' | ');
}

/**
 * Escribe `consulta-<n>.md` para que el orquestador conteste en
 * `respuesta-<n>.json`, que no se crea aqui.
 */
export function escribirConsulta({ bloqueDir, n, hora, turno, pregunta, causa, evidencia }) {
  const rutaConsulta = path.resolve(bloqueDir, `consulta-${n}.md`);
  const rutaRespuesta = path.resolve(bloqueDir, `respuesta-${n}.json`);
  const contenido = [
    `# Consulta ${n} del supervisor`,
    '',
    `- Hora: ${hora}`,
    `- Turno: ${turno}`,
    '',
    'Pregunta del agente:',
    '',
    citar(pregunta),
    '',
    `Causa: ${enUnaLinea(causa)}`,
    '',
    `Evidencia: ${listaEnUnaLinea(evidencia)}`,
    '',
    '## Como responder',
    '',
    `Escribe este archivo: ${rutaRespuesta}`,
    '',
    'Con la respuesta para el agente:',
    '',
    '```json',
    '{ "tipo": "respuesta", "respuesta": "lo que se le dice al agente" }',
    '```',
    '',
    'O, si necesitas mas tiempo para decidir:',
    '',
    '```json',
    '{ "tipo": "espera", "motivo": "por que todavia no puedes responder" }',
    '```',
    '',
  ].join('\n');
  // Se escribe aparte y se renombra: quien vigila la carpeta nunca lee una consulta a medias.
  const rutaTemporal = `${rutaConsulta}.tmp`;
  fs.writeFileSync(rutaTemporal, contenido, 'utf8');
  fs.renameSync(rutaTemporal, rutaConsulta);
  return { rutaConsulta, rutaRespuesta };
}

function respuestaInvalida(motivo) {
  return { estado: 'invalida', motivo };
}

/**
 * Lee el archivo de respuesta. Devuelve `{ estado }` con `ausente`,
 * `respuesta`, `espera` o `invalida`; nunca lanza.
 */
export function leerRespuesta(ruta) {
  let contenido;
  try {
    contenido = fs.readFileSync(ruta, 'utf8');
  } catch (err) {
    if (err?.code === 'ENOENT') return { estado: 'ausente' };
    return respuestaInvalida(`no se puede leer (${err?.code ?? err?.message})`);
  }
  let datos;
  try {
    datos = JSON.parse(quitarBom(contenido));
  } catch {
    return respuestaInvalida('no es JSON');
  }
  if (!esObjetoPlano(datos)) return respuestaInvalida('no es un objeto');
  if (datos.tipo !== 'respuesta' && datos.tipo !== 'espera') return respuestaInvalida('tipo desconocido');
  const campo = datos.tipo === 'respuesta' ? 'respuesta' : 'motivo';
  const sobra = Object.keys(datos).find((nombre) => nombre !== 'tipo' && nombre !== campo);
  if (sobra !== undefined) return respuestaInvalida(`campo de mas: ${sobra}`);
  const texto = datos[campo];
  if (typeof texto !== 'string' || texto.trim().length === 0) {
    return respuestaInvalida(`${campo} debe ser texto no vacio`);
  }
  return datos.tipo === 'respuesta' ? { estado: 'respuesta', respuesta: texto } : { estado: 'espera', motivo: texto };
}

/**
 * Espera la respuesta del orquestador. Devuelve `{ tipo: 'respuesta',
 * respuesta, esperaMs }` o `{ tipo: 'vencida', esperaMs }`. Una `espera` amplia
 * el plazo a `limiteEsperaMs` contado desde el inicio, asi que repetirla no lo
 * mueve mas.
 */
export async function esperarRespuesta({
  ruta,
  limiteMs = 1800000,
  limiteEsperaMs = 14400000,
  pollMs = 5000,
  ahora = Date.now,
  dormir = dormirReal,
  alCambio,
}) {
  const inicio = ahora();
  let plazo = inicio + limiteMs;
  let previo = { estado: 'ausente', motivo: undefined };
  for (;;) {
    // La hora se toma antes de leer: lo que esta en disco al vencer el plazo se acepta.
    const hora = ahora();
    const lectura = leerRespuesta(ruta);
    const cambio = lectura.estado !== previo.estado || lectura.motivo !== previo.motivo;
    previo = { estado: lectura.estado, motivo: lectura.motivo };
    if (cambio && lectura.estado !== 'ausente') alCambio?.({ estado: lectura.estado, motivo: lectura.motivo });
    if (lectura.estado === 'respuesta') {
      return { tipo: 'respuesta', respuesta: lectura.respuesta, esperaMs: hora - inicio };
    }
    if (lectura.estado === 'espera') plazo = inicio + Math.max(limiteMs, limiteEsperaMs);
    if (hora >= plazo) return { tipo: 'vencida', esperaMs: hora - inicio };
    await dormir(Math.min(pollMs, plazo - hora));
  }
}

/** Agrega una entrada al final de `<bloqueDir>/aclaraciones.md`, creandolo si no existe. */
export function agregarAclaracionMd({ bloqueDir, hora, turno, pregunta, respondio, respuesta, evidencia = [], cambios = [] }) {
  const ruta = path.join(bloqueDir, 'aclaraciones.md');
  const lineas = [`## ${hora} · ${turno} · ${respondio}`, '', 'Pregunta:', '', citar(pregunta), ''];
  if (respuesta === null) lineas.push('Sin respuesta.');
  else lineas.push('Respuesta:', '', citar(respuesta));
  const detalles = [];
  if (evidencia.length > 0) detalles.push(`- Evidencia: ${listaEnUnaLinea(evidencia)}`);
  if (cambios.length > 0) detalles.push(`- Cambio: ${listaEnUnaLinea(cambios)}`);
  if (detalles.length > 0) lineas.push('', ...detalles);
  const entrada = `${lineas.join('\n')}\n`;
  if (fs.existsSync(ruta)) {
    fs.appendFileSync(ruta, `\n${entrada}`, 'utf8');
  } else {
    fs.writeFileSync(ruta, `# Aclaraciones del bloque\n\n${entrada}`, 'utf8');
  }
  return ruta;
}
