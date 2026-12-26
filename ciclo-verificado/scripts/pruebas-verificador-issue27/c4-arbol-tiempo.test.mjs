// Prueba del verificador de la issue 27 (C4): al vencer el limite de
// ejecutarProcesoConLimite se sigue cerrando el arbol (el proceso y su hijo).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import net from 'node:net';
import { ejecutarProcesoConLimite } from '../lib/procesos.mjs';

// Alcanza para que los dos procesos se conecten tambien en un equipo ocupado.
const LIMITE_MS = 6000;

// Los procesos salen solos despues de que vence la prueba: antes, uno que nadie mato
// pasaria por muerto.
const LIMITE_PRUEBA_MS = 40000;
const RESPALDO_MS = LIMITE_PRUEBA_MS + 20000;

// Un PID no dice si el proceso murio: el sistema se lo puede dar enseguida a otro.
// Cada proceso de la prueba abre una conexion y manda su nombre. Si el proceso muere,
// el sistema la cierra. `cierres` guarda la hora, o null si sigue abierta.
const abrirTestigo = async (t) => {
  const cierres = {};
  const conexiones = new Set();
  const servidor = net.createServer((conexion) => {
    let nombre = '';
    conexiones.add(conexion);
    conexion.setEncoding('utf8');
    conexion.on('data', (trozo) => {
      nombre += trozo;
      if (nombre.endsWith('\n')) cierres[nombre.trim()] = null;
    });
    conexion.on('error', () => {
      // Al matar al proceso, Windows corta la conexion en vez de cerrarla.
    });
    conexion.on('close', () => {
      if (nombre.endsWith('\n')) cierres[nombre.trim()] = Date.now();
    });
  });
  servidor.listen(0, '127.0.0.1');
  await once(servidor, 'listening');
  t.after(() => {
    // Los que quedaron vivos salen al perder la conexion.
    for (const conexion of conexiones) conexion.destroy();
    servidor.close();
  });
  return { puerto: servidor.address().port, cierres };
};

// Codigo que conecta un proceso con el testigo. Sin conexion, o al vencer el respaldo,
// sale solo.
const conectar = (puerto, nombre) =>
  `setTimeout(() => process.exit(0), ${RESPALDO_MS});
  require('node:net').connect(${puerto}, '127.0.0.1').on('error', () => {}).on('close', () => process.exit()).write('${nombre}\\n');`;

test('C4: al vencer el limite se cierra el arbol: timedOut true y proceso e hijo muertos', { timeout: LIMITE_PRUEBA_MS }, async (t) => {
  const { puerto, cierres } = await abrirTestigo(t);
  const marca = randomUUID();
  const raiz = `raiz-${marca}`;
  const hijo = `hijo-${marca}`;
  const inicio = Date.now();
  const res = await ejecutarProcesoConLimite({
    cmd: process.execPath,
    args: [
      '-e',
      [
        "const { spawn } = require('node:child_process');",
        `const hijo = spawn(process.execPath, ['-e', ${JSON.stringify(conectar(puerto, hijo))}], {`,
        '  detached: true,',
        "  stdio: ['ignore', 'inherit', 'inherit'],",
        '  windowsHide: true,',
        '});',
        'hijo.unref();',
        "console.log('PID_HIJO ' + hijo.pid);",
        // Despues de lanzar al hijo, para que no pueda heredar la conexion.
        conectar(puerto, raiz),
      ].join('\n'),
    ],
    limiteMs: LIMITE_MS,
  });
  const resuelta = Date.now();
  assert.equal(res.timedOut, true);
  assert.equal(res.exitCode, null);
  assert.ok(res.finMs >= inicio, `finMs=${res.finMs}`);
  assert.match(res.stdout, /PID_HIJO \d+/);
  assert.ok(Number.isInteger(res.pid), 'sin pid del proceso: ' + JSON.stringify(res));
  while (Date.now() < resuelta + 1500 && !(cierres[raiz] && cierres[hijo])) {
    await new Promise((r) => setTimeout(r, 25));
  }
  for (const [quien, nombre] of [['proceso del limite', raiz], ['hijo', hijo]]) {
    assert.notEqual(cierres[nombre], undefined, `el ${quien} no alcanzo a conectarse: no se sabe si murio`);
    assert.notEqual(cierres[nombre], null, `el ${quien} sigue vivo`);
    // Los relojes del temporizador y de Date.now() pueden diferir un poco.
    const ms = cierres[nombre] - inicio;
    assert.ok(ms >= LIMITE_MS - 100, `el ${quien} murio a los ${ms} ms, antes del limite`);
  }
});
