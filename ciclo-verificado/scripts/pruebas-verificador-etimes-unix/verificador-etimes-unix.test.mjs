// Pruebas del verificador para el bloque B3.1-observador-proc (issue #40).
// Intentan romper la hora de inicio desde /proc del observador Unix.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  starttimeDeStat,
  tickMsDeClkTck,
  bootMsDesdeUptime,
  inicioMsDesdeTicks,
  scriptObservadorUnix,
  elegirProcesosACerrar,
} from '../lib/procesos.mjs';
import { fijarPidPropio } from '../pruebas/pid-fijo.mjs';

fijarPidPropio();

const PS_FALSO = fileURLToPath(new URL('../pruebas/ps-falso.mjs', import.meta.url));
const CAMPOS = 'S 1 1 1 0 -1 4194560 0 0 0 0 1 2 0 0 20 0 1 0';
const stat = (pid, comm, st) => `${pid} (${comm}) ${CAMPOS} ${st} 1000 200\n`;

function entorno({ clkTck = '100', self = stat(1, 'node', 1000), ahoraMs = 2_000_000_000_000 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-etimes-unix-'));
  const proc = path.join(dir, 'proc');
  fs.mkdirSync(path.join(proc, 'self'), { recursive: true });
  if (self !== null) fs.writeFileSync(path.join(proc, 'self', 'stat'), self);
  const ticksSelf = self !== null ? starttimeDeStat(self) : null;
  const tickMs = tickMsDeClkTck(String(clkTck ?? ''));
  const segUptime = ticksSelf !== null && tickMs !== null ? ((ticksSelf * tickMs) / 1000).toFixed(2) : '0.00';
  fs.writeFileSync(path.join(proc, 'uptime'), `${segUptime} 0.00\n`);
  const cfg = { procRaiz: proc, ps: PS_FALSO, clkTck };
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
    ps(n, filas) {
      fs.writeFileSync(path.join(dir, `ps-salida-${n}.txt`), filas.join('\n') + '\n');
    },
    borrar() {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    },
  };
}

