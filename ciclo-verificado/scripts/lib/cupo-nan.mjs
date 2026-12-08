// Cupo de NaN.

import fs from 'node:fs';

import { LIMITE_AUTH_NAN_MS, LIMITE_CONSULTA_NAN_MS, MARGEN_NAN_DEFECTO, RUTA_CUPO_NAN_DEFECTO, URL_NAN_DEFECTO, esFraccionValida, esObjetoPlano, porcentaje, quitarBom, resolverAhoraMs } from './comun.mjs';
import { ejecutarProcesoConLimite } from './procesos.mjs';
import { resolverComandoOpencode } from './motores.mjs';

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

export function modelosNanDelPar(par) {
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

export async function leerCupoNan(modelos) {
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
