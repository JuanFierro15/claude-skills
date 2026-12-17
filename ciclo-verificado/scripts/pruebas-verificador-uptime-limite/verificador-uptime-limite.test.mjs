// Pruebas del verificador para el bloque B5.3-limite-uptime.
// Intentan romper el limite de Number.isSafeInteger de bootMsDesdeUptime y el
// paso a etimes del observador Unix cuando /proc/uptime es enorme.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { bootMsDesdeUptime, scriptObservadorUnix } from '../lib/procesos.mjs';

const PS_FALSO = fileURLToPath(new URL('../pruebas/ps-falso.mjs', import.meta.url));
const CAMPOS = 'S 1 1 1 0 -1 4194560 0 0 0 0 1 2 0 0 20 0 1 0';
const stat = (pid, comm, st) => `${pid} (${comm}) ${CAMPOS} ${st} 1000 200\n`;

function entorno({ uptime, ahoraMs = 2_000_000_000_000, clkTck = '100' }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-uptime-limite-'));
  const proc = path.join(dir, 'proc');
  fs.mkdirSync(proc, { recursive: true });
  fs.writeFileSync(path.join(proc, 'uptime'), uptime);
  const config = path.join(dir, 'config.json');
  fs.writeFileSync(config, JSON.stringify({ procRaiz: proc, ps: PS_FALSO, clkTck, ahoraMs }));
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

async function observar(e, { pasadas = 2, pollMs = 200 } = {}) {
  const hijo = spawn(process.execPath, ['-e', scriptObservadorUnix(), e.trigger, String(pollMs)], {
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
    const codigo = await Promise.race([
      cerrado,
      new Promise((_, rj) => setTimeout(() => rj(new Error('no cerro')), 20000)),
    ]);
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

describe('Verificador uptime-limite: bootMsDesdeUptime', () => {
  test('limite exacto del plan', () => {
    assert.equal(bootMsDesdeUptime(9_007_199_254_740_991, '9007199254740.99 0\n'), 1);
    assert.equal(bootMsDesdeUptime(9_007_199_254_740_991, '9007199254741.00 0\n'), null);
    assert.equal(bootMsDesdeUptime(9_007_199_254_740_991, '9'.repeat(310) + ' 0\n'), null);
  });

  test('el limite es el uptime en ms, no las centesimas', () => {
    // 90071992547409.91 s = 9007199254740991 centesimas (seguro), pero 10x no lo es.
    assert.equal(bootMsDesdeUptime(5_000, '90071992547409.91 0'), null);
    assert.equal(bootMsDesdeUptime(5_000, '9007199254740.98 0'), -9_007_199_254_735_980);
    assert.equal(bootMsDesdeUptime(5_000, '9007199254740.9 0'), -9_007_199_254_735_900);
  });

  test('310 digitos con decimales y con espacios alrededor dan null', () => {
    assert.equal(bootMsDesdeUptime(1_000, '9'.repeat(310) + '.99 0\n'), null);
    assert.equal(bootMsDesdeUptime(1_000, '  ' + '1'.repeat(400) + '\t0'), null);
    assert.equal(bootMsDesdeUptime(1_000, '9007199254741 0'), null);
  });

  test('los casos de antes siguen dando lo mismo', () => {
    assert.equal(bootMsDesdeUptime(2_000_000_000_000, '10.00 5.00\n'), 1_999_999_990_000);
    assert.equal(bootMsDesdeUptime(1_000, '0 0'), 1_000);
    assert.equal(bootMsDesdeUptime(1_000, '0.29 0'), 710);
  });
});

describe('Verificador uptime-limite: observador', () => {
  for (const [nombre, uptime] of [
    ['310 digitos', '9'.repeat(310) + ' 0\n'],
    ['310 digitos con decimales', '9'.repeat(310) + '.50 0\n'],
    ['justo por encima del limite', '9007199254741.00 0\n'],
  ]) {
    test(`uptime de ${nombre}: usa etimes para todos los procesos en todas las pasadas`, async () => {
      await con({ uptime }, async (e) => {
        e.stat(601, stat(601, 'node', 1500));
        e.ps(1, ['601 1 node node a.js 4000', '602 1 node node b.js 6000']);
        const antes = Date.now();
        const r = await observar(e, { pasadas: 3 });
        const despues = Date.now();
        assert.equal(r.codigo, 0);
        for (const lista of [...r.pasadas, r.final]) {
          assert.deepEqual(lista.map((p) => p.pid), [601, 602]);
          for (const p of lista) assert.ok(Number.isFinite(p.inicioMs), `${p.pid} ${p.inicioMs}`);
          const [a, b] = lista;
          assert.ok(a.inicioMs >= antes - 4_000_000 - 100 && a.inicioMs <= despues - 4_000_000 + 100, `${a.inicioMs}`);
          assert.ok(b.inicioMs >= antes - 6_000_000 - 100 && b.inicioMs <= despues - 6_000_000 + 100, `${b.inicioMs}`);
        }
      });
    });
  }

  test('uptime en el limite exacto sigue en modo /proc con bootMs 1', async () => {
    await con({ uptime: '9007199254740.99 0\n', ahoraMs: 9_007_199_254_740_991 }, async (e) => {
      e.stat(601, stat(601, 'node', 1500));
      e.ps(1, ['601 1 node node a.js 4000', '602 1 node node b.js 6000']);
      const r = await observar(e, { pasadas: 2 });
      // bootMs 1, tick 10 ms: 1 + 1501 * 10 = 15011. 602 no tiene stat y se descarta.
      for (const lista of [...r.pasadas, r.final]) {
        assert.deepEqual(lista.map((p) => [p.pid, p.inicioMs]), [[601, 15_011]]);
      }
    });
  });
});