// Lanza el observador como resolverComandoObservadorProcesos en Unix y
// devuelve las pasadas y la lista FINAL.
async function observar(e, { pasadas = 2, pollMs = 200, entreMedio = null, env = undefined } = {}) {
  const variables = env ?? { ...process.env, CICLO_OBSERVADOR_UNIX_PRUEBA: e.config };
  const hijo = spawn(process.execPath, ['-e', scriptObservadorUnix(), e.trigger, String(pollMs)], {
    env: variables,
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
    let hechos = false;
    while (lineas.length < pasadas) {
      if (Date.now() > limite) throw new Error('sin pasadas: ' + err);
      if (entreMedio && !hechos && lineas.length >= 1) {
        entreMedio();
        hechos = true;
      }
      await new Promise((r) => setTimeout(r, 20));
    }
    fs.writeFileSync(e.trigger, 'fin');
    const codigo = await Promise.race([cerrado, new Promise((_, rj) => setTimeout(() => rj(new Error('no cerro')), 20000))]);
    const final = lineas.find((l) => l.startsWith('FINAL '));
    return {
      codigo,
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

describe('Verificador etimes-unix: funciones puras', () => {
  test('starttimeDeStat: comm con salto de linea, CRLF y parentesis al final', () => {
    assert.equal(starttimeDeStat(`7 (a\nb) ${CAMPOS} 4242 1\n`), 4242);
    assert.equal(starttimeDeStat(`7 (x) ${CAMPOS} 4243 1\r\n`), 4243);
    assert.equal(starttimeDeStat(`7 (x) )) ${CAMPOS} 4244 1\n`), 4244);
    assert.equal(starttimeDeStat(`7 ()) ${CAMPOS} 4245\n`), 4245);
  });

  test('starttimeDeStat: exactamente 20 campos tras ) sirve; 19 no', () => {
    assert.equal(starttimeDeStat(`7 (x) ${CAMPOS} 9`), 9);
    assert.equal(starttimeDeStat(`7 (x) ${CAMPOS}`), null);
  });

  test('starttimeDeStat: valores no enteros o fuera de rango dan null', () => {
    for (const malo of ['+5', '1e3', '0x10', '99999999999999999999']) {
      assert.equal(starttimeDeStat(`7 (x) ${CAMPOS} ${malo} 1`), null, malo);
    }
  });

  test('tickMsDeClkTck: limites', () => {
    assert.equal(tickMsDeClkTck('1'), 1000);
    assert.equal(tickMsDeClkTck('0100\n'), 10);
    assert.equal(tickMsDeClkTck('+100'), null);
    assert.equal(tickMsDeClkTck('1e2'), null);
    assert.equal(tickMsDeClkTck('99999999999999999999'), null);
  });

  test('formulas con numeros escritos a mano', () => {
    // CLK_TCK 100: tick 10 ms; uptime 10.00 s; ahora 2e12 -> boot 2e12 - 10000.
    assert.equal(bootMsDesdeUptime(2_000_000_000_000, '10.00 5.00\n'), 1_999_999_990_000);
    // starttime 1500 -> 1_999_999_990_000 + 1501 * 10
    assert.equal(inicioMsDesdeTicks(1500, 1_999_999_990_000, 10), 2_000_000_005_010);
  });
});

describe('Verificador etimes-unix: script entero', () => {
  test('bootMs se calcula una vez: cambiar uptime entre pasadas no mueve inicioMs', async () => {
    await con({}, async (e) => {
      e.stat(501, stat(501, 'node', 1500));
      e.ps(1, ['501 1 3 node node a.js']);
      const r = await observar(e, {
        pasadas: 3,
        entreMedio: () => fs.writeFileSync(path.join(e.proc, 'uptime'), '9999.00 0\n'),
      });
      for (const lista of [...r.pasadas, r.final]) assert.deepEqual(lista.map((p) => p.inicioMs), [2_000_000_005_010]);
    });
  });

  test('si uptime desaparece despues de arrancar, sigue en modo /proc (no mezcla fuentes)', async () => {
    await con({}, async (e) => {
      e.stat(501, stat(501, 'node', 1500));
      e.ps(1, ['501 1 3 node node a.js', '502 1 3 node node b.js']);
      const r = await observar(e, {
        pasadas: 3,
        entreMedio: () => fs.rmSync(path.join(e.proc, 'uptime'), { force: true }),
      });
      for (const lista of [...r.pasadas, r.final]) {
        assert.deepEqual(lista.map((p) => [p.pid, p.inicioMs]), [[501, 2_000_000_005_010]]);
      }
    });
  });

  test('filas de ps con pids alineados a la derecha, el segundo y el ultimo proceso', async () => {
    await con({ clkTck: '250' }, async (e) => {
      // tick 4 ms; boot = 2e12 - 1000 * 4 = 1_999_999_996_000
      e.stat(7, stat(7, 'init x', 10));
      e.stat(42, stat(42, 'bash', 20));
      e.stat(65535, stat(65535, 'a) b', 30));
      e.ps(1, ['    7     1 900 init /sbin/init splash', '   42     7 12 bash -bash', '65535    42 0 a) b   /bin/x --y']);
      const r = await observar(e, { pasadas: 1 });
      assert.deepEqual(
        r.final.map((p) => [p.pid, p.ppid, p.inicioMs]),
        [
          [7, 1, 1_999_999_996_044],
          [42, 7, 1_999_999_996_084],
          [65535, 42, 1_999_999_996_124],
        ],
      );
    });
  });

  test('un stat vacio saca solo a ese proceso', async () => {
    await con({}, async (e) => {
      e.stat(501, '');
      e.stat(502, stat(502, 'node', 0));
      e.ps(1, ['501 1 3 node a', '502 1 3 node b']);
      const r = await observar(e, { pasadas: 1 });
      assert.deepEqual(r.final.map((p) => [p.pid, p.inicioMs]), [[502, 1_999_999_990_010]]);
    });
  });

  test('el stat que vuelve a aparecer entra de nuevo con su hora de /proc', async () => {
    await con({}, async (e) => {
      e.ps(1, ['501 1 3 node a']);
      const r = await observar(e, { pasadas: 3, entreMedio: () => e.stat(501, stat(501, 'node', 1500)) });
      assert.deepEqual(r.pasadas[0], []);
      assert.deepEqual(r.final.map((p) => p.inicioMs), [2_000_000_005_010]);
    });
  });

  test('clkTck numerico 250 en el JSON tambien sirve', async () => {
    await con({ clkTck: 250 }, async (e) => {
      e.stat(501, stat(501, 'node', 1000));
      e.ps(1, ['501 1 3 node a']);
      const r = await observar(e, { pasadas: 1 });
      // boot = 2e12 - 4000; inicio = boot + 1001 * 4
      assert.deepEqual(r.final.map((p) => p.inicioMs), [2_000_000_000_004]);
    });
  });

  test('sin ahoraMs usa Date.now del observador', async () => {
    await con({ ahoraMs: 'omitir', self: stat(1, 'node', 5000) }, async (e) => {
      e.stat(501, stat(501, 'node', 5000));
      e.ps(1, ['501 1 99999 node a']);
      const antes = Date.now();
      const r = await observar(e, { pasadas: 1 });
      const despues = Date.now();
      const [p] = r.final;
      // Mismo tick que el observador: su origen + 1 tick, entre el lanzamiento y el final.
      assert.ok(p.inicioMs >= antes && p.inicioMs <= despues + 10, `${antes} ${p.inicioMs} ${despues}`);
    });
  });

  test('variable vacia: no lee el JSON de prueba', async () => {
    await con({}, async (e) => {
      e.stat(501, stat(501, 'node', 1500));
      e.ps(1, ['501 1 3 node a']);
      fs.writeFileSync(e.config, 'esto no es json');
      const hijo = spawn(process.execPath, ['-e', scriptObservadorUnix(), e.trigger, '100'], {
        env: { ...process.env, CICLO_OBSERVADOR_UNIX_PRUEBA: '' },
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let salida = '';
      let err = '';
      hijo.stdout.on('data', (c) => (salida += c));
      hijo.stderr.on('data', (c) => (err += c));
      const cerro = new Promise((r) => hijo.on('close', r));
      try {
        await new Promise((r) => setTimeout(r, 400));
        fs.writeFileSync(e.trigger, 'fin');
        const codigo = await cerro;
        assert.equal(codigo, 0, err);
        // Por el comando: en la lista real, `501` sale tambien dentro de horas y PID ajenos.
        assert.equal(salida.includes('"nombre":"node","comando":"a"'), false);
        assert.equal(fs.existsSync(path.join(e.dir, 'ps-contador.txt')), false);
      } finally {
        if (hijo.exitCode === null) hijo.kill('SIGKILL');
      }
    });
  });

  test('C3 con CLK_TCK 250: dos instancias a un tick quedan a 4 ms y no se funden', async () => {
    await con({ clkTck: '250' }, async (e) => {
      e.stat(700, stat(700, 'node', 3000));
      e.stat(701, stat(701, 'sleep', 3000));
      e.ps(1, ['700 100 0 node node viejo.js']);
      e.ps(2, ['700 1 0 node node nuevo.js', '701 700 0 sleep sleep 5']);
      const r = await observar(e, { pasadas: 2, pollMs: 400, entreMedio: () => e.stat(700, stat(700, 'node', 3001)) });
      const vieja = r.pasadas[0].find((p) => p.pid === 700);
      const nueva = r.final.find((p) => p.pid === 700);
      const hijo = r.final.find((p) => p.pid === 701);
      assert.equal(vieja.inicioMs, 2_000_000_008_004);
      assert.equal(nueva.inicioMs, 2_000_000_008_008);
      // El padre viejo se vio vivo despues del nacimiento del hijo.
      const vistos = r.pasadas.flat().map((p) => (p.pid === 700 && p.ppid === 100 ? { ...p, vistoMs: hijo.inicioMs + 1 } : p));
      const elegidos = elegirProcesosACerrar({ vistos, finales: r.final, raizPid: 100, desdeMs: 0, hastaMs: nueva.inicioMs + 1000, repo: 'C:/repo' });
      assert.deepEqual(elegidos.map((p) => [p.pid, p.regla]), [[701, 'descendiente']]);
    });
  });

  test('repetir: dos observadores sobre el mismo /proc dan las mismas horas', async () => {
    await con({}, async (e) => {
      e.stat(501, stat(501, 'node', 1500));
      e.ps(1, ['501 1 3 node a']);
      const r1 = await observar(e, { pasadas: 1 });
      fs.rmSync(e.trigger);
      fs.rmSync(path.join(e.dir, 'ps-contador.txt'));
      const r2 = await observar(e, { pasadas: 1 });
      assert.deepEqual(r1.final.map((p) => p.inicioMs), r2.final.map((p) => p.inicioMs));
      assert.deepEqual(r2.final.map((p) => p.inicioMs), [2_000_000_005_010]);
    });
  });
});
