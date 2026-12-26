// Pruebas del verificador para B5.1: la hora de arranque sale de /proc/uptime.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  bootMsDesdeUptime,
  starttimeDeStat,
  tickMsDeClkTck,
  elegirProcesosACerrar,
  scriptObservadorUnix,
} from '../lib/procesos.mjs';
import { fijarPidPropio } from '../pruebas/pid-fijo.mjs';

fijarPidPropio();

const PS_FALSO = fileURLToPath(new URL('../pruebas/ps-falso.mjs', import.meta.url));
const CAMPOS = 'S 1 1 1 0 -1 4194560 0 0 0 0 1 2 0 0 20 0 1 0';
const stat = (pid, comm, st) => `${pid} (${comm}) ${CAMPOS} ${st} 1000 200\n`;

describe('uptime: bootMsDesdeUptime', () => {
  test('numeros a mano', () => {
    assert.equal(bootMsDesdeUptime(2_000_000_000_000, '12345.67 999.00\n'), 1_999_987_654_330);
    assert.equal(bootMsDesdeUptime(1_000, '0.01 0'), 990);
    assert.equal(bootMsDesdeUptime(5_000, '3 1'), 2_000);
    assert.equal(bootMsDesdeUptime(1_000, '0.00 0'), 1_000);
    assert.equal(bootMsDesdeUptime(1_000, '0.29 0'), 710);
    assert.equal(bootMsDesdeUptime(1_000, '0.07 0'), 930);
    assert.equal(bootMsDesdeUptime(2_000_000_000_000, '1234567.89 1'), 1_998_765_432_110);
    assert.equal(bootMsDesdeUptime(10_000, '2.5'), 7_500);
    assert.equal(bootMsDesdeUptime(10_000, '002.50 4'), 7_500);
  });
  test('textos malos', () => {
    for (const malo of ['', ' ', '\n', 'abc', '-1.00 2', '1.234 5', '1e3 5', '1. 5', '.5 1', '1,5 2', '+1 2', 'Infinity 1', 'NaN', '0x10 1', '1.2.3 4', '１２ 3', null, undefined, 5, {}, []]) {
      assert.equal(bootMsDesdeUptime(5_000, malo), null, JSON.stringify(malo));
    }
  });
});

describe('uptime: limites de Number.isSafeInteger', () => {
  test('starttimeDeStat y tickMsDeClkTck', () => {
    assert.equal(starttimeDeStat(stat(1, 'x', '9007199254740991')), 9007199254740991);
    assert.equal(starttimeDeStat(stat(1, 'x', '9007199254740992')), null);
    assert.notEqual(tickMsDeClkTck('9007199254740991'), null);
    assert.equal(tickMsDeClkTck('9007199254740992'), null);
  });
});

function entorno({ clkTck = '100', uptime = '1000.00 0\n', ahoraMs = 1_800_000_000_000, self = null, recolector } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-uptime-'));
  const proc = path.join(dir, 'proc');
  fs.mkdirSync(path.join(proc, 'self'), { recursive: true });
  if (self !== null) fs.writeFileSync(path.join(proc, 'self', 'stat'), self);
  if (uptime === 'dir') fs.mkdirSync(path.join(proc, 'uptime'));
  else if (uptime !== null) fs.writeFileSync(path.join(proc, 'uptime'), uptime);
  const cfg = { procRaiz: proc, ps: PS_FALSO, clkTck, recolector };
  if (ahoraMs !== 'omitir') cfg.ahoraMs = ahoraMs;
  const config = path.join(dir, 'config.json');
  fs.writeFileSync(config, JSON.stringify(cfg));
  return {
    dir,
    proc,
    config,
    trigger: path.join(dir, 'disparo'),
    stat(pid, texto) {
      fs.mkdirSync(path.join(proc, String(pid)), { recursive: true });
      fs.writeFileSync(path.join(proc, String(pid), 'stat'), texto);
    },
    marcar(pid) {
      fs.writeFileSync(path.join(proc, String(pid), 'environ'), 'MARCA_DE_PRUEBA=1\0');
    },
    ps(n, filas) {
      fs.writeFileSync(path.join(dir, `ps-salida-${n}.txt`), filas.join('\n') + '\n');
    },
    borrar() {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    },
  };
}

