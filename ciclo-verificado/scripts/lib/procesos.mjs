// Observador de procesos, cierre por turno y ejecucion con limite de tiempo.

import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { esObjetoPlano } from './comun.mjs';

const POLL_PROCESOS_MS_DEFECTO = 3000;

const REGLA_DESCENDIENTE = 'descendiente';

const REGLA_HUERFANO = 'huerfano';

const NOMBRES_NAVEGADOR_HEADLESS = new Set(['chrome', 'msedge', 'chromium', 'headless_shell']);

// Variable de entorno que heredan los procesos que lanza este ciclo. El nombre es
// unico para que un ciclo dentro de otro no borre la marca del de afuera, y va sin
// guiones porque `dash` descarta los nombres no validos.
const MARCA_CICLO = `CICLO_MARCA_${randomUUID().replaceAll('-', '')}`;

// Guion de `sh` que espera a que termine su padre, el PID `$1`, y escribe el nuevo.
export const GUION_RECOLECTOR = 'p=$1; while read -r _ _ _ q _ < /proc/$$/stat && [ "$q" = "$p" ]; do sleep 0.01; done; echo "$q"';

let contadorObservadores = 0;

/**
 * Resuelve cada cuantos milisegundos se observan los procesos del equipo.
 * Un valor ausente, no numerico, 0 o negativo usa 3000 por defecto.
 */
export function resolverPollProcesosMs(valor = process.env.CICLO_POLL_PROCESOS_MS) {
  if (valor === undefined || valor === null || valor === '') return POLL_PROCESOS_MS_DEFECTO;
  const numero = Number(valor);
  if (!Number.isFinite(numero) || numero <= 0) return POLL_PROCESOS_MS_DEFECTO;
  const entero = Math.floor(numero);
  return entero > 0 ? entero : POLL_PROCESOS_MS_DEFECTO;
}

function vistoMsValido(valor) {
  return typeof valor === 'number' && Number.isFinite(valor) && valor >= 0 ? valor : null;
}

function procesoValido(proceso) {
  return (
    esObjetoPlano(proceso) &&
    Number.isInteger(proceso.pid) &&
    proceso.pid >= 0 &&
    Number.isInteger(proceso.ppid) &&
    proceso.ppid >= 0 &&
    typeof proceso.nombre === 'string' &&
    typeof proceso.comando === 'string' &&
    typeof proceso.inicioMs === 'number' &&
    Number.isFinite(proceso.inicioMs) &&
    proceso.inicioMs >= 0
  );
}

/**
 * Parsea una lista de procesos como la escribe el observador: un JSON con un
 * arreglo (o un objeto si trae uno solo). Devuelve null si no se entiende.
 */
export function parsearListaProcesos(salida) {
  const texto = typeof salida === 'string' ? salida.trim() : '';
  if (!texto) return null;
  let valor;
  try {
    valor = JSON.parse(texto);
  } catch {
    return null;
  }
  if (valor === null || valor === undefined) return null;
  const lista = Array.isArray(valor) ? valor : [valor];
  if (lista.length === 0) return [];
  const procesos = [];
  for (const proceso of lista) {
    if (!procesoValido(proceso)) return null;
    procesos.push({
      pid: proceso.pid,
      ppid: proceso.ppid,
      nombre: proceso.nombre,
      comando: proceso.comando,
      inicioMs: proceso.inicioMs,
      vistoMs: vistoMsValido(proceso.vistoMs),
      ...(typeof proceso.huerfano === 'boolean' ? { huerfano: proceso.huerfano } : {}),
      ...(proceso.inicioExacto === true ? { inicioExacto: true } : {}),
      ...(Number.isSafeInteger(proceso.ticks) ? { ticks: proceso.ticks } : {}),
    });
  }
  return procesos;
}

function normalizarComparacion(texto) {
  return String(texto ?? '')
    .replace(/\\/g, '/')
    .toLowerCase();
}

function nombreSinExtension(nombre) {
  return String(nombre ?? '')
    .replace(/^.*[\\/]/, '')
    .replace(/\.exe$/i, '')
    .toLowerCase();
}

function esNavegadorHeadless(proceso) {
  if (!NOMBRES_NAVEGADOR_HEADLESS.has(nombreSinExtension(proceso.nombre))) return false;
  return String(proceso.comando ?? '').toLowerCase().includes('--headless');
}

// Indice de instancias por PID. La foto final cuenta como "visto vivo" en
// +Infinity: todo proceso de esa foto nacio antes de tomarla y seguia vivo
// despues del nacimiento de cualquier hijo de las listas. Una instancia que
// aparece varias veces conserva el vistoMs mas alto y el ppid de la primera vez:
// en Unix, al morir el padre cambia.
function indiceInstancias(vistos, finales) {
  const mapa = new Map();
  const agregar = (proceso, vistoMs) => {
    if (!procesoValido(proceso)) return;
    let instancias = mapa.get(proceso.pid);
    if (!instancias) {
      instancias = [];
      mapa.set(proceso.pid, instancias);
    }
    const existente = instancias.find((p) => p.inicioMs === proceso.inicioMs);
    if (!existente) {
      instancias.push({ ...proceso, vistoMs });
      return;
    }
    if (vistoMs === null) return;
    if (existente.vistoMs === null || vistoMs > existente.vistoMs) existente.vistoMs = vistoMs;
  };
  for (const proceso of vistos) agregar(proceso, vistoMsValido(proceso.vistoMs));
  for (const proceso of finales) agregar(proceso, Number.POSITIVE_INFINITY);
  return mapa;
}

// Instancia de `pid` con el inicioMs mas alto que no pase de `inicioMax`.
function instanciaMasNueva(mapa, pid, inicioMax) {
  const instancias = mapa.get(pid);
  if (!instancias) return null;
  let mejor = null;
  for (const proceso of instancias) {
    if (proceso.inicioMs > inicioMax) continue;
    if (!mejor || proceso.inicioMs > mejor.inicioMs) mejor = proceso;
  }
  return mejor;
}

// Ancestros del script: sin exigir vistoMs. Proteger de mas es el lado seguro,
// aunque el padre solo se haya visto en una pasada sin hora.
function buscarInstanciaAncestro(mapa, pid, inicioMax) {
  return instanciaMasNueva(mapa, pid, inicioMax);
}

