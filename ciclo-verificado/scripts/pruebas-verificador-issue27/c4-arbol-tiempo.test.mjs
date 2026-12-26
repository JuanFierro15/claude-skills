// Prueba del verificador de la issue 27 (C4): al vencer el limite de
// ejecutarProcesoConLimite se sigue cerrando el arbol (el proceso y su hijo).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { ejecutarProcesoConLimite } from '../lib/procesos.mjs';

// En Unix, EPERM dice que el proceso es de otro usuario: no es de la prueba.
const vivo = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return process.platform === 'win32' && error.code === 'EPERM';
  }
};

// `nombre|linea de comando` del proceso (en Unix, sin el nombre: `|linea`), o '' si
// ya no existe. `args` va sola y con -ww: si no, `ps` la recorta.
const describir = (pid) => {
  if (process.platform === 'win32') {
    const consulta = `Get-CimInstance Win32_Process -Filter "ProcessId=${pid}" -ErrorAction Stop | ForEach-Object { $_.Name + '|' + $_.CommandLine }`;
    return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', consulta], {
      encoding: 'utf8',
      windowsHide: true,
    }).trim();
  }
  try {
    const args = execFileSync('ps', ['-ww', '-o', 'args=', '-p', String(pid)], { encoding: 'utf8' }).trim();
    return args && `|${args}`;
  } catch (error) {
    if (error.status === 1) return '';
    throw error;
  }
};

// Si es un node del que no se pudo leer la linea de comando: puede ser el de la
// prueba, naciendo o muriendo. Windows la deja vacia; `ps` pone el nombre entre
// corchetes (Linux, donde puede ser el del hilo principal) o parentesis (macOS). Uno
// `<defunct>` ya murio, y con otro nombre es ajeno.
const sinComando = (proceso) =>
  ['', 'node.exe|', '|[node]', '|[MainThread]', '|(node)'].includes(proceso);

// Que el PID responda no basta: Windows lo puede dar a otro proceso en menos de
// 600 ms. Devuelve el comando si es el de la prueba (lleva la marca), o null si
// murio o el PID ya es de otro. Si no se puede saber, falla.
const sigueVivo = async (pid, marca, leer = describir) => {
  for (let intento = 0; intento < 20; intento += 1) {
    if (!vivo(pid)) return null;
    const proceso = leer(pid);
    if (proceso.includes(marca)) return proceso;
    if (!sinComando(proceso)) return null;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`el PID ${pid} responde y no se pudo saber de quien es`);
};

test('C4: al vencer el limite se cierra el arbol: timedOut true y proceso e hijo muertos', async () => {
  const marca = `arbol-${randomUUID()}`;
  const inicio = Date.now();
  const res = await ejecutarProcesoConLimite({
    cmd: process.execPath,
    args: [
      '-e',
      [
        "const { spawn } = require('node:child_process');",
        // Si el cierre del arbol fallara, el hijo se cierra solo a los 30 s.
        "const hijo = spawn(process.execPath, ['-e', 'setTimeout(() => process.exit(0), 30000); setInterval(() => {}, 1000)', '" + marca + "'], {",
        '  detached: true,',
        "  stdio: ['ignore', 'inherit', 'inherit'],",
        '  windowsHide: true,',
        '});',
        'hijo.unref();',
        "console.log('PID_HIJO ' + hijo.pid);",
        'setInterval(() => {}, 1000);',
      ].join('\n'),
    ],
    limiteMs: 3000,
  });
  assert.equal(res.timedOut, true);
  assert.equal(res.exitCode, null);
  assert.ok(res.finMs >= inicio, `finMs=${res.finMs}`);
  const m = /PID_HIJO (\d+)/.exec(res.stdout);
  assert.ok(m, 'sin pid del hijo en la salida: ' + JSON.stringify(res.stdout));
  const pidHijo = Number(m[1]);
  assert.ok(Number.isInteger(res.pid), 'sin pid del proceso: ' + JSON.stringify(res));
  await new Promise((r) => setTimeout(r, 600));
  const raiz = await sigueVivo(res.pid, marca);
  assert.equal(raiz, null, `el proceso del limite sigue vivo: ${res.pid} ${raiz}`);
  const hijo = await sigueVivo(pidHijo, marca);
  assert.equal(hijo, null, `el hijo sigue vivo: ${pidHijo} ${hijo}`);
});

// Lee de a una las respuestas dadas, en vez de preguntarle al sistema.
const lector = (...respuestas) => () => respuestas.shift();

for (const [caso, sinLinea] of [
  ['nada', ''],
  ['Windows', 'node.exe|'],
  ['Linux', '|[node]'],
  ['Linux, con el nombre del hilo', '|[MainThread]'],
  ['macOS', '|(node)'],
]) {
  test(`sigueVivo vuelve a leer si no hay linea de comando (${caso})`, async () => {
    const suyo = '|node -e x marca-1';
    assert.equal(await sigueVivo(process.pid, 'marca-1', lector(sinLinea, suyo)), suyo);
  });
}

for (const ajeno of [
  'otro.exe|',
  'node.exe|node otro.js',
  '|node otro.js',
  '|[kworker/0:1-events]',
  '|(xpcproxy)',
  '|[node] <defunct>',
  '|[node] otro',
  '|(node) otro',
  '|sh -c [node]',
  '|sh -c (node)',
]) {
  test(`sigueVivo da por ajeno o muerto a "${ajeno}"`, async () => {
    assert.equal(await sigueVivo(process.pid, 'marca-1', lector(ajeno)), null);
  });
}

test('sigueVivo falla si nunca puede leer la linea de comando', async () => {
  await assert.rejects(sigueVivo(process.pid, 'marca-1', () => '|[node]'), {
    name: 'Error',
    message: `el PID ${process.pid} responde y no se pudo saber de quien es`,
  });
});

test(
  'en Unix, un proceso de otro usuario no es el de la prueba',
  { skip: (process.platform === 'win32' || process.getuid() === 0) && 'hace falta Unix sin root' },
  async () => {
    assert.equal(await sigueVivo(1, 'marca-1', () => '|[node]'), null);
  },
);
