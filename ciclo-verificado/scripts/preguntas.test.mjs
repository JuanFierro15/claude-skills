// Pruebas de lib/preguntas.mjs (B6.4a1). Sin esperas reales: el reloj de
// esperarRespuesta es simulado.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  LIMITE_PREGUNTA,
  MARCA_PREGUNTA,
  TEXTO_PREGUNTAR,
  agregarAclaracionMd,
  escribirConsulta,
  esperarRespuesta,
  leerPregunta,
  leerRespuesta,
  siguienteConsulta,
} from './ciclo.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));

function carpeta(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'preguntas-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('las constantes son las de la tarea', () => {
  assert.equal(MARCA_PREGUNTA, 'PREGUNTA AL SUPERVISOR');
  assert.equal(LIMITE_PREGUNTA, 4000);
  assert.equal(
    TEXTO_PREGUNTAR,
    'Excepcion a la regla de no preguntar: en este bloque un supervisor si te contesta. Si la instruccion se contradice con un criterio, le falta un dato que no puedes deducir o pide algo que no puedes hacer con tus permisos, no adivines: haz primero todo lo que no dependa de la duda y termina tu respuesta con una linea que diga exactamente PREGUNTA AL SUPERVISOR y, debajo, la pregunta concreta. Te contestan en esta misma conversacion. No preguntes por gusto ni lo que puedas averiguar leyendo los archivos.',
  );
});