// Regla estricta para descendientes: el padre es la instancia mas nueva de su
// ppid nacida antes o a la misma hora que el hijo y, ademas, tiene que haberse
// visto viva cuando el hijo nacio (vistoMs >= inicio del hijo). Si esa
// instancia no lo cumple no hay padre: una instancia mas vieja murio antes de
// que naciera la mas nueva.
function buscarInstanciaPadreVivo(mapa, pid, inicioMax) {
  const padre = instanciaMasNueva(mapa, pid, inicioMax);
  if (!padre || padre.vistoMs === null || padre.vistoMs < inicioMax) return null;
  return padre;
}

// La raiz del turno tambien puede morir y reutilizarse su PID. Un hijo directo
// cuenta solo si nacio antes o a la misma hora en que termino la raiz
// (`hastaMs`, la hora del evento `exit`). Si las listas traen una instancia mas
// nueva de `raizPid` nacida a esa hora o antes y no es la raiz verdadera (su
// ppid no es el del script), el padre es otro proceso y el hijo no es de la
// raiz. Tampoco lo es si la raiz verdadera nacio despues que el. Sin `hastaMs`
// valido no se enlaza: dejar un proceso vivo es el lado seguro.
function enlazaConLaRaiz(proceso, raizPid, mapa, hastaMs) {
  if (hastaMs === null || !Number.isFinite(hastaMs)) return false;
  if (proceso.inicioMs > hastaMs) return false;
  const instanciaRaiz = instanciaMasNueva(mapa, raizPid, proceso.inicioMs);
  if (instanciaRaiz && instanciaRaiz.ppid !== process.pid) return false;
  const instancias = mapa.get(raizPid) ?? [];
  return !instancias.some((p) => p.ppid === process.pid && p.inicioMs > proceso.inicioMs);
}

function pidAncestros(mapa) {
  const ancestros = new Set([process.pid]);
  // El padre del script se protege aunque las listas no traigan al script.
  if (Number.isInteger(process.ppid) && process.ppid > 0) ancestros.add(process.ppid);
  const instanciasVisitadas = new Set();
  let actual = buscarInstanciaAncestro(mapa, process.pid, Number.POSITIVE_INFINITY);
  for (let vueltas = 0; actual && actual.ppid > 0 && vueltas < 1000; vueltas += 1) {
    const clave = `${actual.pid}:${actual.inicioMs}`;
    if (instanciasVisitadas.has(clave)) break;
    instanciasVisitadas.add(clave);
    ancestros.add(actual.ppid);
    actual = buscarInstanciaAncestro(mapa, actual.ppid, actual.inicioMs);
  }
  return ancestros;
}

function esDescendienteDe(proceso, raizPid, mapa, desdeMs, hastaMs) {
  if (proceso.pid === raizPid) return false;
  // Con la hora exacta, su primera aparicion, con el padre que tenia antes de quedar
  // huerfano. Sin ella, dos procesos con el mismo PID pueden traer la misma hora, y se
  // queda el padre de la foto final: dejar un proceso vivo es el lado seguro.
  let actual = proceso;
  if (proceso.inicioExacto === true) {
    actual = mapa.get(proceso.pid).find((p) => p.inicioMs === proceso.inicioMs);
  }
  const visitados = new Set([`${proceso.pid}:${proceso.inicioMs}`]);
  for (let vueltas = 0; vueltas < 1000; vueltas += 1) {
    if (actual.ppid === raizPid) {
      // La raiz ya termino cuando se cierra y su PID tambien se reutiliza:
      // solo es hijo directo si nacio antes o a la misma hora en que termino.
      return enlazaConLaRaiz(actual, raizPid, mapa, hastaMs);
    }
    const padre = buscarInstanciaPadreVivo(mapa, actual.ppid, actual.inicioMs);
    if (!padre) return false;
    if (padre.inicioMs < desdeMs) return false;
    const clave = `${padre.pid}:${padre.inicioMs}`;
    if (visitados.has(clave)) return false;
    visitados.add(clave);
    actual = padre;
  }
  return false;
}

function padreSigueVivo(proceso, finales) {
  const padre = finales.find((p) => p.pid === proceso.ppid);
  return padre !== undefined && padre.inicioMs <= proceso.inicioMs;
}

// Despues de la ruta del repo solo puede venir un separador de ruta, una comilla,
// un espacio o el final del texto. Asi `convite` no coincide con `convite-worktrees`
// ni con `convite2`, aunque sean worktrees hermanos del mismo repo.
const LIMITES_RUTA_REPO = new Set(['', '/', '"', "'", ' ']);

function comandoNombraRutaDeRepo(comando, repoNormalizado) {
  if (!repoNormalizado) return false;
  const texto = normalizarComparacion(comando);
  let desde = 0;
  for (;;) {
    const indice = texto.indexOf(repoNormalizado, desde);
    if (indice === -1) return false;
    const siguiente = texto[indice + repoNormalizado.length] ?? '';
    if (LIMITES_RUTA_REPO.has(siguiente)) return true;
    desde = indice + 1;
  }
}

// En Unix lo dice el observador (`huerfano`): el `ppid` de un huerfano es el de un
// proceso vivo.
function esHuerfanoDeEsteRepo(proceso, finales, repoNormalizado) {
  const huerfano =
    typeof proceso.huerfano === 'boolean' ? proceso.huerfano : !padreSigueVivo(proceso, finales);
  if (!huerfano) return false;
  if (comandoNombraRutaDeRepo(proceso.comando, repoNormalizado)) {
    return true;
  }
  return esNavegadorHeadless(proceso);
}

/**
 * Elige, entre los procesos vivos al terminar un turno, los que nacieron desde
 * `desdeMs` y son descendientes de `raizPid` o huerfanos de este repositorio.
 * Un enlace padre-hijo exige que el padre se haya visto vivo cuando nacio el
 * hijo; `hastaMs` limita los hijos directos de la raiz a los nacidos antes o a
 * la misma hora en que la raiz termino. Un `hastaMs` ausente o invalido no
 * enlaza ningun hijo directo: dejar un proceso vivo es el lado seguro. Nunca
 * devuelve el proceso del script ni sus ancestros.
 */
