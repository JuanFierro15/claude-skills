// Ataques del verificador al cierre del arbol en Linux y macOS (issue 86).
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { describe, test } from 'node:test';

import { ejecutarProcesoConLimite, listarProcesosUnix, matarArbolPid, matarArbolUnix } from '../lib/procesos.mjs';

// Generador determinista.
function azar(semilla) {
  let s = semilla >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('fuzz: con reusos, muertes, nacimientos y fallos al azar se cumplen las invariantes', () => {
  const problemas = [];
  const reusos = { raiz: 0, visto: 0, delArbol: 0, alCongelar: 0 };
  for (let semilla = 1; semilla <= 6000; semilla += 1) {
    const r = azar(semilla);
    const entero = (n) => Math.floor(r() * n);
    const vivos = new Map();
    let generacion = 0;
    let siguiente = 1000;
    let reloj = 0;
    // `propio` = instancia que pertenece al arbol de la raiz (desciende de ella al nacer).
    const poner = (pid, ppid, delArbol) => {
      generacion += 1;
      vivos.set(pid, { pid, ppid, estado: 'S', inicio: generacion, delArbol });
    };
    poner(1, 0, false);
    poner(50, 1, false);
    poner(90, 50, false);
    poner(100, 90, true);
    poner(200, 90, false);
    poner(201, 200, false);
    for (let i = 0, n = entero(8); i < n; i += 1) {
      const padres = [...vivos.values()].filter((p) => p.delArbol);
      poner(siguiente++, padres[entero(padres.length)].pid, true);
    }
    const senales = [];
    // Los del arbol que faltaron en una lista leida, con su `inicio`.
    const faltaron = new Map();
    let listas = 0;
    const ajenosMatados = [];
    const morir = (pid) => {
      vivos.delete(pid);
      for (const p of vivos.values()) if (p.ppid === pid) p.ppid = 1;
    };
    const conFallos = r() < 0.3;
    const lanzar = () => {
      if (conFallos && r() < 0.03) throw new Error('fallo');
    };
    matarArbolUnix(100, {
      pidPropio: 50,
      ahora: () => reloj,
      pausa: (ms) => {
        reloj += ms;
        lanzar();
      },
      listar: () => {
        reloj += entero(40);
        // Una lectura que falla no cambia el equipo: un reuso que nadie puede ver
        // queda en la ventana entre comprobar y cerrar, que no tiene remedio.
        if (conFallos && r() < 0.03) return null;
        lanzar();
        listas += 1;
        // Un PID que ya falto vuelve con otro proceso, a veces con el mismo `inicio`
        // (en macOS dura un segundo).
        for (const [pid, inicio] of faltaron) {
          if (vivos.has(pid) || r() < 0.5) continue;
          // Vuelve como un hijo nuevo del arbol: sigue descartado.
          const padres = [...vivos.values()].filter((p) => p.delArbol);
          if (pid !== 100 && padres.length && r() < 0.3) {
            poner(pid, padres[entero(padres.length)].pid, true);
            reusos.delArbol += 1;
            continue;
          }
          poner(pid, r() < 0.5 ? 1 : 200, false);
          if (r() < 0.5) vivos.get(pid).inicio = inicio;
          if (r() < 0.5) poner(siguiente++, pid, false);
          reusos.visto += 1;
        }
        const candidatos = [...vivos.values()].filter((p) => p.delArbol);
        if (candidatos.length && r() < 0.25) {
          const victima = candidatos[entero(candidatos.length)];
          morir(victima.pid);
          // La raiz reutilizada antes de la primera lista no se puede distinguir.
          if (r() < 0.6 && (victima.pid !== 100 || listas > 1)) {
            poner(victima.pid, r() < 0.5 ? 1 : 200, false);
            if (victima.pid === 100) reusos.raiz += 1;
          } else {
            faltaron.set(victima.pid, victima.inicio);
          }
        }
        const vivosArbol = [...vivos.values()].filter((p) => p.delArbol && p.estado !== 'T');
        if (vivosArbol.length && r() < 0.35) poner(siguiente++, vivosArbol[entero(vivosArbol.length)].pid, true);
        return [...vivos.values()].map(({ delArbol, ...p }) => p);
      },
      senal: (pid, nombre) => {
        // Termina entre la lista y la senal.
        if (nombre === 'SIGSTOP' && pid !== 100 && vivos.has(pid) && r() < 0.05) {
          faltaron.set(pid, vivos.get(pid).inicio);
          morir(pid);
          reusos.alCongelar += 1;
        }
        const p = vivos.get(pid);
        senales.push([pid, nombre, p?.delArbol]);
        if (!p) throw Object.assign(new Error('x'), { code: 'ESRCH' });
        if (nombre === 'SIGSTOP') p.estado = 'T';
        if (nombre === 'SIGCONT') p.estado = 'S';
        if (nombre === 'SIGKILL') {
          if (!p.delArbol) ajenosMatados.push(pid);
          morir(pid);
        }
      },
    });
    if (ajenosMatados.length) problemas.push(`semilla ${semilla}: SIGKILL a ajenos ${ajenosMatados}`);
    const congeladosVivos = [...vivos.values()].filter((p) => p.estado === 'T').map((p) => p.pid);
    if (congeladosVivos.length) problemas.push(`semilla ${semilla}: quedan congelados ${congeladosVivos}`);
    if (vivos.get(100)?.delArbol) problemas.push(`semilla ${semilla}: la raiz sigue viva`);
    if (senales.some(([pid]) => [1, 50, 90].includes(pid))) problemas.push(`semilla ${semilla}: senal a protegido`);
    for (const pid of new Set(senales.map(([otro]) => otro))) {
      const suyas = senales.filter(([otro]) => otro === pid).map(([, nombre]) => nombre);
      if (suyas.length > 2 || suyas[0] !== 'SIGSTOP') problemas.push(`semilla ${semilla}: ${pid} recibio ${suyas}`);
    }
    if (reloj > 2000) problemas.push(`semilla ${semilla}: tardo ${reloj}`);
  }
  assert.deepEqual(problemas.slice(0, 10), []);
  assert.ok(Object.values(reusos).every((veces) => veces > 100), JSON.stringify(reusos));
});

describe('procesos reales', { skip: process.platform === 'win32' ? 'solo Linux y macOS' : false }, () => {
  const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
  let n = 0;
  function marca(t) {
    n += 1;
    const m = `28.${process.pid}${n}9`;
    t.after(() => {
      for (const p of con(m)) {
        try {
          process.kill(p.pid, 'SIGKILL');
        } catch {
          // ya termino
        }
      }
    });
    return m;
  }
  function con(m) {
    const res = spawnSync('ps', ['-axo', 'pid=,ppid=,state=,args='], { encoding: 'utf8', maxBuffer: 1 << 25 });
    return res.stdout
      .split('\n')
      .filter((l) => l.includes(m))
      .map((l) => l.trim().split(/\s+/))
      .map(([pid, ppid, estado]) => ({ pid: Number(pid), ppid: Number(ppid), estado }))
      .filter((p) => !p.estado.startsWith('Z'));
  }
  async function hasta(m, cumple) {
    const limite = Date.now() + 8000;
    for (;;) {
      const l = con(m);
      if (cumple(l) || Date.now() > limite) return l;
      await esperar(20);
    }
  }

  test('ejecutarProcesoConLimite con shell, un hijo detenido, otro que ignora SIGTERM y un nieto en otra sesion', async (t) => {
    const m = marca(t);
    const cmd = `(trap "" TERM HUP; sleep ${m}) & setsid sh -c "sleep ${m} & wait" & sleep ${m} & kill -STOP $!; sleep ${m}`;
    const res = await ejecutarProcesoConLimite({ cmd, shell: true, limiteMs: 700 });
    assert.equal(res.timedOut, true);
    assert.deepEqual(await hasta(m, (l) => l.length === 0), []);
  });

  for (const [nombre, sistema] of [['/proc', {}], ['ps', { listar: (ms) => listarProcesosUnix(ms, { raizProc: '/no' }) }]]) {
    test(`arbol de 2000 procesos cerrado dentro del tope (${nombre})`, async (t) => {
      const m = marca(t);
      const raiz = spawn('sh', ['-c', `i=0; while [ $i -lt 2000 ]; do sleep ${m} & i=$((i+1)); done; wait`], { stdio: 'ignore' });
      await hasta(m, (l) => l.length === 2001);
      const inicio = performance.now();
      matarArbolUnix(raiz.pid, sistema);
      const gastado = performance.now() - inicio;
      t.diagnostic(`${nombre}: ${gastado.toFixed(0)} ms`);
      assert.ok(gastado < 2100, `${gastado}`);
      assert.deepEqual(await hasta(m, (l) => l.length === 0), []);
    });
  }

  test('el hermano en el mismo grupo no recibe SIGCONT ni SIGHUP', async (t) => {
    const m = marca(t);
    const codigo = `process.on('SIGCONT', () => console.log('CONT')); process.on('SIGHUP', () => console.log('HUP'));
      console.log('listo'); setTimeout(() => {}, 20000); // ${m}`;
    const hermano = spawn(process.execPath, ['-e', codigo], { stdio: ['ignore', 'pipe', 'ignore'] });
    let salida = '';
    hermano.stdout.on('data', (d) => (salida += d));
    const raiz = spawn('sh', ['-c', `sleep ${m} & sleep ${m} & wait`], { stdio: 'ignore' });
    await hasta(m, (l) => l.length === 4);
    await esperar(150);
    matarArbolPid(raiz.pid);
    matarArbolPid(raiz.pid);
    await esperar(300);
    const quedan = await hasta(m, (l) => l.length === 1);
    assert.deepEqual(quedan.map((p) => p.pid), [hermano.pid]);
    assert.equal(salida.trim(), 'listo');
  });

  test('la lista real de ps y la de /proc ven los mismos padres', () => {
    const porProc = new Map(listarProcesosUnix().map((p) => [p.pid, p]));
    const porPs = listarProcesosUnix(1000, { raizProc: '/no' });
    assert.ok(porPs.length > 0);
    assert.equal(porProc.get(process.pid).ppid, porPs.find((p) => p.pid === process.pid).ppid);
  });

  test('raiz ya muerta o inexistente no lanza', async () => {
    const hijo = spawn('true', { stdio: 'ignore' });
    await new Promise((r) => hijo.on('exit', r));
    assert.doesNotThrow(() => matarArbolPid(hijo.pid));
    assert.doesNotThrow(() => matarArbolPid(4194999));
  });
});