test('de los modulos locales preguntas.mjs importa solo comun.mjs, y va despues de comun.mjs en la tabla', () => {
  const fuente = fs.readFileSync(path.join(DIR, 'lib', 'preguntas.mjs'), 'utf8');
  const importados = [...fuente.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(importados.filter((modulo) => modulo.startsWith('./')), ['./comun.mjs']);

  const referencia = fs.readFileSync(path.join(DIR, '..', 'referencia', 'script.md'), 'utf8');
  const modulos = [...referencia.matchAll(/^\| `([\w-]+\.mjs)` \|/gm)].map((m) => m[1]);
  assert.equal(modulos.indexOf('preguntas.mjs'), modulos.indexOf('comun.mjs') + 1);
});

// --------------------------------------------------------------- leerPregunta

test('leerPregunta reconoce la linea exacta, con LF o CRLF y con blancos al final, y recorta la pregunta', () => {
  const casos = [
    'Hice casi todo.\nPREGUNTA AL SUPERVISOR\n\n  Cual manda?  \n\n',
    'Hice casi todo.\r\nPREGUNTA AL SUPERVISOR\r\n\r\n  Cual manda?  \r\n\r\n',
    'PREGUNTA AL SUPERVISOR \nCual manda?',
    'PREGUNTA AL SUPERVISOR\t\nCual manda?',
    'PREGUNTA AL SUPERVISOR \t \r\nCual manda?',
  ];
  for (const texto of casos) {
    assert.deepEqual(leerPregunta(texto), { tipo: 'pregunta', pregunta: 'Cual manda?' }, JSON.stringify(texto));
  }
  assert.deepEqual(leerPregunta('PREGUNTA AL SUPERVISOR\nuno\n\ndos'), { tipo: 'pregunta', pregunta: 'uno\n\ndos' });
});

test('leerPregunta no toma como marca ninguna forma parecida ni la frase dentro de una oracion', () => {
  const parecidas = [
    'pregunta al supervisor',
    'Pregunta al supervisor',
    ' PREGUNTA AL SUPERVISOR',
    '\tPREGUNTA AL SUPERVISOR',
    '**PREGUNTA AL SUPERVISOR**',
    'PREGUNTA AL SUPERVISOR:',
    'PREGUNTA AL SUPERVISOR: cual manda?',
    'PREGUNTA AL SUPERVISOR ya',
    'Si hay dudas se escribe PREGUNTA AL SUPERVISOR y la pregunta.',
    'sin nada',
    '',
  ];
  for (const linea of parecidas) {
    for (const salto of ['\n', '\r\n']) {
      const texto = ['antes', linea, 'Cual manda?', ''].join(salto);
      assert.deepEqual(leerPregunta(texto), { tipo: 'ninguna' }, JSON.stringify(texto));
    }
  }
});

test('leerPregunta da ninguna con lo que no es texto', () => {
  for (const valor of [null, undefined, 7, {}, ['PREGUNTA AL SUPERVISOR']]) {
    assert.deepEqual(leerPregunta(valor), { tipo: 'ninguna' }, String(valor));
  }
});

test('leerPregunta rechaza la marca sin pregunta debajo y la marca repetida', () => {
  const vacias = [
    'PREGUNTA AL SUPERVISOR',
    'algo\nPREGUNTA AL SUPERVISOR\n',
    'algo\r\nPREGUNTA AL SUPERVISOR\r\n  \r\n\t\r\n',
  ];
  for (const texto of vacias) {
    assert.deepEqual(leerPregunta(texto), { tipo: 'invalida', motivo: 'la pregunta esta vacia' }, JSON.stringify(texto));
  }
  const repetidas = [
    'PREGUNTA AL SUPERVISOR\nuna\nPREGUNTA AL SUPERVISOR\notra',
    'PREGUNTA AL SUPERVISOR\r\nPREGUNTA AL SUPERVISOR \r\n',
  ];
  for (const texto of repetidas) {
    assert.deepEqual(
      leerPregunta(texto),
      { tipo: 'invalida', motivo: 'la marca de la pregunta esta repetida' },
      JSON.stringify(texto),
    );
  }
});

test('leerPregunta deja entera una pregunta de 4000 caracteres y corta una de 4001 en 4000', () => {
  const justa = 'a'.repeat(4000);
  assert.deepEqual(leerPregunta(`PREGUNTA AL SUPERVISOR\n${justa}\n\n`), { tipo: 'pregunta', pregunta: justa });
  const larga = leerPregunta(`PREGUNTA AL SUPERVISOR\n${'b'.repeat(4001)}`);
  assert.equal(larga.tipo, 'pregunta');
  assert.equal(larga.pregunta.length, 4000);
  assert.equal(larga.pregunta, `${'b'.repeat(3981)}\n[pregunta cortada]`);
});

test('leerPregunta responde en menos de un segundo con 5 millones de caracteres casi iguales a la marca', () => {
  const casi = `PREGUNTA AL SUPERVISOR${' '.repeat(1000)}.\nPREGUNTA AL SUPERVISO\n PREGUNTA AL SUPERVISOR\n`;
  const texto = casi.repeat(Math.ceil(5_000_000 / casi.length));
  assert.ok(texto.length >= 5_000_000);
  const inicio = performance.now();
  const resultado = leerPregunta(texto);
  const duracion = performance.now() - inicio;
  assert.deepEqual(resultado, { tipo: 'ninguna' });
  assert.ok(duracion < 1000, `${duracion} ms`);
});

// ---------------------------------------------------------- siguienteConsulta

function conArchivos(t, nombres) {
  const dir = carpeta(t);
  for (const nombre of nombres) fs.writeFileSync(path.join(dir, nombre), 'x', 'utf8');
  return dir;
}

test('siguienteConsulta da uno mas que el numero mas alto de consultas y respuestas', (t) => {
  assert.equal(siguienteConsulta(conArchivos(t, [])), 1);
  assert.equal(siguienteConsulta(conArchivos(t, ['respuesta-1.json'])), 2);
  assert.equal(siguienteConsulta(conArchivos(t, ['consulta-4.md'])), 5);
  assert.equal(siguienteConsulta(conArchivos(t, ['consulta-1.md', 'consulta-3.md'])), 4);
  assert.equal(siguienteConsulta(conArchivos(t, ['consulta-9.md', 'consulta-10.md', 'respuesta-2.json'])), 11);
  assert.equal(siguienteConsulta(conArchivos(t, ['consulta-2.md', 'respuesta-7.json'])), 8);
  assert.equal(siguienteConsulta(conArchivos(t, ['consulta-9.md', 'respuesta-12.json'])), 13);
});

test('siguienteConsulta no cuenta nombres parecidos', (t) => {
  const parecidos = [
    'consulta-x.md',
    'consulta-2.md.tmp',
    'consulta-02.md',
    'consulta-0.md',
    'consulta-2x.md',
    'respuesta-3x.json',
    'consulta-3xmd',
    'mi-consulta-4.md',
    'respuesta-5.json.bak',
    'respuesta-06.json',
    'respuesta-7xjson',
    'vieja-respuesta-8.json',
    'consulta-9.json',
    'respuesta-9.md',
  ];
  assert.equal(siguienteConsulta(conArchivos(t, parecidos)), 1);
});

// ----------------------------------------------- escribirConsulta y aclaraciones

function bloquesJson(texto) {
  return [...texto.matchAll(/```json\n(.*)\n```/g)].map((m) => m[1]);
}

test('escribirConsulta escribe la consulta con la pregunta citada y como responder, sin crear la respuesta', (t) => {
  const dir = carpeta(t);
  const res = escribirConsulta({
    bloqueDir: path.relative(process.cwd(), dir),
    n: 3,
    hora: '2026-12-22T10:00:00.000Z',
    turno: 'r1-implementador',
    pregunta: 'linea uno\r\n\r\n## falsa\rdos\ntres',
    causa: 'hay que\ndecidir\nya',
    evidencia: ['criterios.md\r\nC1', 'instruccion.md'],
  });
  const rutaConsulta = path.join(dir, 'consulta-3.md');
  const rutaRespuesta = path.join(dir, 'respuesta-3.json');
  assert.deepEqual(res, { rutaConsulta, rutaRespuesta });
  assert.ok(path.isAbsolute(res.rutaRespuesta));
  assert.deepEqual(fs.readdirSync(dir), ['consulta-3.md']);

  const texto = fs.readFileSync(rutaConsulta, 'utf8');
  assert.ok(texto.startsWith('# Consulta 3 del supervisor\n'));
  assert.ok(texto.includes('- Hora: 2026-12-22T10:00:00.000Z\n'));
  assert.ok(texto.includes('- Turno: r1-implementador\n'));
  assert.ok(texto.includes('Pregunta del agente:\n\n> linea uno\n>\n> ## falsa\n> dos\n> tres\n\n'));
  assert.ok(texto.includes('Causa: hay que decidir ya\n'));
  assert.ok(texto.includes('Evidencia: criterios.md C1 | instruccion.md\n'));
  assert.ok(texto.includes(`Escribe este archivo: ${rutaRespuesta}\n`));
  assert.equal(texto.match(/^## /gm).length, 1);

  // Los dos ejemplos son respuestas que leerRespuesta entiende.
  const ejemplos = bloquesJson(texto);
  assert.equal(ejemplos.length, 2);
  const estados = ejemplos.map((ejemplo) => {
    fs.writeFileSync(rutaRespuesta, ejemplo, 'utf8');
    return leerRespuesta(rutaRespuesta).estado;
  });
  assert.deepEqual(estados, ['respuesta', 'espera']);
});

test('escribirConsulta pasa por consulta-<n>.md.tmp: si no se puede escribir, no deja la consulta', (t) => {
  const dir = carpeta(t);
  fs.mkdirSync(path.join(dir, 'consulta-1.md.tmp'));
  assert.throws(
    () => escribirConsulta({ bloqueDir: dir, n: 1, hora: 'h', turno: 't', pregunta: 'p', causa: 'c', evidencia: ['e'] }),
    { code: 'EISDIR' },
  );
  assert.equal(fs.existsSync(path.join(dir, 'consulta-1.md')), false);
});

test('agregarAclaracionMd crea el archivo con titulo y agrega al final sin tocar lo anterior', (t) => {
  const dir = carpeta(t);
  const ruta = path.join(dir, 'aclaraciones.md');
  agregarAclaracionMd({
    bloqueDir: dir,
    hora: 'H1',
    turno: 'r0-implementador',
    pregunta: 'linea uno\r\n\r\n## H9 · r9 · nadie\rdos\ntres',
    respondio: 'supervisor',
    respuesta: 'usa x\n## falsa',
    evidencia: ['a\nb', 'c'],
    cambios: ['d\r\ne', 'f\rg'],
  });
  const primera = [
    '# Aclaraciones del bloque',
    '',
    '## H1 · r0-implementador · supervisor',
    '',
    'Pregunta:',
    '',
    '> linea uno',
    '>',
    '> ## H9 · r9 · nadie',
    '> dos',
    '> tres',
    '',
    'Respuesta:',
    '',
    '> usa x',
    '> ## falsa',
    '',
    '- Evidencia: a b | c',
    '- Cambio: d e | f g',
    '',
  ].join('\n');
  assert.equal(fs.readFileSync(ruta, 'utf8'), primera);

  const devuelta = agregarAclaracionMd({
    bloqueDir: dir,
    hora: 'H2',
    turno: 'r1-implementador',
    pregunta: 'otra',
    respondio: 'nadie',
    respuesta: null,
  });
  assert.equal(devuelta, ruta);
  const segunda = ['## H2 · r1-implementador · nadie', '', 'Pregunta:', '', '> otra', '', 'Sin respuesta.', ''].join('\n');
  assert.equal(fs.readFileSync(ruta, 'utf8'), `${primera}\n${segunda}`);
});

// -------------------------------------------------------------- leerRespuesta

function leerContenido(t, contenido) {
  const ruta = path.join(carpeta(t), 'respuesta-1.json');
  fs.writeFileSync(ruta, contenido, 'utf8');
  return leerRespuesta(ruta);
}

test('leerRespuesta distingue ausente, respuesta y espera, con y sin BOM', (t) => {
  assert.deepEqual(leerRespuesta(path.join(carpeta(t), 'no-esta.json')), { estado: 'ausente' });
  assert.deepEqual(leerContenido(t, '{ "tipo": "respuesta", "respuesta": " usa x " }'), {
    estado: 'respuesta',
    respuesta: ' usa x ',
  });
  assert.deepEqual(leerContenido(t, '{ "tipo": "espera", "motivo": "lo consulto" }'), {
    estado: 'espera',
    motivo: 'lo consulto',
  });
  assert.deepEqual(leerContenido(t, '\uFEFF{ "tipo": "respuesta", "respuesta": "si" }'), {
    estado: 'respuesta',
    respuesta: 'si',
  });
});

test('leerRespuesta da invalida con su motivo y nunca lanza', (t) => {
  const casos = [
    ['', 'no es JSON'],
    ['{ "tipo": "respuesta", "respu', 'no es JSON'],
    ['[]', 'no es un objeto'],
    ['null', 'no es un objeto'],
    ['"si"', 'no es un objeto'],
    ['{}', 'tipo desconocido'],
    ['{ "tipo": "otra", "respuesta": "x" }', 'tipo desconocido'],
    ['{ "tipo": "respuesta", "respuesta": "x", "motivo": "y" }', 'campo de mas: motivo'],
    ['{ "tipo": "espera", "motivo": "x", "respuesta": "y" }', 'campo de mas: respuesta'],
    ['{ "tipo": "respuesta" }', 'respuesta debe ser texto no vacio'],
    ['{ "tipo": "respuesta", "respuesta": "" }', 'respuesta debe ser texto no vacio'],
    ['{ "tipo": "respuesta", "respuesta": " \\n\\t " }', 'respuesta debe ser texto no vacio'],
    ['{ "tipo": "respuesta", "respuesta": 5 }', 'respuesta debe ser texto no vacio'],
    ['{ "tipo": "espera", "motivo": "  " }', 'motivo debe ser texto no vacio'],
  ];
  for (const [contenido, motivo] of casos) {
    assert.deepEqual(leerContenido(t, contenido), { estado: 'invalida', motivo }, contenido);
  }
  const comoCarpeta = path.join(carpeta(t), 'respuesta-1.json');
  fs.mkdirSync(comoCarpeta);
  assert.deepEqual(leerRespuesta(comoCarpeta), { estado: 'invalida', motivo: 'no se puede leer (EISDIR)' });
});

// ----------------------------------------------------------- esperarRespuesta

const RESPUESTA = '{ "tipo": "respuesta", "respuesta": "sigue" }';
const espera = (motivo) => JSON.stringify({ tipo: 'espera', motivo });

// Reloj simulado. `pasos[i]` se escribe en el archivo durante la siesta i + 1
// (`null` lo borra); `retraso` son los ms de mas con que despierta cada siesta.
function simulacion(t, { inicial, pasos = {}, retraso = 0 } = {}) {
  const ruta = path.join(carpeta(t), 'respuesta-1.json');
  if (inicial !== undefined) fs.writeFileSync(ruta, inicial, 'utf8');
  const siestas = [];
  const cambios = [];
  let reloj = 1000;
  return {
    siestas,
    cambios,
    opciones: {
      ruta,
      ahora: () => reloj,
      dormir: async (ms) => {
        assert.ok(siestas.length < 5000, 'la espera no termina');
        siestas.push(ms);
        reloj += ms + retraso;
        const paso = pasos[siestas.length];
        if (paso === null) fs.rmSync(ruta, { force: true });
        else if (paso !== undefined) fs.writeFileSync(ruta, paso, 'utf8');
      },
      alCambio: (cambio) => cambios.push(cambio),
    },
  };
}

test('esperarRespuesta devuelve la respuesta que ya esta sin dormir, y la que aparece despues', async (t) => {
  const ya = simulacion(t, { inicial: RESPUESTA });
  assert.deepEqual(await esperarRespuesta(ya.opciones), { tipo: 'respuesta', respuesta: 'sigue', esperaMs: 0 });
  assert.deepEqual(ya.siestas, []);

  const luego = simulacion(t, { pasos: { 2: RESPUESTA } });
  assert.deepEqual(await esperarRespuesta(luego.opciones), { tipo: 'respuesta', respuesta: 'sigue', esperaMs: 10000 });
  assert.deepEqual(luego.siestas, [5000, 5000]);
  assert.deepEqual(luego.cambios, [{ estado: 'respuesta', motivo: undefined }]);
});

test('esperarRespuesta sigue tras una respuesta invalida y acepta la corregida', async (t) => {
  const s = simulacion(t, { inicial: '{', pasos: { 2: RESPUESTA } });
  assert.deepEqual(await esperarRespuesta(s.opciones), { tipo: 'respuesta', respuesta: 'sigue', esperaMs: 10000 });
  assert.deepEqual(s.cambios, [
    { estado: 'invalida', motivo: 'no es JSON' },
    { estado: 'respuesta', motivo: undefined },
  ]);
});

test('esperarRespuesta vence sin colgarse, con la ultima siesta acortada al plazo', async (t) => {
  const s = simulacion(t);
  assert.deepEqual(await esperarRespuesta({ ...s.opciones, limiteMs: 12000 }), { tipo: 'vencida', esperaMs: 12000 });
  assert.deepEqual(s.siestas, [5000, 5000, 2000]);
  assert.deepEqual(s.cambios, []);

  const invalida = simulacion(t, { inicial: '{' });
  assert.deepEqual(await esperarRespuesta({ ...invalida.opciones, limiteMs: 10000, pollMs: 4000 }), {
    tipo: 'vencida',
    esperaMs: 10000,
  });
  assert.deepEqual(invalida.siestas, [4000, 4000, 2000]);

  // Despierta pasado el plazo y sin respuesta: vence igual.
  const tarde = simulacion(t, { retraso: 3 });
  assert.deepEqual(await esperarRespuesta({ ...tarde.opciones, limiteMs: 10, pollMs: 4 }), {
    tipo: 'vencida',
    esperaMs: 13,
  });
  assert.deepEqual(tarde.siestas, [4, 3]);
});

test('esperarRespuesta acepta en la ultima lectura lo que llego mientras dormia, aunque despierte tarde', async (t) => {
  const s = simulacion(t, { pasos: { 2: RESPUESTA }, retraso: 7 });
  assert.deepEqual(await esperarRespuesta({ ...s.opciones, limiteMs: 10000 }), {
    tipo: 'respuesta',
    respuesta: 'sigue',
    esperaMs: 10007,
  });
  assert.equal(s.siestas.length, 2);
});

test('esperarRespuesta toma la hora antes de leer el archivo', async (t) => {
  // La respuesta se escribe al pedir la hora de la segunda vuelta: la lectura de esa vuelta la ve.
  const s = simulacion(t);
  let pedidos = 0;
  const horas = [0, 0, 10000];
  const res = await esperarRespuesta({
    ...s.opciones,
    limiteMs: 10000,
    ahora: () => {
      const hora = horas[pedidos];
      pedidos += 1;
      if (pedidos === 3) fs.writeFileSync(s.opciones.ruta, RESPUESTA, 'utf8');
      return hora;
    },
  });
  assert.deepEqual(res, { tipo: 'respuesta', respuesta: 'sigue', esperaMs: 10000 });
});

test('esperarRespuesta con espera amplia el plazo desde el inicio, una sola vez', async (t) => {
  const s = simulacion(t, { pasos: { 1: espera('a'), 3: espera('b') } });
  assert.deepEqual(await esperarRespuesta({ ...s.opciones, limiteMs: 10000, limiteEsperaMs: 25000 }), {
    tipo: 'vencida',
    esperaMs: 25000,
  });
  assert.deepEqual(s.siestas, [5000, 5000, 5000, 5000, 5000]);
  assert.deepEqual(s.cambios, [
    { estado: 'espera', motivo: 'a' },
    { estado: 'espera', motivo: 'b' },
  ]);
});

test('esperarRespuesta con espera y despues respuesta la devuelve pasado el primer plazo', async (t) => {
  const s = simulacion(t, { inicial: espera('a'), pasos: { 4: RESPUESTA } });
  assert.deepEqual(await esperarRespuesta({ ...s.opciones, limiteMs: 10000, limiteEsperaMs: 25000 }), {
    tipo: 'respuesta',
    respuesta: 'sigue',
    esperaMs: 20000,
  });
});

test('esperarRespuesta nunca acorta el plazo con una espera', async (t) => {
  const s = simulacion(t, { inicial: espera('a') });
  assert.deepEqual(await esperarRespuesta({ ...s.opciones, limiteMs: 20000, limiteEsperaMs: 10000 }), {
    tipo: 'vencida',
    esperaMs: 20000,
  });
});

test('esperarRespuesta acepta una primera espera leida al vencer si el plazo nuevo pasa de esa hora', async (t) => {
  const amplia = simulacion(t, { pasos: { 2: espera('a'), 4: RESPUESTA } });
  assert.deepEqual(await esperarRespuesta({ ...amplia.opciones, limiteMs: 10000, limiteEsperaMs: 30000 }), {
    tipo: 'respuesta',
    respuesta: 'sigue',
    esperaMs: 20000,
  });

  const tarde = simulacion(t, { pasos: { 2: espera('a') }, retraso: 2000 });
  assert.deepEqual(await esperarRespuesta({ ...tarde.opciones, limiteMs: 10000, limiteEsperaMs: 12000 }), {
    tipo: 'vencida',
    esperaMs: 12000,
  });
  assert.equal(tarde.siestas.length, 2);
});

test('esperarRespuesta avisa solo cuando cambia lo leido, y nunca con ausente', async (t) => {
  const s = simulacion(t, { pasos: { 1: '{', 3: null, 4: '{', 5: '[]', 6: null, 7: RESPUESTA } });
  await esperarRespuesta(s.opciones);
  assert.deepEqual(s.cambios, [
    { estado: 'invalida', motivo: 'no es JSON' },
    { estado: 'invalida', motivo: 'no es JSON' },
    { estado: 'invalida', motivo: 'no es un objeto' },
    { estado: 'respuesta', motivo: undefined },
  ]);
});

test('esperarRespuesta funciona sin alCambio', async (t) => {
  const s = simulacion(t, { inicial: RESPUESTA });
  const res = await esperarRespuesta({ ...s.opciones, alCambio: undefined });
  assert.equal(res.tipo, 'respuesta');
});

test('esperarRespuesta usa 30 minutos, 4 horas y 5 segundos por defecto', async (t) => {
  const corta = simulacion(t);
  assert.deepEqual(await esperarRespuesta(corta.opciones), { tipo: 'vencida', esperaMs: 1800000 });
  assert.equal(corta.siestas.length, 360);
  assert.equal(corta.siestas[0], 5000);

  const larga = simulacion(t, { inicial: espera('a') });
  assert.deepEqual(await esperarRespuesta(larga.opciones), { tipo: 'vencida', esperaMs: 14400000 });
});

test('esperarRespuesta sin ahora ni dormir usa el reloj y el temporizador del proceso', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const ruta = path.join(carpeta(t), 'respuesta-1.json');
  let resultado = null;
  const pendiente = esperarRespuesta({ ruta, limiteMs: 10000 }).then((res) => {
    resultado = res;
  });
  for (let i = 0; i < 2; i += 1) {
    assert.equal(resultado, null);
    t.mock.timers.tick(5000);
    await new Promise((resolve) => setImmediate(resolve));
  }
  await pendiente;
  assert.deepEqual(resultado, { tipo: 'vencida', esperaMs: 10000 });
});
