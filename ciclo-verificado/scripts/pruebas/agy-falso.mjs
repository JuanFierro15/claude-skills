import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function esperar(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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
  if (process.argv[2] === 'usage') {
    responderUsage();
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
    `${JSON.stringify({ argv, cwd: process.cwd(), ...ajustes })}\n`,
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
