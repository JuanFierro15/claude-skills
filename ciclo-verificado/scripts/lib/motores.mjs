// Comandos de agy/claude/opencode, sus salidas y el consumo.

import fs from 'node:fs';
import path from 'node:path';

import { REGEX_CUOTA_OPENCODE, esObjetoPlano, normalizarRuta, numeroOnull } from './comun.mjs';
import { ejecutarProcesoConLimite, resolverLimiteMs } from './procesos.mjs';
import { ultimoObjetoJsonConSpan } from './veredicto.mjs';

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
    if (fs.statSync(ruta).isDirectory()) {
      return { ok: false, motivo: `${nombreEnv} apunta a una carpeta, no a un archivo: ${ruta}` };
    }
    if (esScript) return { ok: true, cmd: process.execPath, args: [ruta, ...args] };
    return { ok: true, cmd: ruta, args };
  }
  return { ok: true, cmd: valor, args };
}

export function resolverComandoAgy(argsAgy) {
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

export function resolverComandoOpencode(argsOpencode) {
  if (process.env.CICLO_OPENCODE) return resolverComando('CICLO_OPENCODE', 'opencode', argsOpencode);
  return { ok: true, cmd: rutaOpencodePorDefecto(), args: argsOpencode };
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

// Resuelve el comando de un motor como lo hace al lanzar el turno, sin lanzar nada.
export function resolverComandoMotor(motor, args) {
  return motor === 'claude'
    ? resolverComandoClaude(args)
    : motor === 'opencode'
      ? resolverComandoOpencode(args)
      : resolverComandoAgy(args);
}

export function ejecutarMotor({ motor, args, cwd, timeoutMinutos, env, vigia }) {
  const resuelto = resolverComandoMotor(motor, args);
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
    vigia,
  });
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
export function parsearEventosOpencode(stdout) {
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

export function resumirEventosOpencode(eventos) {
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

export function normalizarSalidaOpencode(resumen, proc) {
  return {
    status: proc.exitCode === 0 && resumen.errores.length === 0 ? 'SUCCESS' : 'ERROR',
    conversation_id: resumen.sessionID ?? undefined,
    response: resumen.texto ?? undefined,
  };
}

export function extraerConsumo({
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

export function resumenAccionesNegadas(negadas) {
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
