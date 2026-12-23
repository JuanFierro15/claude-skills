// Servidor ACP falso para pruebas: habla JSON-RPC 2.0 por stdin y stdout
// siguiendo los pasos de `ACP_FALSO_ESCENARIO` o `AGY_FALSO_ESCENARIO`.

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function esperar(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function esperarArchivo(ruta, timeoutMs) {
  const limite = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const revisar = () => {
      if (fs.existsSync(ruta)) {
        resolve(true);
        return;
      }
      if (Date.now() >= limite) {
        resolve(false);
        return;
      }
      setTimeout(revisar, 30);
    };
    revisar();
  });
}

function registrarEvento(escenarioPath, evento) {
  if (!escenarioPath) return;
  fs.appendFileSync(`${escenarioPath}.acp.jsonl`, `${JSON.stringify(evento)}\n`, 'utf8');
}

function escribirLinea(obj) {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

// Todas en una sola escritura: el cliente las recibe en el mismo volcado.
function escribirJuntas(mensajes) {
  if (mensajes.length > 0) process.stdout.write(mensajes.map((m) => `${JSON.stringify(m)}\n`).join(''));
}

function leerSiguientePaso(escenarioPath) {
  const pasos = JSON.parse(fs.readFileSync(escenarioPath, 'utf8'));
  const indicePath = `${escenarioPath}.n`;
  let indice = 0;
  if (fs.existsSync(indicePath)) {
    indice = Number.parseInt(fs.readFileSync(indicePath, 'utf8').trim(), 10);
    if (Number.isNaN(indice) || indice < 0) indice = 0;
  }
  if (indice >= pasos.length) {
    throw new Error(`acp-falso: no hay mas pasos en el escenario (indice=${indice}, total=${pasos.length})`);
  }
  fs.writeFileSync(indicePath, String(indice + 1), 'utf8');
  return pasos[indice];
}

export async function mainAcp() {
  const escenarioPath = process.env.ACP_FALSO_ESCENARIO || process.env.AGY_FALSO_ESCENARIO;
  if (!escenarioPath) {
    process.stderr.write('acp-falso: falta ACP_FALSO_ESCENARIO o AGY_FALSO_ESCENARIO\n');
    process.exitCode = 3;
    return;
  }

  let paso;
  try {
    paso = leerSiguientePaso(escenarioPath);
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    process.exitCode = 3;
    return;
  }

  if (paso.fallarAlArrancar) {
    if (paso.stderr) process.stderr.write(paso.stderr);
    process.exitCode = Number.isInteger(paso.codigoSalida) ? paso.codigoSalida : 1;
    return;
  }

  if (paso.lanzarHijoVivo) {
    const cfg = paso.lanzarHijoVivo;
    const hijo = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    if (typeof cfg.archivoPid === 'string') {
      fs.writeFileSync(cfg.archivoPid, String(hijo.pid), 'utf8');
    }
  }

  let nextReqId = 1000;
  const pendientesCliente = new Map();
  let sessionId = paso.sessionId ?? 'conv-acp-1';
  let turnoIdx = 0;
  let cerrado = false;

  const enviarPeticionAlCliente = (method, params) => {
    const id = `srv-${nextReqId++}`;
    return new Promise((resolve, reject) => {
      pendientesCliente.set(id, { resolve, reject });
      escribirLinea({ jsonrpc: '2.0', id, method, params });
    });
  };

  const verificarFalloPaso = (metodo, id) => {
    if (paso.colgarEn === metodo) return true;
    if (paso.morirEn === metodo) {
      if (paso.stderr) process.stderr.write(paso.stderr);
      process.exit(Number.isInteger(paso.codigoSalida) ? paso.codigoSalida : 1);
    }
    if (paso.basuraEn === metodo) {
      process.stdout.write('no es json\n');
      process.exit(1);
    }
    if (paso.fallarEn === metodo) {
      escribirLinea({ jsonrpc: '2.0', id, error: { code: -32000, message: `fallo simulado en ${metodo}` } });
      return true;
    }
    return false;
  };

  const manejarTurno = async (msg) => {
    const turnos = Array.isArray(paso.turnos) ? paso.turnos : [paso];
    const turno = turnos[Math.min(turnoIdx, turnos.length - 1)];
    turnoIdx += 1;

    registrarEvento(escenarioPath, {
      tipo: 'session/prompt',
      turno: turnoIdx,
      sessionId: msg.params?.sessionId,
      prompt: msg.params?.prompt?.[0]?.text ?? '',
    });

    // Pide un permiso y muere sin esperar la respuesta.
    if (typeof turno.morirTrasPedir === 'string') {
      fs.writeFileSync(turno.morirTrasPedir, String(process.pid), 'utf8');
      const peticion = {
        jsonrpc: '2.0',
        id: 'srv-muerto',
        method: 'session/request_permission',
        params: {
          sessionId,
          toolCall: { toolCallId: 'x1', name: 'run_command', args: { CommandLine: 'git status' } },
          options: [{ optionId: 'deny', kind: 'reject_once' }],
        },
      };
      process.stdout.write(`${JSON.stringify(peticion)}\n`, () => process.exit(1));
      return;
    }

    if (turno.noJsonAntes) {
      process.stdout.write('INFO: linea suelta de log no JSON\n');
    }

    // Lineas tal cual, para mensajes que un agy real no deberia mandar.
    for (const linea of turno.lineasSueltas ?? []) {
      process.stdout.write(`${typeof linea === 'string' ? linea : JSON.stringify(linea)}\n`);
    }

    if (typeof turno.escribirPid === 'string') fs.writeFileSync(turno.escribirPid, String(process.pid), 'utf8');

    if (turno.peticionDesconocida) {
      const resp = await enviarPeticionAlCliente(
        turno.peticionDesconocida.method ?? 'unknown/method',
        turno.peticionDesconocida.params ?? {},
      );
      registrarEvento(escenarioPath, { tipo: 'respuesta_desconocida', resp });
    }

    if (turno.escribir && typeof turno.escribir === 'object') {
      for (const [rutaRel, contenido] of Object.entries(turno.escribir)) {
        const dest = path.resolve(process.cwd(), rutaRel);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, contenido, 'utf8');
      }
    }

    if (turno.conversacionAgy && typeof turno.conversacionAgy.id === 'string' && Array.isArray(turno.conversacionAgy.pasos)) {
      const raizConversaciones = process.env.CICLO_AGY_CONVERSACIONES;
      if (raizConversaciones) {
        const { agregarPasosAgy } = await import('./agy-sqlite.mjs');
        agregarPasosAgy(path.join(raizConversaciones, `${turno.conversacionAgy.id}.db`), turno.conversacionAgy.pasos);
      }
    }

    let cortadoPorNegacion = false;
    if (Array.isArray(turno.permisos)) {
      for (const perm of turno.permisos) {
        if (perm.emitirToolCall !== false) {
          escribirLinea({
            jsonrpc: '2.0',
            method: 'session/update',
            params: {
              sessionId,
              update: {
                sessionUpdate: 'tool_call',
                toolCallId: perm.toolCall?.toolCallId ?? 'tc-1',
                name: perm.toolCall?.name,
                args: perm.toolCall?.args,
                kind: perm.toolCall?.kind ?? 'execute',
                title: perm.toolCall?.title ?? perm.toolCall?.name,
              },
            },
          });
        }
        if (perm.actualizacion) {
          escribirLinea({
            jsonrpc: '2.0',
            method: 'session/update',
            params: {
              sessionId,
              update: { sessionUpdate: 'tool_call_update', toolCallId: perm.toolCall?.toolCallId, ...perm.actualizacion },
            },
          });
        }
        const resp = await enviarPeticionAlCliente(
          'session/request_permission',
          perm.sinParams
            ? null
            : {
                sessionId,
                toolCall: perm.toolCall,
                options: perm.options ?? [
                  { optionId: 'allow', kind: 'allow_once' },
                  { optionId: 'deny', kind: 'reject_once' },
                ],
              },
        );
        registrarEvento(escenarioPath, {
          tipo: 'permiso',
          toolCall: perm.toolCall,
          respuesta: resp,
        });
        const permitida =
          resp?.result?.outcome?.outcome === 'selected' &&
          (perm.options ?? [{ optionId: 'allow', kind: 'allow_once' }]).some(
            (o) => o?.optionId === resp.result.outcome.optionId && o.kind === 'allow_once',
          );
        if (perm.textoDespues) {
          escribirLinea({
            jsonrpc: '2.0',
            method: 'session/update',
            params: {
              sessionId,
              update: {
                sessionUpdate: 'agent_message_chunk',
                content: { type: 'text', text: perm.textoDespues },
              },
            },
          });
        }
        if (!permitida && perm.cortarAlNegar !== false) {
          cortadoPorNegacion = true;
          break;
        }
      }
    }

    if (typeof turno.avisarArchivo === 'string') {
      fs.mkdirSync(path.dirname(turno.avisarArchivo), { recursive: true });
      fs.writeFileSync(turno.avisarArchivo, 'listo', 'utf8');
    }

    if (typeof turno.esperarArchivo === 'string') {
      await esperarArchivo(turno.esperarArchivo, turno.esperarArchivoTimeoutMs ?? 15000);
    }

    if (Number.isFinite(turno.esperarMs) && turno.esperarMs > 0) {
      await esperar(turno.esperarMs);
    }

    if (!cortadoPorNegacion && turno.texto !== undefined) {
      const partes = Array.isArray(turno.texto) ? turno.texto : [String(turno.texto)];
      for (const parte of partes) {
        escribirLinea({
          jsonrpc: '2.0',
          method: 'session/update',
          params: {
            sessionId,
            update: {
              sessionUpdate: 'agent_message_chunk',
              content: { type: 'text', text: parte },
            },
          },
        });
      }
    }

    if (turno.morir) {
      if (turno.stderr) process.stderr.write(turno.stderr);
      process.exit(Number.isInteger(turno.codigoSalida) ? turno.codigoSalida : 1);
    }

    // `null` tambien se manda: un agy puede contestar `error: null`.
    if (turno.errorRpc !== undefined) {
      escribirLinea({ jsonrpc: '2.0', id: msg.id, error: turno.errorRpc });
      return;
    }

    const respuesta = {
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        stopReason: turno.stopReason ?? 'end_turn',
        usage: turno.sinUsage
          ? undefined
          : (turno.usage ?? {
              inputTokens: 10,
              outputTokens: 5,
              cachedReadTokens: 2,
              cachedWriteTokens: 0,
              thoughtTokens: 1,
              totalTokens: 18,
            }),
      },
    };
    // La ultima linea sale sin salto y el proceso muere.
    if (turno.respuestaSinSalto) {
      process.stdout.write(JSON.stringify(respuesta), () => process.exit(0));
      return;
    }
    // Peticiones pegadas a la respuesta, justo antes y justo despues.
    escribirJuntas([...(turno.antesDeRespuesta ?? []), respuesta, ...(turno.trasRespuesta ?? [])]);
  };

  let cola = Promise.resolve();
  let buffer = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    let corte;
    while ((corte = buffer.indexOf('\n')) !== -1) {
      const linea = buffer.slice(0, corte).replace(/\r$/, '').trim();
      buffer = buffer.slice(corte + 1);
      if (!linea) continue;
      const msg = JSON.parse(linea);
      if (msg.method === undefined && msg.id !== undefined) {
        const pendiente = pendientesCliente.get(msg.id);
        if (pendiente) {
          pendientesCliente.delete(msg.id);
          pendiente.resolve(msg);
        } else {
          // Respuesta a una peticion mandada como linea suelta.
          registrarEvento(escenarioPath, { tipo: 'respuesta_suelta', resp: msg });
        }
        continue;
      }

      cola = cola.then(async () => {
        registrarEvento(escenarioPath, { tipo: 'rpc', method: msg.method, params: msg.params });
        // `alPedir: { <metodo>: [mensajes] }` se mandan antes de atender ese metodo.
        escribirJuntas(paso.alPedir?.[msg.method] ?? []);
        if (verificarFalloPaso(msg.method, msg.id)) return;

        if (msg.method === 'initialize') {
          escribirLinea({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } });
        } else if (msg.method === 'session/new') {
          escribirLinea({ jsonrpc: '2.0', id: msg.id, result: paso.sinSessionId ? {} : { sessionId } });
        } else if (msg.method === 'session/resume') {
          sessionId = paso.sessionIdAlReanudar ?? msg.params?.sessionId ?? sessionId;
          escribirLinea({ jsonrpc: '2.0', id: msg.id, result: { sessionId } });
        } else if (msg.method === 'session/set_mode' || msg.method === 'session/set_model') {
          escribirLinea({ jsonrpc: '2.0', id: msg.id, result: {} });
        } else if (msg.method === 'session/prompt') {
          await manejarTurno(msg);
        } else {
          escribirLinea({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } });
        }
      });
    }
  });

  await new Promise((resolve) => {
    process.stdin.on('end', () => {
      cerrado = true;
      registrarEvento(escenarioPath, { tipo: 'fin' });
      escribirJuntas(paso.alCerrar ?? []);
      cola.finally(() => {
        if (paso.colgarAlCerrar === true) return;
        resolve();
      });
    });
    if (paso.colgarAlCerrar === true) {
      // Mantiene el proceso abierto hasta que el puente lo cierre tras 5 s.
      setInterval(() => {
        if (cerrado) {
          // sigue colgado intencionalmente
        }
      }, 1000);
    }
  });
}