export function elegirProcesosACerrar({ vistos, finales, raizPid, desdeMs, hastaMs, repo }) {
  const listaVistos = Array.isArray(vistos) ? vistos.filter(procesoValido) : [];
  const listaFinales = Array.isArray(finales) ? finales.filter(procesoValido) : [];
  const mapa = indiceInstancias(listaVistos, listaFinales);
  const ancestros = pidAncestros(mapa);
  const desde = typeof desdeMs === 'number' && Number.isFinite(desdeMs) ? desdeMs : 0;
  const hasta = typeof hastaMs === 'number' && Number.isFinite(hastaMs) ? hastaMs : null;
  const raiz = Number.isInteger(raizPid) && raizPid > 0 ? raizPid : null;
  const repoNormalizado = normalizarComparacion(repo).replace(/\/+$/, '');
  const elegidos = [];
  const yaElegidos = new Set();

  for (const proceso of listaFinales) {
    if (proceso.pid <= 0 || yaElegidos.has(proceso.pid)) continue;
    if (proceso.inicioMs < desde) continue;
    if (ancestros.has(proceso.pid)) continue;

    let regla = null;
    if (raiz !== null && esDescendienteDe(proceso, raiz, mapa, desde, hasta)) {
      regla = REGLA_DESCENDIENTE;
    } else if (esHuerfanoDeEsteRepo(proceso, listaFinales, repoNormalizado)) {
      regla = REGLA_HUERFANO;
    }
    if (regla !== null) {
      elegidos.push({ ...proceso, regla });
      yaElegidos.add(proceso.pid);
    }
  }
  return elegidos;
}

export function resolverLimiteMs(nombreEnv, minutos) {
  const crudo = process.env[nombreEnv];
  if (crudo !== undefined && crudo !== '') {
    const ms = Number(crudo);
    if (Number.isFinite(ms) && ms > 0) {
      return Math.min(Math.floor(ms), 2147483647);
    }
  }
  return Math.min(minutos * 60 * 1000, 2147483647);
}

/**
 * Milisegundos del primer aviso del supervisor (80 % de `timeoutMinutos`).
 */
export function msAvisoTiempo(timeoutMinutos) {
  return Math.floor(timeoutMinutos * 60000 * 0.8);
}

/**
 * Resuelve los milisegundos del aviso de tiempo: `CICLO_AVISO_TIEMPO_MS` si es
 * un numero finito mayor que 0, o `msAvisoTiempo(timeoutMinutos)`.
 */
export function resolverAvisoTiempoMs(timeoutMinutos, valor = process.env.CICLO_AVISO_TIEMPO_MS) {
  const ms = Number(valor);
  if (Number.isFinite(ms) && ms > 0) {
    return Math.min(Math.max(1, Math.floor(ms)), 2147483647);
  }
  return Math.min(msAvisoTiempo(timeoutMinutos), 2147483647);
}

// Tope del cierre completo y tiempo que se guarda, dentro de el, para mandar
// las ultimas senales.
const TOPE_CIERRE_UNIX_MS = 2000;

const MARGEN_CIERRE_UNIX_MS = 100;

const PAUSA_CIERRE_UNIX_MS = 10;

const TIMEOUT_PS_MS = 1000;

/**
 * Proceso `{ pid, ppid, estado, inicio }` a partir del contenido de
 * `/proc/<pid>/stat`, o null si no se entiende. `inicio` va en ticks.
 */
export function procesoDeStat(pid, texto) {
  const inicio = starttimeDeStat(texto);
  if (inicio === null) return null;
  const [estado, ppid] = texto.slice(texto.lastIndexOf(')') + 1).trim().split(/\s+/);
  if (!/^\d+$/.test(ppid)) return null;
  return { pid, ppid: Number(ppid), estado, inicio };
}

/**
 * Procesos de la salida de `ps -axo pid=,ppid=,state=,lstart=` con LC_ALL=C.
 * Una linea incompleta se ignora: una fecha cortada pareceria otro proceso.
 */
export function procesosDePs(salida) {
  const procesos = [];
  for (const linea of salida.split(/\r?\n/)) {
    const m =
      /^\s*([1-9]\d*)\s+(\d+)\s+(\S+)\s+([A-Z][a-z]{2}\s+[A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}\s+\d{4})\s*$/.exec(
        linea,
      );
    if (m) procesos.push({ pid: Number(m[1]), ppid: Number(m[2]), estado: m[3], inicio: m[4] });
  }
  return procesos;
}

// Vacia si no hay `/proc` y null si no se pudo leer completa: en
// `matarArbolUnix`, un proceso que falta en la lista se da por terminado.
function procesosDeProc(raizProc, limiteMs) {
  const limite = performance.now() + limiteMs;
  let nombres;
  try {
    nombres = fs.readdirSync(raizProc);
  } catch (err) {
    return err.code === 'ENOENT' ? [] : null;
  }
  const procesos = [];
  for (const nombre of nombres) {
    if (!/^[1-9]\d*$/.test(nombre)) continue;
    if (performance.now() > limite) return null;
    try {
      const proceso = procesoDeStat(Number(nombre), fs.readFileSync(`${raizProc}/${nombre}/stat`, 'utf8'));
      if (proceso) procesos.push(proceso);
    } catch (err) {
      // Termino mientras se leia la lista, o es de otro usuario
      if (!['ENOENT', 'ESRCH', 'EACCES', 'EPERM'].includes(err.code)) return null;
    }
  }
  return procesos;
}

/**
 * Lista los procesos del equipo con `/proc` o, si no hay (macOS), con `ps`.
 * Devuelve null si no se puede leer completa en `limiteMs`.
 */
export function listarProcesosUnix(limiteMs = TIMEOUT_PS_MS, { raizProc = '/proc', ps = ['ps'] } = {}) {
  const deProc = procesosDeProc(raizProc, limiteMs);
  if (deProc === null) return null;
  if (deProc.length > 0) return deProc;
  const [cmd, ...previos] = ps;
  const res = spawnSync(cmd, [...previos, '-axo', 'pid=,ppid=,state=,lstart='], {
    encoding: 'utf8',
    env: { ...process.env, LC_ALL: 'C' },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
    maxBuffer: 10 * 1024 * 1024,
    // Entero y mayor que 0: para spawnSync, 0 es sin limite.
    timeout: Math.max(1, Math.ceil(Math.min(limiteMs, TIMEOUT_PS_MS))),
    // Un `ps` que ignore SIGTERM retendria el cierre para siempre.
    killSignal: 'SIGKILL',
  });
  if (res.error || res.status !== 0) return null;
  const procesos = procesosDePs(res.stdout);
  return procesos.length > 0 ? procesos : null;
}

const SISTEMA_UNIX = {
  listar: listarProcesosUnix,
  senal: (pid, nombre) => process.kill(pid, nombre),
  // Monotono: un cambio de hora del equipo no alarga ni corta el tope.
  ahora: () => performance.now(),
  pausa: (ms) => {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  },
  pidPropio: process.pid,
};

