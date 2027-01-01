import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { REGEX_CUOTA, REGEX_CUOTA_CLAUDE, RUTA_ESQUEMA_VEREDICTO, TEXTO_MODO_EJECUTOR_CLAUDE, TEXTO_TERMINAL_OPENCODE, dormir, esObjetoPlano, porcentaje, resolverEnteroEnv } from './lib/comun.mjs';
import { LIMITE_PREGUNTAS_RONDA, PROMPT_SIN_MAS_PREGUNTAS, PROMPT_SIN_RESPUESTA, TEXTO_PREGUNTAR, agregarAclaracionMd, escribirConsulta, esperarRespuesta, leerPregunta, notaSinRespuesta, promptRespuesta, seccionAclaracionesMd, siguienteConsulta } from './lib/preguntas.mjs';
import { calcularRutaExcluidaBloque, coincideAlgunGlob, diferenciaInstantaneas, ejecutarGit, estaEnCarpeta, leerHead, tomarInstantanea } from './lib/archivos.mjs';
import { detectarSenales, formatearSenalesMd } from './lib/senales.mjs';
import { cerrarElegidos, ejecutarProcesoConLimite, elegirProcesosACerrar, iniciarObservadorProcesos, observacionProcesosDesactivada, resolverAvisoTiempoMs, resolverLimiteMs, resolverPollProcesosMs } from './lib/procesos.mjs';
import { decidirVeredicto, generarHallazgosMd, generarReverificacionMd, parsearSalidaAgy, validarVeredicto, validarVeredictoParcial } from './lib/veredicto.mjs';
import { contenidoConfigOpencode, ejecutarMotor, extraerConsumo, normalizarSalidaClaude, normalizarSalidaOpencode, parsearEventosOpencode, resumenAccionesNegadas, resumirEventosOpencode, sinCuotaOpencode, textoParaCuotaAgy } from './lib/motores.mjs';
import { etiquetasPar, leerRutaPermisosAgy, recargarEncargo, validarYLeerConfiguracion } from './lib/config.mjs';
import { revisarRutasMotores } from './lib/revision-previa.mjs';
import { armarMaterial, borrarCopia, describirChoques, describirMaterial } from './lib/material-previa.mjs';
import { leerCupoNan, modelosNanDelPar } from './lib/cupo-nan.mjs';
import { evaluarPresupuestoConEstado, leerCuotaAgy, mostrarPresupuesto, quitarReservaEstado } from './lib/presupuesto-gemini.mjs';
import { mostrarMetricas } from './lib/metricas.mjs';
import { agregarAvisoMd, armarFotoNegacion, armarFotoPregunta, armarFotoRevisionPrevia, armarFotoTiempo, armarFotoVeredictoInvalido, ejecutarSupervisor, llamadasDesdeEventos, mostrarSupervisor, promptPrimerTurnoImplementador } from './lib/supervisor.mjs';
import { auditarAccesosOpencode } from './lib/auditoria.mjs';
import { elegirLogsMovibles, moverLogsRaiz } from './lib/salidas.mjs';
import { buscarSesionClaudeNueva, carpetaRepoClaude, contarLineasSesion, eventosDesdeSesionClaude, leerLineasSesion, leerLlamadasTurnoClaude, llamadasDesdeSesionClaude, rutaSesionClaude } from './lib/sesion-claude.mjs';
import { buscarConversacionAgyNueva, contarPasosAgy, eventosDesdeConversacionAgy, leerLlamadasTurnoAgy, llamadasDesdeConversacionAgy, rutaConversacionAgy } from './lib/sesion-agy.mjs';

export { TEXTO_TERMINAL_OPENCODE } from './lib/comun.mjs';
export { parsearPorcelain, coincideGlob, coincideAlgunGlob, estaEnCarpeta, diferenciaInstantaneas } from './lib/archivos.mjs';
export { detectarSenales, formatearSenalesMd } from './lib/senales.mjs';
export { resolverPollProcesosMs, parsearListaProcesos, elegirProcesosACerrar, iniciarObservadorProcesos, starttimeDeStat, tickMsDeClkTck, bootMsDesdeUptime, inicioMsDesdeTicks, scriptObservadorUnix, msAvisoTiempo, resolverAvisoTiempoMs } from './lib/procesos.mjs';
export { parsearSalidaAgy, validarVeredicto, validarVeredictoParcial, decidirVeredicto, generarHallazgosMd, generarVerificacionMd, extraerIdsCriterios, extraerTextoCriterios, generarReverificacionMd } from './lib/veredicto.mjs';
export { resolverComando, contenidoConfigOpencode, normalizarSalidaClaude, parsearSalidaOpencode, sinCuotaOpencode, textoParaCuotaAgy } from './lib/motores.mjs';
export { clasificarPeticion } from './lib/permisos-vivo.mjs';
export { correrPuenteAcp } from './lib/acp.mjs';
export { leerConfiguracionCupoNan, inicioPeriodoNan, proximaRenovacionNan, evaluarCupoNan } from './lib/cupo-nan.mjs';
export { evaluarPresupuestoGemini, limpiarReservas, conCandadoEstado } from './lib/presupuesto-gemini.mjs';
export { auditarAccesosOpencode, leerSegmentos } from './lib/auditoria.mjs';
export { rutaSesionClaude, contarLineasSesion, leerLineasSesion, eventosDesdeSesionClaude, carpetaRepoClaude, buscarSesionClaudeNueva, llamadasDesdeSesionClaude, leerLlamadasTurnoClaude } from './lib/sesion-claude.mjs';
export { rutaConversacionAgy, contarPasosAgy, eventosDesdeConversacionAgy, buscarConversacionAgyNueva, llamadasDesdeConversacionAgy, leerLlamadasTurnoAgy } from './lib/sesion-agy.mjs';
export { LIMITE_PREGUNTA, MARCA_PREGUNTA, TEXTO_PREGUNTAR, agregarAclaracionMd, escribirConsulta, esperarRespuesta, leerPregunta, leerRespuesta, notaSinRespuesta, siguienteConsulta } from './lib/preguntas.mjs';
export { recargarEncargo, validarYLeerConfiguracion } from './lib/config.mjs';
export { ACCIONES_POR_EVENTO, ACCIONES_SUPERVISOR, EVENTOS_SUPERVISOR, TIPOS_CAUSA_SUPERVISOR, agregarAvisoMd, armarFotoNegacion, armarFotoPermiso, armarFotoPregunta, armarFotoRevisionPrevia, armarFotoTiempo, armarFotoVeredictoInvalido, ejecutarSupervisor, leerArgumentosSupervisar, llamadasDesdeEventos, promptPrimerTurnoImplementador, validarFoto, validarVeredictoSupervisor } from './lib/supervisor.mjs';

const RUTA_AGY_ACP = path.join(path.dirname(fileURLToPath(import.meta.url)), 'agy-acp.mjs');

export function leerLlamadasTurno({
  motor,
  repo,
  conversacionId = null,
  pasosAntes = 0,
  lineasAntes = 0,
  inicioTurnoMs = 0,
  stdoutParcial = '',
  raizAgy,
  raizClaude,
}) {
  if (motor === 'opencode') {
    const eventos = parsearEventosOpencode(stdoutParcial);
    const resumen = resumirEventosOpencode(eventos);
    return {
      disponible: true,
      llamadas: llamadasDesdeEventos(eventos),
      conversacionId: resumen.sessionID ?? conversacionId ?? null,
    };
  }
  if (motor === 'agy') {
    return leerLlamadasTurnoAgy({ conversacionId, pasosAntes, inicioTurnoMs, raiz: raizAgy });
  }
  return leerLlamadasTurnoClaude({ repo, conversacionId, lineasAntes, inicioTurnoMs, raiz: raizClaude });
}

