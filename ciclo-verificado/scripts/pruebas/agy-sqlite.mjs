// Ayudante de pruebas: arma bases SQLite con la tabla `steps` como las que guarda
// agy (`<raiz>/<conversation_id>.db`) y un codificador protobuf minimo para el
// `step_payload` de las llamadas a herramientas. No se usa fuera de las pruebas.

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const TIPO_LLAMADA = 132;
export const ESTADO_TERMINO = 3;
export const ESTADO_NEGADA = 7;
export const ESTADO_SEGUNDO_PLANO = 6;
export const ESTADO_SIN_TERMINAR = 2;

export function varint(valor) {
  let n = BigInt(valor);
  const bytes = [];
  while (n >= 0x80n) {
    bytes.push(Number(n & 0x7fn) | 0x80);
    n >>= 7n;
  }
  bytes.push(Number(n));
  return Buffer.from(bytes);
}

/** Campo de tipo 0 (varint). */
export function campoVarint(numero, valor) {
  return Buffer.concat([varint((BigInt(numero) << 3n) | 0n), varint(valor)]);
}

/** Campo de tipo 2: texto UTF-8, bytes o un mensaje ya codificado. */
export function campoBytes(numero, contenido) {
  const bytes = typeof contenido === 'string' ? Buffer.from(contenido, 'utf8') : Buffer.from(contenido);
  return Buffer.concat([varint((BigInt(numero) << 3n) | 2n), varint(bytes.length), bytes]);
}

/** Une campos ya codificados en un mensaje. */
export function mensaje(...campos) {
  return Buffer.concat(campos);
}

/**
 * `step_payload` de una llamada: campo 5 -> campo 4 con id (1), nombre (2) y
 * argumentos JSON (3); y, si hay carpeta, 140 -> 2 -> 6 -> 2 -> 7.
 */
export function payloadLlamada({ id = 'call_prueba', herramienta, argumentos = {}, argumentosCrudo, carpeta }) {
  const texto = argumentosCrudo !== undefined ? argumentosCrudo : JSON.stringify(argumentos);
  const llamada = mensaje(campoBytes(1, id), campoBytes(2, herramienta), campoBytes(3, texto));
  const campos = [campoBytes(5, campoBytes(4, llamada))];
  if (carpeta !== undefined) {
    campos.push(campoBytes(140, campoBytes(2, campoBytes(6, campoBytes(2, campoBytes(7, carpeta))))));
  }
  return mensaje(...campos);
}

/** Payload de un paso 132 sin la llamada en 5.4 (solo otro campo dentro del 5). */
export function payloadSinLlamada() {
  return mensaje(campoBytes(5, campoBytes(1, 'sin llamada')));
}

/**
 * Convierte la descripcion de un paso en la fila de `steps`:
 * `{ herramienta, argumentos, argumentosCrudo, estado = 3, carpeta, id, tipo = 132,
 *    payloadCrudo, sinLlamada }`. `payloadCrudo` son bytes tal cual (para corromperlos).
 */
function filaDePaso(paso) {
  const tipo = paso.tipo ?? TIPO_LLAMADA;
  const estado = paso.estado ?? ESTADO_TERMINO;
  let payload;
  if (paso.payloadCrudo !== undefined) payload = Buffer.from(paso.payloadCrudo);
  else if (paso.sinLlamada === true) payload = payloadSinLlamada();
  else payload = payloadLlamada(paso);
  return { tipo, estado, payload };
}

function abrirEscritura(ruta) {
  fs.mkdirSync(path.dirname(ruta), { recursive: true });
  const base = new DatabaseSync(ruta);
  base.exec(
    'CREATE TABLE IF NOT EXISTS steps (idx integer primary key, step_type integer, status integer, step_payload blob)',
  );
  return base;
}

/**
 * Crea la base si no existe y agrega los pasos al final (los `idx` siguen desde
 * `max(idx) + 1`, como cuando agy retoma la conversacion). Devuelve el nuevo total de pasos.
 */
export function agregarPasosAgy(ruta, pasos) {
  const base = abrirEscritura(ruta);
  try {
    const ultimo = base.prepare('SELECT max(idx) AS ultimo FROM steps').get().ultimo;
    let siguiente = ultimo === null || ultimo === undefined ? 0 : Number(ultimo) + 1;
    const insertar = base.prepare('INSERT INTO steps (idx, step_type, status, step_payload) VALUES (?, ?, ?, ?)');
    for (const paso of pasos) {
      const { tipo, estado, payload } = filaDePaso(paso);
      insertar.run(siguiente, tipo, estado, payload);
      siguiente += 1;
    }
    return siguiente;
  } finally {
    base.close();
  }
}

/** Crea una base valida de SQLite pero sin la tabla `steps` (con otra tabla cualquiera). */
export function crearBaseSinTablaSteps(ruta) {
  fs.mkdirSync(path.dirname(ruta), { recursive: true });
  const base = new DatabaseSync(ruta);
  try {
    base.exec('CREATE TABLE otra (id integer primary key)');
  } finally {
    base.close();
  }
}
