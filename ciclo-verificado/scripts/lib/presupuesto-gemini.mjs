// Cuota de Gemini, reservas, candado y --presupuesto.

import fs from 'node:fs';
import path from 'node:path';

import { CANDADO_ESPERA_MAX_MS, CANDADO_EXPIRA_MS, CANDADO_REINTENTO_MS, COSTO_ESTIMADO_BLOQUE_DEFECTO, CUOTA_MINIMA_DEFECTO, MOTIVO_COSTO_INVALIDO, MOTIVO_RESERVA_INVALIDA, MS_POR_DIA, RESERVA_REVISION_DEFECTO, RUTA_ESTADO_CUOTA_DEFECTO, dormir, esFraccionValida, esObjetoPlano, numeroOnull, porcentaje, quitarBom, resolverAhoraMs, resolverEnteroEnv } from './comun.mjs';
import { ejecutarProcesoConLimite } from './procesos.mjs';
import { parsearSalidaAgy } from './veredicto.mjs';
import { resolverComandoAgy } from './motores.mjs';
import { leerCupoNan, proximaRenovacionNan } from './cupo-nan.mjs';

/**
 * Lee `agy usage` y devuelve las fracciones del grupo que corresponde al modelo.
 */
export async function leerCuotaAgy(modelo) {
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
export async function evaluarPresupuestoConEstado({ lectura, reserva, minima, costoEstimado = 0, reservar = null }) {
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

export async function quitarReservaEstado({ bloque, pid }) {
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
export async function mostrarPresupuesto(args) {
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