// Herramientas que la auditoria traduce (lib/sesion-claude.mjs). Sin Task no hay
// subagentes, cuyas llamadas no se auditan.
export const HERRAMIENTAS_TURNO_CLAUDE = 'Bash,Read,Write,Edit,Glob,Grep,NotebookEdit,WebSearch';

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
      finMs: res.finMs ?? null,
      lanzadoMs: res.lanzadoMs,
    };
  }
  return {
    codigo: res.timedOut ? null : res.exitCode,
    salida: res.combinada,
    timedOut: res.timedOut,
    pid: res.pid ?? null,
    finMs: res.finMs ?? null,
    lanzadoMs: res.lanzadoMs,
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
  if (argBloque === '--metricas') {
    mostrarMetricas(process.argv.slice(3));
    return;
  }
  if (argBloque === '--supervisar') {
    await mostrarSupervisor(process.argv.slice(3));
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
      horaInicio: new Date(inicioMs).toISOString(),
      consumo: [],
      cuotaGemini: { inicio: null, fin: null },
      modelos: null,
      parUsado: null,
      presupuestoGemini: null,
      permisosAgy: null,
      accesosFuera: [],
      accesosTemporal: [],
      accesosNegados: [],
      accesosVariable: [],
      turnosSinAuditar: [],
      procesosCerrados: [],
      cupoNan: null,
      salidasMovidas: [],
      senalesDebilitamiento: [],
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
    accesosTemporal: [],
    accesosNegados: [],
    accesosVariable: [],
    turnosSinAuditar: [],
    procesosCerrados: [],
    avisosProcesos: [],
    cupoNan: null,
    salidasMovidas: [],
    senalesDebilitamiento: [],
    supervisor: null,
  };

  // true si al menos un turno se audito (OpenCode, o Claude con historial legible).
  let huboAuditoria = false;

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
    horaInicio: new Date(inicioMs).toISOString(),
    ...(estado === 'ESCALADO' ? { horaEscalado: new Date().toISOString() } : {}),
    consumo: estadoCiclo.consumo,
    cuotaGemini: { inicio: estadoCiclo.cuotaInicio, fin: estadoCiclo.cuotaFin },
    modelos: estadoCiclo.modelos,
    parUsado: estadoCiclo.parUsado,
    presupuestoGemini: estadoCiclo.presupuestoGemini,
    permisosAgy: estadoCiclo.permisosAgy,
    accesosFuera: estadoCiclo.accesosFuera,
    accesosTemporal: estadoCiclo.accesosTemporal,
    accesosNegados: estadoCiclo.accesosNegados,
    accesosVariable: estadoCiclo.accesosVariable,
    turnosSinAuditar: estadoCiclo.turnosSinAuditar,
    procesosCerrados: estadoCiclo.procesosCerrados,
    ...(estadoCiclo.avisosProcesos.length > 0 ? { avisosProcesos: estadoCiclo.avisosProcesos } : {}),
    cupoNan: estadoCiclo.cupoNan,
    salidasMovidas: estadoCiclo.salidasMovidas,
    senalesDebilitamiento: estadoCiclo.senalesDebilitamiento,
    ...(estadoCiclo.supervisor ? { supervisor: estadoCiclo.supervisor } : {}),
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
    if (huboAuditoria) {
      const escriturasFuera = estadoCiclo.accesosFuera.filter((acceso) => acceso.escritura);
      log(
        `auditoria: accesos fuera ${estadoCiclo.accesosFuera.length} (${escriturasFuera.length} escrituras), temporal ${estadoCiclo.accesosTemporal.length}, negados dentro ${estadoCiclo.accesosNegados.length}, con variable ${estadoCiclo.accesosVariable.length}`,
      );
      for (const acceso of escriturasFuera) {
        log(`auditoria: fuera con escritura en ${acceso.turno} (${acceso.herramienta}): ${acceso.detalle}`);
      }
      if (estadoCiclo.turnosSinAuditar.length > 0) {
        log(`auditoria: ${estadoCiclo.turnosSinAuditar.length} turnos sin auditar`);
        for (const sinAuditar of estadoCiclo.turnosSinAuditar) {
          log(`auditoria: sin auditar ${sinAuditar.turno} (${sinAuditar.motor}): ${sinAuditar.motivo}`);
        }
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
  if (cfg.supervisor) {
    estadoCiclo.supervisor = {
      modelo: cfg.supervisor.modelo,
      effort: cfg.supervisor.effort,
      ...(cfg.supervisor.revisionPrevia === false ? { revisionPrevia: false } : {}),
      llamadas: [],
      fallas: [],
      accesosFuera: [],
      sinAuditar: [],
    };
  }
  usaAgy = cfg.implementador.motor === 'agy' || cfg.verificador.motor === 'agy';

  const modelosNan = modelosNanDelPar(cfg);
  if (modelosNan.length > 0) {
    const lecturaCupo = await leerCupoNan(modelosNan);
    if (lecturaCupo.ok) {
      const { evaluacion, periodoDesde, config } = lecturaCupo;
      const idVerificadorNan = modelosNanDelPar({ verificador: cfg.verificador })[0];
      const idImplementadorNan = modelosNanDelPar({ implementador: cfg.implementador })[0];
      const restanteVerificador = evaluacion.modelos[idVerificadorNan]?.restante;
      const restanteImplementador = evaluacion.modelos[idImplementadorNan]?.restante;
      const usaRespaldoVerificador =
        Boolean(cfg.respaldoVerificador) &&
        restanteVerificador < evaluacion.margen &&
        (idImplementadorNan === undefined || restanteImplementador >= evaluacion.margen);
      const usarRespaldo = !usaRespaldoVerificador && Boolean(cfg.respaldo) && evaluacion.usarRespaldo;
      const motivoCupoNan = usaRespaldoVerificador
        ? `${evaluacion.motivo}; solo el verificador pasa a Claude Code`
        : evaluacion.motivo;
      estadoCiclo.cupoNan = {
        periodoDesde,
        margen: config.margen,
        modelos: evaluacion.modelos,
        usarRespaldo,
        motivo: motivoCupoNan,
      };
      if (usaRespaldoVerificador) {
        cfg.verificador = cfg.respaldoVerificador;
        estadoCiclo.modelos = etiquetasPar(cfg);
        estadoCiclo.parUsado = 'respaldoVerificador';
        log(`uso el respaldo del verificador: ${motivoCupoNan}`);
      } else if (usarRespaldo) {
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
      const parSinCambio =
        estadoCiclo.parUsado === 'respaldoVerificador' ? 'el par con el respaldo del verificador' : 'el par principal';
      if (!lecturaInicial.ok) {
        log(`presupuesto de Gemini: no se pudo leer la cuota (${lecturaInicial.motivo}); uso ${parSinCambio}`);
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
          log(`uso ${parSinCambio}: ${motivo}`);
        }
      }
    } else if (usaAgy && !cfg.respaldo) {
      log('sin respaldo: este bloque no cuenta en el presupuesto diario de Gemini');
    }

    // Revision previa por codigo, con el par ya elegido y antes del primer turno:
    // las rutas de los motores.
    const escaladoPrevio = revisarRutasMotores(cfg);
    if (escaladoPrevio) {
      log(`ESCALADO ${escaladoPrevio.codigo}: ${escaladoPrevio.motivo}`);
      await finalizar('ESCALADO', escaladoPrevio.codigo, escaladoPrevio.motivo, 1);
      return;
    }

    const logsDir = path.join(bloqueDir, 'logs');
    const rutaExcluidaBloque = calcularRutaExcluidaBloque(cfg.repo, bloqueDir);
    const rutaInstruccion = path.join(bloqueDir, 'instruccion.md');
    const rutaCriterios = path.join(bloqueDir, 'criterios.md');
    const rutaVerificacion = path.join(bloqueDir, 'verificacion.md');
    const rutaAjustesAgy = path.join(logsDir, 'agy-settings.json');

    const auditarSesionSupervisor = ({ fotoDir, resSup }) => {
      const nombreFoto = path.basename(fotoDir);
      let motivoSinAuditar = null;
      try {
        const sessionId = typeof resSup?.sessionId === 'string' ? resSup.sessionId : '';
        if (sessionId.length === 0) {
          motivoSinAuditar = 'la salida no trae session_id';
        } else {
          const ruta = rutaSesionClaude(sessionId);
          if (ruta === null) {
            motivoSinAuditar = 'no se encontro el historial de la sesion';
          } else {
            const lectura = eventosDesdeSesionClaude(leerLineasSesion(ruta, 0), {
              repo: fotoDir,
              permissionDenials: resSup?.permissionDenials ?? [],
            });
            if (!lectura.disponible) {
              motivoSinAuditar = lectura.motivo;
            } else {
              const accesos = auditarAccesosOpencode(lectura.eventos, {
                repo: fotoDir,
                bloqueDir: fotoDir,
                temporales: [],
              });
              const fuera = accesos.filter((acceso) => acceso.clase === 'fuera');
              for (const acceso of fuera) {
                const { clase, ...resto } = acceso;
                estadoCiclo.supervisor.accesosFuera.push({ foto: nombreFoto, ...resto });
              }
              if (fuera.length > 0) {
                log(`supervisor: auditoria ${nombreFoto}: accesos fuera ${fuera.length}`);
              }
            }
          }
        }
      } catch (err) {
        motivoSinAuditar = `error al leer el historial: ${err instanceof Error ? err.message : String(err)}`;
      }
      if (motivoSinAuditar !== null) {
        estadoCiclo.supervisor.sinAuditar.push({ foto: nombreFoto, motivo: motivoSinAuditar });
      }
    };

    const registrarFallaSupervisor = (evento, ronda, rol, motivo, segundos = 0, consumo = null) => {
      log(`supervisor: fallo en ${evento} r${ronda} ${rol}: ${motivo}`);
      estadoCiclo.supervisor.fallas.push({
        evento,
        turno: `r${ronda}-${rol}`,
        motivo,
        segundos,
        ...(consumo ? { consumo } : {}),
      });
    };

    const registrarLlamadaSupervisor = ({
      evento,
      ronda,
      rol,
      veredicto,
      accionAplicada,
      segundos,
      consumo,
    }) => {
      estadoCiclo.supervisor.llamadas.push({
        evento,
        turno: `r${ronda}-${rol}`,
        accion: veredicto.accion,
        ...(accionAplicada !== veredicto.accion ? { accionAplicada } : {}),
        tipoCausa: veredicto.tipoCausa,
        causa: veredicto.causa,
        evidencia: veredicto.evidencia,
        segundos,
        consumo,
      });
    };

    const escribirAvisoSupervisor = ({
      hora,
      evento,
      accionAplicada,
      ronda,
      rol,
      motor,
      modelo,
      minutosTranscurridos,
      extensiones,
      veredicto,
      nota = null,
    }) => {
      agregarAvisoMd({
        bloqueDir,
        hora,
        evento,
        accionAplicada,
        ronda,
        rol,
        motor,
        modelo,
        minutosTranscurridos,
        extensiones,
        tipoCausa: veredicto.tipoCausa,
        causa: veredicto.causa,
        evidencia: veredicto.evidencia,
        nota,
      });
      process.stderr.write(`AVISO supervisor: ${evento} r${ronda} ${rol} (${accionAplicada}): ${veredicto.causa}\n`);
    };

    if (cfg.supervisor?.revisionPrevia === false) {
      log('supervisor: revision previa apagada (revisionPrevia: false)');
    } else if (cfg.supervisor) {
      // Una foto que no se puede armar es una falla del supervisor: se anota y el ciclo sigue.
      const promptImplementadorFoto = promptPrimerTurnoImplementador(rutaInstruccion, cfg.implementador.motor, TEXTO_PREGUNTAR);
      let fotoDir = null;
      let falloFoto = null;
      try {
        fotoDir = armarFotoRevisionPrevia({
          bloqueDir,
          bloque: bloqueNombre,
          rutaInstruccion,
          rutaCriterios,
          rutaCiclo: path.join(bloqueDir, 'ciclo.json'),
          promptImplementador: promptImplementadorFoto,
          implementador: cfg.implementador,
          verificador: cfg.verificador,
          ajustesAgy: cfg.ajustesAgy,
        });
      } catch (err) {
        const mensaje = err instanceof Error ? err.message : String(err);
        falloFoto = { ok: false, motivo: `no se pudo armar la foto: ${mensaje}`, segundos: 0 };
      }
      const anotarFallaPrevia = (motivo, segundos = 0, extra = {}) => {
        log(`supervisor: fallo en revision-previa: ${motivo}`);
        estadoCiclo.supervisor.fallas.push({ evento: 'revision-previa', motivo, segundos, ...extra });
      };
      // Sin material, la revision previa se hace igual, con la plantilla de siempre.
      let material = null;
      if (fotoDir) {
        try {
          material = armarMaterial({
            repo: cfg.repo,
            instruccion: cfg.instruccionTexto,
            criterios: cfg.criteriosContenido,
            permitidos: cfg.permitidos,
            pruebasVerificador: cfg.pruebasVerificador,
            ignorar: cfg.ignorar,
            comandoPrueba: cfg.comandoPrueba,
            carpetaBloque: rutaExcluidaBloque,
            destino: fotoDir,
          });
          const { omitidos, ambiguos } = material.datos;
          log(`supervisor: ${describirMaterial(material.datos)}`);
          if (omitidos.length + ambiguos.length > 0) estadoCiclo.supervisor.sinRevisar = { omitidos, ambiguos };
        } catch (err) {
          anotarFallaPrevia(`no se pudo armar el material: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      const resSup = falloFoto ?? await ejecutarSupervisor({
        fotoDir,
        modelo: cfg.supervisor.modelo,
        effort: cfg.supervisor.effort,
        env: process.env,
        ...(material ? { material } : {}),
      });
      if (material) {
        const { errores, ajenas } = borrarCopia(material.copia);
        if (errores.length > 0) anotarFallaPrevia(`no se pudo borrar la copia del material: ${errores.join('; ')}`);
        if (ajenas.length > 0) log(`supervisor: material: quedan carpetas con algo que no creo el script: ${ajenas.join(', ')}`);
      }
      if (fotoDir) auditarSesionSupervisor({ fotoDir, resSup });
      const sinComprobar = resSup.decision?.sinComprobar ?? resSup.sinComprobar ?? [];
      const conSinComprobar = sinComprobar.length > 0 ? { sinComprobar } : {};
      if (sinComprobar.length > 0) {
        log(`supervisor: revision-previa: ${sinComprobar.length} sin comprobar: ${describirChoques(sinComprobar)}`);
      }
      if (!resSup.ok) {
        anotarFallaPrevia(resSup.motivo, resSup.segundos ?? 0, {
          ...(resSup.consumo ? { consumo: resSup.consumo } : {}),
          ...conSinComprobar,
        });
      } else {
        const { veredicto } = resSup;
        const { accion: accionAplicada, choques } = resSup.decision ?? { accion: veredicto.accion, choques: [] };
        estadoCiclo.supervisor.llamadas.push({
          evento: 'revision-previa',
          accion: veredicto.accion,
          ...(accionAplicada !== veredicto.accion ? { accionAplicada } : {}),
          tipoCausa: veredicto.tipoCausa,
          causa: veredicto.causa,
          evidencia: veredicto.evidencia,
          ...(choques.length > 0 ? { choques } : {}),
          ...conSinComprobar,
          segundos: resSup.segundos,
          consumo: resSup.consumo,
        });
        if (accionAplicada === 'avisar') {
          const porques = veredicto.accion === 'avisar' ? [veredicto.causa] : [];
          if (choques.length > 0) porques.push(describirChoques(choques));
          const motivo = `revision previa: ${porques.join('; ')}`;
          log(`ESCALADO REVISION_PREVIA: ${motivo}`);
          await finalizar('ESCALADO', 'REVISION_PREVIA', motivo, 1);
          return;
        }
        log('supervisor: revision-previa -> continuar');
      }
    }

    // Revisa las senales de pruebas debilitadas contra HEAD y guarda la ultima
    // lista revisada. Un error del detector no corta el ciclo.
    const revisarSenales = (ronda, rol) => {
      let senales;
      try {
        senales = detectarSenales({ repo: cfg.repo, rutaExcluidaBloque, ignorar: cfg.ignorar });
      } catch (err) {
        const mensaje = err instanceof Error ? err.message : String(err);
        log(`r${ronda} ${rol}: senales: no se pudo revisar (${mensaje})`);
        estadoCiclo.senalesDebilitamiento = [];
        return [];
      }
      estadoCiclo.senalesDebilitamiento = senales;
      if (senales.length > 0) {
        const contar = (tipo) => senales.filter((senal) => senal.tipo === tipo).length;
        log(
          `r${ronda} ${rol}: senales ${senales.length} (foco ${contar('foco')}, omitidas ${contar('omitida')}, silenciadores ${contar('silenciador')}, pruebas borradas ${contar('pruebaBorrada')}, menos aserciones ${contar('menosAserciones')}, configuracion ${contar('configuracion')}, pruebas cambiadas ${contar('pruebaCambiada')})`,
        );
      }
      return senales;
    };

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

    const cerrarProcesosDeTurno = async ({ observador, raizPid, desdeMs, hastaMs, turno }) => {
      if (observador?.desactivado) return;
      if (!Number.isInteger(raizPid)) {
        // La raiz no llego a arrancar: nada de lo que haya es de este turno.
        await observador?.detener?.();
        return;
      }
      const avisar = (texto) => {
        estadoCiclo.avisosProcesos.push(`${turno}: ${texto}`);
        log(`procesos: ${turno} ${texto}`);
      };
      let finales = null;
      let motivo = '';
      try {
        finales = observador ? await observador.finalizar() : null;
      } catch (err) {
        motivo = err instanceof Error ? err.message : String(err);
      }
      if (!Array.isArray(finales)) {
        const detalle = motivo || observador?.motivo?.() || 'no se pudo leer la lista de procesos';
        avisar(`no se pudo obtener la lista de procesos (${detalle}); no cerre ninguno y pueden seguir vivos`);
        return;
      }

      if (finales.some((proceso) => proceso.sinRecolector)) {
        avisar('no se pudo averiguar que procesos quedaron huerfanos; pueden seguir vivos');
      }

      const seleccion = elegirProcesosACerrar({
        vistos: observador?.vistos ?? [],
        finales,
        raizPid,
        desdeMs,
        hastaMs,
        repo: cfg.repo,
      });
      const estados = cerrarElegidos(seleccion);
      for (const [i, proceso] of seleccion.entries()) {
        const noCerre = `no cerre PID ${proceso.pid} (${proceso.nombre})`;
        if (estados[i] === 'termino') {
          log(`procesos: ${turno} ${noCerre}: ya termino`);
          continue;
        }
        if (estados[i] === 'vivo') {
          avisar(`${noCerre}: no se pudo comprobar que fuera el mismo o no se dejo cerrar; puede seguir vivo`);
          continue;
        }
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

    // Reparte los accesos de un turno por clase, los suma al estado del ciclo y
    // deja la linea del turno en el log.
    const registrarAccesos = (accesos, { logBase, ronda, rol }) => {
      const porClase = { fuera: [], temporal: [], negado: [], variable: [] };
      for (const acceso of accesos) {
        const { clase, ...resto } = acceso;
        porClase[clase].push({ turno: logBase, ...resto });
      }
      estadoCiclo.accesosFuera.push(...porClase.fuera);
      estadoCiclo.accesosTemporal.push(...porClase.temporal);
      estadoCiclo.accesosNegados.push(...porClase.negado);
      estadoCiclo.accesosVariable.push(...porClase.variable);
      if (accesos.length > 0) {
        const escrituras = porClase.fuera.filter((acceso) => acceso.escritura).length;
        log(
          `r${ronda} ${rol}: accesos fuera ${porClase.fuera.length} (${escrituras} escrituras), temporal ${porClase.temporal.length}, negados dentro ${porClase.negado.length}, con variable ${porClase.variable.length}`,
        );
      }
    };

    const carpetasTemporales = (porDefecto) =>
      process.env.CICLO_TEMPORALES !== undefined
        ? process.env.CICLO_TEMPORALES.split(path.delimiter).filter((carpeta) => carpeta.length > 0)
        : porDefecto;

    const registrarSinAuditar = ({ logBase, motor, motivo }) => {
      estadoCiclo.turnosSinAuditar.push({ turno: logBase, motor, motivo });
    };

    // Audita un turno de Claude Code con el historial que la sesion dejo en disco.
    // Ningun error de lectura tumba el ciclo: el turno queda sin auditar.
    const auditarTurnoClaude = ({ salidaCrudo, conversacionId, lineasAntes, errorAntes, logBase, ronda, rol }) => {
      let motivoSinAuditar = null;
      try {
        const sessionId = typeof salidaCrudo?.session_id === 'string' ? salidaCrudo.session_id : '';
        if (errorAntes !== null) {
          throw new Error(errorAntes);
        } else if (sessionId.length === 0) {
          motivoSinAuditar = 'la salida no trae session_id';
        } else {
          const ruta = rutaSesionClaude(sessionId);
          if (ruta === null) {
            motivoSinAuditar = 'no se encontro el historial de la sesion';
          } else {
            // Si la sesion cambio de id, el archivo es nuevo y se lee desde el inicio.
            const desde = conversacionId && sessionId !== conversacionId ? 0 : lineasAntes;
            const lectura = eventosDesdeSesionClaude(leerLineasSesion(ruta, desde), {
              repo: cfg.repo,
              permissionDenials: salidaCrudo.permission_denials,
            });
            if (!lectura.disponible) {
              motivoSinAuditar = lectura.motivo;
            } else {
              const temporales = carpetasTemporales([os.tmpdir()]);
              const accesos = auditarAccesosOpencode(lectura.eventos, { repo: cfg.repo, bloqueDir, temporales });
              huboAuditoria = true;
              registrarAccesos(accesos, { logBase, ronda, rol });
            }
          }
        }
      } catch (err) {
        motivoSinAuditar = `error al leer el historial: ${err instanceof Error ? err.message : String(err)}`;
      }
      if (motivoSinAuditar !== null) {
        registrarSinAuditar({ logBase, motor: 'claude', motivo: motivoSinAuditar });
        log(`r${ronda} ${rol}: auditoria no disponible (${motivoSinAuditar})`);
      }
    };

    // Audita un turno de agy con la conversacion que dejo en disco. Ningun error
    // de lectura tumba el ciclo: el turno queda sin auditar.
    const auditarTurnoAgy = ({ salidaCrudo, conversacionId, pasosAntes, errorAntes, logBase, ronda, rol }) => {
      let motivoSinAuditar = null;
      try {
        const idSalida = typeof salidaCrudo?.conversation_id === 'string' ? salidaCrudo.conversation_id : '';
        if (errorAntes !== null) {
          throw new Error(errorAntes);
        } else if (idSalida.length === 0) {
          motivoSinAuditar = 'la salida no trae conversation_id';
        } else {
          const ruta = rutaConversacionAgy(idSalida);
          // Si la conversacion cambio de id, la base es nueva y se lee desde el primer paso.
          const desde = conversacionId && idSalida !== conversacionId ? 0 : pasosAntes;
          const lectura = eventosDesdeConversacionAgy(ruta, { repo: cfg.repo, desde });
          if (!lectura.disponible) {
            motivoSinAuditar = lectura.motivo;
          } else {
            const temporales = carpetasTemporales([os.tmpdir()]);
            const accesos = auditarAccesosOpencode(lectura.eventos, { repo: cfg.repo, bloqueDir, temporales });
            huboAuditoria = true;
            registrarAccesos(accesos, { logBase, ronda, rol });
            if (lectura.comandosSinSandbox > 0) {
              log(`r${ronda} ${rol}: agy corrio ${lectura.comandosSinSandbox} comandos fuera del sandbox`);
            }
          }
        }
      } catch (err) {
        motivoSinAuditar = `error al leer la conversacion: ${err instanceof Error ? err.message : String(err)}`;
      }
      if (motivoSinAuditar !== null) {
        registrarSinAuditar({ logBase, motor: 'agy', motivo: motivoSinAuditar });
        log(`r${ronda} ${rol}: auditoria no disponible (${motivoSinAuditar})`);
      }
    };

    const correrTurno = async ({
      rol,
      ronda,
      prompt,
      conversacionId,
      esVerificador,
      logBase,
      turnoFoto,
      estadoLogico,
      admitePreguntas,
    }) => {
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

      // Con --resume la sesion agrega lineas al mismo archivo: se cuentan antes
      // del turno para auditar despues solo las que dejo este turno.
      let lineasAntes = 0;
      let errorAntes = null;
      if (esClaude && conversacionId) {
        try {
          lineasAntes = contarLineasSesion(rutaSesionClaude(conversacionId));
        } catch (err) {
          errorAntes = err instanceof Error ? err.message : String(err);
        }
      }

      // Con --conversation agy sigue agregando pasos a la misma base: se cuentan
      // antes del turno para auditar despues solo los que dejo este turno.
      let pasosAntes = 0;
      let errorAntesAgy = null;
      if (motorCfg.motor === 'agy' && conversacionId) {
        try {
          pasosAntes = contarPasosAgy(rutaConversacionAgy(conversacionId));
        } catch (err) {
          errorAntesAgy = err instanceof Error ? err.message : String(err);
        }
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
        if (motorCfg.effort) {
          args.push('--effort', motorCfg.effort);
          // Esta variable le gana a --effort, y la del `env` de un settings.json a la
          // heredada: por --settings manda la del turno sobre las dos.
          args.push('--settings', JSON.stringify({ env: { CLAUDE_CODE_EFFORT_LEVEL: motorCfg.effort } }));
        }
        // Sin --mcp-config, --strict-mcp-config evita que Claude Code arranque
        // los servidores MCP del usuario, que el turno no necesita.
        args.push('--strict-mcp-config');
        args.push('--tools', HERRAMIENTAS_TURNO_CLAUDE);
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
          cfg.supervisor ? '0s' : `${cfg.timeoutMinutos}m`,
        ];
        if (conversacionId) args.push('--conversation', conversacionId);
        if (esVerificador) args.push('--json-schema', RUTA_ESQUEMA_VEREDICTO);
        // Se mira `ajustesAgy`: una recarga del encargo puede agregar permisos.
        if (cfg.ajustesAgy) {
          // Va como archivo y no en linea (en Windows un JSON en un argumento se puede danar),
          // y se reescribe antes de cada turno por si un agente lo cambio o lo borro.
          fs.mkdirSync(logsDir, { recursive: true });
          fs.writeFileSync(rutaAjustesAgy, `${JSON.stringify(cfg.ajustesAgy, null, 2)}\n`, 'utf8');
          args.push('--settings', rutaAjustesAgy);
        }
      }

      // CICLO_TURNO deja correr al agente las pruebas del bloque: el gancho
      // hooks/claude/suite-en-github.mjs no le aplica la regla de la suite.
      const envTurno = { ...process.env, CICLO_TURNO: '1' };
      if (esOpencode) {
        envTurno.OPENCODE_DISABLE_CLAUDE_CODE = '1';
        envTurno.OPENCODE_CONFIG_CONTENT = configOpencodeContent;
      }

      const inicioTurno = Date.now();
      let decisionCorte = null;
      let turnoTerminado = false;
      let promesaAvisoEnCurso = null;
      const vigia = cfg.supervisor
        ? {
            avisoMs: resolverAvisoTiempoMs(cfg.timeoutMinutos),
            alAviso: ({ stdout, combinada, sigueActivo }) => {
              const promesa = (async () => {
                estadoLogico.revisiones += 1;
                const n = estadoLogico.revisiones;
                const minutosTranscurridos = Math.max(0, Math.floor((Date.now() - estadoLogico.inicioMs) / 60000));

                let lecturaLlamadas;
                let fotoRes;
                try {
                  lecturaLlamadas = leerLlamadasTurno({
                    motor: motorCfg.motor,
                    repo: cfg.repo,
                    conversacionId: conversacionId ?? null,
                    pasosAntes,
                    lineasAntes,
                    inicioTurnoMs: inicioTurno,
                    stdoutParcial: stdout,
                  });
                  fotoRes = armarFotoTiempo({
                    bloqueDir,
                    bloque: bloqueNombre,
                    repo: cfg.repo,
                    rol,
                    motor: motorCfg.motor,
                    modelo: motorCfg.modelo,
                    ronda,
                    revision: n,
                    turno: turnoFoto,
                    minutosTranscurridos,
                    timeoutMinutos: cfg.timeoutMinutos,
                    extensiones: estadoLogico.extensiones,
                    prompt: promptTurno,
                    salidaParcial: combinada,
                    revisionAnterior: estadoLogico.revisionAnterior,
                    statAnterior: estadoLogico.statAnterior,
                    lecturaLlamadas,
                  });
                } catch (err) {
                  const mensaje = err instanceof Error ? err.message : String(err);
                  registrarFallaSupervisor('tiempo', ronda, rol, `no se pudo armar la foto: ${mensaje}`);
                  return 'seguir';
                }

                const resSup = await ejecutarSupervisor({
                  fotoDir: fotoRes.fotoDir,
                  modelo: cfg.supervisor.modelo,
                  effort: cfg.supervisor.effort,
                  env: process.env,
                });
                auditarSesionSupervisor({ fotoDir: fotoRes.fotoDir, resSup });

                if (!resSup.ok) {
                  registrarFallaSupervisor('tiempo', ronda, rol, resSup.motivo, resSup.segundos ?? 0, resSup.consumo);
                  return 'seguir';
                }

                const { veredicto } = resSup;
                // El proceso puede haber salido o vencido antes de que el turno
                // se de por terminado: procesos descarta esa decision.
                if (turnoTerminado || !sigueActivo()) {
                  registrarLlamadaSupervisor({
                    evento: 'tiempo',
                    ronda,
                    rol,
                    veredicto,
                    accionAplicada: 'ignorada',
                    segundos: resSup.segundos,
                    consumo: resSup.consumo,
                  });
                  return 'seguir';
                }

                const hora = new Date().toISOString();
                let accionAplicada = veredicto.accion;
                let nota = null;
                if (veredicto.accion === 'relanzar' && estadoLogico.relanzoUnaVez) {
                  accionAplicada = 'avisar';
                  nota = 'relanzar convertido en avisar: ya se relanzo una vez';
                }

                const extensionesAviso =
                  accionAplicada === 'extender' ? estadoLogico.extensiones + 1 : estadoLogico.extensiones;
                const dejaAviso =
                  (accionAplicada === 'extender' && extensionesAviso >= 2) ||
                  accionAplicada === 'avisar' ||
                  accionAplicada === 'cancelar';
                if (dejaAviso) {
                  try {
                    escribirAvisoSupervisor({
                      hora,
                      evento: 'tiempo',
                      accionAplicada,
                      ronda,
                      rol,
                      motor: motorCfg.motor,
                      modelo: motorCfg.modelo,
                      minutosTranscurridos,
                      extensiones: extensionesAviso,
                      veredicto,
                      nota,
                    });
                  } catch (err) {
                    const mensaje = err instanceof Error ? err.message : String(err);
                    registrarFallaSupervisor(
                      'tiempo',
                      ronda,
                      rol,
                      `no se pudo escribir avisos.md: ${mensaje}`,
                      resSup.segundos ?? 0,
                      resSup.consumo,
                    );
                    // Un fallo al escribir el aviso no pierde un cancelar.
                    if (accionAplicada === 'cancelar') {
                      decisionCorte = { tipo: 'cancelar', causa: veredicto.causa };
                      return 'cortar';
                    }
                    return 'seguir';
                  }
                }

                registrarLlamadaSupervisor({
                  evento: 'tiempo',
                  ronda,
                  rol,
                  veredicto,
                  accionAplicada,
                  segundos: resSup.segundos,
                  consumo: resSup.consumo,
                });

                estadoLogico.revisionAnterior = { hora, accion: accionAplicada, causa: veredicto.causa };
                estadoLogico.statAnterior = fotoRes.statActual;

                if (accionAplicada === 'extender') {
                  estadoLogico.extensiones = extensionesAviso;
                  if (extensionesAviso < 2) {
                    log(`supervisor: tiempo r${ronda} ${rol} -> extender (${veredicto.causa})`);
                  }
                  return 'extender';
                }

                if (accionAplicada === 'avisar') {
                  return 'seguir';
                }

                if (accionAplicada === 'cancelar') {
                  decisionCorte = { tipo: 'cancelar', causa: veredicto.causa };
                  return 'cortar';
                }

                estadoLogico.relanzoUnaVez = true;
                decisionCorte = {
                  tipo: 'relanzar',
                  causa: veredicto.causa,
                  mensajeAgente: veredicto.mensajeAgente ?? null,
                  conversacionDescubierta: lecturaLlamadas.conversacionId ?? null,
                };
                return 'cortar';
              })();
              promesaAvisoEnCurso = promesa;
              return promesa;
            },
          }
        : undefined;

      // Devuelve `true` si el puente cayo a `agy -p`.
      const procesarRegistroPermisos = (rutaRegistro) => {
        let huboRespaldo = false;
        if (!fs.existsSync(rutaRegistro)) return huboRespaldo;
        let contenido;
        try {
          contenido = fs.readFileSync(rutaRegistro, 'utf8');
        } catch (err) {
          const mensaje = err instanceof Error ? err.message : String(err);
          registrarFallaSupervisor('permiso', ronda, rol, `no se pudo leer el registro de permisos: ${mensaje}`);
          return huboRespaldo;
        }
        for (const cruda of contenido.split(/\r?\n/)) {
          const linea = cruda.trim();
          if (!linea) continue;
          let entrada;
          try {
            entrada = JSON.parse(linea);
          } catch {
            registrarFallaSupervisor('permiso', ronda, rol, `linea ilegible en registro de permisos (${logBase})`);
            continue;
          }
          if (
            !esObjetoPlano(entrada) ||
            typeof entrada.accion !== 'string' ||
            typeof entrada.decision !== 'string' ||
            typeof entrada.quien !== 'string' ||
            typeof entrada.causa !== 'string'
          ) {
            registrarFallaSupervisor('permiso', ronda, rol, `linea invalida en registro de permisos (${logBase})`);
            continue;
          }
          if (entrada.decision === 'respaldo') huboRespaldo = true;
          const detalle = typeof entrada.detalle === 'string' ? entrada.detalle.slice(0, 500) : '';
          log(`supervisor: permiso ${logBase}: ${entrada.accion} -> ${entrada.decision} (${entrada.quien}: ${entrada.causa})`);
          estadoCiclo.supervisor.permisos ??= [];
          estadoCiclo.supervisor.permisos.push({
            turno: logBase,
            accion: entrada.accion,
            detalle,
            decision: entrada.decision,
            quien: entrada.quien,
            causa: entrada.causa,
          });
          if (typeof entrada.fotoDir === 'string' && entrada.fotoDir.length > 0) {
            auditarSesionSupervisor({
              fotoDir: entrada.fotoDir,
              resSup: {
                sessionId: entrada.sessionId ?? null,
                permissionDenials: Array.isArray(entrada.permissionDenials) ? entrada.permissionDenials : [],
              },
            });
          }
          // El veredicto solo va cuando el supervisor contesto, aunque despues una regla lo anule.
          if (esObjetoPlano(entrada.veredicto)) {
            registrarLlamadaSupervisor({
              evento: 'permiso',
              ronda,
              rol,
              veredicto: entrada.veredicto,
              accionAplicada: entrada.decision,
              segundos: typeof entrada.segundos === 'number' ? entrada.segundos : 0,
              consumo: esObjetoPlano(entrada.consumo) ? entrada.consumo : null,
            });
          } else if (entrada.quien === 'falla' && entrada.cacheado !== true) {
            registrarFallaSupervisor(
              'permiso',
              ronda,
              rol,
              entrada.causa,
              typeof entrada.segundos === 'number' ? entrada.segundos : 0,
              esObjetoPlano(entrada.consumo) ? entrada.consumo : null,
            );
          }
        }
        return huboRespaldo;
      };

      const usarPuenteAcp = !esVerificador && motorCfg.motor === 'agy' && cfg.supervisor?.permisosEnVivo === true;
      const rutaRegistroPermisos = path.join(bloqueDir, 'supervisor', `permisos-${logBase}.jsonl`);
      let rutaPedidoAcp = null;
      if (usarPuenteAcp) {
        fs.rmSync(rutaRegistroPermisos, { force: true });
        rutaPedidoAcp = path.join(logsDir, `pedido-${logBase}.json`);
        fs.mkdirSync(logsDir, { recursive: true });
        fs.writeFileSync(
          rutaPedidoAcp,
          `${JSON.stringify(
            {
              prompt: promptTurno,
              modelo: motorCfg.modelo,
              conversacion: conversacionId ?? null,
              repo: cfg.repo,
              // El encargo esta en la carpeta del bloque, que puede quedar fuera del repo: se lee siempre.
              allow: cfg.ajustesAgy?.permissions.allow ?? [`read_file(${bloqueDir})`],
              ajustesAgy: cfg.ajustesAgy ?? null,
              foto: {
                bloqueDir,
                bloque: bloqueNombre,
                rol,
                motor: motorCfg.motor,
                modelo: motorCfg.modelo,
                ronda,
                turno: logBase,
                timeoutMinutos: cfg.timeoutMinutos,
                extensiones: estadoLogico.extensiones,
                inicioLogicoMs: estadoLogico.inicioMs,
              },
              admitePreguntas,
              supervisor: { modelo: cfg.supervisor.modelo, effort: cfg.supervisor.effort },
              registro: rutaRegistroPermisos,
              argsRespaldo: args,
            },
            null,
            2,
          )}\n`,
          'utf8',
        );
      }

      const observador = iniciarObservadorProcesos(resolverPollProcesosMs());
      let proc;
      try {
        proc = usarPuenteAcp
          ? await ejecutarProcesoConLimite({
              cmd: process.execPath,
              args: [RUTA_AGY_ACP, rutaPedidoAcp],
              shell: false,
              cwd: cfg.repo,
              limiteMs: resolverLimiteMs('CICLO_TIMEOUT_AGY_MS', cfg.timeoutMinutos + 10),
              env: envTurno,
              vigia,
            })
          : await ejecutarMotor({
              motor: motorCfg.motor,
              args,
              cwd: cfg.repo,
              timeoutMinutos: cfg.timeoutMinutos,
              env: envTurno,
              vigia,
            });
      } finally {
        turnoTerminado = true;
        // La raiz ya termino: a partir de aqui su PID puede reutilizarse y no
        // debe enlazar procesos que nazcan despues. `finMs` es la hora del
        // evento `exit`; `close` puede llegar mucho mas tarde.
        const hastaMs = Number.isFinite(proc?.finMs) ? proc.finMs : Date.now();
        await cerrarProcesosDeTurno({
          observador,
          raizPid: proc?.pid ?? null,
          // Lo que nacio antes que la raiz no es del turno.
          desdeMs: proc?.lanzadoMs,
          hastaMs,
          turno: logBase,
        });
        if (promesaAvisoEnCurso) await promesaAvisoEnCurso;
      }

      // Con respaldo, el turno lo corrio `agy -p` y no el puente.
      const porPuente = usarPuenteAcp && !procesarRegistroPermisos(rutaRegistroPermisos);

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
        huboAuditoria = true;
        const eventos = parsearEventosOpencode(proc.stdout);
        eventosOpencode = eventos;
        resumenOpencode = resumirEventosOpencode(eventos);
        salidaJson = normalizarSalidaOpencode(resumenOpencode, proc);
        const temporales = carpetasTemporales([os.tmpdir(), path.join(os.homedir(), '.local', 'share', 'opencode')]);
        const accesos = auditarAccesosOpencode(eventos, { repo: cfg.repo, bloqueDir, temporales });
        registrarAccesos(accesos, { logBase, ronda, rol });
      } else {
        salidaCrudo = parsearSalidaAgy(proc.stdout);
        salidaJson = esClaude ? normalizarSalidaClaude(salidaCrudo) : salidaCrudo;
        if (esClaude) {
          auditarTurnoClaude({ salidaCrudo, conversacionId, lineasAntes, errorAntes, logBase, ronda, rol });
        } else {
          auditarTurnoAgy({
            salidaCrudo,
            conversacionId,
            pasosAntes,
            errorAntes: errorAntesAgy,
            logBase,
            ronda,
            rol,
          });
        }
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

      // Con un modelo que no existe agy termina al instante, sin tokens, con
      // status ERROR: no hay nada que reintentar.
      if (
        motorCfg.motor === 'agy' &&
        status === 'ERROR' &&
        typeof salidaJson?.error === 'string' &&
        salidaJson.error.startsWith('invalid model selection')
      ) {
        const motivo = `agy no reconoce el modelo ${motorCfg.modelo} en el turno del ${rol} (r${ronda})`;
        log(`r${ronda} ${rol}: ${motivo}`);
        return { escalado: { codigo: 'AGY_NO_DISPONIBLE', motivo } };
      }

      if (!esVerificador && !proc.cortado && status !== 'SUCCESS') {
        log(`r${ronda} ${rol}: termino con status=${status ?? 'sin-json'} (codigo ${proc.exitCode}), continuando a controles`);
      }

      const headDespues = leerHead(cfg.repo);
      if (headDespues.sha !== headAntes.sha || headDespues.ref !== headAntes.ref) {
        const motivo = `HEAD o la rama cambio durante el turno del ${rol} (antes ${headAntes.ref} ${headAntes.sha}, despues ${headDespues.ref} ${headDespues.sha})`;
        log(`r${ronda} ${rol}: ${motivo}`);
        return { escalado: { codigo: 'HEAD_CAMBIO', motivo } };
      }

      const snapDespues = tomarInstantanea(cfg.repo, rutaExcluidaBloque, cfg.ignorar);
      let cambios = diferenciaInstantaneas(snapAntes, snapDespues);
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
          // Solo se mueven logs nuevos sin seguimiento con nombres de la forma
          // permitida; git status se lee crudo, sin normalizar `\` a `/`.
          const eleccion = elegirLogsMovibles({
            repo: cfg.repo,
            fuera,
            snapAntes,
            // Sin nada que mover no hace falta consultar git.
            estadoSalidas: fuera.every((r) => r.startsWith('salidas/'))
              ? ejecutarGit(cfg.repo, ['status', '--porcelain=v1', '-z', '-uall', '--', 'salidas/'])
              : null,
          });
          const todosLogsNuevos = eleccion.mover;
          if (todosLogsNuevos) {
            const mov = moverLogsRaiz({ repo: cfg.repo, bloqueDir, logBase, rutas: fuera });
            for (const m of mov.movidas) {
              estadoCiclo.salidasMovidas.push(m);
              estadoCiclo.archivosVerificador.delete(m.desde);
            }
            if (!mov.ok) {
              const base = `el verificador modifico archivos fuera de su carpeta: ${fuera.join(', ')}`;
              const ya =
                mov.movidas.length > 0
                  ? `; ya movidos: ${mov.movidas.map((m) => m.desde).join(', ')}`
                  : '';
              const motivo = `${base}; no se pudieron mover a la carpeta del bloque: ${mov.causa}${ya}`;
              log(`r${ronda} ${rol}: ${motivo}`);
              return { escalado: { codigo: 'VERIFICADOR_FUERA_DE_CARPETA', motivo } };
            }
            cambios = cambios.filter((r) => !fuera.includes(r));
            log(`r${ronda} ${rol}: movi ${mov.movidas.length} archivos de salidas/ a ${mov.destinoCarpeta}`);
          } else {
            const sinGit = eleccion.razon ? `; ${eleccion.razon}` : '';
            const motivo = `el verificador modifico archivos fuera de su carpeta: ${fuera.join(', ')}${sinGit}`;
            log(`r${ronda} ${rol}: ${motivo}`);
            return { escalado: { codigo: 'VERIFICADOR_FUERA_DE_CARPETA', motivo } };
          }
        }
      }

      const idSalidaTurno =
        typeof salidaJson?.conversation_id === 'string' && salidaJson.conversation_id.length > 0
          ? salidaJson.conversation_id
          : null;
      const infoTurno = {
        promptTurno,
        stdout: proc.stdout,
        combinada: proc.combinada,
        conversacionId: idSalidaTurno ?? conversacionId ?? null,
        pasosAntes: idSalidaTurno && idSalidaTurno !== conversacionId ? 0 : pasosAntes,
        lineasAntes: idSalidaTurno && idSalidaTurno !== conversacionId ? 0 : lineasAntes,
        inicioTurno,
        minutosTranscurridos: Math.max(0, Math.floor((Date.now() - estadoLogico.inicioMs) / 60000)),
        extensiones: estadoLogico.extensiones,
      };

      if (motorCfg.motor === 'agy' && negadas.length > 0) {
        const motivoNegacion = `acciones negadas por agy en el turno del ${rol} (r${ronda}): ${resumenAccionesNegadas(negadas)}`;
        if (!proc.cortado && cfg.supervisor) {
          estadoLogico.negaciones += 1;
          const nNeg = estadoLogico.negaciones;
          let lecturaLlamadas;
          let fotoRes = null;
          let falloFoto = null;
          try {
            lecturaLlamadas = leerLlamadasTurno({
              motor: motorCfg.motor,
              repo: cfg.repo,
              conversacionId: infoTurno.conversacionId,
              pasosAntes: infoTurno.pasosAntes,
              lineasAntes: infoTurno.lineasAntes,
              inicioTurnoMs: infoTurno.inicioTurno,
              stdoutParcial: infoTurno.stdout,
            });
            fotoRes = armarFotoNegacion({
              bloqueDir,
              bloque: bloqueNombre,
              repo: cfg.repo,
              rol,
              motor: motorCfg.motor,
              modelo: motorCfg.modelo,
              ronda,
              revision: nNeg,
              turno: turnoFoto,
              minutosTranscurridos: infoTurno.minutosTranscurridos,
              timeoutMinutos: cfg.timeoutMinutos,
              extensiones: infoTurno.extensiones,
              motivoNegacion,
              prompt: infoTurno.promptTurno,
              salidaParcial: infoTurno.combinada,
              revisionAnterior: estadoLogico.revisionAnterior,
              lecturaLlamadas,
              ajustesAgy: cfg.ajustesAgy,
              porPuente,
            });
          } catch (err) {
            const mensaje = err instanceof Error ? err.message : String(err);
            falloFoto = { ok: false, motivo: `no se pudo armar la foto: ${mensaje}`, segundos: 0 };
          }

          const resSup = falloFoto ?? await ejecutarSupervisor({
            fotoDir: fotoRes.fotoDir,
            modelo: cfg.supervisor.modelo,
            effort: cfg.supervisor.effort,
            env: process.env,
          });
          if (fotoRes) auditarSesionSupervisor({ fotoDir: fotoRes.fotoDir, resSup });

          if (!resSup.ok) {
            registrarFallaSupervisor('negacion', ronda, rol, resSup.motivo, resSup.segundos ?? 0, resSup.consumo);
            log(`ESCALADO PERMISO_NEGADO: ${motivoNegacion}`);
            return { escalado: { codigo: 'PERMISO_NEGADO', motivo: motivoNegacion } };
          }

          const { veredicto } = resSup;
          const hora = new Date().toISOString();
          let accionAplicada = veredicto.accion;
          let nota = null;
          if (veredicto.accion === 'relanzar' && estadoLogico.relanzoUnaVez) {
            accionAplicada = 'avisar';
            nota = 'relanzar convertido en avisar: ya se relanzo una vez';
          }

          if (accionAplicada === 'avisar' || accionAplicada === 'cancelar') {
            try {
              escribirAvisoSupervisor({
                hora,
                evento: 'negacion',
                accionAplicada,
                ronda,
                rol,
                motor: motorCfg.motor,
                modelo: motorCfg.modelo,
                minutosTranscurridos: infoTurno.minutosTranscurridos,
                extensiones: infoTurno.extensiones,
                veredicto,
                nota,
              });
            } catch (err) {
              const mensaje = err instanceof Error ? err.message : String(err);
              registrarFallaSupervisor(
                'negacion',
                ronda,
                rol,
                `no se pudo escribir avisos.md: ${mensaje}`,
                resSup.segundos ?? 0,
                resSup.consumo,
              );
              if (accionAplicada === 'cancelar') {
                const motivo = `supervisor: ${veredicto.causa}`;
                log(`ESCALADO SUPERVISOR: ${motivo}`);
                return { escalado: { codigo: 'SUPERVISOR', motivo } };
              }
              log(`ESCALADO PERMISO_NEGADO: ${motivoNegacion}`);
              return { escalado: { codigo: 'PERMISO_NEGADO', motivo: motivoNegacion } };
            }
          }

          registrarLlamadaSupervisor({
            evento: 'negacion',
            ronda,
            rol,
            veredicto,
            accionAplicada,
            segundos: resSup.segundos,
            consumo: resSup.consumo,
          });
          estadoLogico.revisionAnterior = { hora, accion: accionAplicada, causa: veredicto.causa };
          estadoLogico.statAnterior = fotoRes.statActual;

          if (accionAplicada === 'cancelar') {
            const motivo = `supervisor: ${veredicto.causa}`;
            log(`ESCALADO SUPERVISOR: ${motivo}`);
            return { escalado: { codigo: 'SUPERVISOR', motivo } };
          }

          if (accionAplicada === 'avisar') {
            log(`ESCALADO PERMISO_NEGADO: ${motivoNegacion}`);
            return { escalado: { codigo: 'PERMISO_NEGADO', motivo: motivoNegacion } };
          }

          estadoLogico.relanzoUnaVez = true;
          const convRelanzar = lecturaLlamadas.conversacionId ?? null;
          estadoCiclo.conversaciones[rol] = convRelanzar;
          return {
            relanzar: {
              evento: 'negacion',
              causa: veredicto.causa,
              mensajeAgente: veredicto.mensajeAgente ?? null,
              conversacionId: convRelanzar,
            },
            cambios,
          };
        }

        log(`ESCALADO PERMISO_NEGADO: ${motivoNegacion}`);
        return { escalado: { codigo: 'PERMISO_NEGADO', motivo: motivoNegacion } };
      }

      // Un turno que se cae sin salida y sin tocar el arbol es un motor que no
      // arranco de verdad; escalar aqui evita seguir al siguiente turno con la
      // causa perdida. Si fue cortado por el supervisor, sigue a la decision de corte.
      const sinSalidaTurno = esOpencode
        ? eventosOpencode.length === 0
        : salidaCrudo === null;
      if (!proc.cortado && proc.exitCode !== 0 && sinSalidaTurno && cambios.length === 0) {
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

      if (proc.cortado) {
        if (decisionCorte.tipo === 'cancelar') {
          const motivo = `supervisor: ${decisionCorte.causa}`;
          log(`ESCALADO SUPERVISOR: ${motivo}`);
          return { escalado: { codigo: 'SUPERVISOR', motivo } };
        }
        const convRelanzar =
          (typeof salidaJson?.conversation_id === 'string' && salidaJson.conversation_id.length > 0
            ? salidaJson.conversation_id
            : null) ?? decisionCorte.conversacionDescubierta;
        if (convRelanzar) {
          estadoCiclo.conversaciones[rol] = convRelanzar;
        }
        return {
          relanzar: {
            evento: 'tiempo',
            causa: decisionCorte.causa,
            mensajeAgente: decisionCorte.mensajeAgente,
            conversacionId: convRelanzar,
          },
          cambios,
        };
      }

      log(`r${ronda} ${rol}: fin (${cambios.length} archivos cambiados)`);
      return { escalado: null, salidaJson, cambios, infoTurno };
    };

    const correrTurnoLogico = async ({ rol, ronda, prompt, conversacionId, esVerificador, logBase, admitePreguntas }) => {
      const estadoLogico = {
        inicioMs: Date.now(),
        revisiones: 0,
        negaciones: 0,
        extensiones: 0,
        relanzoUnaVez: false,
        revisionAnterior: null,
        statAnterior: null,
      };
      const res1 = await correrTurno({
        rol,
        ronda,
        prompt,
        conversacionId,
        esVerificador,
        logBase,
        turnoFoto: logBase,
        estadoLogico,
        admitePreguntas,
      });
      if (!res1.relanzar) return res1;

      const encabezado =
        res1.relanzar.evento === 'negacion'
          ? `[MODO EJECUTOR] agy nego una accion de tu turno anterior y el supervisor lo relanza: ${res1.relanzar.causa}.`
          : `[MODO EJECUTOR] El supervisor corto tu turno anterior y lo relanza: ${res1.relanzar.causa}.`;
      const partes = [encabezado];
      if (res1.relanzar.mensajeAgente) partes.push(res1.relanzar.mensajeAgente);
      partes.push(prompt);
      const promptRelanzado = partes.join('\n\n');

      log(`r${ronda} ${rol}: relanzando turno (${res1.relanzar.causa})`);
      const res2 = await correrTurno({
        rol,
        ronda,
        prompt: promptRelanzado,
        conversacionId: res1.relanzar.conversacionId,
        esVerificador,
        logBase: `${logBase}-relanzado`,
        turnoFoto: logBase,
        estadoLogico,
        admitePreguntas,
      });
      if (res2.escalado) return res2;
      const cambiosUnidos = [...new Set([...(res1.cambios ?? []), ...(res2.cambios ?? [])])].sort();
      return { ...res2, cambios: cambiosUnidos };
    };

    let verificacionEscrita = false;

    // Un archivo del bloque que no se puede escribir es una falla del
    // supervisor: se anota, se devuelve null y el ciclo sigue.
    const escribirOAnotarFalla = (ronda, archivo, escribir) => {
      try {
        return escribir();
      } catch (err) {
        registrarFallaSupervisor('pregunta', ronda, 'implementador', `no se pudo escribir ${archivo}: ${err.message}`);
        return null;
      }
    };

    // Devuelve lo que da `ejecutarSupervisor`; una foto que no se arma es una falla.
    const supervisarPregunta = async ({ ronda, n, pregunta, info }) => {
      const { motor, modelo } = cfg.implementador;
      let fotoDir;
      try {
        const lecturaLlamadas = leerLlamadasTurno({
          motor,
          repo: cfg.repo,
          conversacionId: info.conversacionId,
          pasosAntes: info.pasosAntes,
          lineasAntes: info.lineasAntes,
          inicioTurnoMs: info.inicioTurno,
          stdoutParcial: info.stdout,
        });
        ({ fotoDir } = armarFotoPregunta({
          bloqueDir,
          bloque: bloqueNombre,
          repo: cfg.repo,
          rol: 'implementador',
          motor,
          modelo,
          ronda,
          revision: n,
          minutosTranscurridos: info.minutosTranscurridos,
          timeoutMinutos: cfg.timeoutMinutos,
          extensiones: info.extensiones,
          pregunta,
          prompt: info.promptTurno,
          salidaParcial: info.combinada,
          lecturaLlamadas,
          ajustesAgy: cfg.ajustesAgy,
        }));
      } catch (err) {
        const mensaje = err instanceof Error ? err.message : String(err);
        return { ok: false, motivo: `no se pudo armar la foto: ${mensaje}`, segundos: 0 };
      }
      const resSup = await ejecutarSupervisor({
        fotoDir,
        modelo: cfg.supervisor.modelo,
        effort: cfg.supervisor.effort,
        env: process.env,
      });
      auditarSesionSupervisor({ fotoDir, resSup });
      return resSup;
    };

    // Escribe la consulta y espera. No hay ningun turno corriendo: la espera no
    // cuenta contra `timeoutMinutos`.
    const consultarOrquestador = async ({ ronda, pregunta, causa, evidencia }) => {
      const consulta = escribirOAnotarFalla(ronda, 'la consulta', () => {
        const n = siguienteConsulta(bloqueDir);
        const hora = new Date().toISOString();
        const turno = `r${ronda}-implementador`;
        return { n, ...escribirConsulta({ bloqueDir, n, hora, turno, pregunta, causa, evidencia }) };
      });
      if (!consulta) return { tipo: 'vencida', esperaMs: 0 };
      process.stderr.write(
        `AVISO supervisor: pregunta r${ronda} implementador (consultar): ${causa.replace(/\r\n|\n|\r/g, ' ')}. Responde en ${consulta.rutaRespuesta}\n`,
      );
      return esperarRespuesta({
        ruta: consulta.rutaRespuesta,
        limiteMs: resolverEnteroEnv('CICLO_ESPERA_CONSULTA_MS', 1800000),
        limiteEsperaMs: resolverEnteroEnv('CICLO_ESPERA_CONSULTA_MAX_MS', 14400000),
        pollMs: resolverEnteroEnv('CICLO_POLL_CONSULTA_MS', 5000),
        alCambio: ({ estado, motivo }) =>
          log(`supervisor: consulta ${consulta.n}: ${estado}${motivo ? ` (${motivo})` : ''}`),
      });
    };

    // Contesta la pregunta `n` de la ronda (el supervisor o, si no puede, el
    // orquestador) y devuelve el prompt con que sigue el implementador.
    const resolverPregunta = async ({ ronda, n, pregunta, info, criteriosPorRevisar }) => {
      const turno = `r${ronda}-implementador`;
      const etiqueta = `supervisor: pregunta r${ronda} implementador`;
      const cerrar = ({ respondio, respuesta, evidencia, esperaSegundos = 0, cambios = [] }) => {
        const hora = new Date().toISOString();
        escribirOAnotarFalla(ronda, 'aclaraciones.md', () =>
          agregarAclaracionMd({ bloqueDir, hora, turno, pregunta, respondio, respuesta, evidencia, cambios }),
        );
        estadoCiclo.supervisor.preguntas ??= [];
        estadoCiclo.supervisor.preguntas.push({ turno, respondio, pregunta, esperaSegundos, cambios });
      };

      const resSup = await supervisarPregunta({ ronda, n, pregunta, info });
      let consulta;
      if (resSup.ok) {
        const { veredicto, segundos, consumo } = resSup;
        registrarLlamadaSupervisor({
          evento: 'pregunta',
          ronda,
          rol: 'implementador',
          veredicto,
          accionAplicada: veredicto.accion,
          segundos,
          consumo,
        });
        if (veredicto.accion === 'responder') {
          cerrar({ respondio: 'supervisor', respuesta: veredicto.respuesta, evidencia: veredicto.evidencia });
          log(`${etiqueta} -> responder (${veredicto.causa})`);
          return promptRespuesta({ quien: 'supervisor', respuesta: veredicto.respuesta });
        }
        consulta = veredicto;
      } else {
        registrarFallaSupervisor('pregunta', ronda, 'implementador', resSup.motivo, resSup.segundos, resSup.consumo);
        consulta = {
          tipoCausa: 'infraestructura',
          causa: `el supervisor fallo: ${resSup.motivo}`,
          evidencia: ['sin veredicto'],
        };
      }

      const anotarAviso = (nota) =>
        escribirOAnotarFalla(ronda, 'avisos.md', () =>
          agregarAvisoMd({
            bloqueDir,
            hora: new Date().toISOString(),
            evento: 'pregunta',
            accionAplicada: 'consultar',
            ronda,
            rol: 'implementador',
            motor: cfg.implementador.motor,
            modelo: cfg.implementador.modelo,
            minutosTranscurridos: info.minutosTranscurridos,
            extensiones: info.extensiones,
            tipoCausa: consulta.tipoCausa,
            causa: consulta.causa,
            evidencia: consulta.evidencia,
            nota,
          }),
        );

      const espera = await consultarOrquestador({
        ronda,
        pregunta,
        causa: consulta.causa,
        evidencia: consulta.evidencia,
      });
      const esperaSegundos = Math.round(espera.esperaMs / 1000);
      if (espera.tipo === 'vencida') {
        const nota = notaSinRespuesta(espera.esperaMs);
        anotarAviso(nota);
        cerrar({ respondio: 'nadie', respuesta: null, esperaSegundos });
        log(`${etiqueta} -> nadie (${nota})`);
        return PROMPT_SIN_RESPUESTA;
      }

      const recarga = recargarEncargo(cfg, bloqueDir, bloqueNombre);
      let cambios;
      if (recarga.ok) {
        cambios = recarga.cambios;
        estadoCiclo.permisosAgy = leerRutaPermisosAgy(bloqueDir);
        if (cambios.length > 0) verificacionEscrita = false;
        for (const id of recarga.criteriosCambiados) criteriosPorRevisar.add(id);
      } else {
        cambios = [`sin aplicar: ${recarga.motivo}`];
        anotarAviso(cambios[0]);
      }
      cerrar({ respondio: 'orquestador', respuesta: espera.respuesta, esperaSegundos, cambios });
      log(`${etiqueta} -> respuesta del orquestador (${cambios.join(', ') || 'sin cambios en el encargo'})`);
      return promptRespuesta({
        quien: 'orquestador',
        respuesta: espera.respuesta,
        cambios: recarga.ok ? cambios : [],
        rutaInstruccion,
      });
    };

    // Corre al implementador y, mientras termine con una pregunta, lo retoma en
    // la misma conversacion con la respuesta.
    const correrImplementador = async ({ ronda, prompt, conversacionId, criteriosPorRevisar }) => {
      const logBase = `r${ronda}-implementador`;
      const lanzar = (promptTurno, conversacion, nombreLog, admitePreguntas = true) =>
        correrTurnoLogico({
          rol: 'implementador',
          ronda,
          prompt: promptTurno,
          conversacionId: conversacion,
          esVerificador: false,
          logBase: nombreLog,
          admitePreguntas,
        });

      let res = await lanzar(prompt, conversacionId, logBase);
      const cambios = new Set(res.cambios);
      for (let n = 1; cfg.supervisor && res.salidaJson?.status === 'SUCCESS'; n += 1) {
        const lectura = leerPregunta(res.salidaJson.response);
        if (lectura.tipo === 'invalida') log(`r${ronda} implementador: pregunta ignorada (${lectura.motivo})`);
        if (lectura.tipo !== 'pregunta') break;

        const sinMas = n > LIMITE_PREGUNTAS_RONDA;
        const conversacion = res.infoTurno.conversacionId;
        let siguiente = sinMas
          ? PROMPT_SIN_MAS_PREGUNTAS
          : await resolverPregunta({
              ronda,
              n,
              pregunta: lectura.pregunta,
              info: res.infoTurno,
              criteriosPorRevisar,
            });
        // Sin conversacion que retomar, el agente nuevo necesita tambien el encargo.
        // Si ya no quedan preguntas, el encargo va sin el texto que las ofrece.
        if (!conversacion) siguiente = `${siguiente}\n\n${sinMas ? prompt.replace(`\n\n${TEXTO_PREGUNTAR}`, '') : prompt}`;
        res = await lanzar(siguiente, conversacion, `${logBase}-respuesta-${n}`, !sinMas);
        for (const ruta of res.cambios ?? []) cambios.add(ruta);
        if (sinMas) break;
      }
      return { ...res, cambios: [...cambios].sort() };
    };

    while (true) {
      const k = estadoCiclo.correcciones;
      // Ids que el encargo cambio en esta ronda: el verificador los revisa en ella.
      const criteriosPorRevisar = new Set();
      const rutaHallazgosActual = path.join(bloqueDir, `hallazgos-r${k}.md`);

      let promptImpl;
      let convImpl = null;
      if (k === 0) {
        promptImpl = promptPrimerTurnoImplementador(rutaInstruccion, null, cfg.supervisor ? TEXTO_PREGUNTAR : null);
      } else {
        if (!estadoCiclo.conversaciones.implementador) {
          const motivo = `no hay conversation_id del implementador para retomar en la ronda ${k}`;
          log(`ESCALADO SIN_CONVERSACION: ${motivo}`);
          await finalizar('ESCALADO', 'SIN_CONVERSACION', motivo, 1);
          return;
        }
        convImpl = estadoCiclo.conversaciones.implementador;
        promptImpl = `[MODO EJECUTOR] El verificador encontro fallas en tu entrega. Lee el archivo ${rutaHallazgosActual} (UTF-8) y corrige solo lo que dice. Termina con tu reporte corto.`;
        if (cfg.supervisor) promptImpl = `${promptImpl}\n\n${TEXTO_PREGUNTAR}`;
      }

      const resImpl = await correrImplementador({
        ronda: k,
        prompt: promptImpl,
        conversacionId: convImpl,
        criteriosPorRevisar,
      });
      if (resImpl.escalado) {
        await finalizar('ESCALADO', resImpl.escalado.codigo, resImpl.escalado.motivo, 1);
        return;
      }

      const senalesImpl = revisarSenales(k, 'implementador');

      if (!verificacionEscrita) {
        const sinSeccion = String(cfg.verificacionMd).replace(/\s+$/, '');
        fs.writeFileSync(
          rutaVerificacion,
          `${sinSeccion}\n\n${seccionAclaracionesMd(bloqueDir)}${formatearSenalesMd(senalesImpl)}`,
          'utf8',
        );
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
        idsARevisar = cfg.criteriosIds.filter((id) => fallidos.has(id) || criteriosPorRevisar.has(id));

        const rutaReverificacion = path.join(bloqueDir, `reverificacion-r${k}.md`);
        const contenidoReverificacion = generarReverificacionMd({
          ronda: k,
          rutaVerificacion,
          rutaHallazgos: rutaHallazgosActual,
          criteriosARevisar: idsARevisar.map((id) => ({ id, texto: cfg.criteriosTextos.get(id) ?? `- ${id}:` })),
          archivosCambiados: resImpl.cambios,
          comandoPrueba: cfg.comandoPrueba,
        });
        fs.writeFileSync(
          rutaReverificacion,
          `${contenidoReverificacion.replace(/\s+$/, '')}\n\n${seccionAclaracionesMd(bloqueDir)}${formatearSenalesMd(senalesImpl)}`,
          'utf8',
        );
        promptVerif = `[MODO EJECUTOR] El implementador corrigio los hallazgos de ${rutaHallazgosActual}. Lee el archivo ${rutaReverificacion} (UTF-8) y haz la nueva verificacion que pide. Ese archivo es tu unica tarea.`;
      }

      const validarSalida = (salida) =>
        k === 0
          ? validarVeredicto(salida, cfg.criteriosIds)
          : validarVeredictoParcial(salida, idsARevisar, cfg.criteriosIds);

      const resVerif = await correrTurnoLogico({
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

        const resReintento = await correrTurnoLogico({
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
          const motivoBase = `el verificador no devolvio un veredicto valido: ${validacionVer.motivo}`;
          if (!cfg.supervisor) {
            log(`ESCALADO VEREDICTO_INVALIDO: ${motivoBase}`);
            await finalizar('ESCALADO', 'VEREDICTO_INVALIDO', motivoBase, 1);
            return;
          }

          const info = resReintento.infoTurno;
          let fotoRes = null;
          let falloFoto = null;
          try {
            const lecturaLlamadas = leerLlamadasTurno({
              motor: cfg.verificador.motor,
              repo: cfg.repo,
              conversacionId: info.conversacionId,
              pasosAntes: info.pasosAntes,
              lineasAntes: info.lineasAntes,
              inicioTurnoMs: info.inicioTurno,
              stdoutParcial: info.stdout,
            });
            fotoRes = armarFotoVeredictoInvalido({
              bloqueDir,
              bloque: bloqueNombre,
              repo: cfg.repo,
              motor: cfg.verificador.motor,
              modelo: cfg.verificador.modelo,
              ronda: k,
              minutosTranscurridos: info.minutosTranscurridos,
              timeoutMinutos: cfg.timeoutMinutos,
              extensiones: info.extensiones,
              motivo: validacionVer.motivo,
              prompt: info.promptTurno,
              salidaParcial: info.combinada,
              stdoutTurno: info.stdout,
              lecturaLlamadas,
            });
          } catch (err) {
            const mensaje = err instanceof Error ? err.message : String(err);
            falloFoto = { ok: false, motivo: `no se pudo armar la foto: ${mensaje}`, segundos: 0 };
          }

          const resSup = falloFoto ?? await ejecutarSupervisor({
            fotoDir: fotoRes.fotoDir,
            modelo: cfg.supervisor.modelo,
            effort: cfg.supervisor.effort,
            env: process.env,
          });
          if (fotoRes) auditarSesionSupervisor({ fotoDir: fotoRes.fotoDir, resSup });

          if (!resSup.ok) {
            registrarFallaSupervisor(
              'veredicto-invalido',
              k,
              'verificador',
              resSup.motivo,
              resSup.segundos ?? 0,
              resSup.consumo,
            );
            log(`ESCALADO VEREDICTO_INVALIDO: ${motivoBase}`);
            await finalizar('ESCALADO', 'VEREDICTO_INVALIDO', motivoBase, 1);
            return;
          }

          const { veredicto } = resSup;
          const hora = new Date().toISOString();
          if (veredicto.accion === 'avisar') {
            try {
              escribirAvisoSupervisor({
                hora,
                evento: 'veredicto-invalido',
                accionAplicada: 'avisar',
                ronda: k,
                rol: 'verificador',
                motor: cfg.verificador.motor,
                modelo: cfg.verificador.modelo,
                minutosTranscurridos: info.minutosTranscurridos,
                extensiones: info.extensiones,
                veredicto,
              });
            } catch (err) {
              const mensaje = err instanceof Error ? err.message : String(err);
              registrarFallaSupervisor(
                'veredicto-invalido',
                k,
                'verificador',
                `no se pudo escribir avisos.md: ${mensaje}`,
                resSup.segundos ?? 0,
                resSup.consumo,
              );
              log(`ESCALADO VEREDICTO_INVALIDO: ${motivoBase}`);
              await finalizar('ESCALADO', 'VEREDICTO_INVALIDO', motivoBase, 1);
              return;
            }

            registrarLlamadaSupervisor({
              evento: 'veredicto-invalido',
              ronda: k,
              rol: 'verificador',
              veredicto,
              accionAplicada: 'avisar',
              segundos: resSup.segundos,
              consumo: resSup.consumo,
            });
            log(`ESCALADO VEREDICTO_INVALIDO: ${motivoBase}`);
            await finalizar('ESCALADO', 'VEREDICTO_INVALIDO', motivoBase, 1);
            return;
          }

          registrarLlamadaSupervisor({
            evento: 'veredicto-invalido',
            ronda: k,
            rol: 'verificador',
            veredicto,
            accionAplicada: 'relanzar',
            segundos: resSup.segundos,
            consumo: resSup.consumo,
          });

          const convSup = estadoCiclo.conversaciones.verificador;
          const partesSup = [`[MODO EJECUTOR] El supervisor pide de nuevo tu veredicto: ${veredicto.causa}.`];
          if (veredicto.mensajeAgente) partesSup.push(veredicto.mensajeAgente);
          partesSup.push(convSup ? promptReintento : promptVerif);
          const promptSup = partesSup.join('\n\n');

          log(`r${k} verificador: pidiendo veredicto tras supervisor (${veredicto.causa})`);
          const resSupVerif = await correrTurnoLogico({
            rol: 'verificador',
            ronda: k,
            prompt: promptSup,
            conversacionId: convSup,
            esVerificador: true,
            logBase: `r${k}-verificador-supervisor`,
          });
          if (resSupVerif.escalado) {
            await finalizar('ESCALADO', resSupVerif.escalado.codigo, resSupVerif.escalado.motivo, 1);
            return;
          }

          validacionVer = validarSalida(resSupVerif.salidaJson);
          if (!validacionVer.valido) {
            const motivoTras = `el verificador no devolvio un veredicto valido: ${validacionVer.motivo} (tambien tras el pedido del supervisor)`;
            log(`ESCALADO VEREDICTO_INVALIDO: ${motivoTras}`);
            await finalizar('ESCALADO', 'VEREDICTO_INVALIDO', motivoTras, 1);
            return;
          }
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

      // Despues del turno del verificador (y de su reintento) se revisan otra
      // vez las senales. Una prueba enfocada en las pruebas del verificador
      // escala; una en un archivo del implementador fuerza CAMBIOS y bloquea.
      const senalesVerificador = revisarSenales(k, 'verificador');
      const focos = senalesVerificador.filter((senal) => senal.tipo === 'foco');
      if (focos.length > 0 && cfg.pruebasVerificador !== null) {
        const focosVerificador = focos.filter((senal) => estaEnCarpeta(senal.archivo, cfg.pruebasVerificador));
        if (focosVerificador.length > 0) {
          const motivo = `pruebas enfocadas en las pruebas del verificador: ${focosVerificador
            .map((senal) => `${senal.archivo}:${senal.linea}`)
            .join(', ')}`;
          log(`ESCALADO PRUEBAS_ENFOCADAS: ${motivo}`);
          await finalizar('ESCALADO', 'PRUEBAS_ENFOCADAS', motivo, 1);
          return;
        }
      }

      let decision = decidirVeredicto(veredictoActual);
      let bloqueantes = veredictoActual.hallazgos.filter((h) => h.bloqueante);
      if (focos.length > 0) {
        for (const senal of focos) {
          bloqueantes.push({
            archivo: senal.archivo,
            linea: senal.linea,
            criterio: '',
            bloqueante: true,
            descripcion: `Prueba enfocada en ${senal.archivo}:${senal.linea} (${senal.detalle}): en Karma y Jasmine apaga el resto de la suite sin cambiar el codigo de salida. Quitala.`,
          });
        }
        decision = 'CAMBIOS';
      }

      if (decision === 'APROBADO') {
        log(`r${k} prueba: ejecutando ${cfg.comandoPrueba}`);
        const observadorPrueba = iniciarObservadorProcesos(resolverPollProcesosMs());
        let resPrueba;
        try {
          resPrueba = await ejecutarComandoPrueba(cfg.comandoPrueba, cfg.repo, cfg.timeoutMinutos);
        } finally {
          // La raiz ya termino: a partir de aqui su PID puede reutilizarse y no
          // debe enlazar procesos que nazcan despues. `finMs` es la hora del
          // evento `exit`; `close` puede llegar mucho mas tarde.
          const hastaMs = Number.isFinite(resPrueba?.finMs) ? resPrueba.finMs : Date.now();
          await cerrarProcesosDeTurno({
            observador: observadorPrueba,
            raizPid: resPrueba?.pid ?? null,
            // Lo que nacio antes que la raiz no es de la prueba.
            desdeMs: resPrueba?.lanzadoMs,
            hastaMs,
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
