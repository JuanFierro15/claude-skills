// Pruebas del observador de procesos en Unix (issue 107): el comando entero, la
// lista larga, el primer `ppid` y los huerfanos. Casi todas usan un /proc y un `ps`
// falsos y corren en cualquier equipo; las de Linux de verdad van al final.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  GUION_RECOLECTOR,
  ejecutarProcesoConLimite,
  elegirProcesosACerrar,
  iniciarObservadorProcesos,
  parsearListaProcesos,
  scriptObservadorUnix,
} from './lib/procesos.mjs';
import { fijarPidPropio } from './pruebas/pid-fijo.mjs';

const PS_FALSO = fileURLToPath(new URL('./pruebas/ps-falso.mjs', import.meta.url));
const MARCA = 'CICLO_MARCA_0123456789abcdef0123456789abcdef';
// El de verdad: es el padre de los observadores que lanza este archivo.
const PID_REAL = process.pid;
const LARGO = `node C:/repo/${'x'.repeat(400)}/fin.js --título=ñandú`;

describe('Observador de Unix: que procesos se eligen', () => {
  fijarPidPropio();
  const RAIZ = 500;
  const DESDE = 1000;
  const HASTA = 9000;
  const proc = (pid, ppid, inicioMs, extra = {}) => ({
    pid,
    ppid,
    nombre: 'node',
    comando: 'node ajeno.js',
    inicioMs,
    vistoMs: 5000,
    ...extra,
  });
  const elegir = (vistos, finales) =>
    elegirProcesosACerrar({ vistos, finales, raizPid: RAIZ, desdeMs: DESDE, hastaMs: HASTA, repo: 'C:/repo' }).map(
      (p) => [p.pid, p.regla],
    );
  const raiz = (inicioMs, extra) => proc(RAIZ, process.pid, inicioMs, extra);
  const init = proc(1, 0, 0);
  const EXACTO = { inicioExacto: true };

  test('un hijo de la raiz que al final cuelga del PID 1 sale como descendiente, con los datos de la foto final', () => {
    const vistos = [raiz(1000), proc(600, RAIZ, 2000)];
    const finales = [init, proc(600, 1, 2000, { vistoMs: 7000, huerfano: false, ...EXACTO })];
    assert.deepEqual(elegir(vistos, finales), [[600, 'descendiente']]);
    const [elegido] = elegirProcesosACerrar({
      vistos,
      finales,
      raizPid: RAIZ,
      desdeMs: DESDE,
      hastaMs: HASTA,
      repo: 'C:/repo',
    });
    assert.deepEqual([elegido.ppid, elegido.vistoMs], [1, 7000]);
  });

  test('sale tambien si el padre intermedio ya murio, y con dos cambios de ppid cuenta el primero', () => {
    const vistos = [raiz(1000), proc(600, RAIZ, 2000), proc(700, 600, 3000), proc(700, 44, 3000, { vistoMs: 6000 })];
    assert.deepEqual(elegir(vistos, [init, proc(700, 1, 3000, EXACTO)]), [[700, 'descendiente']]);
  });

  test('sin la hora exacta decide el padre de la foto final', () => {
    const vistos = [raiz(1000), proc(600, RAIZ, 2000), proc(700, 600, 3000)];
    for (const extra of [{}, { inicioExacto: false }, { inicioExacto: 'true' }, { inicioExacto: 1 }]) {
      const cambiados = [init, proc(600, 1, 2000, extra), proc(700, 1, 3000, extra)];
      assert.deepEqual(elegir(vistos, cambiados), [], JSON.stringify(extra));
      const iguales = [init, proc(600, RAIZ, 2000, extra), proc(700, 600, 3000, extra)];
      assert.deepEqual(elegir(vistos, iguales), [[600, 'descendiente'], [700, 'descendiente']], JSON.stringify(extra));
    }
  });

  test('el dato sale de la foto final, aunque el proceso este en vistos con otro valor', () => {
    const visto = (extra) => [raiz(1000), proc(600, RAIZ, 2000, extra)];
    assert.deepEqual(elegir(visto(EXACTO), [init, proc(600, 1, 2000)]), []);
    assert.deepEqual(elegir(visto({ inicioExacto: false }), [init, proc(600, 1, 2000, EXACTO)]), [[600, 'descendiente']]);
  });

  test('no se enlaza si a ese padre se le vio por ultima vez antes de que el proceso naciera', () => {
    const conVisto = (vistoMs) => [raiz(1000), proc(600, RAIZ, 2000, { vistoMs }), proc(700, 600, 3000)];
    assert.deepEqual(elegir(conVisto(2999), [init, proc(700, 1, 3000, EXACTO)]), []);
    assert.deepEqual(elegir(conVisto(3000), [init, proc(700, 1, 3000, EXACTO)]), [[700, 'descendiente']]);
  });

  test('la primera aparicion de otro proceso con el mismo PID no cuenta', () => {
    const vistos = [raiz(1000), proc(600, RAIZ, 2000)];
    assert.deepEqual(elegir(vistos, [init, proc(600, 1, 2001, EXACTO)]), []);
    assert.deepEqual(elegir(vistos, [init, proc(600, 1, 1999, EXACTO)]), []);
  });

  const NAVEGADOR = { nombre: 'chrome', comando: '/opt/chrome --headless=new' };
  const DEL_REPO = { comando: 'node C:/repo/servidor.js' };
  test('con huerfano: true sale aunque su ppid este vivo; con false no, aunque no este en la lista', () => {
    for (const cual of [NAVEGADOR, DEL_REPO]) {
      assert.deepEqual(elegir([], [init, proc(600, 1, 2000, { ...cual, huerfano: true })]), [[600, 'huerfano']]);
      assert.deepEqual(elegir([], [init, proc(600, 77, 2000, { ...cual, huerfano: false })]), []);
    }
  });

  test('sin huerfano, o con uno que no es booleano, decide el ppid como antes', () => {
    for (const extra of [{}, { huerfano: 'true' }, { huerfano: null }, { huerfano: 1 }, { huerfano: 0 }]) {
      assert.deepEqual(elegir([], [init, proc(600, 1, 2000, { ...DEL_REPO, ...extra })]), [], JSON.stringify(extra));
      assert.deepEqual(
        elegir([], [init, proc(600, 77, 2000, { ...DEL_REPO, ...extra })]),
        [[600, 'huerfano']],
        JSON.stringify(extra),
      );
    }
  });

  test('el campo sale de la foto final, aunque el proceso este en vistos sin el o con otro valor', () => {
    const sin = proc(600, 1, 2000, DEL_REPO);
    assert.deepEqual(elegir([sin], [init, { ...sin, huerfano: true }]), [[600, 'huerfano']]);
    assert.deepEqual(elegir([{ ...sin, huerfano: false }], [init, { ...sin, huerfano: true }]), [[600, 'huerfano']]);
    assert.deepEqual(elegir([{ ...sin, huerfano: true }], [init, { ...sin, huerfano: false }]), []);
  });

  test('huerfano: true no salta las demas guardias', () => {
    const si = { ...DEL_REPO, huerfano: true };
    assert.deepEqual(elegir([], [init, proc(600, 1, DESDE - 1, si)]), [], 'nacio antes del turno');
    assert.deepEqual(elegir([], [init, proc(600, 1, DESDE, si)]), [[600, 'huerfano']]);
    assert.deepEqual(elegir([], [init, proc(600, 1, 2000, { huerfano: true })]), [], 'no nombra el repo');
    const conCabeza = { nombre: 'chrome', comando: '/opt/chrome', huerfano: true };
    assert.deepEqual(elegir([], [init, proc(600, 1, 2000, conCabeza)]), [], 'navegador con ventana');
    assert.deepEqual(elegir([], [init, proc(process.pid, 1, 2000, si)]), [], 'el script');
    assert.deepEqual(elegir([], [init, proc(process.ppid, 1, 2000, si)]), [], 'el padre del script');
    const familia = [init, proc(process.pid, 800, 4000, si), proc(800, 801, 3000, si), proc(801, 1, 2000, si)];
    assert.deepEqual(elegir([], familia), [], 'los ancestros del script');
  });

  test('no es hijo de la raiz quien nacio antes que la raiz verdadera', () => {
    assert.deepEqual(elegir([raiz(2000)], [proc(600, RAIZ, 1999)]), []);
    assert.deepEqual(elegir([raiz(2000)], [proc(600, RAIZ, 2000)]), [[600, 'descendiente']]);
    assert.deepEqual(elegir([raiz(2000)], [proc(600, RAIZ, 2001)]), [[600, 'descendiente']]);
    // Tampoco los hijos de ese ajeno.
    assert.deepEqual(elegir([raiz(2000), proc(600, RAIZ, 1999)], [proc(700, 600, 3000)]), []);
  });

  test('sin la raiz en las listas, o con otro proceso posterior en su PID, decide hastaMs', () => {
    const hijo = (inicioMs) => proc(600, RAIZ, inicioMs);
    assert.deepEqual(elegir([], [hijo(HASTA)]), [[600, 'descendiente']]);
    assert.deepEqual(elegir([], [hijo(HASTA + 1)]), []);
    assert.deepEqual(elegir([proc(RAIZ, 77, 3000)], [hijo(2000)]), [[600, 'descendiente']]);
  });

  test('parsearListaProcesos conserva huerfano solo si es booleano', () => {
    const leer = (extra) => parsearListaProcesos(JSON.stringify([proc(600, 1, 2000, extra), proc(601, 1, 2000)]));
    assert.equal(leer({ huerfano: true })[0].huerfano, true);
    assert.equal(leer({ huerfano: false })[0].huerfano, false);
    for (const extra of [{}, { huerfano: 'true' }, { huerfano: null }, { huerfano: 1 }, { huerfano: {} }]) {
      const lista = leer(extra);
      assert.deepEqual(lista.map((p) => p.pid), [600, 601]);
      assert.equal('huerfano' in lista[0], false, JSON.stringify(extra));
    }
  });

  test('parsearListaProcesos conserva inicioExacto solo si es true', () => {
    const leer = (extra) => parsearListaProcesos(JSON.stringify([proc(600, 1, 2000, extra), proc(601, 1, 2000)]));
    assert.deepEqual(leer(EXACTO).map((p) => p.inicioExacto), [true, undefined]);
    for (const inicioExacto of [undefined, false, 'true', null, 1, {}]) {
      const lista = leer({ inicioExacto });
      assert.deepEqual(lista.map((p) => p.pid), [600, 601]);
      assert.equal('inicioExacto' in lista[0], false, JSON.stringify(inicioExacto));
    }
  });
});

