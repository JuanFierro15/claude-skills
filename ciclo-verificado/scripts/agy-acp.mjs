// Ejecutable puente de permisos en vivo: `node agy-acp.mjs <pedido.json>`.
// Habla ACP con `agy acp`, consulta al supervisor en vivo e imprime por stdout
// el mismo JSON que `agy -p --output-format json` (o pasa el respaldo tal cual).

import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

import { correrPuenteAcp } from './lib/acp.mjs';
import { quitarBom } from './lib/comun.mjs';
import { armarFotoPermiso, ejecutarSupervisor } from './lib/supervisor.mjs';

export async function main() {
  const rutaPedido = process.argv[2];
  if (!rutaPedido) {
    process.stderr.write('uso: node agy-acp.mjs <pedido.json>\n');
    process.exitCode = 2;
    return;
  }

  let pedido;
  try {
    pedido = JSON.parse(quitarBom(fs.readFileSync(rutaPedido, 'utf8')));
  } catch (err) {
    process.stderr.write(`agy-acp: no se pudo leer el pedido: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 2;
    return;
  }

  const res = await correrPuenteAcp(pedido, { armarFotoPermiso, ejecutarSupervisor });
  // El ciclo tambien mira stderr (por ejemplo, para la cuota agotada).
  if (res.stderr) process.stderr.write(res.stderr);
  if (res.respaldo) {
    if (res.stdout) process.stdout.write(res.stdout);
    process.exitCode = res.exitCode;
    return;
  }
  process.stdout.write(`${JSON.stringify(res.salida)}\n`);
  process.exitCode = 0;
}

const esPrincipal =
  typeof process.argv[1] === 'string' &&
  (import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href ||
    (process.platform === 'win32' &&
      import.meta.url.toLowerCase() === pathToFileURL(path.resolve(process.argv[1])).href.toLowerCase()));

if (esPrincipal) {
  await main();
}
