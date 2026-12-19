// Pruebas del verificador para el bloque B3.2-casos-juan (issue #40).
// Comprueban que las pruebas B3.2 de ciclo.test.mjs atrapan la vuelta a etimes:
// copian la skill a una carpeta temporal, rompen ahi el observador (nunca el
// repositorio) y corren las pruebas B3.2 de la copia, que deben fallar.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SKILL = fileURLToPath(new URL('../../', import.meta.url));
const TITULOS = [
  'B3.2 bloqueante 3 caso A',
  'B3.2 bloqueante 3, contra vistoMs',
  'B3.2 bloqueante 3 caso B',
  'B3.2 detalle 2',
];

function copiarSkill() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-casos-juan-'));
  fs.cpSync(SKILL, dir, {
    recursive: true,
    filter: (origen) => !path.basename(origen).startsWith('pruebas-verificador'),
  });
  return dir;
}

function correrB32(dir) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(
    process.execPath,
    ['--test', '--test-reporter=spec', '--test-name-pattern=B3.2', path.join(dir, 'scripts', 'ciclo.test.mjs')],
    { encoding: 'utf8', windowsHide: true, timeout: 300000, env },
  );
  return r.stdout + r.stderr;
}

function conMutacion(buscar, reemplazo, cuerpo) {
  const dir = copiarSkill();
  try {
    const ruta = path.join(dir, 'scripts', 'lib', 'procesos.mjs');
    const texto = fs.readFileSync(ruta, 'utf8');
    assert.ok(texto.includes(buscar), `no esta ${buscar}`);
    fs.writeFileSync(ruta, texto.replace(buscar, reemplazo));
    cuerpo(correrB32(dir));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

const fallidas = (salida) => TITULOS.filter((t) => salida.split(/\r?\n/).some((l) => l.includes('✖') && l.includes(t)));

describe('B3.2 verificador: las pruebas de los casos de Juan atrapan regresiones', () => {
  test('sin cambios, las 4 pruebas B3.2 de la copia pasan', () => {
    const dir = copiarSkill();
    try {
      const salida = correrB32(dir);
      assert.match(salida, /ℹ pass 4/);
      assert.match(salida, /ℹ fail 0/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  test('si el observador vuelve a etimes (reloj null), fallan las 4', () => {
    conMutacion('const reloj = resolverReloj();', 'const reloj = null;', (salida) => {
      assert.deepEqual(fallidas(salida), TITULOS, salida.slice(-3000));
    });
  });

  test('si inicioMs toma el principio del tick (sin + 1), fallan las 4', () => {
    conMutacion('return bootMs + (starttime + 1) * tickMs;', 'return bootMs + starttime * tickMs;', (salida) => {
      assert.deepEqual(fallidas(salida), TITULOS, salida.slice(-3000));
    });
  });

  test('si indiceInstancias funde instancias solo por pid, falla el caso B', () => {
    conMutacion(
      'instancias.find((p) => p.inicioMs === proceso.inicioMs)',
      'instancias.find((p) => p.pid === proceso.pid)',
      (salida) => {
        assert.ok(fallidas(salida).includes('B3.2 bloqueante 3 caso B'), salida.slice(-3000));
      },
    );
  });

  test('si enlazaConLaRaiz no mira hastaMs, falla el caso A', () => {
    conMutacion('if (proceso.inicioMs > hastaMs) return false;', '', (salida) => {
      assert.ok(fallidas(salida).includes('B3.2 bloqueante 3 caso A'), salida.slice(-3000));
    });
  });

  test('si el padre no exige vistoMs >= inicio del hijo, falla la variante contra vistoMs', () => {
    conMutacion('padre.vistoMs < inicioMax', 'false', (salida) => {
      assert.ok(fallidas(salida).includes('B3.2 bloqueante 3, contra vistoMs'), salida.slice(-3000));
    });
  });
});