// Descendientes de `pids` en una misma lista, sin pasar por los `excluidos`.
function descendientesUnix(lista, pids, excluidos) {
  const hijos = new Map();
  for (const proceso of lista) {
    const hermanos = hijos.get(proceso.ppid);
    if (hermanos) hermanos.push(proceso);
    else hijos.set(proceso.ppid, [proceso]);
  }
  const vistos = new Set([...pids, ...excluidos]);
  const cola = [...pids];
  const encontrados = [];
  for (const pid of cola) {
    for (const hijo of hijos.get(pid) ?? []) {
      if (vistos.has(hijo.pid)) continue;
      vistos.add(hijo.pid);
      cola.push(hijo.pid);
      encontrados.push(hijo);
    }
  }
  return encontrados;
}

function estaQuieto(proceso) {
  return /^[TZ]/.test(proceso.estado);
}

/**
 * Cierra `raizPid` y sus descendientes en Linux y macOS. Primero congela el
 * arbol y despues lo cierra: si se cerrara proceso por proceso, los hijos de
 * uno muerto pasarian al PID 1 y se perderia el rastro. Un huerfano aparece con
 * el `ppid` ya actualizado, asi que, a diferencia de Windows, los enlaces de una
 * misma lista valen sin comparar horas. No lanza y no deja nada congelado.
 *
 * Un PID es del arbol solo mientras cada lista lo trae con el mismo `inicio`. La
 * primera vez que falta, cambia o da ESRCH se descarta para siempre, porque
 * puede volver con otro proceso. Limites: un PID reutilizado con el mismo
 * `inicio` (un tick en Linux, un segundo en macOS), durante la lectura de una
 * lista o entre la ultima y el SIGKILL no se distingue, y la raiz se reconoce
 * desde la primera lista. Queda vivo lo que no se comprobo antes del tope (si no
 * hubo ninguna lista, todo menos la raiz) y lo que la lista no puede leer.
 *
 * Con `inicioRaiz` (el `inicio` de una lista anterior) la raiz tambien tiene que
 * comprobarse: si es otro proceso, o si no hubo ninguna lista, no se cierra.
 * Devuelve los que cerro, cada uno con su `pid` e `inicio`.
 */
export function matarArbolUnix(raizPid, sistema = {}, inicioRaiz = undefined) {
  const { listar, senal, ahora, pausa, pidPropio } = { ...SISTEMA_UNIX, ...sistema };
  if (!Number.isInteger(raizPid) || raizPid <= 0 || raizPid === pidPropio) return [];
  // Una senal que falla (ya termino, es de otro usuario) no frena a las demas.
  const enviar = (pid, nombre) => {
    try {
      senal(pid, nombre);
      return undefined;
    } catch (err) {
      return err?.code;
    }
  };
  if (enviar(raizPid, 'SIGSTOP') === 'ESRCH') return [];

  // Lo que sigue siendo del arbol, con la raiz primero. `comprobado`: salio en una
  // lista posterior a su SIGSTOP.
  const congelados = new Map([[raizPid, { inicio: inicioRaiz, comprobado: false }]]);
  const excluidos = new Set([pidPropio]);
  try {
    const limite = ahora() + TOPE_CIERRE_UNIX_MS - MARGEN_CIERRE_UNIX_MS;
    const descansar = () => pausa(Math.max(0, Math.min(PAUSA_CIERRE_UNIX_MS, limite - ahora())));
    let quietoAntes = false;
    for (let restante = limite - ahora(); restante > 0; restante = limite - ahora()) {
      const lista = listar(restante);
      if (lista === null) {
        descansar();
        continue;
      }
      const porPid = new Map(lista.map((proceso) => [proceso.pid, proceso]));
      let quieto = true;
      for (const [pid, congelado] of congelados) {
        const actual = porPid.get(pid);
        // Solo la raiz puede llegar sin `inicio`: es el de la primera lista.
        congelado.inicio ??= actual?.inicio;
        if (actual && actual.inicio === congelado.inicio) {
          congelado.comprobado = true;
          if (!estaQuieto(actual)) quieto = false;
          continue;
        }
        congelados.delete(pid);
        excluidos.add(pid);
        // Es la ultima senal que recibe: el SIGSTOP pudo alcanzar a quien tomo el PID.
        enviar(pid, 'SIGCONT');
      }
      // Se busca tambien desde los congelados: si su padre termino antes de
      // recibir la senal, ya no cuelgan de la raiz.
      for (const { pid, inicio } of descendientesUnix(lista, [...congelados.keys()], excluidos)) {
        if (enviar(pid, 'SIGSTOP') === 'ESRCH') excluidos.add(pid);
        else congelados.set(pid, { inicio, comprobado: false });
        quieto = false;
      }
      // La lista no es instantanea: un padre pudo lanzar un hijo que no salio en
      // ella y detenerse antes de que se leyera su estado. Solo vale una lista
      // que empezo con todos ya detenidos.
      if (quieto && quietoAntes) break;
      quietoAntes = quieto;
      descansar();
    }
  } catch {
    // Con lo comprobado hasta aqui se cierra igual
  }

  // De los hijos a la raiz: al morir un padre, el sistema puede despertar a los
  // hijos detenidos que queden en un grupo huerfano. Sin ninguna lista, solo
  // esta la raiz y se cierra sin comprobar, salvo que se esperara un `inicio`.
  const sinComprobar = [];
  const cerrados = [];
  for (const [pid, { inicio, comprobado }] of [...congelados].reverse()) {
    if (!comprobado && inicio !== undefined) sinComprobar.push(pid);
    else if (enviar(pid, 'SIGKILL') === undefined) cerrados.push({ pid, inicio });
  }
  for (const pid of sinComprobar) enviar(pid, 'SIGCONT');
  return cerrados;
}

export function matarArbolPid(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  } else {
    matarArbolUnix(pid);
  }
}

export function matarArbolProceso(child) {
  if (!child || child.pid === undefined) return;
  if (child.exitCode !== null || child.signalCode !== null) return;
  matarArbolPid(child.pid);
}

