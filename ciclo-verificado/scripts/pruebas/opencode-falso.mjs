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

async function main() {
  // Imita un PC cargado, donde el agente tarda en arrancar.
  const arranqueMs = Number(process.env.FALSO_ARRANQUE_MS);
  if (Number.isFinite(arranqueMs) && arranqueMs > 0) await esperar(arranqueMs);

  const escenarioPath = process.env.OPENCODE_FALSO_ESCENARIO;
  if (!escenarioPath) {
    process.stderr.write('opencode-falso: falta la variable de entorno OPENCODE_FALSO_ESCENARIO\n');
    process.exitCode = 3;
    return;
  }

  // `auth export --standalone` no consume pasos del escenario: solo informa la key.
  const argv = process.argv.slice(2);
  if (argv[0] === 'auth' && argv[1] === 'export' && argv[2] === '--standalone') {
    fs.appendFileSync(
      `${escenarioPath}.auth.jsonl`,
      `${JSON.stringify({ argv, cwd: process.cwd() })}\n`,
      'utf8',
    );
    const contenido = process.env.OPENCODE_FALSO_AUTH;
    if (contenido === undefined) {
      process.exitCode = 1;
      return;
    }
    process.stdout.write(contenido);
    process.exitCode = 0;
    return;
  }

  let pasos;
  try {
    pasos = JSON.parse(fs.readFileSync(escenarioPath, 'utf8'));
  } catch (err) {
    process.stderr.write(`opencode-falso: no se pudo leer el escenario: ${err.message}\n`);
    process.exitCode = 3;
    return;
  }

  if (!Array.isArray(pasos)) {
    process.stderr.write('opencode-falso: el escenario debe ser un arreglo JSON\n');
    process.exitCode = 3;
    return;
  }

  const llamadasPath = `${escenarioPath}.llamadas.jsonl`;
  fs.appendFileSync(
    llamadasPath,
    `${JSON.stringify({
      argv: process.argv.slice(2),
      cwd: process.cwd(),
      CICLO_TURNO: process.env.CICLO_TURNO ?? null,
      OPENCODE_DISABLE_CLAUDE_CODE: process.env.OPENCODE_DISABLE_CLAUDE_CODE ?? null,
      OPENCODE_CONFIG_CONTENT: process.env.OPENCODE_CONFIG_CONTENT ?? null,
    })}\n`,
    'utf8',
  );

  const indicePath = `${escenarioPath}.n`;
  let indice = 0;
  if (fs.existsSync(indicePath)) {
    indice = Number.parseInt(fs.readFileSync(indicePath, 'utf8').trim(), 10);
    if (Number.isNaN(indice) || indice < 0) indice = 0;
  }

  if (indice >= pasos.length) {
    process.stderr.write(`opencode-falso: no hay mas pasos en el escenario (indice=${indice}, total=${pasos.length})\n`);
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

  await lanzarProcesoDelPaso(paso);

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
    if (!llego) process.stderr.write(`opencode-falso: no llego el archivo ${paso.esperarArchivo}\n`);
  }

  if (typeof paso.stderr === 'string' && paso.stderr.length > 0) {
    process.stderr.write(paso.stderr);
  }

  if (Number.isFinite(paso.esperarMs) && paso.esperarMs > 0) {
    await esperar(paso.esperarMs);
  }

  if (paso.salida !== undefined) {
    const eventos = Array.isArray(paso.salida) ? paso.salida : [paso.salida];
    for (const evento of eventos) {
      process.stdout.write(`${JSON.stringify(evento)}\n`);
    }
  } else if (paso.salidaCruda !== undefined) {
    process.stdout.write(String(paso.salidaCruda));
  }

  process.exitCode = Number.isInteger(paso.codigoSalida) ? paso.codigoSalida : 0;
}

await main();
