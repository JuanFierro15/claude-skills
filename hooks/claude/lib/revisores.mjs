// Dice qué revisores (otro modelo en modo de solo lectura) lanza un comando y qué
// PR nombra el REVISA_PR de cada uno, sin ejecutar nada.

import { separar } from './ordenes.mjs';

const DATO = 'REVISA_PR=';
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash']);
// Dejan correr lo que las sigue, con las opciones que lleven pegadas.
const ENVOLTORIOS = new Set(['if', 'then', 'elif', 'else', 'while', 'until', 'do', '!', '{', 'time', 'command', 'builtin', 'exec', 'nohup', 'env', 'sudo', 'setsid', 'winpty', 'coproc']);
// Opciones de `timeout` cuyo valor va en la palabra siguiente.
const CON_VALOR = /^(?:-k|-s|--kill-after|--signal)$/;
const LECTURA = new Set(['Read', 'Grep', 'Glob']);
const PR = /^([A-Za-z0-9-]+\/[A-Za-z0-9._-]+)#([1-9]\d{0,6})$/;

// { repo, numero } de <dueño>/<repo>#<n>, o null.
export function leerPr(texto) {
  const m = PR.exec(texto);
  return m ? { repo: m[1], numero: Number(m[2]) } : null;
}

function leerDato(valor) {
  if (valor === 'ninguno') return { relevo: false, prs: [] };
  const relevo = valor.startsWith('relevo:');
  const prs = valor.slice(relevo ? 'relevo:'.length : 0).split(',').map(leerPr);
  return prs.includes(null) ? 'mal' : { relevo, prs };
}

// Ocupa el lugar de una parte que no se puede leer, para mirar igual el texto de
// `bash -c` y de `eval`. No aparece en comandos de verdad.
const MARCA = '\uE000';
const ASIGNACION = /^[A-Za-z_]\w*(?:\[[^\]]*\])?\+?=/;

// `entero` es la palabra con sus marcas, `inicio` lo que se puede leer hasta la
// primera y `texto` la palabra entera, o null si no se puede leer toda.
function leerPalabra(partes) {
  const entero = partes.map((p) => p.texto ?? MARCA).join('');
  const hasta = entero.indexOf(MARCA);
  return { entero, inicio: hasta < 0 ? entero : entero.slice(0, hasta), texto: hasta < 0 ? entero : null };
}

const programa = (texto) => texto?.replace(/^.*[\\/]/, '').replace(/\.(?:exe|cmd)$/i, '').toLowerCase();

// Cada opción con los valores de cada vez que aparece. Con `=` el valor es ese;
// sin él, las palabras que siguen hasta la próxima opción.
function leerOpciones(args) {
  const opciones = new Map();
  let valores = null;
  for (const { inicio, texto } of args) {
    if (!inicio.startsWith('-')) { valores?.push(texto); continue; }
    const igual = inicio.indexOf('=');
    // El texto de -p puede ir pegado: -p"Lee esto".
    const nombre = /^-p/.test(inicio) ? '-p' : igual < 0 ? inicio : inicio.slice(0, igual);
    const veces = opciones.get(nombre) ?? [];
    opciones.set(nombre, veces);
    valores = igual < 0 ? [] : [texto === null ? null : texto.slice(igual + 1)];
    veces.push(valores);
    if (igual >= 0) valores = null;
  }
  return opciones;
}

const imprime = (o) => o.has('-p') || o.has('--print');
// Las listas de herramientas van separadas por comas, espacios o en varias palabras.
const nombres = (o, ...opciones) => opciones.flatMap((n) => o.get(n) ?? []).flat().flatMap((v) => (v === null ? [null] : v.split(/[,\s]+/).filter(Boolean)));

const REVISORES = {
  agy(o) {
    const modo = o.get('--mode')?.at(-1)[0];
    return (imprime(o) || o.has('--prompt')) && (modo === 'plan' || modo === null);
  },
  claude(o) {
    const modelo = o.get('--model')?.at(-1)[0];
    if (!imprime(o) || !(modelo === null || /^(?:sonnet|opus)(?:\[1m\])?$|^claude-(?:sonnet|opus)-/i.test(modelo))) return false;
    const herramientas = nombres(o, '--tools');
    if (herramientas.length && herramientas.every((h) => LECTURA.has(h))) return true;
    const prohibidas = nombres(o, '--disallowedTools', '--disallowed-tools');
    return prohibidas.includes('Edit') && prohibidas.includes('Write');
  },
};

