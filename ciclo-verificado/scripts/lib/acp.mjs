// Cliente ACP (Agent Client Protocol) y puente de permisos en vivo para `agy acp`.
// Habla JSON-RPC 2.0 por linea (stdin/stdout) con `agy acp`, clasifica cada
// peticion de permiso con `clasificarPeticion`, consulta al supervisor cuando
// corresponde y devuelve el mismo JSON de salida que `agy -p --output-format json`.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { esObjetoPlano } from './comun.mjs';
import { resolverComandoAgy } from './motores.mjs';
import { clasificarPeticion } from './permisos-vivo.mjs';
import { TEXTO_PREGUNTAR } from './preguntas.mjs';
import { matarArbolProceso } from './procesos.mjs';

const LIMITE_SUPERVISOR_POR_TURNO = 5;
const LIMITE_CONTINUACIONES_POR_TURNO = 5;
const LIMITE_DETALLE_REGISTRO = 500;
const LIMITE_LLAMADAS_SESION = 30;
const ESPERA_CIERRE_MS_DEFECTO = 5000;
const LIMITE_PASO_PREVIO_MS_DEFECTO = 60000;

function resolverMs(nombreEnv, defecto) {
  const crudo = Number(process.env[nombreEnv]);
  return Number.isFinite(crudo) && crudo > 0 ? Math.floor(crudo) : defecto;
}

/** Devuelve `false` si no se pudo escribir; nunca lanza. */
function escribirLineaRegistro(rutaRegistro, entrada) {
  try {
    fs.mkdirSync(path.dirname(rutaRegistro), { recursive: true });
    fs.appendFileSync(rutaRegistro, `${JSON.stringify(entrada)}\n`, 'utf8');
    return true;
  } catch {
    return false;
  }
}

function recortarDetalle(texto) {
  return String(texto ?? '').slice(0, LIMITE_DETALLE_REGISTRO);
}

async function cerrarProcesoAcp(child, esperaMs = resolverMs('CICLO_ACP_CIERRE_MS', ESPERA_CIERRE_MS_DEFECTO)) {
  try {
    if (child.stdin && !child.stdin.destroyed) child.stdin.end();
  } catch {
    // Ignorar si stdin ya cerro
  }
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise((resolve) => {
    let listo = false;
    const terminar = () => {
      if (listo) return;
      listo = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      matarArbolProceso(child);
      terminar();
    }, esperaMs);
    timer.unref();
    child.once('close', terminar);
  });
}

function ejecutarRespaldoAgy(argsRespaldo, cwd) {
  const resuelto = resolverComandoAgy(argsRespaldo);
  if (!resuelto.ok) {
    return Promise.resolve({
      respaldo: true,
      stdout: '',
      stderr: `no se pudo ejecutar agy: ${resuelto.motivo}\n`,
      exitCode: 1,
    });
  }
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    const terminar = (exitCode) => {
      if (settled) return;
      settled = true;
      resolve({ respaldo: true, stdout, stderr, exitCode });
    };
    let child;
    try {
      child = spawn(resuelto.cmd, resuelto.args, {
        cwd,
        env: process.env,
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      stderr += `no se pudo ejecutar agy: ${err.message}\n`;
      terminar(1);
      return;
    }
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', (err) => {
      stderr += `${err.message}\n`;
      terminar(1);
    });
    child.on('close', (code) => {
      terminar(code ?? 1);
    });
  });
}

function extraerTextoChunk(update) {
  return typeof update.content?.text === 'string' ? update.content.text : '';
}

function extraerDetalleToolCall(toolCall) {
  if (esObjetoPlano(toolCall.args)) {
    const directo = toolCall.args.CommandLine ?? toolCall.args.Path;
    if (directo !== undefined && directo !== null) return String(directo).slice(0, 600);
    return JSON.stringify(toolCall.args).slice(0, 400);
  }
  return String(toolCall.title ?? '').slice(0, 400);
}

function sumarUsoAcp(acum, uso) {
  if (!esObjetoPlano(uso)) return;
  const sumar = (destino, origen) => {
    if (typeof uso[origen] === 'number' && Number.isFinite(uso[origen])) {
      acum[destino] += uso[origen];
    }
  };
  sumar('input_tokens', 'inputTokens');
  sumar('output_tokens', 'outputTokens');
  sumar('thinking_tokens', 'thoughtTokens');
  sumar('cache_read_tokens', 'cachedReadTokens');
  sumar('total_tokens', 'totalTokens');
}

