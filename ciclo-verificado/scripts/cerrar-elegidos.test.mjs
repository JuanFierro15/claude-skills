// Pruebas del cierre de los elegidos al terminar un turno (issue 120): cada uno se
// cierra solo si el que tiene ahora su PID es el mismo proceso de la foto.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';

import {
  cerrarElegidos,
  ejecutarProcesoConLimite,
  iniciarObservadorProcesos,
  matarArbolUnix,
  parsearListaProcesos,
} from './lib/procesos.mjs';

const EN_WINDOWS = process.platform === 'win32';

function vivo(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

async function esperarA(condicion, limiteMs = 5000) {
  const limite = Date.now() + limiteMs;
  while (!condicion() && Date.now() < limite) await new Promise((resolve) => setTimeout(resolve, 20));
  return condicion();
}

const ESPERAR = 'setInterval(() => {}, 1000)';

function lanzar(t, codigo = ESPERAR) {
  const hijo = spawn(process.execPath, ['-e', codigo], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  t.after(() => hijo.kill('SIGKILL'));
  return hijo;
}

// Un proceso con un hijo que sigue vivo si muere su padre.
async function lanzarConHijo(t) {
  const padre = lanzar(
    t,
    `const hijo = require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(ESPERAR)}], { detached: true, stdio: 'ignore', windowsHide: true });
    console.log(hijo.pid); ${ESPERAR}`,
  );
  const [linea] = await padre.stdout.setEncoding('utf8').take(1).toArray();
  const hijo = Number(linea);
  t.after(() => {
    if (vivo(hijo)) process.kill(hijo, 'SIGKILL');
  });
  return [padre.pid, hijo];
}

// La foto final del observador real, con los `pids` en el orden pedido.
async function foto(...pids) {
  const previo = process.env.CICLO_PROCESOS_CMD;
  delete process.env.CICLO_PROCESOS_CMD;
  try {
    const observador = iniciarObservadorProcesos(1000);
    const finales = await observador.finalizar();
    return pids.map((pid) => {
      const proceso = finales?.find((p) => p.pid === pid);
      assert.ok(proceso, `${pid}: ${observador.motivo()}`);
      return proceso;
    });
  } finally {
    if (previo !== undefined) process.env.CICLO_PROCESOS_CMD = previo;
  }
}

const otraHora = (proceso, n) =>
  EN_WINDOWS ? { ...proceso, inicioMs: proceso.inicioMs + n } : { ...proceso, ticks: proceso.ticks + n };

describe('cerrarElegidos con procesos reales', { skip: !EN_WINDOWS && process.platform !== 'linux' }, () => {
  test('cierra el primero y el ultimo, y deja vivo al del medio porque su PID es de otro; repetir no cierra nada', async (t) => {
    const hijos = [lanzar(t), lanzar(t), lanzar(t), lanzar(t)];
    const [a, b, c, d] = await foto(...hijos.map((h) => h.pid));
    // Una unidad de diferencia a cada lado, la minima que se distingue.
    const elegidos = [a, otraHora(b, 1), otraHora(c, -1), d];
    assert.deepEqual(cerrarElegidos(elegidos), ['cerrado', 'termino', 'termino', 'cerrado']);
    assert.equal(await esperarA(() => !vivo(a.pid) && !vivo(d.pid)), true);
    assert.deepEqual([vivo(b.pid), vivo(c.pid)], [true, true]);
    assert.deepEqual(cerrarElegidos(elegidos), ['termino', 'termino', 'termino', 'termino']);
    assert.deepEqual([vivo(b.pid), vivo(c.pid)], [true, true]);
  });

  test('padre e hijo elegidos salen cerrados en cualquier orden', async (t) => {
    for (const alReves of [false, true]) {
      const pids = await lanzarConHijo(t);
      const elegidos = await foto(...(alReves ? pids.toReversed() : pids));
      assert.deepEqual(cerrarElegidos(elegidos), ['cerrado', 'cerrado'], `al reves: ${alReves}`);
      assert.equal(await esperarA(() => !pids.some(vivo)), true);
    }
  });

  test('cierra tambien al hijo que no fue elegido, y no lo toca si el padre ya no es el mismo', async (t) => {
    const [padre, hijo] = await lanzarConHijo(t);
    const [elegido] = await foto(padre);
    assert.deepEqual(cerrarElegidos([otraHora(elegido, 1)]), ['termino']);
    assert.deepEqual([vivo(padre), vivo(hijo)], [true, true]);
    assert.deepEqual(cerrarElegidos([elegido]), ['cerrado']);
    assert.equal(await esperarA(() => !vivo(padre) && !vivo(hijo)), true);
  });

  test('sin elegidos no lanza nada', () => {
    const nunca = () => assert.fail('no debia llamarse');
    assert.deepEqual(cerrarElegidos([], { ejecutar: nunca, sistema: { listar: nunca } }), []);
  });
});

describe('cerrarElegidos en Windows si PowerShell falla', { skip: !EN_WINDOWS }, () => {
  const elegidos = [1, 2, 3].map((n) => ({ pid: 9_000_000 + n, inicioMs: 1000 + n }));

  test('sin respuesta quedan como vivos, y lo que alcanzo a contestar vale', () => {
    const conSalida = (stdout) => cerrarElegidos(elegidos, { ejecutar: () => ({ status: null, stdout }) });
    assert.deepEqual(conSalida(null), ['vivo', 'vivo', 'vivo']);
    assert.deepEqual(conSalida(''), ['vivo', 'vivo', 'vivo']);
    assert.deepEqual(conSalida('termino 9000003 1003\r\ncerrado 9000001 1001\r\n'), ['cerrado', 'vivo', 'termino']);
    // Una linea cortada o de otra hora no cuenta.
    assert.deepEqual(conSalida('cerrado 9000001 1002\r\ncerrado 9000002 100'), ['vivo', 'vivo', 'vivo']);
  });

  test('espera a PowerShell un tiempo que crece con los elegidos', () => {
    const limites = [];
    const ejecutar = (_cmd, _args, { timeout }) => {
      limites.push(timeout);
      return { stdout: '' };
    };
    cerrarElegidos(elegidos.slice(0, 1), { ejecutar });
    cerrarElegidos(elegidos, { ejecutar });
    assert.deepEqual(limites, [33_000, 39_000]);
  });

  test('uno que no se deja abrir queda como vivo, y el que le sigue se cierra', async (t) => {
    const [normal] = await foto(lanzar(t).pid);
    // El PID 4 es el sistema: no se abre ni con permisos de administrador. El otro es
    // un PID que PowerShell no puede leer.
    const elegidos = [{ pid: 4, inicioMs: 1 }, { pid: 3_000_000_000, inicioMs: 1 }, normal];
    assert.deepEqual(cerrarElegidos(elegidos), ['vivo', 'vivo', 'cerrado']);
  });

  test('uno que no se deja abrir pero si da su hora de inicio tambien queda como vivo', (t) => {
    const buscar = `foreach ($p in [Diagnostics.Process]::GetProcesses()) {
      if ($null -eq $p.Handle -and $null -ne $p.StartTime) { $p.Id }
    }`;
    const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', buscar], { encoding: 'utf8', windowsHide: true });
    const pids = res.stdout.split(/\s+/).filter(Boolean).map(Number);
    if (pids.length === 0) return t.skip('en este equipo no hay ninguno');
    // Con una hora que no es la suya: aunque fallara la comprobacion, no se cierra.
    const estados = cerrarElegidos(pids.map((pid) => ({ pid, inicioMs: 1 })));
    // Son procesos del equipo: alguno pudo terminar mientras tanto.
    const siguen = pids.map((pid, i) => [pid, estados[i]]).filter(([pid]) => vivo(pid));
    assert.deepEqual(siguen, siguen.map(([pid]) => [pid, 'vivo']));
  });

  test('si taskkill no lo cierra, queda como vivo', async (t) => {
    const hijo = lanzar(t);
    const elegidos = await foto(hijo.pid);
    const sinPath = Object.fromEntries(Object.entries(process.env).filter(([clave]) => !/^path$/i.test(clave)));
    const powershell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const ejecutar = (_cmd, args, opciones) =>
      spawnSync(powershell, args, { ...opciones, env: { ...sinPath, PATH: os.tmpdir() } });
    assert.deepEqual(cerrarElegidos(elegidos, { ejecutar }), ['vivo']);
    assert.equal(vivo(hijo.pid), true);
    assert.deepEqual(cerrarElegidos(elegidos), ['cerrado']);
  });
});

describe('cerrarElegidos en Unix con un sistema simulado', () => {
  // Cada proceso es `{ pid, ppid, estado, inicio }`; `alListar(n, vivos)` cambia los
  // vivos antes de la lista n, o la reemplaza si devuelve algo.
  function equipo(procesos, { alListar = () => undefined, rechaza = [] } = {}) {
    const vivos = new Map(procesos.map((p) => [p.pid, { ppid: 1, estado: 'S', inicio: 500, ...p }]));
    const senales = [];
    let listas = 0;
    let reloj = 0;
    const sistema = {
      pidPropio: 50,
      ahora: () => reloj,
      pausa: (ms) => {
        reloj += ms;
      },
      listar: () => {
        listas += 1;
        reloj += 1;
        const forzada = alListar(listas, vivos);
        return forzada === undefined ? [...vivos.values()].map((p) => ({ ...p })) : forzada;
      },
      senal: (pid, nombre) => {
        const proceso = vivos.get(pid);
        if (!proceso) throw Object.assign(new Error('no existe'), { code: 'ESRCH' });
        if (rechaza.includes(pid)) throw Object.assign(new Error('sin permiso'), { code: 'EPERM' });
        senales.push([pid, nombre]);
        if (proceso.estado === 'Z') return;
        if (nombre === 'SIGSTOP') proceso.estado = 'T';
        if (nombre === 'SIGCONT') proceso.estado = 'S';
        if (nombre === 'SIGKILL') vivos.delete(pid);
      },
    };
    const cerrar = (elegidos) => {
      const previa = Object.getOwnPropertyDescriptor(process, 'platform');
      Object.defineProperty(process, 'platform', { ...previa, value: 'linux' });
      try {
        return cerrarElegidos(elegidos, { sistema });
      } finally {
        Object.defineProperty(process, 'platform', previa);
      }
    };
    return { cerrar, vivos, senales };
  }

  const elegido = (pid, ticks = 500) => ({ pid, inicioMs: 1000, ticks });

  test('compara los ticks exactos: con uno mas o uno menos no manda ninguna senal', () => {
    for (const ticks of [499, 501]) {
      const e = equipo([{ pid: 100 }, { pid: 101, ppid: 100 }]);
      assert.deepEqual(e.cerrar([elegido(100, ticks)]), ['termino']);
      assert.deepEqual(e.senales, []);
    }
    const e = equipo([{ pid: 100 }, { pid: 101, ppid: 100 }, { pid: 102 }]);
    assert.deepEqual(e.cerrar([elegido(100)]), ['cerrado']);
    assert.deepEqual([...e.vivos.keys()], [102]);
  });

  test('sin ticks en la foto, o sin poder leer la lista, queda vivo sin senales', () => {
    const e = equipo([{ pid: 100 }]);
    assert.deepEqual(e.cerrar([{ pid: 100, inicioMs: 1000 }]), ['vivo']);
    assert.deepEqual(e.cerrar([{ pid: 100, inicioMs: 1000, ticks: null }]), ['vivo']);
    const sinLista = equipo([{ pid: 100 }], { alListar: () => null });
    assert.deepEqual(sinLista.cerrar([elegido(100)]), ['vivo']);
    assert.deepEqual([...e.senales, ...sinLista.senales], []);
  });

  test('si la lista falla despues de comprobarlo, lo suelta y queda vivo', () => {
    const e = equipo([{ pid: 100 }], { alListar: (n) => (n > 1 ? null : undefined) });
    assert.deepEqual(e.cerrar([elegido(100)]), ['vivo']);
    assert.deepEqual(e.senales, [[100, 'SIGSTOP'], [100, 'SIGCONT']]);
  });

  test('si el PID cambia de dueño entre la comprobacion y el SIGSTOP, el nuevo se suelta y no se cierra', () => {
    const e = equipo([{ pid: 100 }], {
      alListar: (n, vivos) => {
        if (n === 2) vivos.set(100, { pid: 100, ppid: 1, estado: 'T', inicio: 900 });
      },
    });
    assert.deepEqual(e.cerrar([elegido(100)]), ['termino']);
    assert.deepEqual(e.senales, [[100, 'SIGSTOP'], [100, 'SIGCONT']]);
    assert.equal(e.vivos.get(100).estado, 'S');
  });

  test('uno que termina entre la comprobacion y el SIGSTOP sale como terminado', () => {
    const e = equipo([{ pid: 100 }], {
      alListar: (n, vivos) => {
        if (n !== 1) return undefined;
        const lista = [...vivos.values()];
        vivos.delete(100);
        return lista;
      },
    });
    assert.deepEqual(e.cerrar([elegido(100)]), ['termino']);
  });

  test('un zombi ya termino, y uno que rechaza las senales queda vivo', () => {
    const e = equipo([{ pid: 100, estado: 'Z' }, { pid: 101 }, { pid: 102 }], { rechaza: [101] });
    assert.deepEqual(e.cerrar([elegido(100), elegido(101), elegido(102)]), ['termino', 'vivo', 'cerrado']);
    assert.deepEqual([...e.vivos.keys()], [100, 101]);
  });

  test('un zombi que cuelga de otro elegido tampoco sale cerrado, en cualquier orden', () => {
    for (const alReves of [false, true]) {
      const e = equipo([{ pid: 100 }, { pid: 101, ppid: 100, estado: 'Z' }]);
      // Una senal a un zombi no falla y no cambia nada.
      const elegidos = [elegido(100), elegido(101)];
      const estados = e.cerrar(alReves ? elegidos.toReversed() : elegidos);
      assert.deepEqual(alReves ? estados.toReversed() : estados, ['cerrado', 'termino'], `al reves: ${alReves}`);
    }
  });

  test('el que cae con el arbol de otro sale cerrado; con otros ticks, no', () => {
    const e = equipo([{ pid: 100 }, { pid: 101, ppid: 100, inicio: 600 }]);
    assert.deepEqual(e.cerrar([elegido(100), elegido(101, 601), elegido(101, 600)]), ['cerrado', 'termino', 'cerrado']);
  });

  test('con `ps`, sin /proc, tolera hasta 3 s de diferencia', () => {
    const lstart = 'Sat Dec 26 10:00:10 2026';
    const inicio = new Date(2026, 11, 26, 10, 0, 10).getTime();
    for (const [diferencia, estado] of [[0, 'cerrado'], [3000, 'cerrado'], [-3000, 'cerrado'], [3001, 'termino'], [-3001, 'termino']]) {
      const e = equipo([{ pid: 100, inicio: lstart }]);
      assert.deepEqual(e.cerrar([{ pid: 100, inicioMs: inicio + diferencia }]), [estado], String(diferencia));
    }
    const ilegible = equipo([{ pid: 100, inicio: 'sin fecha' }]);
    assert.deepEqual(ilegible.cerrar([{ pid: 100, inicioMs: inicio }]), ['vivo']);
  });

  test('matarArbolUnix devuelve los que cerro, y ninguno si la raiz ya no existe', () => {
    const e = equipo([{ pid: 100 }, { pid: 101, ppid: 100, inicio: 600 }]);
    const base = { pausa: () => {}, ahora: () => 0, pidPropio: 50 };
    const listar = () => [...e.vivos.values()].map((p) => ({ ...p }));
    const senal = (pid, nombre) => {
      const proceso = e.vivos.get(pid);
      if (!proceso) throw Object.assign(new Error('no existe'), { code: 'ESRCH' });
      if (nombre === 'SIGSTOP') proceso.estado = 'T';
      if (nombre === 'SIGKILL') e.vivos.delete(pid);
    };
    assert.deepEqual(matarArbolUnix(100, { ...base, listar, senal }), [{ pid: 101, inicio: 600 }, { pid: 100, inicio: 500 }]);
    assert.deepEqual(matarArbolUnix(100, { ...base, listar, senal }), []);
    assert.deepEqual(matarArbolUnix(50, { ...base, listar, senal }), []);
  });
});

describe('Datos con los que se comprueba', () => {
  test('la foto conserva los ticks solo si son un entero', () => {
    const base = { pid: 7, ppid: 1, nombre: 'node', comando: '', inicioMs: 1 };
    const leer = (ticks) => parsearListaProcesos(JSON.stringify([{ ...base, ticks }]))[0];
    assert.equal(leer(1234).ticks, 1234);
    assert.equal(leer(0).ticks, 0);
    for (const ticks of [null, '1234', 1.5]) assert.equal('ticks' in leer(ticks), false, String(ticks));
  });

  test('la foto conserva sinRecolector solo si es true', () => {
    const base = { pid: 7, ppid: 1, nombre: 'node', comando: '', inicioMs: 1 };
    const leer = (extra) => parsearListaProcesos(JSON.stringify([{ ...base, ...extra }]))[0];
    assert.equal(leer({ sinRecolector: true }).sinRecolector, true);
    for (const sinRecolector of [false, 'true', 1, null]) {
      assert.equal('sinRecolector' in leer({ sinRecolector }), false, String(sinRecolector));
    }
  });

  test('ejecutarProcesoConLimite devuelve la hora de antes de lanzar, tambien si no arranca o vence', async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lanzado-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const casos = [
      { cmd: process.execPath, args: ['-e', 'console.log(Date.now() - Math.ceil(performance.now()))'] },
      { cmd: process.execPath, args: ['-e', ESPERAR], limiteMs: 300 },
      { cmd: path.join(dir, 'no-existe'), args: [] },
    ];
    const resultados = [];
    for (const caso of casos) {
      const antes = Date.now();
      const res = await ejecutarProcesoConLimite({ limiteMs: 20000, ...caso });
      assert.ok(res.lanzadoMs >= antes && res.lanzadoMs <= Date.now(), `${res.lanzadoMs} contra ${antes}`);
      resultados.push(res);
    }
    assert.ok(resultados[0].lanzadoMs <= Number(resultados[0].stdout) + 1, resultados[0].stdout);
    assert.equal(resultados[1].timedOut, true);
    assert.ok(resultados[1].finMs - resultados[1].lanzadoMs >= 300);
    assert.ok(resultados[2].spawnError);
  });
});