async function observar(e, { pasadas = 2, pollMs = 200 } = {}) {
  const hijo = spawn(process.execPath, ['-e', scriptObservadorUnix(), e.trigger, String(pollMs), 'MARCA_DE_PRUEBA'], {
    env: { ...process.env, CICLO_OBSERVADOR_UNIX_PRUEBA: e.config },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const lineas = [];
  let resto = '';
  let err = '';
  hijo.stdout.on('data', (c) => {
    resto += c;
    const partes = resto.split('\n');
    resto = partes.pop();
    lineas.push(...partes.filter((l) => l.trim()));
  });
  hijo.stderr.on('data', (c) => (err += c));
  const cerrado = new Promise((r) => hijo.on('close', (codigo) => r(codigo)));
  try {
    const limite = Date.now() + 20000;
    while (lineas.length < pasadas) {
      if (Date.now() > limite) throw new Error('sin pasadas: ' + err);
      await new Promise((r) => setTimeout(r, 20));
    }
    fs.writeFileSync(e.trigger, 'fin');
    await cerrado;
    const final = lineas.find((l) => l.startsWith('FINAL '));
    return {
      err,
      pasadas: lineas.filter((l) => !l.startsWith('FINAL ')).map((l) => JSON.parse(l)),
      final: final ? JSON.parse(final.slice(6)) : null,
    };
  } finally {
    if (hijo.exitCode === null) hijo.kill('SIGKILL');
  }
}

async function con(opciones, cuerpo) {
  const e = entorno(opciones);
  try {
    await cuerpo(e);
  } finally {
    e.borrar();
  }
}

describe('uptime: observador', () => {
  test('el reloj sale de uptime, no de self/stat (un self/stat que daria otro bootMs)', async () => {
    // uptime 1000.00 -> boot = 1.8e12 - 1_000_000; pid con starttime 100000 -> inicio = boot + 100001*10
    await con({ self: stat(1, 'node', 5), uptime: '1000.00 0\n' }, async (e) => {
      e.stat(700, stat(700, 'node', 100000));
      e.ps(1, ['700 1 99999 node a.js']);
      const r = await observar(e);
      assert.equal(r.final[0].inicioMs, 1_800_000_000_010);
      assert.equal(r.pasadas[0][0].inicioMs, 1_800_000_000_010);
    });
  });

  test('CLK_TCK 100: 40 ms antes de desde no se cierra; 1 tick despues si (ultimo y segundo proceso)', async () => {
    await con({ uptime: '1000.00 0\n', recolector: 1 }, async (e) => {
      e.stat(701, stat(701, 'node', 99996)); // nace 40 ms antes de desde: inicio = desde - 30
      e.stat(702, stat(702, 'node', 100001)); // nace +10: inicio = desde + 20
      e.stat(703, stat(703, 'node', 100000)); // nace desde: inicio = desde + 10
      for (const pid of [701, 702, 703]) e.marcar(pid);
      e.ps(1, ['701 1 9 node C:/repo/a.js', '702 1 9 node C:/repo/b.js', '703 1 9 node C:/repo/c.js']);
      const r = await observar(e, { pasadas: 1 });
      const desdeMs = 1_800_000_000_000;
      assert.deepEqual(r.final.map((p) => p.inicioMs), [1_799_999_999_970, 1_800_000_000_020, 1_800_000_000_010]);
      const el = elegirProcesosACerrar({ vistos: r.pasadas[0], finales: r.final, raizPid: 9_999_999, desdeMs, hastaMs: desdeMs + 5000, repo: 'C:/repo' });
      assert.deepEqual(el.map((p) => p.pid).sort(), [702, 703]);
    });
  });

  for (const [nombre, opts] of [
    ['sin uptime', { uptime: null }],
    ['uptime vacio', { uptime: '' }],
    ['uptime espacios', { uptime: '   \n' }],
    ['uptime negativo', { uptime: '-5.00 1\n' }],
    ['uptime exponencial', { uptime: '1e3 1\n' }],
    ['uptime 3 decimales', { uptime: '1.234 1\n' }],
    ['uptime es carpeta', { uptime: 'dir' }],
    ['clkTck malo con uptime bueno', { clkTck: 'abc' }],
  ]) {
    test(`etimes para todos: ${nombre}`, async () => {
      await con(opts, async (e) => {
        e.stat(710, stat(710, 'node', 100000));
        e.stat(711, stat(711, 'node', 100001));
        e.ps(1, ['710 1 5 node a', '711 1 7 node b', '712 1 9 node c']);
        const antes = Date.now();
        const r = await observar(e, { pasadas: 2 });
        const despues = Date.now();
        for (const lista of [...r.pasadas, r.final]) {
          assert.deepEqual(lista.map((p) => p.pid), [710, 711, 712]);
          for (const [i, seg] of [5, 7, 9].entries()) {
            assert.ok(lista[i].inicioMs >= antes - seg * 1000 - 50 && lista[i].inicioMs <= despues - seg * 1000 + 50, `${nombre} ${lista[i].inicioMs}`);
          }
        }
      });
    });
  }

  test('ahoraMs omitido usa Date.now del observador (ventana)', async () => {
    await con({ ahoraMs: 'omitir', uptime: '50.00 0\n' }, async (e) => {
      e.stat(720, stat(720, 'node', 5000));
      e.ps(1, ['720 1 99999 node a']);
      const antes = Date.now();
      const r = await observar(e, { pasadas: 1 });
      const despues = Date.now();
      // boot = ahora - 50000; inicio = boot + 5001*10 = ahora + 10
      assert.ok(r.final[0].inicioMs >= antes + 10 && r.final[0].inicioMs <= despues + 10 + 200, `${antes} ${r.final[0].inicioMs} ${despues}`);
    });
  });
});

// Modo real (sin CICLO_OBSERVADOR_UNIX_PRUEBA): /proc, getconf y ps redirigidos por una precarga.
const HOOK = fileURLToPath(new URL('./hook-real.cjs', import.meta.url));
async function observarReal(raiz, { saltoMs = 0 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-uptime-real-'));
  const trigger = path.join(dir, 'disparo');
  const env = { ...process.env, HOOK_RAIZ: raiz, HOOK_SALTO_MS: String(saltoMs) };
  delete env.CICLO_OBSERVADOR_UNIX_PRUEBA;
  const hijo = spawn(process.execPath, ['-r', HOOK, '-e', scriptObservadorUnix(), trigger, '200'], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  hijo.stdout.on('data', (c) => (out += c));
  hijo.stderr.on('data', (c) => (err += c));
  const cerrado = new Promise((r) => hijo.on('close', r));
  try {
    const limite = Date.now() + 15000;
    while (!out.includes('\n')) {
      if (Date.now() > limite) throw new Error('sin pasadas ' + err);
      await new Promise((r) => setTimeout(r, 20));
    }
    fs.writeFileSync(trigger, 'fin');
    await cerrado;
    const linea = out.split('\n').find((l) => l.startsWith('FINAL '));
    return JSON.parse(linea.slice(6));
  } finally {
    if (hijo.exitCode === null) hijo.kill('SIGKILL');
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('uptime: modo real simulado con precarga', () => {
  function raizFalsa(uptime, ticks) {
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-uptime-raiz-'));
    fs.mkdirSync(path.join(raiz, 'proc', '800'), { recursive: true });
    fs.writeFileSync(path.join(raiz, 'proc', 'uptime'), uptime);
    fs.writeFileSync(path.join(raiz, 'proc', '800', 'stat'), stat(800, 'node', ticks));
    fs.writeFileSync(path.join(raiz, 'ps.txt'), '800 1 99999 node a.js\n');
    return raiz;
  }
  test('sin variable de prueba usa /proc/uptime y Date.now (no cae a etimes)', async () => {
    // uptime 100.00 s; starttime 9999 -> (9999+1)*10 = 100000 ms: inicio = Date.now() del observador
    const raiz = raizFalsa('100.00 0\n', 9999);
    try {
      const antes = Date.now();
      const f = await observarReal(raiz);
      const despues = Date.now();
      assert.ok(f[0].inicioMs >= antes && f[0].inicioMs <= despues, `${antes} ${f[0].inicioMs} ${despues}`);
    } finally {
      fs.rmSync(raiz, { recursive: true, force: true });
    }
  });
  test('la hora se toma DESPUES de leer uptime (el reloj salta 5 s al leer)', async () => {
    const raiz = raizFalsa('100.00 0\n', 9999);
    try {
      const antes = Date.now();
      const f = await observarReal(raiz, { saltoMs: 5000 });
      assert.ok(f[0].inicioMs >= antes + 5000, `${antes} ${f[0].inicioMs}`);
    } finally {
      fs.rmSync(raiz, { recursive: true, force: true });
    }
  });
});