function elegirOpcionPermiso(options, decision) {
  const kindBuscado = decision === 'permitir' ? 'allow_once' : 'reject_once';
  if (Array.isArray(options)) {
    const elegida = options.find(
      (opt) => esObjetoPlano(opt) && opt.kind === kindBuscado && typeof opt.optionId === 'string' && opt.optionId.length > 0,
    );
    if (elegida) {
      return { outcome: 'selected', optionId: elegida.optionId };
    }
  }
  return { outcome: 'cancelled' };
}

/**
 * Ejecuta un turno del implementador `agy` mediante `agy acp`, resolviendo
 * permisos en vivo y devolviendo `{ respaldo: true, stdout, stderr, exitCode }`
 * si algo fallo antes de mandar el prompt, o `{ respaldo: false, salida }`
 * con el JSON compatible con `agy -p --output-format json`.
 *
 * Solo atiende un permiso mientras hay un `session/prompt` sin respuesta y agy
 * sigue vivo; fuera de eso contesta `cancelled` sin consultar ni anotar nada.
 */
export async function correrPuenteAcp(pedido, { armarFotoPermiso, ejecutarSupervisor } = {}) {
  const registro = pedido.registro;
  const resueltoAcp = resolverComandoAgy(['acp']);
  if (!resueltoAcp.ok) {
    escribirLineaRegistro(registro, {
      hora: new Date().toISOString(),
      accion: 'acp',
      detalle: 'resolverComandoAgy',
      decision: 'respaldo',
      quien: 'falla',
      causa: `no se pudo resolver agy acp: ${resueltoAcp.motivo}`,
      segundos: 0,
      consumo: null,
    });
    return ejecutarRespaldoAgy(pedido.argsRespaldo, pedido.repo);
  }

  let child;
  try {
    child = spawn(resueltoAcp.cmd, resueltoAcp.args, {
      cwd: pedido.repo,
      env: process.env,
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (err) {
    escribirLineaRegistro(registro, {
      hora: new Date().toISOString(),
      accion: 'acp',
      detalle: 'spawn',
      decision: 'respaldo',
      quien: 'falla',
      causa: `no se pudo lanzar agy acp: ${err instanceof Error ? err.message : String(err)}`,
      segundos: 0,
      consumo: null,
    });
    return ejecutarRespaldoAgy(pedido.argsRespaldo, pedido.repo);
  }

  let siguienteId = 1;
  const pendientes = new Map();
  let stderrAcp = '';
  let bufferStdout = '';
  let procesoTerminado = false;
  // Id del `session/prompt` que todavia no tiene respuesta.
  let promptAbierto = null;
  const agyVivo = () => !procesoTerminado && child.exitCode === null && child.signalCode === null;

  const rechazarPendientes = (motivo) => {
    for (const [, pendiente] of pendientes) {
      pendiente.reject(new Error(motivo));
    }
    pendientes.clear();
  };

  const escribirRpc = (mensaje) => {
    if (!child.stdin || child.stdin.destroyed || !child.stdin.writable) return false;
    try {
      child.stdin.write(`${JSON.stringify(mensaje)}\n`);
      return true;
    } catch {
      return false;
    }
  };

  const enviarRpc = (method, params) => {
    if (procesoTerminado) {
      return Promise.reject(new Error('agy acp ya termino'));
    }
    const id = siguienteId;
    siguienteId += 1;
    return new Promise((resolve, reject) => {
      pendientes.set(id, { resolve, reject });
      if (!escribirRpc({ jsonrpc: '2.0', id, method, params })) {
        pendientes.delete(id);
        reject(new Error(`no se pudo escribir ${method} en stdin de agy acp`));
      } else if (method === 'session/prompt') {
        promptAbierto = id;
      }
    });
  };

  // Un agy que no contesta un paso previo cuenta como falla.
  const enviarPaso = (method, params) => {
    const limiteMs = resolverMs('CICLO_ACP_PASO_MS', LIMITE_PASO_PREVIO_MS_DEFECTO);
    let temporizador;
    const vencimiento = new Promise((_, reject) => {
      temporizador = setTimeout(() => reject(new Error(`sin respuesta en ${limiteMs} ms`)), limiteMs);
    });
    return Promise.race([enviarRpc(method, params), vencimiento]).finally(() => clearTimeout(temporizador));
  };

  // Estado del turno actual y de la sesion para fotos, continuaciones y cache.
  let llamadasSupervisor = 0;
  let revisionPermiso = 0;
  let revisionAnteriorPermiso = null;
  const cacheSupervisor = new Map();
  const llamadasSesion = [];
  const indiceLlamadas = new Map();
  let salidaAcumulada = '';
  let textoPromptActual = '';
  let textoTrasUltimaNegacion = '';
  let negacionesEnEstePrompt = [];
  const todasNegaciones = [];
  let colaPermisos = Promise.resolve();

  const registrarLlamadaSesion = (id, herramienta, detalle, negado) => {
    if (typeof id === 'string' && id.length > 0 && indiceLlamadas.has(id)) {
      const idx = indiceLlamadas.get(id);
      if (herramienta) llamadasSesion[idx].herramienta = herramienta;
      if (detalle) llamadasSesion[idx].detalle = detalle;
      if (negado === true) llamadasSesion[idx].negado = true;
      return;
    }
    const entrada = { herramienta: herramienta || 'desconocida', detalle: String(detalle ?? '').slice(0, 600) };
    if (negado === true) entrada.negado = true;
    if (typeof id === 'string' && id.length > 0) indiceLlamadas.set(id, llamadasSesion.length);
    llamadasSesion.push(entrada);
  };

  const cancelarPeticion = (msg) => {
    escribirRpc({ jsonrpc: '2.0', id: msg.id, result: { outcome: { outcome: 'cancelled' } } });
  };

  // `turno` es el prompt que estaba abierto al llegar la peticion.
  const manejarPeticionPermiso = async (msg, turno) => {
    const atendible = () => turno !== null && turno === promptAbierto && agyVivo();
    if (!atendible()) return cancelarPeticion(msg);

    const { toolCall, options } = esObjetoPlano(msg.params) ? msg.params : {};
    const peticion = { toolCall, allow: pedido.allow, repo: pedido.repo };
    const clasif = clasificarPeticion(peticion);

    let decisionFinal;
    let quien;
    let causa;
    let segundos = 0;
    let consumo = null;
    let veredictoSup = null;
    let fotoDir = null;
    let resSup = null;
    let cacheado = false;

    if (clasif.decision === 'permitir') {
      decisionFinal = 'permitir';
      quien = 'lista';
      causa = clasif.motivo;
    } else if (clasif.decision === 'negar') {
      decisionFinal = 'negar';
      quien = 'regla';
      causa = clasif.motivo;
    } else {
      // El mismo comando en otra carpeta puede leer otra cosa.
      const carpetaEfectiva = path.resolve(pedido.repo, toolCall.args.Cwd || '');
      const claveCache = `${clasif.accion}\0${carpetaEfectiva}\0${clasif.detalle}`;
      if (cacheSupervisor.has(claveCache)) {
        const previo = cacheSupervisor.get(claveCache);
        decisionFinal = previo.decisionFinal;
        quien = previo.quien;
        causa = previo.causa;
        cacheado = true;
      } else if (llamadasSupervisor >= LIMITE_SUPERVISOR_POR_TURNO) {
        decisionFinal = 'negar';
        quien = 'limite';
        causa = `se alcanzo el limite de ${LIMITE_SUPERVISOR_POR_TURNO} consultas al supervisor en el turno`;
      } else {
        llamadasSupervisor += 1;
        revisionPermiso += 1;
        const datosFoto = pedido.foto;
        // El supervisor tiene que saber desde que carpeta se corre el comando.
        const carpeta = toolCall.args.Cwd;

        let falloFoto = null;
        try {
          const fotoRes = armarFotoPermiso({
            bloqueDir: datosFoto.bloqueDir,
            bloque: datosFoto.bloque,
            repo: pedido.repo,
            rol: datosFoto.rol,
            motor: datosFoto.motor,
            modelo: datosFoto.modelo,
            ronda: datosFoto.ronda,
            turno: datosFoto.turno,
            revision: revisionPermiso,
            minutosTranscurridos: (Date.now() - datosFoto.inicioLogicoMs) / 60000,
            timeoutMinutos: datosFoto.timeoutMinutos,
            extensiones: datosFoto.extensiones,
            accion: clasif.accion,
            detalle: carpeta ? `${clasif.detalle}\n(carpeta: ${carpeta})` : clasif.detalle,
            prompt: pedido.prompt,
            salidaParcial: salidaAcumulada,
            revisionAnterior: revisionAnteriorPermiso,
            lecturaLlamadas: {
              disponible: true,
              llamadas: llamadasSesion.slice(-LIMITE_LLAMADAS_SESION),
            },
            ajustesAgy: pedido.ajustesAgy,
          });
          fotoDir = fotoRes.fotoDir;
        } catch (err) {
          const mensaje = err instanceof Error ? err.message : String(err);
          falloFoto = { ok: false, motivo: `no se pudo armar la foto: ${mensaje}`, segundos: 0 };
        }

        try {
          resSup =
            falloFoto ??
            (await ejecutarSupervisor({
              fotoDir,
              modelo: pedido.supervisor.modelo,
              effort: pedido.supervisor.effort,
              env: process.env,
            }));
        } catch (err) {
          const mensaje = err instanceof Error ? err.message : String(err);
          resSup = { ok: false, motivo: `el supervisor fallo: ${mensaje}`, segundos: 0 };
        }
        if (!atendible()) return cancelarPeticion(msg);

        if (!resSup?.ok) {
          decisionFinal = 'negar';
          quien = 'falla';
          causa = resSup?.motivo ?? 'el supervisor fallo sin motivo';
          segundos = resSup?.segundos ?? 0;
          consumo = resSup?.consumo ?? null;
        } else {
          veredictoSup = resSup.veredicto;
          decisionFinal = veredictoSup.accion === 'permitir' ? 'permitir' : 'negar';
          quien = 'supervisor';
          causa = veredictoSup.causa;
          segundos = resSup.segundos ?? 0;
          consumo = resSup.consumo ?? null;
          revisionAnteriorPermiso = {
            hora: new Date().toISOString(),
            accion: veredictoSup.accion,
            causa: veredictoSup.causa,
          };
        }

        cacheSupervisor.set(claveCache, { decisionFinal, quien, causa });
      }
    }

    // La ruta pudo cambiar desde que el supervisor la vio: se clasifica otra vez antes de contestar.
    if (quien === 'supervisor' && decisionFinal === 'permitir') {
      const ahora = clasificarPeticion(peticion);
      if (ahora.decision === 'negar') {
        decisionFinal = 'negar';
        quien = 'regla';
        causa = ahora.motivo;
      }
    }

    const detalleRecortado = recortarDetalle(clasif.detalle);
    let outcome = elegirOpcionPermiso(options, decisionFinal);
    // Sin `allow_once` se contesta `cancelled`: queda anotado como negado.
    if (decisionFinal === 'permitir' && outcome.outcome === 'cancelled') {
      decisionFinal = 'negar';
      causa = 'agy no ofrecio la opcion allow_once';
    }
    const anotado = escribirLineaRegistro(registro, {
      hora: new Date().toISOString(),
      accion: clasif.accion,
      detalle: detalleRecortado,
      decision: decisionFinal,
      quien,
      causa,
      segundos,
      consumo,
      ...(veredictoSup ? { veredicto: veredictoSup } : {}),
      ...(fotoDir ? { fotoDir } : {}),
      ...(resSup && Object.hasOwn(resSup, 'sessionId') ? { sessionId: resSup.sessionId } : {}),
      ...(resSup && Array.isArray(resSup.permissionDenials) ? { permissionDenials: resSup.permissionDenials } : {}),
      ...(cacheado ? { cacheado: true } : {}),
    });

    // Lo que no queda anotado no se permite.
    if (!anotado) {
      decisionFinal = 'negar';
      outcome = elegirOpcionPermiso(options, decisionFinal);
    }
    registrarLlamadaSesion(toolCall?.toolCallId, clasif.accion, detalleRecortado, decisionFinal === 'negar');

    if (decisionFinal === 'negar') {
      const negacion = { accion: clasif.accion, detalle: detalleRecortado };
      negacionesEnEstePrompt.push(negacion);
      todasNegaciones.push(negacion);
      textoTrasUltimaNegacion = '';
    }

    escribirRpc({ jsonrpc: '2.0', id: msg.id, result: { outcome } });
  };

  const procesarMensaje = (msg) => {
    if (!esObjetoPlano(msg)) return;

    // Respuesta a una peticion nuestra.
    if (msg.method === undefined && (msg.id !== undefined && msg.id !== null)) {
      // Lo que llegue despues de la respuesta, aun en el mismo volcado, ya no es de este turno.
      if (msg.id === promptAbierto) promptAbierto = null;
      const pendiente = pendientes.get(msg.id);
      if (!pendiente) return;
      pendientes.delete(msg.id);
      if (msg.error !== undefined) {
        let detalleErr = esObjetoPlano(msg.error)
          ? (msg.error.message ?? JSON.stringify(msg.error))
          : String(msg.error);
        // La cuota agotada puede venir solo en `data`.
        if (msg.error?.data !== undefined) detalleErr += `: ${JSON.stringify(msg.error.data)}`;
        pendiente.reject(new Error(detalleErr));
      } else {
        pendiente.resolve(msg.result);
      }
      return;
    }

    // Notificacion del servidor.
    if (msg.method === 'session/update' && (msg.id === undefined || msg.id === null)) {
      const update = esObjetoPlano(msg.params?.update) ? msg.params.update : null;
      if (!update) return;
      if (update.sessionUpdate === 'agent_message_chunk') {
        const chunk = extraerTextoChunk(update);
        if (chunk.length > 0) {
          textoPromptActual += chunk;
          textoTrasUltimaNegacion += chunk;
          salidaAcumulada += chunk;
        }
      } else if (update.sessionUpdate === 'tool_call' || update.sessionUpdate === 'tool_call_update') {
        const nombre = update.name ?? update.kind ?? update.title ?? 'tool';
        const detalle = extraerDetalleToolCall(update);
        const negado = update.status === 'denied' || update.status === 'rejected';
        registrarLlamadaSesion(update.toolCallId, nombre, detalle, negado);
        salidaAcumulada += `[${nombre}] ${detalle}\n`;
      }
      return;
    }

    // Peticion entrante desde agy.
    if (typeof msg.method === 'string' && msg.id !== undefined && msg.id !== null) {
      if (msg.method === 'session/request_permission') {
        const turno = promptAbierto;
        colaPermisos = colaPermisos
          .then(() => manejarPeticionPermiso(msg, turno))
          .catch(() => cancelarPeticion(msg));
      } else {
        escribirRpc({
          jsonrpc: '2.0',
          id: msg.id,
          error: { code: -32601, message: 'Method not found' },
        });
      }
    }
  };

  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    bufferStdout += chunk;
    let corte;
    while ((corte = bufferStdout.indexOf('\n')) !== -1) {
      const linea = bufferStdout.slice(0, corte).replace(/\r$/, '').trim();
      bufferStdout = bufferStdout.slice(corte + 1);
      if (!linea) continue;
      let msg;
      try {
        msg = JSON.parse(linea);
      } catch {
        // Las lineas que no son JSON se ignoran.
        continue;
      }
      procesarMensaje(msg);
    }
  });
  child.stderr.on('data', (chunk) => {
    stderrAcp += chunk;
    if (stderrAcp.length > 32000) stderrAcp = stderrAcp.slice(-32000);
  });
  child.on('error', (err) => {
    procesoTerminado = true;
    rechazarPendientes(`error de agy acp: ${err.message}`);
  });
  // Escribir a un agy que ya murio emite `error` en stdin: cuenta como agy muerto.
  child.stdin.on('error', (err) => {
    procesoTerminado = true;
    rechazarPendientes(`agy acp cerro su stdin: ${err.message}`);
  });
  child.on('close', (code) => {
    procesoTerminado = true;
    if (bufferStdout.trim()) {
      try {
        procesarMensaje(JSON.parse(bufferStdout.trim()));
      } catch {
        // Ignorar resto no JSON
      }
      bufferStdout = '';
    }
    const detalleStderr = stderrAcp.trim();
    const motivo = detalleStderr
      ? `agy acp termino inesperadamente (codigo ${code ?? 1}): ${detalleStderr}`
      : `agy acp termino inesperadamente (codigo ${code ?? 1})`;
    rechazarPendientes(motivo);
  });

  // 1) Pasos previos al prompt: ante cualquier fallo, cerrar agy acp y caer a `argsRespaldo`.
  let sessionId = typeof pedido.conversacion === 'string' && pedido.conversacion.length > 0 ? pedido.conversacion : null;
  let pasoPrevio = 'initialize';
  try {
    await enviarPaso('initialize', { protocolVersion: 1, clientCapabilities: {} });

    if (sessionId) {
      pasoPrevio = 'session/resume';
      const resSesion = await enviarPaso('session/resume', { sessionId, cwd: pedido.repo, mcpServers: [] });
      if (typeof resSesion?.sessionId === 'string' && resSesion.sessionId.length > 0) {
        sessionId = resSesion.sessionId;
      }
    } else {
      pasoPrevio = 'session/new';
      const resSesion = await enviarPaso('session/new', { cwd: pedido.repo, mcpServers: [] });
      if (typeof resSesion?.sessionId !== 'string' || resSesion.sessionId.length === 0) {
        throw new Error('session/new no devolvio sessionId');
      }
      sessionId = resSesion.sessionId;
    }

    pasoPrevio = 'session/set_mode';
    await enviarPaso('session/set_mode', { sessionId, modeId: 'accept-edits' });

    pasoPrevio = 'session/set_model';
    await enviarPaso('session/set_model', { sessionId, modelId: pedido.modelo });
  } catch (err) {
    await cerrarProcesoAcp(child);
    const motivo = err instanceof Error ? err.message : String(err);
    escribirLineaRegistro(registro, {
      hora: new Date().toISOString(),
      accion: 'acp',
      detalle: recortarDetalle(pasoPrevio),
      decision: 'respaldo',
      quien: 'falla',
      causa: `fallo antes del prompt en ${pasoPrevio}: ${motivo}`,
      segundos: 0,
      consumo: null,
    });
    return ejecutarRespaldoAgy(pedido.argsRespaldo, pedido.repo);
  }

  // 2) Turno por `session/prompt`: desde aqui nunca se repite el turno.
  const usoAcumulado = {
    input_tokens: 0,
    output_tokens: 0,
    thinking_tokens: 0,
    cache_read_tokens: 0,
    total_tokens: 0,
  };
  let numTurns = 0;
  let huboUso = false;
  let continuaciones = 0;
  let promptActual = pedido.prompt;
  let ultimaRespuestaTexto = '';
  let estadoSalida = 'SUCCESS';
  let errorSalida = null;
  let agotadasContinuaciones = false;

  try {
    while (true) {
      textoPromptActual = '';
      textoTrasUltimaNegacion = '';
      negacionesEnEstePrompt = [];

      let resPrompt;
      try {
        resPrompt = await enviarRpc('session/prompt', {
          sessionId,
          prompt: [{ type: 'text', text: promptActual }],
        });
        await colaPermisos;
      } catch (err) {
        await colaPermisos;
        estadoSalida = 'ERROR';
        errorSalida = err instanceof Error ? err.message : String(err);
        ultimaRespuestaTexto = textoPromptActual;
        break;
      }

      numTurns += 1;
      if (esObjetoPlano(resPrompt?.usage)) huboUso = true;
      sumarUsoAcp(usoAcumulado, resPrompt?.usage);
      ultimaRespuestaTexto = textoPromptActual;

      const stopReason = resPrompt?.stopReason;
      if (stopReason !== 'end_turn') {
        estadoSalida = 'ERROR';
        errorSalida = `stopReason: ${String(stopReason ?? 'desconocido')}`;
        break;
      }

      if (negacionesEnEstePrompt.length > 0 && textoTrasUltimaNegacion.trim().length === 0) {
        if (continuaciones >= LIMITE_CONTINUACIONES_POR_TURNO) {
          agotadasContinuaciones = true;
          ultimaRespuestaTexto = '';
          break;
        }
        continuaciones += 1;
        const lineasNeg = negacionesEnEstePrompt.map(
          (n) =>
            `[MODO EJECUTOR] El supervisor nego esta accion: ${n.accion} ${n.detalle}. No la intentes de otra forma. Sigue con lo demas y termina la tarea.`,
        );
        promptActual = lineasNeg.join('\n');
        if (pedido.admitePreguntas === true) promptActual = `${promptActual}\n\n${TEXTO_PREGUNTAR}`;
        continue;
      }

      break;
    }
  } finally {
    await colaPermisos;
    await cerrarProcesoAcp(child);
  }

  const salida = {
    conversation_id: sessionId,
    status: estadoSalida,
    response: ultimaRespuestaTexto,
    ...(huboUso ? { usage: usoAcumulado } : {}),
    num_turns: numTurns,
    ...(errorSalida !== null ? { error: errorSalida } : {}),
    ...(agotadasContinuaciones
      ? {
          denied_actions: todasNegaciones.map((n) => ({
            display_name: `${n.accion} ${n.detalle}`.trim(),
            action: n.accion,
          })),
        }
      : {}),
  };
  return { respaldo: false, salida, stderr: stderrAcp };
}
