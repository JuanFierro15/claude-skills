// Historial de sesion de Claude Code.
// Claude Code guarda cada sesion en `<raiz>/projects/<carpeta>/<session_id>.jsonl`,
// una linea JSON por evento. Este modulo busca ese archivo y traduce las
// llamadas a herramientas del turno a los eventos que lee
// `auditarAccesosOpencode`, sin tocar esa funcion.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { esObjetoPlano } from './comun.mjs';

const RE_ID_SESION = /^[A-Za-z0-9-]+$/;

function raizClaudePorDefecto() {
  const config = process.env.CLAUDE_CONFIG_DIR;
  if (typeof config === 'string' && config.length > 0) return config;
  return path.join(os.homedir(), '.claude');
}

/**
 * Ruta absoluta del unico `<sessionId>.jsonl` que exista en una subcarpeta
 * directa de `<raiz>/projects`; null si no hay ninguno, si hay mas de uno o si
 * el id no es un texto de letras, digitos y guiones.
 */
export function rutaSesionClaude(sessionId, { raiz } = {}) {
  if (typeof sessionId !== 'string' || !RE_ID_SESION.test(sessionId)) return null;
  const base = path.resolve(typeof raiz === 'string' && raiz.length > 0 ? raiz : raizClaudePorDefecto());
  const proyectos = path.join(base, 'projects');
  let carpetas;
  try {
    carpetas = fs.readdirSync(proyectos);
  } catch (err) {
    // Sin carpeta projects no hay historial; cualquier otro error (permisos,
    // ruta que no es carpeta) sube para que el turno diga por que no se leyo.
    if (err?.code === 'ENOENT') return null;
    throw err;
  }
  const encontradas = [];
  for (const carpeta of carpetas) {
    const candidata = path.join(proyectos, carpeta, `${sessionId}.jsonl`);
    if (fs.existsSync(candidata)) encontradas.push(candidata);
  }
  return encontradas.length === 1 ? encontradas[0] : null;
}

function lineasNoVacias(ruta) {
  if (ruta === null || ruta === undefined) return [];
  let texto;
  try {
    texto = fs.readFileSync(ruta, 'utf8');
  } catch (err) {
    if (err?.code === 'ENOENT') return [];
    throw err;
  }
  return texto.split(/\r?\n/).filter((linea) => linea.trim().length > 0);
}

/** Numero de lineas no vacias del archivo; 0 si la ruta es null o el archivo no existe. */
export function contarLineasSesion(ruta) {
  return lineasNoVacias(ruta).length;
}

/** Lineas no vacias del archivo desde la posicion `desde` (las que dejo el turno). */
export function leerLineasSesion(ruta, desde = 0) {
  return lineasNoVacias(ruta).slice(desde);
}

// Herramientas de Claude Code que se traducen a la forma que lee la auditoria.
const HERRAMIENTAS_ARCHIVO = new Set(['Read', 'Write', 'Edit', 'MultiEdit']);

function traducirHerramienta(nombre, input, carpetaActual) {
  const datos = esObjetoPlano(input) ? input : {};
  const clave = nombre.toLowerCase();
  if (nombre === 'Bash') {
    return { tool: 'bash', input: { command: datos.command, workdir: carpetaActual } };
  }
  if (HERRAMIENTAS_ARCHIVO.has(nombre)) {
    return { tool: clave, input: { filePath: datos.file_path } };
  }
  if (nombre === 'NotebookEdit') {
    return { tool: 'edit', input: { filePath: datos.notebook_path } };
  }
  if (nombre === 'Glob' || nombre === 'Grep') {
    const entrada = { pattern: datos.pattern };
    if (datos.path !== undefined) entrada.path = datos.path;
    return { tool: clave, input: entrada };
  }
  if (nombre === 'WebSearch') return { tool: 'websearch', input: { query: datos.query } };
  if (nombre === 'WebFetch') return { tool: 'webfetch', input: { url: datos.url } };
  return null;
}

function noDisponible(motivo) {
  return { disponible: false, motivo };
}

/**
 * Traduce las lineas del turno (ya recortadas desde la posicion inicial) a
 * eventos para `auditarAccesosOpencode`. Devuelve `{ disponible: true, eventos }`
 * o `{ disponible: false, motivo }` si el turno no se puede auditar entero.
 */
export function eventosDesdeSesionClaude(lineas, { repo, permissionDenials = [] } = {}) {
  const textos = (Array.isArray(lineas) ? lineas : []).filter(
    (linea) => typeof linea === 'string' && linea.trim().length > 0,
  );
  if (textos.length === 0) return noDisponible('el turno no dejo lineas en el historial');

  const negadasPorSalida = new Set(
    (Array.isArray(permissionDenials) ? permissionDenials : [])
      .map((negada) => (esObjetoPlano(negada) ? negada.tool_use_id : undefined))
      .filter((id) => typeof id === 'string'),
  );
  const eventos = [];
  // id de la llamada -> { evento, esBash, resultado }
  const llamadas = new Map();
  let carpetaActual = repo;

  for (const texto of textos) {
    let linea;
    try {
      linea = JSON.parse(texto);
    } catch {
      return noDisponible('linea ilegible en el historial');
    }
    if (!esObjetoPlano(linea) || linea.isSidechain === true) continue;
    const contenido = esObjetoPlano(linea.message) ? linea.message.content : null;
    if (!Array.isArray(contenido)) continue;

    if (linea.type === 'assistant') {
      for (const item of contenido) {
        if (!esObjetoPlano(item) || item.type !== 'tool_use') continue;
        const nombre = typeof item.name === 'string' ? item.name : '';
        // StructuredOutput es la respuesta con --json-schema: no toca archivos ni la red.
        if (nombre === 'TodoWrite' || nombre === 'StructuredOutput') continue;
        // El workdir de un Bash se fija al leer su tool_result, con la carpeta que dejo el anterior.
        const traducida = traducirHerramienta(nombre, item.input, repo);
        if (traducida === null) return noDisponible(`herramienta sin auditar: ${nombre}`);
        const state = { input: traducida.input };
        const evento = { type: 'tool_use', part: { type: 'tool', tool: traducida.tool, state } };
        if (typeof item.id === 'string' && negadasPorSalida.has(item.id)) {
          state.error = 'permission denied';
        }
        eventos.push(evento);
        llamadas.set(item.id, { nombre, esBash: nombre === 'Bash', conResultado: false, state });
      }
    } else if (linea.type === 'user') {
      const rechazada = esObjetoPlano(linea.permissionDecision) && linea.permissionDecision.decision === 'reject';
      for (const item of contenido) {
        if (!esObjetoPlano(item) || item.type !== 'tool_result') continue;
        const llamada = llamadas.get(item.tool_use_id);
        if (llamada === undefined) continue;
        llamada.conResultado = true;
        if (rechazada) llamada.state.error = 'permission denied';
        if (llamada.esBash) {
          // Los Bash se ejecutan en serie: cada uno arranca donde dejo la terminal el anterior.
          llamada.state.input.workdir = carpetaActual;
          if (typeof linea.cwd === 'string' && linea.cwd.length > 0) carpetaActual = linea.cwd;
        }
      }
    }
  }

  for (const llamada of llamadas.values()) {
    if (!llamada.conResultado) return noDisponible(`llamada sin resultado: ${llamada.nombre}`);
  }
  return { disponible: true, eventos };
}
