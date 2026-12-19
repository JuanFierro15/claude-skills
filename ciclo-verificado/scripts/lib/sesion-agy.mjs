// Conversacion de agy.
// agy guarda cada conversacion en `<raiz>/<conversation_id>.db`, una base SQLite
// con la tabla `steps`. Este modulo la abre en solo lectura y traduce las
// llamadas a herramientas del turno a los eventos que lee
// `auditarAccesosOpencode`, sin tocar esa funcion.
//
// El formato interno (protobuf sin esquema publicado) lo define agy y puede
// cambiar: ante cualquier cosa que no se entienda, el turno queda sin auditar.

import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { esObjetoPlano } from './comun.mjs';

const RE_ID_CONVERSACION = /^[A-Za-z0-9-]+$/;
const TIPO_PASO_LLAMADA = 132;
// Tipos de paso que no traen llamada en los datos reales: se aceptan solo si de verdad no la traen.
const TIPOS_PASO_SIN_LLAMADA = new Set([14, 15, 17, 101]);
const ESTADO_TERMINO = 3;
const ESTADO_NEGADA = 7;
const ESTADO_SEGUNDO_PLANO = 6;
const SERVIDOR_MCP_PERMITIDO = 'engram';
const HERRAMIENTAS_INTERNAS = new Set(['update_steps', 'finish']);
// manage_task con send_input le escribe al stdin de un proceso vivo: solo se omiten estas acciones.
const ACCIONES_MANAGE_TASK_OMITIDAS = new Set(['list', 'status', 'kill']);
const HERRAMIENTAS_ARCHIVO = { read_file: 'read', write_file: 'write', edit_file: 'edit' };

function raizAgyPorDefecto() {
  const config = process.env.CICLO_AGY_CONVERSACIONES;
  if (typeof config === 'string' && config.length > 0) return config;
  return path.join(os.homedir(), '.gemini', 'antigravity-cli', 'conversations');
}

/**
 * Ruta absoluta de `<raiz>/<conversationId>.db`; null si el id no es un texto de
 * letras, digitos y guiones o si la base no existe.
 */
export function rutaConversacionAgy(conversationId, { raiz } = {}) {
  if (typeof conversationId !== 'string' || !RE_ID_CONVERSACION.test(conversationId)) return null;
  const base = path.resolve(typeof raiz === 'string' && raiz.length > 0 ? raiz : raizAgyPorDefecto());
  const ruta = path.join(base, `${conversationId}.db`);
  return fs.existsSync(ruta) ? ruta : null;
}

// `node:sqlite` se carga con require dentro de un try: un Node sin el modulo no
// tumba el ciclo, solo deja el turno sin auditar.
function cargarSqliteReal() {
  const require = createRequire(import.meta.url);
  return require('node:sqlite');
}

function cargarDatabaseSync(cargarSqlite = cargarSqliteReal) {
  const { DatabaseSync } = cargarSqlite();
  if (typeof DatabaseSync !== 'function') throw new Error('node:sqlite sin DatabaseSync');
  return DatabaseSync;
}

/** `max(idx) + 1` de `steps`; 0 si la ruta es null o la base no existe. */
export function contarPasosAgy(ruta) {
  if (ruta === null || ruta === undefined || !fs.existsSync(ruta)) return 0;
  const DatabaseSync = cargarDatabaseSync();
  const base = new DatabaseSync(ruta, { readOnly: true });
  try {
    const fila = base.prepare('SELECT max(idx) AS ultimo FROM steps').get();
    const ultimo = fila?.ultimo;
    return typeof ultimo === 'number' || typeof ultimo === 'bigint' ? Number(ultimo) + 1 : 0;
  } finally {
    base.close();
  }
}

// ---------------------------------------------------------------------------
// Protobuf minimo: solo lo que hace falta para llegar a los campos conocidos.
// ---------------------------------------------------------------------------

function leerVarint(buf, inicio) {
  let valor = 0n;
  let desplazamiento = 0n;
  let i = inicio;
  while (true) {
    if (i >= buf.length || desplazamiento > 63n) throw new Error('varint truncado');
    const byte = buf[i];
    i += 1;
    valor |= BigInt(byte & 0x7f) << desplazamiento;
    if ((byte & 0x80) === 0) return { valor, siguiente: i };
    desplazamiento += 7n;
  }
}

