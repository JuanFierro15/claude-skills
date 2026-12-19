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

/**
 * Nombre de la subcarpeta de `<raiz>/projects/` para `repo`: ruta absoluta
 * con cada caracter que no sea letra o digito cambiado por `-`.
 */
export function carpetaRepoClaude(repo) {
  return path.resolve(repo).replace(/[^A-Za-z0-9]/g, '-');
}

/**
 * Busca el unico `.jsonl` creado desde `inicioMs` en `<raiz>/projects/<carpeta del repo>/`.
 */
export function buscarSesionClaudeNueva(inicioMs, repo, { raiz } = {}) {
  if (typeof repo !== 'string' || repo.trim().length === 0) {
    return { ok: false, motivo: 'falta el repositorio para ubicar la sesion de claude' };
  }
  const base = path.resolve(typeof raiz === 'string' && raiz.length > 0 ? raiz : raizClaudePorDefecto());
  const carpeta = path.join(base, 'projects', carpetaRepoClaude(repo));
  let entradas;
  try {
    entradas = fs.readdirSync(carpeta, { withFileTypes: true });
  } catch (err) {
    if (err?.code === 'ENOENT') return { ok: false, motivo: 'no se encontro la carpeta de sesiones de claude' };
    return { ok: false, motivo: `no se pudo leer la carpeta de sesiones de claude: ${err.message}` };
  }
  const encontradas = [];
  for (const entrada of entradas) {
    if (!entrada.isFile() || !entrada.name.endsWith('.jsonl')) continue;
    const ruta = path.join(carpeta, entrada.name);
    let st;
    try {
      st = fs.statSync(ruta);
    } catch {
      continue;
    }
    const creadoMs = st.birthtimeMs > 0 ? st.birthtimeMs : st.ctimeMs;
    if (creadoMs >= inicioMs) encontradas.push(ruta);
  }
  if (encontradas.length === 0) return { ok: false, motivo: 'no se encontro ninguna sesion nueva de claude' };
  if (encontradas.length > 1) return { ok: false, motivo: `hay ${encontradas.length} sesiones nuevas de claude` };
  return { ok: true, ruta: encontradas[0], sessionId: path.basename(encontradas[0], '.jsonl') };
}

function detalleEntradaClaude(entrada) {
  if (!esObjetoPlano(entrada)) return '';
  const valor =
    entrada.command ??
    entrada.CommandLine ??
    entrada.filePath ??
    entrada.file_path ??
    entrada.path ??
    entrada.pattern ??
    entrada.url ??
    entrada.query;
  if (valor !== undefined && valor !== null) return String(valor).slice(0, 600);
  return JSON.stringify(entrada).slice(0, 400);
}

/**
 * Extrae las llamadas `{ herramienta, detalle, negado? }` desde las lineas de
 * una sesion de Claude Code, tolerando que la ultima llamada aun no tenga resultado.
 */
export function llamadasDesdeSesionClaude(lineas) {
  const lista = Array.isArray(lineas) ? lineas : [];
  const llamadas = [];
  const negadas = new Set();
  for (const lineaCruda of lista) {
    if (typeof lineaCruda !== 'string' || lineaCruda.trim().length === 0) continue;
    let obj;
    try {
      obj = JSON.parse(lineaCruda);
    } catch {
      continue;
    }
    if (!esObjetoPlano(obj) || obj.isSidechain === true) continue;
    const partes = Array.isArray(obj.message?.content) ? obj.message.content : [];
    const rechazadaPorLinea = obj.permissionDecision?.decision === 'reject';
    for (const p of partes) {
      if (!esObjetoPlano(p)) continue;
      if (p.type === 'tool_use') {
        llamadas.push({
          id: typeof p.id === 'string' ? p.id : null,
          herramienta: String(p.name ?? 'desconocida').toLowerCase(),
          detalle: detalleEntradaClaude(p.input),
        });
      } else if (p.type === 'tool_result' && typeof p.tool_use_id === 'string') {
        if (rechazadaPorLinea || (p.is_error && /denied|permission/i.test(JSON.stringify(p.content ?? '')))) {
          negadas.add(p.tool_use_id);
        }
      }
    }
  }
  return {
    disponible: true,
    llamadas: llamadas.map(({ id, herramienta, detalle }) =>
      id && negadas.has(id) ? { herramienta, detalle, negado: true } : { herramienta, detalle },
    ),
  };
}

/**
 * Lee las llamadas de un turno de Claude Code (continuado desde `lineasAntes` o
 * el unico `.jsonl` creado desde `inicioTurnoMs` en la carpeta del repo). Nunca lanza.
 */
export function leerLlamadasTurnoClaude({
  repo,
  conversacionId = null,
  lineasAntes = 0,
  inicioTurnoMs = 0,
  raiz,
} = {}) {
  try {
    let ruta;
    let idHallado = conversacionId ?? null;
    let desde = 0;
    if (conversacionId) {
      ruta = rutaSesionClaude(conversacionId, { raiz });
      desde = lineasAntes;
      if (!ruta) {
        return {
          disponible: false,
          motivo: 'no se encontro el historial de la sesion de claude',
          llamadas: [],
          conversacionId: idHallado,
        };
      }
    } else {
      const busqueda = buscarSesionClaudeNueva(inicioTurnoMs, repo, { raiz });
      if (!busqueda.ok) {
        return { disponible: false, motivo: busqueda.motivo, llamadas: [], conversacionId: null };
      }
      ruta = busqueda.ruta;
      idHallado = busqueda.sessionId;
    }
    const res = llamadasDesdeSesionClaude(leerLineasSesion(ruta, desde));
    return {
      disponible: true,
      llamadas: res.llamadas,
      conversacionId: idHallado,
    };
  } catch (err) {
    return {
      disponible: false,
      motivo: err instanceof Error ? err.message : String(err),
      llamadas: [],
      conversacionId: conversacionId ?? null,
    };
  }
}