// Recibe por stdin una linea "<pid> <inicioMs>" por proceso y contesta cada una con
// `cerrado` o `termino` delante; sin respuesta, no se sabe o sigue vivo. Primero abre
// y comprueba todos: mientras un proceso esta abierto, Windows no le da su PID a otro.
// Sin permiso, Handle devuelve $null sin lanzar, y StartTime abriria otro.
const SCRIPT_CERRAR_ELEGIDOS = [
  '$abiertos = @()',
  '$dudosos = @()',
  "foreach ($linea in ([Console]::In.ReadToEnd() -split '\\n')) {",
  '  $linea = $linea.Trim()',
  '  if (-not $linea) { continue }',
  "  $partes = $linea -split ' '",
  '  try { $p = [Diagnostics.Process]::GetProcessById([int]$partes[0]) }',
  '  catch [ArgumentException] { [Console]::Out.WriteLine("termino $linea"); continue }',
  '  catch { continue }',
  '  try {',
  '    $abierto = $p.Handle',
  '    if ($null -eq $abierto -or $null -eq $p.StartTime) { $dudosos += $linea; continue }',
  '    $inicio = ([datetimeoffset]$p.StartTime).ToUnixTimeMilliseconds()',
  '    if ([string]$inicio -ceq $partes[1] -and -not $p.HasExited) { $abiertos += [pscustomobject]@{ p = $p; linea = $linea } }',
  '    else { [Console]::Out.WriteLine("termino $linea") }',
  '  } catch {}',
  '}',
  'foreach ($a in $abiertos) {',
  '  if (-not $a.p.HasExited) { taskkill.exe /PID $a.p.Id /T /F 2>&1 | Out-Null }',
  '  if ($a.p.WaitForExit(2000)) { [Console]::Out.WriteLine("cerrado $($a.linea)") }',
  '}',
  '# El que no se dejo abrir pudo terminar mientras tanto.',
  'foreach ($linea in $dudosos) {',
  "  try { $null = [Diagnostics.Process]::GetProcessById([int]($linea -split ' ')[0]) }",
  '  catch [ArgumentException] { [Console]::Out.WriteLine("termino $linea") }',
  '  catch {}',
  '}',
].join('\n');

// Arrancar PowerShell y, por cada proceso, `taskkill` y la espera a que termine.
const limiteCerrarElegidosMs = (cuantos) => 30000 + 3000 * cuantos;

function cerrarElegidosWindows(elegidos, ejecutar) {
  const linea = ({ pid, inicioMs }) => `${pid} ${inicioMs}`;
  const res = ejecutar('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT_CERRAR_ELEGIDOS], {
    input: elegidos.map((proceso) => `${linea(proceso)}\n`).join(''),
    encoding: 'utf8',
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
    timeout: limiteCerrarElegidosMs(elegidos.length),
  });
  // Si se corto a la mitad, lo que alcanzo a contestar vale.
  const respuestas = new Set((res.stdout ?? '').split(/\r?\n/));
  return elegidos.map((proceso) => {
    if (respuestas.has(`cerrado ${linea(proceso)}`)) return 'cerrado';
    return respuestas.has(`termino ${linea(proceso)}`) ? 'termino' : 'vivo';
  });
}

// `ps` da el inicio en segundos y `etimes` tambien: entre los dos pueden diferir 2 s y
// lo que tarda `ps`.
const TOLERANCIA_LSTART_MS = 3000;

// Si `actual`, de una lista de Unix, es el proceso de la foto. null si no hay con que
// compararlos.
function esElDeLaFoto(actual, proceso) {
  if (typeof actual.inicio === 'number') {
    return Number.isSafeInteger(proceso.ticks) ? actual.inicio === proceso.ticks : null;
  }
  const inicioMs = Date.parse(actual.inicio);
  return Number.isNaN(inicioMs) ? null : Math.abs(inicioMs - proceso.inicioMs) <= TOLERANCIA_LSTART_MS;
}

function cerrarElegidosUnix(elegidos, sistema) {
  const listar = sistema.listar ?? SISTEMA_UNIX.listar;
  const cerrados = [];
  const yaCerrado = (proceso) => cerrados.some((c) => c.pid === proceso.pid && esElDeLaFoto(c, proceso) === true);
  const buscar = (proceso) => {
    const lista = listar(TIMEOUT_PS_MS);
    if (lista === null) return { mismo: null };
    // Un zombi ya termino: solo falta que lo recojan.
    const actual = lista.find((p) => p.pid === proceso.pid && !p.estado.startsWith('Z'));
    return { actual, mismo: actual === undefined ? false : esElDeLaFoto(actual, proceso) };
  };
  return elegidos.map((proceso) => {
    // Cayo con el arbol de otro elegido.
    if (yaCerrado(proceso)) return 'cerrado';
    const antes = buscar(proceso);
    if (antes.mismo === false) return 'termino';
    if (antes.mismo === null) return 'vivo';
    cerrados.push(...matarArbolUnix(proceso.pid, sistema, antes.actual.inicio));
    if (yaCerrado(proceso)) return 'cerrado';
    return buscar(proceso).mismo === false ? 'termino' : 'vivo';
  });
}

/**
 * Cierra cada elegido de la foto final, con sus hijos, solo si el que tiene ahora ese
 * PID es el mismo proceso. Devuelve, en el mismo orden, `cerrado`, `termino` (ya no
 * existe: el PID esta libre o es de otro) o `vivo` (no se pudo comprobar o no se dejo
 * cerrar). `sistema` y `ejecutar` son para las pruebas.
 */
export function cerrarElegidos(elegidos, { sistema = {}, ejecutar = spawnSync } = {}) {
  if (elegidos.length === 0) return [];
  return process.platform === 'win32'
    ? cerrarElegidosWindows(elegidos, ejecutar)
    : cerrarElegidosUnix(elegidos, sistema);
}