/** Campos del primer nivel del mensaje: `[{ campo, tipo, datos }]`. Lanza si el cable esta roto. */
function leerCampos(buf) {
  const campos = [];
  let i = 0;
  while (i < buf.length) {
    const clave = leerVarint(buf, i);
    i = clave.siguiente;
    const campo = Number(clave.valor >> 3n);
    const tipo = Number(clave.valor & 7n);
    if (campo === 0) throw new Error('campo 0');
    if (tipo === 0) {
      const dato = leerVarint(buf, i);
      i = dato.siguiente;
      campos.push({ campo, tipo, datos: dato.valor });
    } else if (tipo === 2) {
      const largo = leerVarint(buf, i);
      i = largo.siguiente;
      const fin = i + Number(largo.valor);
      if (largo.valor > BigInt(buf.length) || fin > buf.length) throw new Error('longitud fuera del mensaje');
      campos.push({ campo, tipo, datos: buf.subarray(i, fin) });
      i = fin;
    } else if (tipo === 1 || tipo === 5) {
      const largo = tipo === 1 ? 8 : 4;
      if (i + largo > buf.length) throw new Error('campo fijo truncado');
      campos.push({ campo, tipo, datos: buf.subarray(i, i + largo) });
      i += largo;
    } else {
      throw new Error(`tipo de cable ${tipo}`);
    }
  }
  return campos;
}

/** El mensaje se lee bien pero el campo buscado aparece mas de una vez. */
class CampoRepetido extends Error {}

/**
 * Contenido del campo `campo` de tipo texto o mensaje (tipo 2); null si no esta.
 * Lanza `CampoRepetido` si aparece mas de una vez, con cualquier tipo de cable.
 */
function campoUnicoBytes(buf, campo) {
  const hallados = leerCampos(buf).filter((item) => item.campo === campo);
  if (hallados.length > 1) throw new CampoRepetido(`campo ${campo} repetido`);
  return hallados.length === 1 && hallados[0].tipo === 2 ? hallados[0].datos : null;
}

/** Sigue una ruta de campos de mensaje; null si algun nivel no existe. */
function seguirRuta(buf, ruta) {
  let actual = buf;
  for (const campo of ruta) {
    actual = campoUnicoBytes(actual, campo);
    if (actual === null) return null;
  }
  return actual;
}

