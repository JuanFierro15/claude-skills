// Dice qué revisores (otro modelo en modo de solo lectura) lanza un comando y qué
// PR nombra el REVISA_PR de cada uno, sin ejecutar nada.

import { separar } from './ordenes.mjs';

const DATO = 'REVISA_PR=';
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash']);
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
const ASIGNACION = /^[A-Za-z_]\w*(?:\+|\[[^\]]*\])?=/;

// `entero` es la palabra con sus marcas, `inicio` lo que se puede leer hasta la
// primera y `texto` la palabra entera, o null si no se puede leer toda.
function leerPalabra(partes) {
  const entero = partes.map((p) => p.texto ?? MARCA).join('');
  const hasta = entero.indexOf(MARCA);
  return { entero, inicio: hasta < 0 ? entero : entero.slice(0, hasta), texto: hasta < 0 ? entero : null };
}

// Lo que ejecuta el `-c` de un shell. Lee sus opciones en orden, como él: acaban
// en `--`, en `-` o en la primera palabra que no es una opción, que es el texto si
// antes hubo una `c` y, si no, un script con sus propios argumentos. Cada `o` u `O`
// de un grupo toma una palabra como valor.
function textoDeC(args, shell) {
  let hayC = false;
  for (let i = shell + 1; i < args.length; i++) {
    const { inicio, entero } = args[i];
    if (inicio === '--' || inicio === '-') return hayC ? args[i + 1]?.entero : null;
    if (!/^[-+]/.test(inicio)) return hayC ? entero : null;
    if (inicio === '--rcfile' || inicio === '--init-file') i++;
    if (inicio.startsWith('--')) continue;
    if (!/^[-+][a-zA-Z]*$/.test(entero)) return null;
    hayC ||= inicio.startsWith('-') && inicio.includes('c');
    i += inicio.split(/[oO]/).length - 1;
  }
  return null;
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
    const nombre = igual < 0 ? inicio : inicio.slice(0, igual);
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
    if (!imprime(o) || !(modelo === null || /^(?:sonnet|opus)$|^claude-(?:sonnet|opus)-/.test(modelo))) return false;
    const herramientas = nombres(o, '--tools');
    if (herramientas.length && herramientas.every((h) => LECTURA.has(h))) return true;
    const prohibidas = nombres(o, '--disallowedTools', '--disallowed-tools');
    return prohibidas.includes('Edit') && prohibidas.includes('Write');
  },
};

// Lo que dice el último REVISA_PR antes de la palabra `hasta`, o `heredado`.
function datoAntesDe(args, hasta, heredado) {
  const propio = args.slice(0, hasta).findLast((a) => a.inicio.startsWith(DATO));
  if (!propio) return heredado;
  return propio.texto === null ? 'mal' : leerDato(propio.texto.slice(DATO.length));
}

// { programa, dato } por cada revisor que lanza el comando. `dato` es lo que dice
// su REVISA_PR: { relevo, prs: [{ repo, numero }] } (sin PR con «ninguno»), 'mal'
// si no vale, o null si no lo trae.
export function revisores(comando, { ps = false } = {}) {
  const lanzados = [];
  function leer(texto, esPs, heredado, nivel) {
    for (const { palabras } of separar(texto, esPs)) {
      if (!palabras) continue;
      const args = palabras.map(leerPalabra);
      // `eval` une sus argumentos y los lee otra vez: se mira eso y no las palabras.
      const orden = args.findIndex((a) => !ASIGNACION.test(a.inicio));
      if (args[orden]?.texto === 'eval' && nivel < 3) {
        leer(args.slice(orden + 1).map((a) => a.entero).join(' '), false, datoAntesDe(args, orden, heredado), nivel + 1);
        continue;
      }
      // Se mira la primera palabra de cada programa: lo que la sigue incluye lo demás.
      let primero = null;
      for (const [nombre, cumple] of Object.entries(REVISORES)) {
        const i = args.findIndex((a) => programa(a.texto) === nombre);
        if (i >= 0 && (primero === null || i < primero.i) && cumple(leerOpciones(args.slice(i + 1)))) primero = { i, nombre };
      }
      if (primero) lanzados.push({ programa: primero.nombre, dato: datoAntesDe(args, primero.i, heredado) });

      const shell = args.findIndex((a) => SHELLS.has(programa(a.texto)));
      if (shell < 0 || nivel >= 3) continue;
      const dentro = textoDeC(args, shell);
      if (typeof dentro === 'string') leer(dentro, false, datoAntesDe(args, shell, heredado), nivel + 1);
    }
  }
  leer(comando, ps, null, 0);
  return lanzados;
}
