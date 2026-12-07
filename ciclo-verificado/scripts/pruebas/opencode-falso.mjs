import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function esperar(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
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