function texto(bytes) {
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

/**
 * Llamada del paso (campo 5 -> 4): `{ id, nombre, argumentos (texto JSON) }`;
 * null si no esta o no trae sus tres campos. Lanza si el protobuf no se puede leer
 * o si un campo se repite.
 */
function leerLlamada(payload) {
  const mensaje = seguirRuta(payload, [5, 4]);
  if (mensaje === null) return null;
  const id = campoUnicoBytes(mensaje, 1);
  const nombre = campoUnicoBytes(mensaje, 2);
  const argumentos = campoUnicoBytes(mensaje, 3);
  if (id === null || nombre === null || argumentos === null) return null;
  const idTexto = texto(id);
  if (!idTexto.startsWith('call_')) return null;
  return { id: idTexto, nombre: texto(nombre), argumentos: texto(argumentos) };
}

/** Carpeta donde corrio un run_command (140 -> 2 -> 6 -> 2 -> 7); null si no viene. */
function leerCarpetaResultado(payload) {
  const bytes = seguirRuta(payload, [140, 2, 6, 2, 7]);
  if (bytes === null) return null;
  const carpeta = texto(bytes);
  return carpeta.length > 0 ? carpeta : null;
}

function noDisponible(motivo) {
  return { disponible: false, motivo };
}

/** Motivo del turno cuando la lectura de un paso lanzo: campo repetido o protobuf ilegible. */
function motivoDeLectura(err, idx) {
  if (err instanceof CampoRepetido) return `paso ${idx}: campo repetido en el protobuf`;
  return `paso ${idx}: protobuf ilegible`;
}

/**
 * Paso de un tipo que no deberia traer llamada (14, 15, 17, 101): `{ omitir: true }`
 * si de verdad no la trae, o `{ motivo }` si trae algo en 5 -> 4 o no se puede leer.
 */
function revisarPasoSinLlamada(fila, tipo) {
  let hallado;
  try {
    hallado = seguirRuta(fila.step_payload, [5, 4]);
  } catch (err) {
    return { motivo: motivoDeLectura(err, fila.idx) };
  }
  if (hallado !== null) return { motivo: `paso ${fila.idx}: llamada en un paso de tipo ${tipo}` };
  return { omitir: true };
}

/**
 * Traduce un paso 132 a un evento para `auditarAccesosOpencode`. Devuelve
 * `{ omitir: true }`, `{ evento, sinSandbox }` o `{ motivo }` si el turno no se puede auditar entero.
 */
function traducirPaso(fila, repo) {
  const { status, step_payload: payload } = fila;
  let llamada;
  let carpeta = null;
  try {
    llamada = leerLlamada(payload);
    if (llamada !== null && llamada.nombre === 'run_command') carpeta = leerCarpetaResultado(payload);
  } catch (err) {
    return { motivo: motivoDeLectura(err, fila.idx) };
  }
  if (llamada === null) return { motivo: `paso ${fila.idx}: la llamada no esta completa` };

  let argumentos;
  try {
    argumentos = JSON.parse(llamada.argumentos);
  } catch {
    return { motivo: `paso ${fila.idx}: los argumentos de ${llamada.nombre} no son JSON` };
  }
  if (!esObjetoPlano(argumentos)) {
    return { motivo: `paso ${fila.idx}: los argumentos de ${llamada.nombre} no son un objeto JSON` };
  }

  const { nombre } = llamada;
  if (nombre === 'manage_task') {
    if (!Object.hasOwn(argumentos, 'Action')) return { motivo: `paso ${fila.idx}: manage_task sin Action` };
    if (!ACCIONES_MANAGE_TASK_OMITIDAS.has(argumentos.Action)) {
      return { motivo: `paso ${fila.idx}: manage_task con Action ${JSON.stringify(argumentos.Action)}` };
    }
    return { omitir: true };
  }
  if (HERRAMIENTAS_INTERNAS.has(nombre)) return { omitir: true };
  if (nombre === 'call_mcp_tool') {
    // Lista blanca exacta: Engram solo lee y escribe su propia memoria.
    if (argumentos.ServerName === SERVIDOR_MCP_PERMITIDO) return { omitir: true };
    return { motivo: `herramienta sin auditar: call_mcp_tool ${argumentos.ServerName}/${argumentos.ToolName}` };
  }

  // Sin el argumento que la auditoria necesita no se sabe que se intento: el turno
  // queda sin auditar, tambien si el paso fue negado.
  const sinArgumento = (requerido) => ({ motivo: `paso ${fila.idx}: ${nombre} sin ${requerido}` });
  const esTextoNoVacio = (valor) => typeof valor === 'string' && valor.trim().length > 0;

  let tool;
  let input;
  if (nombre === 'run_command') {
    if (!esTextoNoVacio(argumentos.CommandLine)) return sinArgumento('CommandLine');
    tool = 'bash';
    input = { command: argumentos.CommandLine, workdir: carpeta ?? repo };
  } else if (Object.hasOwn(HERRAMIENTAS_ARCHIVO, nombre)) {
    if (!esTextoNoVacio(argumentos.Path)) return sinArgumento('Path');
    tool = HERRAMIENTAS_ARCHIVO[nombre];
    input = { filePath: argumentos.Path };
  } else if (nombre === 'search_web') {
    if (!esTextoNoVacio(argumentos.query)) return sinArgumento('query');
    tool = 'websearch';
    input = { query: argumentos.query };
  } else {
    return { motivo: `herramienta sin auditar: ${nombre}` };
  }

  if (status !== ESTADO_TERMINO && status !== ESTADO_SEGUNDO_PLANO && status !== ESTADO_NEGADA) {
    return { motivo: `llamada sin resultado: ${nombre}` };
  }
  const state = { input };
  if (status === ESTADO_NEGADA) state.error = 'permission denied';
  return {
    evento: { type: 'tool_use', part: { type: 'tool', tool, state } },
    // Un run_command negado (estado 7) no corrio: no cuenta como corrido sin sandbox.
    sinSandbox: nombre === 'run_command' && argumentos.BypassSandbox === true && status !== ESTADO_NEGADA,
  };
}

/**
 * Lee los pasos con `idx >= desde` de la conversacion y los traduce a eventos
 * para `auditarAccesosOpencode`. Devuelve `{ disponible: true, eventos, comandosSinSandbox }`
 * o `{ disponible: false, motivo }`. Nunca lanza.
 */
export function eventosDesdeConversacionAgy(ruta, { repo, desde = 0, cargarSqlite } = {}) {
  try {
    if (typeof ruta !== 'string' || !fs.existsSync(ruta)) {
      return noDisponible('no se encontro la conversacion de agy');
    }
    let DatabaseSync;
    try {
      DatabaseSync = cargarDatabaseSync(cargarSqlite);
    } catch {
      return noDisponible('node:sqlite no disponible');
    }
    let base;
    try {
      base = new DatabaseSync(ruta, { readOnly: true });
    } catch (err) {
      return noDisponible(`no se pudo leer la conversacion de agy: ${err instanceof Error ? err.message : String(err)}`);
    }
    let filas;
    try {
      filas = base
        .prepare('SELECT idx, step_type, status, step_payload FROM steps WHERE idx >= ? ORDER BY idx')
        .all(Number.isInteger(desde) && desde > 0 ? desde : 0);
    } catch (err) {
      return noDisponible(`no se pudo leer la tabla steps: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      base.close();
    }
    if (filas.length === 0) return noDisponible('el turno no dejo pasos en la conversacion');

    const eventos = [];
    let comandosSinSandbox = 0;
    for (const fila of filas) {
      const tipo = Number(fila.step_type);
      let traducido;
      if (tipo === TIPO_PASO_LLAMADA) {
        traducido = traducirPaso({ ...fila, status: Number(fila.status) }, repo);
      } else if (TIPOS_PASO_SIN_LLAMADA.has(tipo)) {
        traducido = revisarPasoSinLlamada(fila, tipo);
      } else {
        traducido = { motivo: `paso ${fila.idx}: tipo de paso desconocido ${tipo}` };
      }
      if (traducido.motivo !== undefined) return noDisponible(traducido.motivo);
      if (traducido.omitir) continue;
      eventos.push(traducido.evento);
      if (traducido.sinSandbox) comandosSinSandbox += 1;
    }
    return { disponible: true, eventos, comandosSinSandbox };
  } catch (err) {
    return noDisponible(`error al leer la conversacion de agy: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * Busca el unico `.db` creado desde `inicioMs` en la carpeta de conversaciones de agy.
 */
export function buscarConversacionAgyNueva(inicioMs, { raiz } = {}) {
  const base = path.resolve(typeof raiz === 'string' && raiz.length > 0 ? raiz : raizAgyPorDefecto());
  let entradas;
  try {
    entradas = fs.readdirSync(base, { withFileTypes: true });
  } catch (err) {
    if (err?.code === 'ENOENT') return { ok: false, motivo: 'no se encontro la carpeta de conversaciones de agy' };
    return { ok: false, motivo: `no se pudo leer la carpeta de conversaciones de agy: ${err.message}` };
  }
  const encontradas = [];
  for (const entrada of entradas) {
    if (!entrada.isFile() || !entrada.name.endsWith('.db')) continue;
    const ruta = path.join(base, entrada.name);
    let st;
    try {
      st = fs.statSync(ruta);
    } catch {
      continue;
    }
    const creadoMs = st.birthtimeMs > 0 ? st.birthtimeMs : st.ctimeMs;
    if (creadoMs >= inicioMs) encontradas.push(ruta);
  }
  if (encontradas.length === 0) return { ok: false, motivo: 'no se encontro ninguna conversacion nueva de agy' };
  if (encontradas.length > 1) return { ok: false, motivo: `hay ${encontradas.length} conversaciones nuevas de agy` };
  return { ok: true, ruta: encontradas[0], conversationId: path.basename(encontradas[0], '.db') };
}

function detallePasoAgy(entrada) {
  const valor =
    entrada.command ??
    entrada.CommandLine ??
    entrada.filePath ??
    entrada.file_path ??
    entrada.path ??
    entrada.Path ??
    entrada.pattern ??
    entrada.url ??
    entrada.query;
  if (valor !== undefined && valor !== null) return String(valor).slice(0, 600);
  const texto = JSON.stringify(entrada);
  return texto.slice(0, 400);
}

function traducirLlamadaPasoAgy(fila) {
  let llamada;
  try {
    llamada = leerLlamada(fila.step_payload);
  } catch (err) {
    return { motivo: motivoDeLectura(err, fila.idx) };
  }
  if (llamada === null) return { motivo: `paso ${fila.idx}: la llamada no esta completa` };

  let argumentos;
  try {
    argumentos = JSON.parse(llamada.argumentos);
  } catch {
    return { motivo: `paso ${fila.idx}: los argumentos de ${llamada.nombre} no son JSON` };
  }
  if (!esObjetoPlano(argumentos)) {
    return { motivo: `paso ${fila.idx}: los argumentos de ${llamada.nombre} no son un objeto JSON` };
  }

  const { nombre } = llamada;
  if (HERRAMIENTAS_INTERNAS.has(nombre)) return { omitir: true };
  if (nombre === 'manage_task' && ACCIONES_MANAGE_TASK_OMITIDAS.has(argumentos.Action)) {
    return { omitir: true };
  }
  if (nombre === 'call_mcp_tool' && argumentos.ServerName === SERVIDOR_MCP_PERMITIDO) {
    return { omitir: true };
  }

  let herramienta;
  if (Object.hasOwn(HERRAMIENTAS_ARCHIVO, nombre)) herramienta = HERRAMIENTAS_ARCHIVO[nombre];
  else if (nombre === 'run_command') herramienta = 'bash';
  else if (nombre === 'search_web') herramienta = 'websearch';
  else herramienta = nombre;

  const salida = {
    herramienta,
    detalle: detallePasoAgy(argumentos),
  };
  if (Number(fila.status) === ESTADO_NEGADA) salida.negado = true;
  return { llamada: salida };
}

/**
 * Lee las llamadas `{ herramienta, detalle, negado? }` de una conversacion de agy
 * desde el paso `desde`, tolerando que la ultima llamada aun no tenga resultado.
 */
export function llamadasDesdeConversacionAgy(ruta, { desde = 0, cargarSqlite } = {}) {
  try {
    if (typeof ruta !== 'string' || !fs.existsSync(ruta)) {
      return noDisponible('no se encontro la conversacion de agy');
    }
    let DatabaseSync;
    try {
      DatabaseSync = cargarDatabaseSync(cargarSqlite);
    } catch {
      return noDisponible('node:sqlite no disponible');
    }
    let base;
    try {
      base = new DatabaseSync(ruta, { readOnly: true });
    } catch (err) {
      return noDisponible(`no se pudo leer la conversacion de agy: ${err instanceof Error ? err.message : String(err)}`);
    }
    let filas;
    try {
      filas = base
        .prepare('SELECT idx, step_type, status, step_payload FROM steps WHERE idx >= ? ORDER BY idx')
        .all(Number.isInteger(desde) && desde > 0 ? desde : 0);
    } catch (err) {
      return noDisponible(`no se pudo leer la tabla steps: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      base.close();
    }

    const llamadas = [];
    for (const fila of filas) {
      const tipo = Number(fila.step_type);
      if (tipo === TIPO_PASO_LLAMADA) {
        const res = traducirLlamadaPasoAgy(fila);
        if (res.motivo !== undefined) return noDisponible(res.motivo);
        if (res.omitir) continue;
        llamadas.push(res.llamada);
      } else if (TIPOS_PASO_SIN_LLAMADA.has(tipo)) {
        const res = revisarPasoSinLlamada(fila, tipo);
        if (res.motivo !== undefined) return noDisponible(res.motivo);
      } else {
        return noDisponible(`paso ${fila.idx}: tipo de paso desconocido ${tipo}`);
      }
    }
    return { disponible: true, llamadas };
  } catch (err) {
    return noDisponible(`error al leer la conversacion de agy: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * Lee las llamadas de un turno de agy (continuado desde `pasosAntes` o el unico `.db`
 * creado desde `inicioTurnoMs`). Nunca lanza.
 */
export function leerLlamadasTurnoAgy({
  conversacionId = null,
  pasosAntes = 0,
  inicioTurnoMs = 0,
  raiz,
} = {}) {
  let ruta;
  let idHallado = conversacionId ?? null;
  let desde = 0;
  if (conversacionId) {
    ruta = rutaConversacionAgy(conversacionId, { raiz });
    desde = pasosAntes;
    if (!ruta) {
      return {
        disponible: false,
        motivo: 'no se encontro la conversacion de agy',
        llamadas: [],
        conversacionId: idHallado,
      };
    }
  } else {
    const busqueda = buscarConversacionAgyNueva(inicioTurnoMs, { raiz });
    if (!busqueda.ok) {
      return { disponible: false, motivo: busqueda.motivo, llamadas: [], conversacionId: null };
    }
    ruta = busqueda.ruta;
    idHallado = busqueda.conversationId;
  }
  const res = llamadasDesdeConversacionAgy(ruta, { desde });
  if (!res.disponible) {
    return { disponible: false, motivo: res.motivo, llamadas: [], conversacionId: idHallado };
  }
  return {
    disponible: true,
    llamadas: res.llamadas,
    conversacionId: idHallado,
  };
}
