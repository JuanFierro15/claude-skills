import { execFileSync, spawn } from 'node:child_process';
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
      setTimeout(revisar, 50);
    };
    revisar();
  });
}

// Como esperarArchivo, pero el hecho esperado es que el archivo contenga `texto`.
function esperarTexto(ruta, texto, timeoutMs) {
  const limite = Date.now() + timeoutMs;
  return new Promise((resolve) => {
    const revisar = () => {
      if (fs.existsSync(ruta) && fs.readFileSync(ruta, 'utf8').includes(texto)) {
        resolve(true);
        return;
      }
      if (Date.now() >= limite) {
        resolve(false);
        return;
      }
      setTimeout(revisar, 50);
    };
    revisar();
  });
}

function codigoIntermediario() {
  return [
    "const { spawn } = require('node:child_process');",
    "const fs = require('node:fs');",
    'const cfg = JSON.parse(process.argv[1]);',
    'const hijo = spawn(process.execPath, [cfg.script, ...(cfg.args || [])], {',
    '  detached: true,',
    "  stdio: 'ignore',",
    '  windowsHide: true,',
    '});',
    'hijo.unref();',
    "fs.writeFileSync(cfg.archivoPid, String(hijo.pid), 'utf8');",
  ].join('\n');
}

async function lanzarProcesoDelPaso(paso) {
  const cfg = paso.lanzarProceso;
  if (!cfg || typeof cfg !== 'object') return;
  if (typeof cfg.archivoPid !== 'string' || typeof cfg.script !== 'string') return;
  const args = Array.isArray(cfg.args) ? cfg.args : [];
  if (cfg.intermediario === true) {
    const hijo = spawn(
      process.execPath,
      ['-e', codigoIntermediario(), JSON.stringify({ archivoPid: cfg.archivoPid, script: cfg.script, args })],
      { stdio: 'ignore', windowsHide: true },
    );
    await new Promise((resolve) => {
      hijo.on('close', resolve);
      hijo.on('error', resolve);
    });
    return;
  }
  const hijo = spawn(process.execPath, [cfg.script, ...args], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  hijo.unref();
  fs.writeFileSync(cfg.archivoPid, String(hijo.pid), 'utf8');
}

// `nietoRetieneSalida: { bandera, ms }` deja un nieto con stdout y stderr
// heredados: cuando este proceso sale, escribe `bandera` y retiene la salida
// `ms` mas, asi el `close` del turno llega bastante despues del `exit`.
function lanzarNietoDelPaso(paso) {
  const cfg = paso.nietoRetieneSalida;
  if (!cfg) return;
  const codigo = [
    "const fs = require('node:fs');",
    'const padre = Number(process.argv[1]);',
    'const revisar = setInterval(() => {',
    '  try { process.kill(padre, 0); return; } catch {}',
    '  clearInterval(revisar);',
    "  fs.writeFileSync(process.argv[2], 'listo');",
    '  setTimeout(() => process.exit(0), Number(process.argv[3]));',
    '}, 20);',
    // Tope por si el padre no sale: el nieto no queda suelto.
    'setTimeout(() => process.exit(0), 30000);',
  ].join('\n');
  const nieto = spawn(process.execPath, ['-e', codigo, String(process.pid), cfg.bandera, String(cfg.ms)], {
    detached: true,
    stdio: ['ignore', 'inherit', 'inherit'],
    windowsHide: true,
  });
  nieto.unref();
}

function encontrarCorteMultibyte(buf) {
  for (let i = 0; i < buf.length - 1; i += 1) {
    if (buf[i] >= 0xc0) {
      return i + 1;
    }
  }
  return Math.max(1, Math.floor(buf.length / 2));
}

function escribirChunkStdout(buf) {
  return new Promise((resolve) => {
    process.stdout.write(buf, resolve);
  });
}

async function escribirSalidaPartida(cfg) {
  if (Array.isArray(cfg)) {
    for (let i = 0; i < cfg.length; i += 1) {
      if (i > 0) await esperar(40);
      const item = cfg[i];
      const buf = typeof item === 'object' && item?.base64
        ? Buffer.from(item.base64, 'base64')
        : Buffer.from(String(item), 'utf8');
      await escribirChunkStdout(buf);
    }
    return;
  }

  const texto = cfg.texto !== undefined ? String(cfg.texto) : `${JSON.stringify(cfg.json ?? cfg.salida)}\n`;
  const buf = Buffer.from(texto, 'utf8');
  const corte = Number.isInteger(cfg.corteByte) ? cfg.corteByte : encontrarCorteMultibyte(buf);
  const pausaMs = Number.isInteger(cfg.pausaMs) ? cfg.pausaMs : 40;

  await escribirChunkStdout(buf.subarray(0, corte));
  await esperar(pausaMs);
  await escribirChunkStdout(buf.subarray(corte));
}

const RESET_SEMANAL_DEFECTO = new Date(Date.now() + 7 * 86400000).toISOString();

const USAGE_POR_DEFECTO = {
  status: 'SUCCESS',
  command: {
    name: 'usage',
    data: {
      groups: [
        {
          name: 'Gemini Models',
          buckets: [
            { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 1, reset_time: RESET_SEMANAL_DEFECTO },
            { id: 'gemini-5h', window: '5h', remaining_fraction: 1, reset_time: '2099-01-01T00:00:00Z' },
          ],
        },
        {
          name: 'Claude and GPT models',
          buckets: [
            { id: 'claude-weekly', window: 'weekly', remaining_fraction: 1, reset_time: RESET_SEMANAL_DEFECTO },
            { id: 'claude-5h', window: '5h', remaining_fraction: 1, reset_time: '2099-01-01T00:00:00Z' },
          ],
        },
      ],
    },
  },
};

// `agy usage`: no consume pasos del escenario ni escribe en .llamadas.jsonl.
function responderUsage() {
  const escenarioPath = process.env.AGY_FALSO_ESCENARIO;
  if (escenarioPath) {
    fs.appendFileSync(
      `${escenarioPath}.usage.jsonl`,
      `${JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() })}
`,
      'utf8',
    );
  }

  const usagePath = process.env.AGY_FALSO_USAGE;
  if (!usagePath) {
    process.stdout.write(`${JSON.stringify(USAGE_POR_DEFECTO)}
`);
    return;
  }

  const elementos = JSON.parse(fs.readFileSync(usagePath, 'utf8'));
  const indicePath = `${usagePath}.n`;
  let indice = 0;
  if (fs.existsSync(indicePath)) {
    indice = Number.parseInt(fs.readFileSync(indicePath, 'utf8').trim(), 10);
    if (Number.isNaN(indice) || indice < 0) indice = 0;
  }
  fs.writeFileSync(indicePath, String(indice + 1), 'utf8');
  const elemento = elementos[Math.min(indice, elementos.length - 1)];
  if (elemento && elemento.fallar === true) {
    process.stderr.write('agy-falso: usage fallo a proposito\n');
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`${JSON.stringify(elemento)}
`);
}

async function main() {
  // Imita un PC cargado, donde el agente tarda en arrancar.
  const arranqueMs = Number(process.env.FALSO_ARRANQUE_MS);
  if (Number.isFinite(arranqueMs) && arranqueMs > 0) await esperar(arranqueMs);

  if (process.argv[2] === 'usage') {
    responderUsage();
    return;
  }
  if (process.argv[2] === 'acp') {
    const { mainAcp } = await import('./acp-falso.mjs');
    await mainAcp();
    return;
  }

  const escenarioPath = process.env.AGY_FALSO_ESCENARIO;
  if (!escenarioPath) {
    process.stderr.write('agy-falso: falta la variable de entorno AGY_FALSO_ESCENARIO\n');
    process.exitCode = 3;
    return;
  }

  let pasos;
  try {
    pasos = JSON.parse(fs.readFileSync(escenarioPath, 'utf8'));
  } catch (err) {
    process.stderr.write(`agy-falso: no se pudo leer el escenario: ${err.message}\n`);
    process.exitCode = 3;
    return;
  }

  if (!Array.isArray(pasos)) {
    process.stderr.write('agy-falso: el escenario debe ser un arreglo JSON\n');
    process.exitCode = 3;
    return;
  }

  // Con --settings guarda lo que tenia el archivo en el momento de la llamada.
  const argv = process.argv.slice(2);
  const iAjustes = argv.indexOf('--settings');
  const ajustes = {};
  if (iAjustes !== -1) {
    const rutaAjustes = argv[iAjustes + 1];
    ajustes.ajustes = fs.existsSync(rutaAjustes) ? fs.readFileSync(rutaAjustes, 'utf8') : null;
  }

  const llamadasPath = `${escenarioPath}.llamadas.jsonl`;
  fs.appendFileSync(
    llamadasPath,
    `${JSON.stringify({ argv, cwd: process.cwd(), CICLO_TURNO: process.env.CICLO_TURNO ?? null, ...ajustes })}\n`,
    'utf8',
  );

  const indicePath = `${escenarioPath}.n`;
  let indice = 0;
  if (fs.existsSync(indicePath)) {
    indice = Number.parseInt(fs.readFileSync(indicePath, 'utf8').trim(), 10);
    if (Number.isNaN(indice) || indice < 0) indice = 0;
  }

  if (indice >= pasos.length) {
    process.stderr.write(`agy-falso: no hay mas pasos en el escenario (indice=${indice}, total=${pasos.length})\n`);
    process.exitCode = 3;
    return;
  }

  fs.writeFileSync(indicePath, String(indice + 1), 'utf8');
  const paso = pasos[indice];

  if (paso.escribir && typeof paso.escribir === 'object') {
    for (const [rutaRel, contenido] of Object.entries(paso.escribir)) {
      const dest = path.resolve(process.cwd(), rutaRel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, contenido, 'utf8');
    }
  }

  // La conversacion que agy deja en <CICLO_AGY_CONVERSACIONES>/<id>.db: los pasos
  // se agregan al final, como cuando agy retoma la misma conversacion.
  const conversacion = paso.conversacionAgy;
  if (conversacion && typeof conversacion.id === 'string' && Array.isArray(conversacion.pasos)) {
    const raizConversaciones = process.env.CICLO_AGY_CONVERSACIONES;
    if (!raizConversaciones) {
      process.stderr.write('agy-falso: falta la variable de entorno CICLO_AGY_CONVERSACIONES\n');
      process.exitCode = 3;
      return;
    }
    const { agregarPasosAgy } = await import('./agy-sqlite.mjs');
    agregarPasosAgy(path.join(raizConversaciones, `${conversacion.id}.db`), conversacion.pasos);
  }

  const aBorrar = [
    ...(Array.isArray(paso.borrar) ? paso.borrar : []),
    ...(Array.isArray(paso.borrarRecursivo)
      ? paso.borrarRecursivo
      : typeof paso.borrarRecursivo === 'string'
        ? [paso.borrarRecursivo]
        : []),
  ];
  for (const rutaRel of aBorrar) {
    const objetivo = path.resolve(process.cwd(), rutaRel);
    fs.rmSync(objetivo, { recursive: true, force: true });
  }

  if (paso.commit === true) {
    execFileSync('git', ['add', '-A'], { cwd: process.cwd(), stdio: 'pipe', windowsHide: true });
    execFileSync('git', ['commit', '-m', 'x'], { cwd: process.cwd(), stdio: 'pipe', windowsHide: true });
  }

  await lanzarProcesoDelPaso(paso);
  lanzarNietoDelPaso(paso);

  if (typeof paso.stderrParcial === 'string' && paso.stderrParcial.length > 0) {
    process.stderr.write(paso.stderrParcial);
  }
  if (typeof paso.stdoutParcial === 'string' && paso.stdoutParcial.length > 0) {
    process.stdout.write(paso.stdoutParcial);
  }

  if (typeof paso.avisarArchivo === 'string' && paso.avisarArchivo.length > 0) {
    fs.mkdirSync(path.dirname(paso.avisarArchivo), { recursive: true });
    fs.writeFileSync(paso.avisarArchivo, 'listo', 'utf8');
  }

  if (typeof paso.esperarArchivo === 'string' && paso.esperarArchivo.length > 0) {
    const timeoutMs = Number.isFinite(paso.esperarArchivoTimeoutMs) ? paso.esperarArchivoTimeoutMs : 15000;
    const llego = await esperarArchivo(paso.esperarArchivo, timeoutMs);
    if (!llego) process.stderr.write(`agy-falso: no llego el archivo ${paso.esperarArchivo}\n`);
  }

  if (paso.escribirDespues && typeof paso.escribirDespues === 'object') {
    for (const [rutaRel, contenido] of Object.entries(paso.escribirDespues)) {
      const dest = path.resolve(process.cwd(), rutaRel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, contenido, 'utf8');
    }
  }

  if (typeof paso.esperarArchivo2 === 'string' && paso.esperarArchivo2.length > 0) {
    const timeoutMs = Number.isFinite(paso.esperarArchivoTimeoutMs) ? paso.esperarArchivoTimeoutMs : 15000;
    const llego = await esperarArchivo(paso.esperarArchivo2, timeoutMs);
    if (!llego) process.stderr.write(`agy-falso: no llego el archivo ${paso.esperarArchivo2}\n`);
  }

  // `esperarTexto: { archivo, texto }` retiene el turno hasta que otro proceso
  // escriba `texto` en `archivo`.
  if (paso.esperarTexto) {
    const { archivo, texto } = paso.esperarTexto;
    const timeoutMs = Number.isFinite(paso.esperarArchivoTimeoutMs) ? paso.esperarArchivoTimeoutMs : 15000;
    const llego = await esperarTexto(archivo, texto, timeoutMs);
    if (!llego) process.stderr.write(`agy-falso: no llego el texto ${texto} en ${archivo}\n`);
  }

  if (typeof paso.stderr === 'string' && paso.stderr.length > 0) {
    process.stderr.write(paso.stderr);
  }

  const retrasoEnv = Number(process.env.AGY_FALSO_RETRASO_MS);
  const esperaMs =
    Number.isFinite(paso.esperarMs) && paso.esperarMs > 0
      ? paso.esperarMs
      : Number.isFinite(retrasoEnv) && retrasoEnv > 0
        ? retrasoEnv
        : 0;
  if (esperaMs > 0) {
    await esperar(esperaMs);
  }

  if (paso.salidaPartida !== undefined) {
    await escribirSalidaPartida(paso.salidaPartida);
  } else if (paso.salidaCruda !== undefined) {
    process.stdout.write(String(paso.salidaCruda));
  } else if (paso.salida !== undefined) {
    process.stdout.write(`${JSON.stringify(paso.salida)}\n`);
  }

  process.exitCode = Number.isInteger(paso.codigoSalida) ? paso.codigoSalida : 0;
}

await main();