function escaparComillasSimplesPowerShell(texto) {
  return String(texto).replace(/'/g, "''");
}

function cuerpoListaPowerShell() {
  return [
    'function ListaProcesos {',
    '  $vistoMs = [DateTimeOffset]::Now.ToUnixTimeMilliseconds()',
    '  $lista = @(Get-CimInstance Win32_Process | ForEach-Object {',
    '    [pscustomobject]@{',
    '      pid = [int]$_.ProcessId;',
    '      ppid = [int]$_.ParentProcessId;',
    '      nombre = [string]$_.Name;',
    '      comando = if ($_.CommandLine) { [string]$_.CommandLine } else { "" };',
    '      inicioMs = if ($_.CreationDate) { [long]([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } else { 0 };',
    '      vistoMs = [long]$vistoMs',
    '    }',
    '  })',
    '  return (ConvertTo-Json -InputObject $lista -Compress -Depth 3)',
    '}',
  ].join('\n');
}

function scriptObservadorPowerShell(pollMs, rutaDisparo) {
  const disparo = escaparComillasSimplesPowerShell(rutaDisparo);
  return `${cuerpoListaPowerShell()}
$trigger = '${disparo}'
$ErrorActionPreference = 'Stop'
while ($true) {
  $fin = [DateTimeOffset]::Now.AddMilliseconds(${pollMs})
  while ([DateTimeOffset]::Now -lt $fin) {
    if (Test-Path -LiteralPath $trigger) {
      [Console]::Out.WriteLine("FINAL " + (ListaProcesos))
      [Console]::Out.Flush()
      exit 0
    }
    Start-Sleep -Milliseconds 25
  }
  [Console]::Out.WriteLine((ListaProcesos))
  [Console]::Out.Flush()
}`;
}

// Las cuatro funciones siguientes se incrustan tal cual en el script del
// observador Unix (Function.prototype.toString), asi que no pueden usar nada
// de este modulo: el texto que corre en `node -e` es el mismo que se prueba.

/**
 * Campo 22 (`starttime`, en ticks desde el arranque) del contenido de
 * `/proc/<pid>/stat`, o null. El campo 2 (`comm`) puede traer espacios y
 * parentesis: los campos se cuentan desde el ultimo `)`. Despues de el viene
 * el campo 3, asi que `starttime` es el vigesimo contando desde el 3.
 */
export function starttimeDeStat(texto) {
  if (typeof texto !== 'string') return null;
  const corte = texto.lastIndexOf(')');
  if (corte === -1) return null;
  const campos = texto.slice(corte + 1).trim().split(/\s+/);
  if (!/^\d+$/.test(campos[19])) return null;
  const valor = Number(campos[19]);
  return Number.isSafeInteger(valor) ? valor : null;
}

/**
 * Milisegundos por tick a partir de la salida de `getconf CLK_TCK`, o null si
 * no es un entero positivo.
 */
export function tickMsDeClkTck(texto) {
  if (typeof texto !== 'string') return null;
  const limpio = texto.trim();
  if (!/^\d+$/.test(limpio)) return null;
  const n = Number(limpio);
  return Number.isSafeInteger(n) && n > 0 ? 1000 / n : null;
}

/**
 * Hora de arranque del equipo como cota superior a partir de `ahoraMs` (tomado
 * despues de leer `/proc/uptime`) y del contenido de `/proc/uptime`, o null si
 * el primer campo no es un numero no negativo con hasta dos decimales.
 */
export function bootMsDesdeUptime(ahoraMs, textoUptime) {
  if (typeof textoUptime !== 'string') return null;
  const primero = textoUptime.trim().split(/\s+/)[0];
  if (!/^\d+(\.\d{1,2})?$/.test(primero)) return null;
  const [enteros, decimales = ''] = primero.split('.');
  const centesimas = Number(enteros) * 100 + Number(decimales.padEnd(2, '0'));
  if (!Number.isSafeInteger(centesimas * 10)) return null;
  return ahoraMs - centesimas * 10;
}

/** Hora de inicio de un proceso: el final de su tick, nunca antes de nacer. */
export function inicioMsDesdeTicks(starttime, bootMs, tickMs) {
  return bootMs + (starttime + 1) * tickMs;
}

export function scriptObservadorUnix() {
  return String.raw`const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const trigger = process.argv[1];
const pollMs = Number(process.argv[2]);
const marca = process.argv[3];
${starttimeDeStat.toString()}
${tickMsDeClkTck.toString()}
${bootMsDesdeUptime.toString()}
${inicioMsDesdeTicks.toString()}
const prueba = process.env.CICLO_OBSERVADOR_UNIX_PRUEBA
  ? JSON.parse(fs.readFileSync(process.env.CICLO_OBSERVADOR_UNIX_PRUEBA, 'utf8'))
  : null;
const procRaiz = prueba ? prueba.procRaiz : '/proc';
function ejecutarPs() {
  // args va de ultimo y con -ww, o ps lo corta; sin UTF-8 cambia las tildes por ?.
  const args = ['-ww', '-eo', 'pid=,ppid=,etimes=,comm=,args='];
  const env = { ...process.env, LC_ALL: 'C.UTF-8' };
  const opciones = { encoding: 'utf8', env, windowsHide: true, maxBuffer: 10 * 1024 * 1024 };
  if (prueba) return execFileSync(process.execPath, [prueba.ps, ...args], opciones);
  return execFileSync('ps', args, opciones);
}
function resolverReloj() {
  try {
    const textoUptime = fs.readFileSync(procRaiz + '/uptime', 'utf8');
    const ahoraMs = prueba && typeof prueba.ahoraMs === 'number' ? prueba.ahoraMs : Date.now();
    const bootMs = bootMsDesdeUptime(ahoraMs, textoUptime);
    if (bootMs === null) return null;
    let textoTck;
    if (prueba) {
      textoTck = String(prueba.clkTck);
    } else {
      textoTck = execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8', windowsHide: true });
    }
    const tickMs = tickMsDeClkTck(textoTck);
    if (tickMs === null) return null;
    return { tickMs, bootMs };
  } catch {
    return null;
  }
}
const reloj = resolverReloj();
function ticksDesdeProc(pid) {
  try {
    return starttimeDeStat(fs.readFileSync(procRaiz + '/' + pid + '/stat', 'utf8'));
  } catch {
    return null;
  }
}
// Proceso al que pasan los huerfanos (el PID 1 o un subrecolector): el padre que le
// queda a un sh cuando termina el que lo lanzo. null si no se sabe o si es quien
// lanzo a este observador, porque entonces sus hijos vivos parecerian huerfanos.
function resolverRecolector() {
  let pid;
  if (prueba) {
    pid = prueba.recolector;
  } else {
    const guion = ${JSON.stringify(GUION_RECOLECTOR)};
    try {
      const opciones = { encoding: 'utf8', windowsHide: true, timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] };
      pid = Number(execFileSync('sh', ['-c', 'sh -c "$1" x $$ & exit 0', 'x', guion], opciones));
    } catch {
      return null;
    }
  }
  return pid > 0 && pid !== process.ppid ? pid : null;
}
const recolector = resolverRecolector();
function tieneMarca(pid) {
  if (!marca) return false;
  try {
    return fs.readFileSync(procRaiz + '/' + pid + '/environ', 'utf8').split('\0').includes(marca + '=1');
  } catch {
    return false;
  }
}
function lista(esFinal) {
  let salida = '';
  const vistoMs = Date.now();
  try {
    salida = ejecutarPs();
  } catch {
    return null;
  }
  const ahora = Date.now();
  const procesos = [];
  for (const linea of salida.split(/\r?\n/)) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s*(.*)$/.exec(linea);
    if (!m) continue;
    const ticks = ticksDesdeProc(m[1]);
    let inicioMs;
    if (reloj === null) {
      inicioMs = ahora - Number(m[3]) * 1000;
    } else {
      if (ticks === null) continue;
      inicioMs = inicioMsDesdeTicks(ticks, reloj.bootMs, reloj.tickMs);
    }
    const ppid = Number(m[2]);
    procesos.push({
      pid: Number(m[1]),
      ppid,
      nombre: m[4],
      comando: m[5],
      inicioMs,
      vistoMs,
      ...(esFinal ? { huerfano: ppid === recolector && tieneMarca(m[1]), inicioExacto: reloj !== null, ticks } : {}),
    });
  }
  return procesos;
}
function escribir(procesos) {
  if (procesos === null) return;
  process.stdout.write(JSON.stringify(procesos) + '\n');
}
// Con esperas asincronas y sin process.exit: la salida solo se vacia si el proceso
// atiende eventos, y una lista larga llegaria cortada.
async function observar() {
  while (true) {
    const fin = Date.now() + pollMs;
    while (Date.now() < fin) {
      if (fs.existsSync(trigger)) {
        const finales = lista(true);
        if (finales !== null) process.stdout.write('FINAL ' + JSON.stringify(finales) + '\n');
        return;
      }
      const pausa = Math.max(5, Math.min(25, fin - Date.now()));
      await new Promise((resolve) => setTimeout(resolve, pausa));
    }
    escribir(lista(false));
  }
}
observar();`;
}

// CICLO_PROCESOS_CMD permite sustituir el observador en las pruebas: un .mjs se
// ejecuta con node y cualquier otro valor se usa tal cual, siempre con la ruta
// de disparo y el intervalo como argumentos. El valor `ninguno` apaga el
// observador: no se arranca ningun proceso y no se cierra nada.
export function observacionProcesosDesactivada() {
  return process.env.CICLO_PROCESOS_CMD === 'ninguno';
}

function resolverComandoObservadorProcesos(pollMs, rutaDisparo) {
  const override = process.env.CICLO_PROCESOS_CMD;
  if (override !== undefined && override !== '') {
    if (/\.(mjs|js|cjs)$/i.test(override)) {
      if (!fs.existsSync(override)) {
        return { ok: false, motivo: `CICLO_PROCESOS_CMD apunta a un archivo inexistente: ${override}` };
      }
      return { ok: true, cmd: process.execPath, args: [override, rutaDisparo, String(pollMs)] };
    }
    return { ok: true, cmd: override, args: [rutaDisparo, String(pollMs)] };
  }
  if (process.platform === 'win32') {
    return {
      ok: true,
      cmd: 'powershell.exe',
      args: ['-NoProfile', '-NonInteractive', '-Command', scriptObservadorPowerShell(pollMs, rutaDisparo)],
    };
  }
  return {
    ok: true,
    cmd: process.execPath,
    args: ['-e', scriptObservadorUnix(), rutaDisparo, String(pollMs), MARCA_CICLO],
  };
}

function esperarConLimite(promesa, limiteMs) {
  return new Promise((resolve) => {
    let resuelto = false;
    const timer = setTimeout(() => {
      if (resuelto) return;
      resuelto = true;
      resolve(null);
    }, limiteMs);
    promesa.then((valor) => {
      if (resuelto) return;
      resuelto = true;
      clearTimeout(timer);
      resolve(valor);
    });
  });
}

/**
 * Arranca el observador de procesos: un solo proceso que repite la consulta y
 * escribe una linea JSON por vuelta. `finalizar` le pide la ultima foto y lo cierra.
 */
export function iniciarObservadorProcesos(pollMs) {
  if (observacionProcesosDesactivada()) {
    return {
      ok: true,
      desactivado: true,
      motivo: () => '',
      vistos: [],
      finalizar: async () => null,
      detener: async () => {},
    };
  }

  contadorObservadores += 1;
  const rutaDisparo = path.join(
    os.tmpdir(),
    `ciclo-procesos-${process.pid}-${Date.now()}-${contadorObservadores}.trigger`,
  );
  try {
    fs.rmSync(rutaDisparo, { force: true });
  } catch {
    // No existia
  }

  const resuelto = resolverComandoObservadorProcesos(pollMs, rutaDisparo);
  if (!resuelto.ok) {
    return {
      ok: false,
      motivo: () => resuelto.motivo,
      vistos: [],
      finalizar: async () => null,
      detener: async () => {},
    };
  }

  let child;
  try {
    child = spawn(resuelto.cmd, resuelto.args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    return {
      ok: false,
      motivo: () => err.message,
      vistos: [],
      finalizar: async () => null,
      detener: async () => {},
    };
  }

  const vistos = [];
  const instanciasVistas = new Map();
  const agregarLista = (lista) => {
    for (const proceso of lista) {
      const clave = `${proceso.pid}:${proceso.inicioMs}`;
      const previo = instanciasVistas.get(clave);
      if (!previo) {
        const instancia = { ...proceso };
        instanciasVistas.set(clave, instancia);
        vistos.push(instancia);
        continue;
      }
      const vistoMs = vistoMsValido(proceso.vistoMs);
      if (vistoMs === null) continue;
      if (!Number.isFinite(previo.vistoMs) || vistoMs > previo.vistoMs) previo.vistoMs = vistoMs;
    }
  };

  let buffer = '';
  let stderr = '';
  let motivoFallo = null;
  let finales = null;
  let finalRecibido = false;
  let cerrado = false;
  let resolverFinal = null;
  let resolverCierre = null;
  const promesaFinal = new Promise((resolve) => {
    resolverFinal = resolve;
  });
  const promesaCierre = new Promise((resolve) => {
    resolverCierre = resolve;
  });

  child.stdout?.setEncoding('utf8');
  child.stdout?.on('data', (chunk) => {
    buffer += chunk;
    let corte;
    while ((corte = buffer.indexOf('\n')) !== -1) {
      const linea = buffer.slice(0, corte).replace(/\r$/, '');
      buffer = buffer.slice(corte + 1);
      if (!linea.trim()) continue;
      if (linea.startsWith('FINAL ')) {
        const lista = parsearListaProcesos(linea.slice(6));
        if (lista === null) {
          if (!motivoFallo) motivoFallo = 'la lista final de procesos no se entiende';
        } else {
          finales = lista;
          finalRecibido = true;
          if (resolverFinal) resolverFinal(finales);
        }
        continue;
      }
      const lista = parsearListaProcesos(linea);
      if (lista === null) {
        if (!motivoFallo) motivoFallo = 'la lista de procesos no se entiende';
        continue;
      }
      agregarLista(lista);
    }
  });

  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', (chunk) => {
    stderr += chunk;
    if (stderr.length > 4000) stderr = stderr.slice(-4000);
  });

  child.on('error', (err) => {
    if (!motivoFallo) motivoFallo = err.message;
  });

  child.on('close', () => {
    cerrado = true;
    if (!finalRecibido && resolverFinal) {
      finalRecibido = true;
      resolverFinal(null);
    }
    if (resolverCierre) resolverCierre();
  });

  const motivo = () => {
    if (motivoFallo) return motivoFallo;
    const ultima = stderr.trim().split(/\r?\n/).filter(Boolean).at(-1);
    return ultima ?? '';
  };

  const detener = async () => {
    try {
      fs.rmSync(rutaDisparo, { force: true });
    } catch {
      // Se borra al salir
    }
    if (!cerrado && child.pid) matarArbolProceso(child);
    await esperarConLimite(promesaCierre, 2500);
  };

  const finalizar = async () => {
    if (cerrado) {
      await detener();
      return finalRecibido ? finales : null;
    }
    try {
      fs.writeFileSync(rutaDisparo, 'fin', 'utf8');
    } catch (err) {
      if (!motivoFallo) motivoFallo = err.message;
      await detener();
      return null;
    }
    const limite = Math.max(10000, pollMs * 2 + 5000);
    const recibido = await esperarConLimite(promesaFinal, limite);
    await detener();
    if (recibido === null) {
      if (!motivoFallo) motivoFallo = 'el observador no respondio';
      return null;
    }
    return recibido;
  };

  return { ok: true, vistos, finalizar, detener, motivo };
}