const esDato = (a) => a.inicio.startsWith(DATO);
const datoDe = (a) => (a.texto === null ? 'mal' : leerDato(a.texto.slice(DATO.length)));

// Lo que dice el último REVISA_PR antes de la palabra `hasta`, o `heredado`.
function datoAntesDe(args, hasta, heredado) {
  const propio = args.slice(0, hasta).findLast(esDato);
  return propio ? datoDe(propio) : heredado;
}

// PowerShell: quita `$x =` o `[tipo]$x =`, esté el `=` pegado o no.
function sinAsignacion(palabras) {
  const [primera, ...resto] = palabras;
  const v = primera.findIndex((p) => p.variable);
  if (v < 0 || !/^(?:\[.+\])?$/.test(primera.slice(0, v).map((p) => p.texto).join(''))) return palabras;
  const cola = [primera.slice(v + 1), ...resto].filter((p) => p.length);
  if (cola[0]?.[0].texto !== '=') return palabras;
  return [cola[0].slice(1), ...cola.slice(1)].filter((p) => p.length);
}

// Dónde está el programa que corre: tras las asignaciones y los envoltorios, o -1
// si no hay. Avanza una sola vez por las palabras.
function posicion(args) {
  let i = 0;
  while (i < args.length) {
    const { texto, entero } = args[i], nombre = programa(texto);
    if (ASIGNACION.test(entero)) i++;
    // `coproc <nombre> {` y `function <nombre>` se saltan enteros.
    else if (nombre === 'coproc' && args[i + 2]?.texto === '{') i += 3;
    else if (nombre === 'function') i += 2;
    else if (ENVOLTORIOS.has(nombre)) {
      do i++; while (args[i]?.inicio.startsWith('-'));
    } else if (nombre === 'timeout') {
      i++;
      while (args[i]?.inicio.startsWith('-')) i += CON_VALOR.test(args[i].texto) ? 2 : 1;
      i++; // la duración
    } else if (nombre === 'node') {
      // El programa va después del primer `--`; sin él no hay.
      do i++; while (i < args.length && args[i].texto !== '--');
      i++;
    } else return i;
  }
  return -1;
}

// { programa, dato } por cada revisor que lanza el comando. `dato` es lo que dice
// su REVISA_PR: { relevo, prs: [{ repo, numero }] } (sin PR con «ninguno»), 'mal'
// si no vale, o null si no lo trae.
//
// En cada orden solo se mira el programa que corre. En los demás argumentos no se
// busca: un `echo`, un `grep` o el texto de un PR nombran un revisor sin lanzarlo.
export function revisores(comando, { ps = false } = {}) {
  const lanzados = [];
  function leer(texto, esPs, heredado, nivel) {
    for (const { palabras } of separar(texto, esPs)) {
      if (!palabras) continue;
      const args = (esPs ? sinAsignacion(palabras) : palabras).map(leerPalabra);
      const i = posicion(args);
      if (i < 0) continue;
      const nombre = programa(args[i].texto), resto = args.slice(i + 1);
      let dato = datoAntesDe(args, i, heredado);
      if (Object.hasOwn(REVISORES, nombre)) {
        if (REVISORES[nombre](leerOpciones(resto))) lanzados.push({ programa: nombre, dato });
      } else if (args[i].texto === 'eval' && nivel < 3) {
        // `eval` une sus argumentos y los lee otra vez.
        const unidos = resto.slice(resto[0]?.texto === '--' ? 1 : 0);
        leer(unidos.map((a) => a.entero).join(' '), false, dato, nivel + 1);
      } else if (SHELLS.has(nombre) && nivel < 3) {
        // Cada terminal lee sus opciones a su manera, así que no se interpretan:
        // cuenta toda palabra posterior que, leída sola, lance un revisor. De más
        // se pide el dato; de menos, nunca.
        for (const a of resto) {
          leer(a.entero, false, dato, nivel + 1);
          // Con espacios es un texto, con su propio dato dentro: no es el de lo que sigue.
          if (esDato(a) && !/\s/.test(a.entero)) dato = datoDe(a);
        }
      }
    }
  }
  leer(comando, ps, null, 0);
  return lanzados;
}