// /proc y ps falsos. Sin `uptime` la hora sale de `etimes` y no hace falta `stat`.
function crearEntorno(t, config = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'observador-unix-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const procRaiz = path.join(dir, 'proc');
  fs.mkdirSync(procRaiz);
  const entorno = {
    dir,
    procRaiz,
    config: path.join(dir, 'config.json'),
    disparo: path.join(dir, 'disparo'),
    environ(pid, texto) {
      fs.mkdirSync(path.join(procRaiz, String(pid)), { recursive: true });
      fs.writeFileSync(path.join(procRaiz, String(pid), 'environ'), texto);
    },
    salidaPs(filas) {
      fs.writeFileSync(path.join(dir, 'ps-salida-1.txt'), `${filas.join('\n')}\n`);
    },
  };
  fs.writeFileSync(entorno.config, JSON.stringify({ procRaiz, ps: PS_FALSO, clkTck: '100', ...config }));
  return entorno;
}

// Lanza el script del observador. `terminar` pide la foto final y espera a que salga.
function lanzarObservador(t, entorno, { env = {}, previos = [], marca = [MARCA] } = {}) {
  const hijo = spawn(process.execPath, [...previos, '-e', scriptObservadorUnix(), entorno.disparo, '100', ...marca], {
    env: { ...process.env, CICLO_OBSERVADOR_UNIX_PRUEBA: entorno.config, ...env },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  t.after(() => {
    if (hijo.exitCode === null) hijo.kill('SIGKILL');
  });
  let salida = '';
  let error = '';
  hijo.stdout.setEncoding('utf8').on('data', (c) => (salida += c));
  hijo.stderr.setEncoding('utf8').on('data', (c) => (error += c));
  let codigo;
  hijo.on('close', (c) => (codigo = c));
  const esperar = async (condicion) => {
    const limite = Date.now() + 20000;
    while (!condicion()) {
      assert.ok(Date.now() < limite, `el observador no respondio: ${error}`);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  const lineas = () => salida.split('\n').slice(0, -1);
  const pasadas = () => lineas().filter((l) => !l.startsWith('FINAL ')).map((l) => JSON.parse(l));
  return {
    pasadas,
    sigueVivo: () => codigo === undefined,
    esperarPasada: (condicion = () => true) => esperar(() => pasadas().some(condicion)),
    async terminar() {
      fs.writeFileSync(entorno.disparo, 'fin');
      await esperar(() => codigo !== undefined);
      assert.equal(codigo, 0, error);
      const finales = lineas().filter((l) => l.startsWith('FINAL '));
      assert.equal(finales.length, 1);
      return JSON.parse(finales[0].slice(6));
    },
  };
}

async function fotoFinal(t, entorno, opciones) {
  const observador = lanzarObservador(t, entorno, opciones);
  await observador.esperarPasada();
  return observador.terminar();
}

describe('Observador de Unix: el campo huerfano', () => {
  test('es true solo con la marca exacta en el entorno y el recolector de padre', async (t) => {
    const entorno = crearEntorno(t, { recolector: 1 });
    const casos = [
      ['sola', 1, `${MARCA}=1\0`, true],
      ['en medio', 1, `A=1\0${MARCA}=1\0B=2\0`, true],
      ['de ultima y sin cierre', 1, `A=1\0${MARCA}=1`, true],
      ['de otro ciclo', 1, 'CICLO_MARCA_ffffffffffffffffffffffffffffffff=1\0', false],
      ['empieza igual', 1, `${MARCA}0=1\0`, false],
      ['termina igual', 1, `X${MARCA}=1\0`, false],
      ['dentro de otro valor', 1, `OTRA=${MARCA}=1\0`, false],
      ['en otra linea de un valor', 1, `OTRA=a\n${MARCA}=1\0`, false],
      ['con otro valor', 1, `${MARCA}=12\0`, false],
      ['sin valor', 1, `${MARCA}=\0`, false],
      ['vacio', 1, '', false],
      ['sin environ', 1, null, false],
      ['padre vivo que no es el recolector', 777, `${MARCA}=1\0`, false],
      ['ppid 0', 0, `${MARCA}=1\0`, false],
      ['ppid que empieza como el recolector', 11, `${MARCA}=1\0`, false],
    ];
    const pid = (i) => 9_100_001 + i;
    for (const [i, [, , environ]] of casos.entries()) if (environ !== null) entorno.environ(pid(i), environ);
    // El recolector sale en la lista y su environ no se puede leer.
    fs.mkdirSync(path.join(entorno.procRaiz, '1', 'environ'), { recursive: true });
    entorno.salidaPs(['1 0 9 init /sbin/init', ...casos.map(([, ppid], i) => `${pid(i)} ${ppid} 5 node node a.js`)]);

    const observador = lanzarObservador(t, entorno);
    await observador.esperarPasada();
    const final = await observador.terminar();
    assert.equal(final[0].huerfano, false);
    assert.deepEqual(
      final.slice(1).map((p, i) => [casos[i][0], p.huerfano]),
      casos.map(([nombre, , , esperado]) => [nombre, esperado]),
    );
    for (const pasada of observador.pasadas()) {
      assert.equal(pasada.length, casos.length + 1);
      for (const p of pasada) assert.equal('huerfano' in p, false);
    }
  });

  test('sin marca, o con una vacia, es siempre false', async (t) => {
    for (const marca of [[], ['']]) {
      const entorno = crearEntorno(t, { recolector: 1 });
      entorno.environ(9_100_001, 'undefined=1\0=1\0');
      entorno.salidaPs(['9100001 1 5 node node a.js']);
      assert.deepEqual((await fotoFinal(t, entorno, { marca })).map((p) => p.huerfano), [false]);
    }
  });

  test('inicioExacto dice si la hora salio de /proc, y solo va en la foto final', async (t) => {
    for (const exacto of [true, false]) {
      const entorno = crearEntorno(t, { ahoraMs: 2_000_000_000_000 });
      if (exacto) fs.writeFileSync(path.join(entorno.procRaiz, 'uptime'), '1000.00 0\n');
      const pid = 9_100_001;
      fs.mkdirSync(path.join(entorno.procRaiz, String(pid)));
      fs.writeFileSync(path.join(entorno.procRaiz, String(pid), 'stat'), `${pid} (node) S 1 ${'0 '.repeat(17)}1500 0 0\n`);
      entorno.salidaPs([`${pid} 1 5 node node a.js`]);
      const observador = lanzarObservador(t, entorno);
      await observador.esperarPasada();
      assert.deepEqual((await observador.terminar()).map((p) => p.inicioExacto), [exacto]);
      for (const pasada of observador.pasadas()) {
        assert.deepEqual(pasada.map((p) => 'inicioExacto' in p), [false]);
      }
    }
  });

  test('los ticks de /proc van solo en la foto final, tambien si la hora sale de etimes', async (t) => {
    for (const conUptime of [true, false]) {
      const entorno = crearEntorno(t, { ahoraMs: 2_000_000_000_000 });
      if (conUptime) fs.writeFileSync(path.join(entorno.procRaiz, 'uptime'), '1000.00 0\n');
      const pid = 9_100_001;
      fs.mkdirSync(path.join(entorno.procRaiz, String(pid)));
      fs.writeFileSync(path.join(entorno.procRaiz, String(pid), 'stat'), `${pid} (node) S 1 ${'0 '.repeat(17)}1500 0 0\n`);
      entorno.salidaPs([`${pid} 1 5 node node a.js`]);
      const observador = lanzarObservador(t, entorno);
      await observador.esperarPasada();
      assert.deepEqual((await observador.terminar()).map((p) => p.ticks), [1500]);
      for (const pasada of observador.pasadas()) assert.deepEqual(pasada.map((p) => 'ticks' in p), [false]);
    }
  });

  test('sin stat y con etimes, el proceso sale en la foto con ticks null', async (t) => {
    const entorno = crearEntorno(t);
    entorno.salidaPs(['9100001 1 5 node node a.js']);
    assert.deepEqual((await fotoFinal(t, entorno)).map((p) => p.ticks), [null]);
  });

  test('vale un subrecolector, y entonces el PID 1 no cuenta', async (t) => {
    const entorno = crearEntorno(t, { recolector: 4321 });
    for (const pid of [9_100_001, 9_100_002]) entorno.environ(pid, `${MARCA}=1\0`);
    entorno.salidaPs(['9100001 4321 5 node node a.js', '9100002 1 5 node node b.js']);
    assert.deepEqual((await fotoFinal(t, entorno)).map((p) => p.huerfano), [true, false]);
  });

  // `seSabe`: si es quien lanzo al observador, es lo esperado y no se avisa. El observador
  // cree que corre en Linux, porque en macOS no se avisa nunca.
  const enLinux = "data:text/javascript,Object.defineProperty(process, 'platform', { value: 'linux' })";
  for (const [nombre, config, seSabe] of [
    ['no viene', {}, false],
    ['es null', { recolector: null }, false],
    ['es 0', { recolector: 0 }, false],
    ['es el proceso que lanzo al observador', { recolector: PID_REAL }, true],
  ]) {
    test(`es siempre false si el recolector ${nombre}`, async (t) => {
      const entorno = crearEntorno(t, config);
      const padres = [0, 1, PID_REAL];
      for (const i of padres.keys()) entorno.environ(9_100_001 + i, `${MARCA}=1\0`);
      entorno.salidaPs(padres.map((ppid, i) => `${9_100_001 + i} ${ppid} 5 node node a.js`));
      const observador = lanzarObservador(t, entorno, { previos: ['--import', enLinux] });
      await observador.esperarPasada();
      const final = await observador.terminar();
      assert.deepEqual(final.map((p) => p.huerfano), [false, false, false]);
      assert.deepEqual(final.map((p) => p.sinRecolector), Array(3).fill(seSabe ? undefined : true));
      for (const p of observador.pasadas().flat()) assert.equal('sinRecolector' in p, false);
    });
  }

  // Sin la variable de prueba, con `ps`, `getconf`, `sh` y /proc redirigidos por una precarga.
  // Con `darwin`, el observador cree que corre en macOS: ahi no se avisa.
  for (const [nombre, sh, esperado, sinAviso, plataforma = 'linux'] of [
    ['escribe el PID', '1\n', true, true],
    ['no escribe nada', '', false, false],
    ['no escribe nada, en macOS', '', false, true, 'darwin'],
    ['no escribe un numero', 'abc\n', false, false],
    ['escribe 0', '0\n', false, false],
    ['escribe el PID de quien lanzo al observador', `${PID_REAL}\n`, false, true],
    ['falla', null, false, false],
  ]) {
    test(`el recolector sale de un sh que corre una vez, con 3 s de limite: ${nombre}`, async (t) => {
      const entorno = crearEntorno(t);
      const padres = [1, 0, PID_REAL];
      for (const i of padres.keys()) entorno.environ(801 + i, `${MARCA}=1\0`);
      const registro = path.join(entorno.dir, 'sh.txt');
      const precarga = path.join(entorno.dir, 'precarga.cjs');
      const filas = padres.map((ppid, i) => `${801 + i} ${ppid} 5 node node a.js`).join('\n');
      fs.writeFileSync(
        precarga,
        `const fs = require('node:fs');
        const cp = require('node:child_process');
        Object.defineProperty(process, 'platform', { value: ${JSON.stringify(plataforma)} });
        const leer = fs.readFileSync;
        fs.readFileSync = (ruta, ...resto) =>
          leer(String(ruta).startsWith('/proc/') ? ${JSON.stringify(entorno.procRaiz)} + ruta.slice(5) : ruta, ...resto);
        cp.execFileSync = (cmd, args, opciones) => {
          if (cmd === 'ps') return ${JSON.stringify(filas)};
          if (cmd !== 'sh') return '100';
          fs.appendFileSync(${JSON.stringify(registro)}, JSON.stringify([args, opciones.timeout]) + '\\n');
          if (${sh === null}) throw new Error('sin sh');
          return ${JSON.stringify(sh)};
        };`,
      );
      const final = await fotoFinal(t, entorno, {
        env: { CICLO_OBSERVADOR_UNIX_PRUEBA: '' },
        previos: ['-r', precarga],
      });
      assert.deepEqual(final.map((p) => p.huerfano), [esperado, false, false]);
      assert.deepEqual(final.map((p) => p.sinRecolector), Array(3).fill(sinAviso ? undefined : true));
      // Un sh lanza el guion en otro, con su propio PID, y termina.
      const llamadas = fs.readFileSync(registro, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      assert.deepEqual(llamadas, [[['-c', 'sh -c "$1" x $$ & exit 0', 'x', GUION_RECOLECTOR], 3000]]);
    });
  }
});

describe('Observador de Unix: la lista de ps', () => {
  test('pide el comando entero, de ultimo y en UTF-8, sin perder el resto del entorno', async (t) => {
    const entorno = crearEntorno(t);
    const registro = path.join(entorno.dir, 'ps.json');
    const ps = path.join(entorno.dir, 'ps.mjs');
    fs.writeFileSync(
      ps,
      `import fs from 'node:fs';
      const { LC_ALL, AJENA } = process.env;
      fs.writeFileSync(${JSON.stringify(registro)}, JSON.stringify([process.argv.slice(2), LC_ALL, AJENA]));
      console.log('7 1 5 node node a.js');`,
    );
    fs.writeFileSync(entorno.config, JSON.stringify({ procRaiz: entorno.procRaiz, ps, clkTck: '100' }));
    await fotoFinal(t, entorno, { env: { LC_ALL: 'C', AJENA: 'si' } });
    assert.deepEqual(JSON.parse(fs.readFileSync(registro, 'utf8')), [
      ['-ww', '-eo', 'pid=,ppid=,etimes=,comm=,args='],
      'C.UTF-8',
      'si',
    ]);
  });

  test('lee enteros los comandos largos y con tildes, y no se rompe con una linea rara', async (t) => {
    const entorno = crearEntorno(t);
    entorno.salidaPs([
      `  601     1     5 node            ${LARGO}`,
      '  602     1     5 vacio',
      '  603     1     5 vacio           ',
      '  604     1     5 node <defunct>  [node] <defunct>',
      '  605     1     5 node            node a.js 77',
      'esto no es un proceso',
      'aviso: 700 1 5 node a',
      'x 1 5 node a',
      '7 x 5 node a',
      '7 1 x node a',
      '7 1 5 node a\rb',
      '',
      '  606   601  1000 node            node b.js',
    ]);
    const antes = Date.now();
    const final = await fotoFinal(t, entorno);
    const despues = Date.now();
    assert.deepEqual(
      final.map((p) => [p.pid, p.ppid, p.nombre, p.comando]),
      [
        [601, 1, 'node', LARGO],
        [602, 1, 'vacio', ''],
        [603, 1, 'vacio', ''],
        [604, 1, 'node', '<defunct>  [node] <defunct>'],
        [605, 1, 'node', 'node a.js 77'],
        [606, 601, 'node', 'node b.js'],
      ],
    );
    assert.equal(parsearListaProcesos(JSON.stringify(final)).length, 6);
    assert.ok(final[5].inicioMs >= antes - 1_000_000 && final[5].inicioMs <= despues - 1_000_000);
  });

  test('una lista de mas de 1 MB llega entera, en la foto final y mientras el observador corre', async (t) => {
    const entorno = crearEntorno(t);
    // ps-falso.mjs sale con process.exit, que en Linux le corta la salida.
    const ps = path.join(entorno.dir, 'ps.mjs');
    const larga = path.join(entorno.dir, 'larga.txt');
    fs.writeFileSync(
      ps,
      `import fs from 'node:fs';
      const larga = ${JSON.stringify(larga)};
      process.stdout.write(fs.existsSync(larga) ? fs.readFileSync(larga) : '600 1 5 node node a.js');`,
    );
    fs.writeFileSync(entorno.config, JSON.stringify({ procRaiz: entorno.procRaiz, ps, clkTck: '100' }));
    const observador = lanzarObservador(t, entorno);
    await observador.esperarPasada((lista) => lista.length === 1);
    const filas = Array.from({ length: 4000 }, (_, i) => `${10_000 + i} 1 5 node ${LARGO} ${i}`);
    fs.writeFileSync(`${larga}.tmp`, filas.join('\n'));
    fs.renameSync(`${larga}.tmp`, larga);
    await observador.esperarPasada((lista) => lista.length === filas.length);
    assert.equal(observador.sigueVivo(), true);
    const final = await observador.terminar();
    assert.ok(JSON.stringify(final).length > 1024 * 1024);
    assert.deepEqual(
      final.map((p) => p.comando),
      filas.map((_, i) => `${LARGO} ${i}`),
    );
  });
});

// Cambia variables de entorno de este proceso mientras corre `cuerpo`.
async function conVariables(variables, cuerpo) {
  const previas = Object.fromEntries(Object.keys(variables).map((k) => [k, process.env[k]]));
  const poner = (valores) => {
    for (const [k, valor] of Object.entries(valores)) {
      if (valor === undefined) delete process.env[k];
      else process.env[k] = valor;
    }
  };
  poner(variables);
  try {
    return await cuerpo();
  } finally {
    poner(previas);
  }
}

// Llama a `cuerpo` con otro process.platform; solo dura la parte sincrona.
function comoSiFuera(plataforma, cuerpo) {
  const previa = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...previa, value: plataforma });
  try {
    return cuerpo();
  } finally {
    Object.defineProperty(process, 'platform', previa);
  }
}

describe('Observador de Unix: la marca del ciclo', () => {
  // Entorno con el que ejecutarProcesoConLimite lanza un proceso, y las marcas nuevas que trae.
  async function entornoLanzado(plataforma, opciones = {}) {
    const res = await comoSiFuera(plataforma, () =>
      ejecutarProcesoConLimite({
        cmd: process.execPath,
        args: ['-e', 'console.log(JSON.stringify(process.env))'],
        limiteMs: 20000,
        ...opciones,
      }),
    );
    assert.equal(res.exitCode, 0, res.stderr);
    const env = JSON.parse(res.stdout);
    return { env, marcas: Object.keys(env).filter((k) => /^CICLO_MARCA_/i.test(k) && !(k in process.env)) };
  }

  test('fuera de Windows va en el entorno, con env y sin el, y no cambia ni process.env ni el env recibido', async () => {
    await conVariables({ VARIABLE_AJENA: 'heredada' }, async () => {
      const antes = { ...process.env };
      const sinEnv = await entornoLanzado('linux');
      assert.equal(sinEnv.marcas.length, 1);
      assert.match(sinEnv.marcas[0], /^CICLO_MARCA_[0-9a-f]{32}$/);
      assert.equal(sinEnv.env[sinEnv.marcas[0]], '1');
      assert.equal(sinEnv.env.VARIABLE_AJENA, 'heredada');

      const recibido = Object.freeze({ PATH: process.env.PATH, SystemRoot: process.env.SystemRoot ?? '', PROPIA: 'si' });
      const conEnv = await entornoLanzado('linux', { env: recibido });
      assert.deepEqual(conEnv.marcas, sinEnv.marcas);
      assert.equal(conEnv.env.PROPIA, 'si');
      assert.equal('VARIABLE_AJENA' in conEnv.env, false);
      assert.deepEqual({ ...process.env }, antes);
    });
  });

  test('en Windows no se pone, y el env recibido llega igual', async () => {
    assert.deepEqual((await entornoLanzado('win32')).marcas, []);
    const env = { ...process.env, PROPIA: 'si' };
    const conEnv = await entornoLanzado('win32', { env });
    assert.deepEqual(conEnv.marcas, []);
    assert.equal(conEnv.env.PROPIA, 'si');
  });

  test('el observador busca la misma marca que se puso, y finalizar entrega el campo', async (t) => {
    const { marcas } = await entornoLanzado('linux');
    const entorno = crearEntorno(t, { recolector: 1 });
    entorno.environ(9_100_001, `${marcas[0]}=1\0`);
    entorno.environ(9_100_002, `${MARCA}=1\0`);
    entorno.salidaPs(['9100001 1 5 node node a.js', '9100002 1 5 node node b.js']);
    const variables = { CICLO_PROCESOS_CMD: undefined, CICLO_OBSERVADOR_UNIX_PRUEBA: entorno.config };
    const observador = await conVariables(variables, () => comoSiFuera('linux', () => iniciarObservadorProcesos(100)));
    t.after(() => observador.detener());
    const final = await observador.finalizar();
    assert.deepEqual(final?.map((p) => [p.pid, p.huerfano]), [[9_100_001, true], [9_100_002, false]], observador.motivo());
  });

  test('un observador puesto con CICLO_PROCESOS_CMD recibe solo la ruta de disparo y el intervalo', async (t) => {
    const { dir } = crearEntorno(t);
    const falso = path.join(dir, 'observador.mjs');
    fs.writeFileSync(
      falso,
      `import fs from 'node:fs';
      const [disparo, ...resto] = process.argv.slice(2);
      const espera = setInterval(() => {
        if (!fs.existsSync(disparo)) return;
        clearInterval(espera);
        const nombre = JSON.stringify(resto);
        console.log('FINAL ' + JSON.stringify([{ pid: 7, ppid: 1, nombre, comando: '', inicioMs: 1 }]));
      }, 20);`,
    );
    const observador = await conVariables({ CICLO_PROCESOS_CMD: falso }, () =>
      comoSiFuera('linux', () => iniciarObservadorProcesos(100)),
    );
    t.after(() => observador.detener());
    assert.deepEqual((await observador.finalizar())?.map((p) => p.nombre), ['["100"]'], observador.motivo());
  });
});

describe('Observador de Unix: Linux de verdad', { skip: process.platform !== 'linux' }, () => {
  // Corre `cuerpo` con el observador real y devuelve la foto final.
  async function observarDeVerdad(t, cuerpo, variables = {}) {
    const limpias = { CICLO_PROCESOS_CMD: undefined, CICLO_OBSERVADOR_UNIX_PRUEBA: undefined };
    const observador = await conVariables({ ...limpias, ...variables }, () => iniciarObservadorProcesos(100));
    t.after(() => observador.detener());
    await cuerpo();
    const final = await observador.finalizar();
    assert.ok(final, observador.motivo());
    return final;
  }

  // Los PID que escribe `res`, uno por linea. Los lanzo la prueba y los cierra al terminar.
  function pidsDe(t, salida) {
    const pids = salida.trim().split('\n').map(Number);
    const valido = (pid) => Number.isInteger(pid) && pid > 1;
    t.after(() => {
      for (const pid of pids.filter(valido)) {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // Ya termino
        }
      }
    });
    assert.ok(pids.every(valido), salida);
    return pids;
  }

  // Un sh lanza un sleep, escribe su PID y termina: el sleep queda huerfano.
  const DEJAR_HUERFANO = 'sleep 60 >/dev/null 2>&1 & echo $!';

  test('un huerfano lanzado por el ciclo, tambien por medio de sh -c, sale con huerfano: true', async (t) => {
    let pids;
    const final = await observarDeVerdad(t, async () => {
      const directo = await ejecutarProcesoConLimite({ cmd: 'sh', args: ['-c', DEJAR_HUERFANO], limiteMs: 10000 });
      const cmd = `sh -c '${DEJAR_HUERFANO}'`;
      const porTerminal = await ejecutarProcesoConLimite({ cmd, shell: true, limiteMs: 10000 });
      pids = pidsDe(t, directo.stdout + porTerminal.stdout);
    });
    assert.equal(pids.length, 2);
    for (const pid of pids) assert.equal(final.find((p) => p.pid === pid)?.huerfano, true, `PID ${pid}`);
    for (const p of final) assert.deepEqual([typeof p.huerfano, p.inicioExacto, p.sinRecolector], ['boolean', true, undefined]);
  });

  test('sin la marca, o con ella y el padre vivo, sale con huerfano: false', async (t) => {
    let ajeno;
    let conPadre;
    const final = await observarDeVerdad(t, async () => {
      const lanzar = async (args, env) => {
        const hijo = spawn('sh', args, { env, stdio: ['ignore', 'pipe', 'inherit'] });
        const [primero] = await hijo.stdout.setEncoding('utf8').take(1).toArray();
        return pidsDe(t, primero);
      };
      [ajeno] = await lanzar(['-c', DEJAR_HUERFANO], process.env);
      // `$$` es el padre, que espera a su hijo.
      const res = await ejecutarProcesoConLimite({ cmd: 'env', args: [], limiteMs: 10000 });
      const [marca] = res.stdout.split('\n').filter((l) => /^CICLO_MARCA_/.test(l) && !(l.split('=')[0] in process.env));
      const env = { ...process.env, [marca.split('=')[0]]: '1' };
      [conPadre] = await lanzar(['-c', 'sleep 60 >/dev/null 2>&1 & printf "%s\\n%s\\n" $! $$; wait'], env);
    });
    for (const pid of [ajeno, conPadre]) {
      assert.equal(final.find((p) => p.pid === pid)?.huerfano, false, `PID ${pid}`);
    }
  });

  test('el recolector es el padre que recibe un huerfano real, aunque el suyo tarde en terminar', (t) => {
    const [huerfano] = pidsDe(t, execFileSync('sh', ['-c', DEJAR_HUERFANO], { encoding: 'utf8' }));
    const esperado = execFileSync('ps', ['-o', 'ppid=', '-p', String(huerfano)], { encoding: 'utf8' }).trim();
    const recolector = (final) =>
      execFileSync('sh', ['-c', `echo $$; sh -c "$1" x $$ & ${final}`, 'x', GUION_RECOLECTOR], { encoding: 'utf8' }).trim().split('\n');
    assert.match(esperado, /^[1-9]\d*$/);
    for (const final of ['exit 0', 'sleep 0.3']) {
      const [padre, pid] = recolector(final);
      assert.notEqual(pid, padre, final);
      assert.equal(pid, esperado, final);
    }
  });

  test('el comando llega entero con COLUMNS y sin locale, con mas de 200 caracteres y tildes', async (t) => {
    const hijo = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', LARGO], { stdio: 'ignore' });
    t.after(() => hijo.kill('SIGKILL'));
    const variables = { COLUMNS: '40', LANG: undefined, LC_ALL: undefined };
    const final = await observarDeVerdad(t, async () => {}, variables);
    const comando = final.find((p) => p.pid === hijo.pid)?.comando;
    assert.ok(comando?.endsWith(LARGO), comando);
  });
});