export function ejecutarProcesoConLimite({ cmd, args, shell = false, cwd, limiteMs, env, vigia }) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let combinada = '';
    let settled = false;
    let timedOut = false;
    let cortado = false;
    let timer = null;
    let avisoTimer = null;
    let forceTimer = null;
    let finMs = null;

    const conVigia = Boolean(
      vigia && typeof vigia.alAviso === 'function' && Number.isFinite(vigia.avisoMs) && vigia.avisoMs > 0,
    );
    const avisoMs = conVigia ? Math.min(Math.max(1, Math.floor(vigia.avisoMs)), 2147483647) : 0;
    const campoCortado = conVigia ? { cortado: false } : {};

    // La raiz y todo lo que lance nacen despues de esta hora.
    const lanzadoMs = Date.now();

    const finalizar = (resultado) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(avisoTimer);
      clearTimeout(forceTimer);
      resolve({ ...resultado, lanzadoMs });
    };

    let child;
    try {
      const opciones = { shell, cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] };
      if (process.platform !== 'win32') opciones.env = { ...(env ?? process.env), [MARCA_CICLO]: '1' };
      else if (env !== undefined) opciones.env = env;
      child = args ? spawn(cmd, args, opciones) : spawn(cmd, opciones);
    } catch (err) {
      finalizar({
        spawnError: err.message,
        timedOut: false,
        exitCode: null,
        stdout: '',
        stderr: '',
        combinada: '',
        pid: null,
        finMs: null,
        ...campoCortado,
      });
      return;
    }

    const inicioMs = Date.now();
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');

    const terminarPorCorte = () => {
      cortado = true;
      clearTimeout(timer);
      matarArbolProceso(child);
      forceTimer = setTimeout(() => {
        child.stdout?.destroy();
        child.stderr?.destroy();
        finalizar({
          spawnError: null,
          timedOut: false,
          exitCode: null,
          stdout,
          stderr,
          combinada,
          pid: child.pid ?? null,
          finMs,
          cortado: true,
        });
      }, 500);
      forceTimer.unref();
    };

    const programarLimiteDuro = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        timedOut = true;
        clearTimeout(avisoTimer);
        matarArbolProceso(child);
        forceTimer = setTimeout(() => {
          child.stdout?.destroy();
          child.stderr?.destroy();
          finalizar({
            spawnError: null,
            timedOut: true,
            exitCode: null,
            stdout,
            stderr,
            combinada,
            pid: child.pid ?? null,
            finMs,
            ...campoCortado,
          });
        }, 500);
        forceTimer.unref();
      }, limiteMs);
    };

    const programarAviso = () => {
      avisoTimer = setTimeout(async () => {
        let decision;
        try {
          decision = await vigia.alAviso({
            stdout,
            stderr,
            combinada,
            transcurridoMs: Date.now() - inicioMs,
            // Misma regla que descarta la decision mas abajo: quien responde
            // tarde puede saberlo antes de anotar nada.
            sigueActivo: () => !settled && !timedOut && finMs === null,
          });
        } catch {
          decision = 'seguir';
        }
        if (settled || timedOut || finMs !== null) return;
        if (decision === 'extender') {
          programarLimiteDuro();
          programarAviso();
        } else if (decision === 'cortar') {
          terminarPorCorte();
        }
      }, avisoMs);
    };

    programarLimiteDuro();
    if (conVigia) programarAviso();

    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      combinada += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
      combinada += chunk;
    });

    child.on('error', (err) => {
      finalizar({
        spawnError: err.message,
        timedOut,
        exitCode: null,
        stdout,
        stderr,
        combinada,
        pid: child.pid ?? null,
        finMs,
        ...campoCortado,
      });
    });

    // `close` puede llegar mucho despues de que la raiz termino (un hijo que
    // dejo la salida abierta). La hora del evento `exit` es la hora real en
    // que se libero el PID de la raiz.
    child.on('exit', () => {
      if (finMs === null) finMs = Date.now();
      clearTimeout(avisoTimer);
    });

    child.on('close', (code) => {
      finalizar({
        spawnError: null,
        timedOut,
        exitCode: timedOut || cortado ? null : (code ?? 1),
        stdout,
        stderr,
        combinada,
        pid: child.pid ?? null,
        finMs,
        ...(conVigia ? { cortado } : {}),
      });
    });
  });
}
