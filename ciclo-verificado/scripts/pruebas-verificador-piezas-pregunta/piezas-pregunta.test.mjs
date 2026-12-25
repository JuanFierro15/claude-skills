// Pruebas del verificador para las piezas de la pregunta (B6.4a1). Sin esperas
// reales ni ciclos completos.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  ACCIONES_POR_EVENTO,
  agregarAclaracionMd,
  armarFotoPregunta,
  ejecutarSupervisor,
  escribirConsulta,
  esperarRespuesta,
  leerPregunta,
  leerRespuesta,
  siguienteConsulta,
  validarFoto,
  validarVeredictoSupervisor,
} from '../ciclo.mjs';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const MARCA = 'PREGUNTA AL SUPERVISOR';

function carpeta(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-pregunta-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('C1: solo la forma exacta es una pregunta', () => {
  const malas = [
    'Pregunta Al Supervisor',
    ` ${MARCA}`,
    `\t${MARCA}`,
    `**${MARCA}**`,
    `# ${MARCA}`,
    `> ${MARCA}`,
    `- ${MARCA}`,
    `\`${MARCA}\``,
    `${MARCA}:`,
    `${MARCA}.`,
    `${MARCA} S`,
    'PREGUNTA  AL SUPERVISOR',
    'PREGUNTA AL\tSUPERVISOR',
    'PREGUNTA AL SUPERVISORES',
    `${MARCA}\u00a0`,
    `\uFEFF${MARCA}`,
    `Escribo ${MARCA}`,
  ];
  for (const linea of malas) {
    for (const salto of ['\n', '\r\n']) {
      assert.deepEqual(leerPregunta(`a${salto}${linea}${salto}b`), { tipo: 'ninguna' }, JSON.stringify(linea));
      assert.deepEqual(leerPregunta(`${linea}${salto}b`), { tipo: 'ninguna' }, JSON.stringify(linea));
    }
  }
  for (const valor of [null, undefined, 3, NaN, {}, [], true, Symbol('x'), () => MARCA, new String(`${MARCA}\nx`)]) {
    assert.deepEqual(leerPregunta(valor), { tipo: 'ninguna' });
  }
  for (const salto of ['\n', '\r\n']) {
    assert.deepEqual(leerPregunta(`antes${salto}${MARCA} \t ${salto}${salto} x${salto}y ${salto}`), {
      tipo: 'pregunta',
      pregunta: `x${salto}y`,
    });
  }
  // Una linea parecida al lado de la exacta no cuenta como repetida.
  assert.deepEqual(leerPregunta(`${MARCA}\n ${MARCA}\nz`), { tipo: 'pregunta', pregunta: `${MARCA}\nz` });
});

test('C2: vacia, repetida y limites 3999, 4000 y 4001', () => {
  const vacia = { tipo: 'invalida', motivo: 'la pregunta esta vacia' };
  const repetida = { tipo: 'invalida', motivo: 'la marca de la pregunta esta repetida' };
  assert.deepEqual(leerPregunta(MARCA), vacia);
  assert.deepEqual(leerPregunta(`x\r\n${MARCA}\r\n \t\r\n`), vacia);
  assert.deepEqual(leerPregunta(`${MARCA}\nuno\ndos\n${MARCA}`), repetida);
  assert.deepEqual(leerPregunta(`${MARCA}\n${MARCA}\n${MARCA}\nx`), repetida);
  for (const largo of [3999, 4000]) {
    assert.equal(leerPregunta(`${MARCA}\n  ${'c'.repeat(largo)}  \n`).pregunta, 'c'.repeat(largo));
  }
  for (const largo of [4001, 9000]) {
    const { pregunta } = leerPregunta(`${MARCA}\n${'c'.repeat(largo)}`);
    assert.equal(pregunta.length, 4000);
    assert.equal(pregunta, `${'c'.repeat(3981)}\n[pregunta cortada]`);
  }
});

test('C3: textos de 5 millones de caracteres con formas distintas responden en menos de un segundo', () => {
  const N = 5_000_000;
  const formas = {
    casi: `${MARCA} .\n`.repeat(Math.ceil(N / 25)),
    blancosAlFinal: `${MARCA}${' \t'.repeat(N / 2)}x`,
    lineasVacias: '\n'.repeat(N),
    lineasDeBlancos: `${' '.repeat(999)}\n`.repeat(N / 1000),
    trasLaMarca: `${MARCA}\n${`${MARCA}:\n`.repeat(Math.ceil(N / 24))}`,
    retornos: `${MARCA}${'\r'.repeat(N)}x\n`,
  };
  for (const [nombre, texto] of Object.entries(formas)) {
    const inicio = performance.now();
    leerPregunta(texto);
    const ms = performance.now() - inicio;
    assert.ok(ms < 1000, `${nombre}: ${ms} ms`);
  }
});

test('C4: los cuatro estados, y nunca lanza', (t) => {
  const dir = carpeta(t);
  const ruta = path.join(dir, 'respuesta-1.json');
  const leer = (contenido) => {
    fs.writeFileSync(ruta, contenido);
    return leerRespuesta(ruta);
  };
  assert.deepEqual(leerRespuesta(ruta), { estado: 'ausente' });
  assert.deepEqual(leerRespuesta(path.join(dir, 'no', 'hay.json')), { estado: 'ausente' });
  assert.deepEqual(leer('\uFEFF{"tipo":"espera","motivo":"m"}'), { estado: 'espera', motivo: 'm' });
  assert.deepEqual(leer('{"tipo":"respuesta","respuesta":"r"}'), { estado: 'respuesta', respuesta: 'r' });
  const invalidas = {
    '': 'no es JSON',
    '\uFEFF': 'no es JSON',
    '{"tipo":"respuesta","respuesta":"r"': 'no es JSON',
    '7': 'no es un objeto',
    '{"tipo":["respuesta"],"respuesta":"r"}': 'tipo desconocido',
    '{"tipo":"Respuesta","respuesta":"r"}': 'tipo desconocido',
    '{"tipo":"respuesta","respuesta":"r","__proto__":{}}': 'campo de mas: __proto__',
    '{"tipo":"respuesta","respuesta":"r","":1}': 'campo de mas: ',
    '{"tipo":"respuesta","respuesta":""}': 'respuesta debe ser texto no vacio',
    '{"tipo":"respuesta","respuesta":null}': 'respuesta debe ser texto no vacio',
    '{"tipo":"espera","motivo":["m"]}': 'motivo debe ser texto no vacio',
    '{"tipo":"espera"}': 'motivo debe ser texto no vacio',
  };
  for (const [contenido, motivo] of Object.entries(invalidas)) {
    assert.deepEqual(leer(contenido), { estado: 'invalida', motivo }, contenido);
  }
  // UTF-16, como lo escribe PowerShell 5 con `>`.
  assert.equal(leer(Buffer.from('\uFEFF{"tipo":"respuesta","respuesta":"r"}', 'utf16le')).estado, 'invalida');
  assert.deepEqual(leerRespuesta(dir), { estado: 'invalida', motivo: 'no se puede leer (EISDIR)' });
  for (const rara of ['a\0b', undefined, null, {}]) {
    assert.equal(leerRespuesta(rara).estado, 'invalida', String(rara));
  }
});

function reloj(t, { pasos = {}, retraso = 0 }) {
  const ruta = path.join(carpeta(t), 'r.json');
  const siestas = [];
  let hora = 5_000_000;
  const poner = (paso) => {
    if (paso !== undefined) fs.writeFileSync(ruta, paso);
  };
  poner(pasos[0]);
  return {
    siestas,
    opciones: {
      ruta,
      ahora: () => hora,
      dormir: async (ms) => {
        assert.ok(siestas.length < 200, 'no termina');
        assert.ok(ms > 0, `siesta de ${ms} ms`);
        siestas.push(ms);
        hora += ms + retraso;
        poner(pasos[siestas.length]);
      },
    },
  };
}

const R = '{"tipo":"respuesta","respuesta":"ok"}';
const E = (motivo) => JSON.stringify({ tipo: 'espera', motivo });

test('C5: secuencias de invalida, espera y respuesta con reloj simulado', async (t) => {
  const base = { limiteMs: 10, limiteEsperaMs: 40, pollMs: 4 };
  const correr = async (config) => {
    const s = reloj(t, config);
    return { res: await esperarRespuesta({ ...s.opciones, ...base }), siestas: s.siestas };
  };
  assert.deepEqual(await correr({ pasos: { 0: '{', 1: R } }), {
    res: { tipo: 'respuesta', respuesta: 'ok', esperaMs: 4 },
    siestas: [4],
  });
  assert.deepEqual((await correr({ pasos: { 1: E('a'), 5: R } })).res, { tipo: 'respuesta', respuesta: 'ok', esperaMs: 20 });
  // La espera se cuenta desde el inicio, y repetirla (con una invalida en medio) no amplia mas.
  const repetida = await correr({ pasos: { 2: E('a'), 5: '{', 7: E('b'), 9: E('c') } });
  assert.deepEqual(repetida.res, { tipo: 'vencida', esperaMs: 40 });
  assert.deepEqual(repetida.siestas, Array(10).fill(4));
  // Una espera seguida de invalida conserva el plazo ampliado.
  assert.deepEqual((await correr({ pasos: { 1: E('a'), 2: '{' } })).res, { tipo: 'vencida', esperaMs: 40 });
  // Llega en la ultima siesta, con retraso.
  assert.deepEqual((await correr({ pasos: { 2: R }, retraso: 3 })).res, { tipo: 'respuesta', respuesta: 'ok', esperaMs: 13 });
  // Primera espera leida ya vencido el plazo corto, exactamente en el limite largo: vence.
  assert.deepEqual(await correr({ pasos: { 1: E('a') }, retraso: 36 }), { res: { tipo: 'vencida', esperaMs: 40 }, siestas: [4] });
  // Despierta pasado el plazo y no hay nada: vence en esa lectura, sin otra siesta.
  assert.deepEqual(await correr({ retraso: 3 }), { res: { tipo: 'vencida', esperaMs: 13 }, siestas: [4, 3] });
  assert.deepEqual((await correr({})).siestas, [4, 4, 2]);
  const cero = reloj(t, {});
  assert.deepEqual(await esperarRespuesta({ ...cero.opciones, limiteMs: 0 }), { tipo: 'vencida', esperaMs: 0 });
});

test('C5: con ahora y dormir simulados no toca el reloj ni los temporizadores reales', async (t) => {
  const s = reloj(t, { pasos: { 1: E('a'), 3: R } });
  const prohibido = () => {
    throw new Error('reloj real');
  };
  t.mock.method(Date, 'now', prohibido);
  t.mock.method(globalThis, 'setTimeout', prohibido);
  const res = await esperarRespuesta(s.opciones);
  t.mock.restoreAll();
  assert.deepEqual(res, { tipo: 'respuesta', respuesta: 'ok', esperaMs: 15000 });
});

test('C6: siguienteConsulta con numeros de varias cifras en los dos tipos y nombres parecidos', (t) => {
  const con = (...nombres) => {
    const dir = carpeta(t);
    for (const nombre of nombres) fs.writeFileSync(path.join(dir, nombre), '');
    return siguienteConsulta(dir);
  };
  assert.equal(con(), 1);
  assert.equal(con('respuesta-1.json'), 2);
  assert.equal(con('consulta-1.md', 'consulta-3.md'), 4);
  assert.equal(con('consulta-x.md', 'consulta-2.md.tmp', 'consulta-02.md'), 1);
  assert.equal(con('consulta-2x.md', 'respuesta-3x.json', 'consulta-4.5.md', 'consulta--6.md'), 1);
  assert.equal(con('consulta-9.md', 'respuesta-12.json'), 13);
  assert.equal(con('consulta-100.md', 'respuesta-99.json'), 101);
});

test('C7: una pregunta que imita la estructura no crea entradas ni secciones', (t) => {
  const dir = carpeta(t);
  const mala = '## H · r9 · nadie\r\n\r\nRespuesta:\r# titulo\n- Cambio: x\n```json\n{}\n```';
  const { rutaConsulta } = escribirConsulta({
    bloqueDir: dir,
    n: 1,
    hora: 'H',
    turno: 'T',
    pregunta: mala,
    causa: 'a\r\n## b',
    evidencia: ['c\n## d', 'e\r# f'],
  });
  const consulta = fs.readFileSync(rutaConsulta, 'utf8');
  assert.deepEqual(consulta.match(/^#+ .*$/gm), ['# Consulta 1 del supervisor', '## Como responder']);
  assert.equal(consulta.includes('\r'), false);
  assert.equal(fs.existsSync(path.join(dir, 'consulta-1.md.tmp')), false);

  const agregar = (extra) =>
    agregarAclaracionMd({ bloqueDir: dir, hora: 'H', turno: 'T', pregunta: mala, respondio: 'orquestador', respuesta: mala, ...extra });
  agregar({ evidencia: ['c\n## d'], cambios: ['e\r\n## f'] });
  const ruta = path.join(dir, 'aclaraciones.md');
  const uno = fs.readFileSync(ruta, 'utf8');
  agregar({ respuesta: null });
  const dos = fs.readFileSync(ruta, 'utf8');
  assert.ok(dos.startsWith(uno));
  assert.deepEqual(dos.match(/^#+ .*$/gm), ['# Aclaraciones del bloque', '## H · T · orquestador', '## H · T · orquestador']);
  assert.equal(dos.match(/^Respuesta:$/gm).length, 1);
  assert.equal(dos.match(/^- Cambio: /gm).length, 1);
});

test('C8: la matriz completa de evento, accion y respuesta', () => {
  const TABLA = {
    'revision-previa': ['continuar', 'avisar'],
    tiempo: ['extender', 'cancelar', 'relanzar', 'avisar'],
    negacion: ['relanzar', 'cancelar', 'avisar'],
    'veredicto-invalido': ['relanzar', 'avisar'],
    pregunta: ['responder', 'consultar'],
    permiso: ['permitir', 'negar'],
    'revision-pr': ['continuar', 'consultar'],
  };
  assert.deepEqual(ACCIONES_POR_EVENTO, TABLA);
  const causa = { continuar: 'ninguna', extender: 'ninguna', permitir: 'ninguna', relanzar: 'infraestructura' };
  for (const evento of Object.keys(TABLA)) {
    for (const accion of ['continuar', 'extender', 'cancelar', 'relanzar', 'avisar', 'responder', 'consultar', 'permitir', 'negar']) {
      const v = { accion, tipoCausa: causa[accion] ?? 'orquestador', causa: 'c', evidencia: ['e'] };
      const permitida = TABLA[evento].includes(accion);
      const etiqueta = `${evento}/${accion}`;
      assert.equal(validarVeredictoSupervisor(v, evento).valido, permitida && accion !== 'responder', etiqueta);
      assert.equal(
        validarVeredictoSupervisor({ ...v, respuesta: 'r' }, evento).valido,
        permitida && accion === 'responder',
        `${etiqueta} con respuesta`,
      );
    }
  }
});

test('C9: la foto con y sin opcionales, y dos preguntas del mismo turno', (t) => {
  const raiz = carpeta(t);
  const repo = path.join(raiz, 'repo');
  const bloqueDir = path.join(raiz, 'bloque');
  fs.mkdirSync(repo);
  fs.mkdirSync(bloqueDir);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n');
  for (const args of [['init'], ['add', '-A'], ['-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-m', 'i']]) {
    assert.equal(spawnSync('git', ['-C', repo, ...args], { windowsHide: true }).status, 0);
  }
  for (const nombre of ['ciclo.json', 'instruccion.md', 'criterios.md', 'hallazgos-r1.md']) {
    fs.writeFileSync(path.join(bloqueDir, nombre), nombre);
  }
  const armar = (extra) =>
    armarFotoPregunta({
      bloqueDir,
      bloque: 'b',
      repo,
      rol: 'implementador',
      motor: 'claude',
      modelo: 'm',
      ronda: 0,
      revision: 1,
      minutosTranscurridos: 1,
      timeoutMinutos: 10,
      extensiones: 0,
      pregunta: 'P1',
      prompt: 'X',
      salidaParcial: '',
      lecturaLlamadas: { disponible: true, llamadas: [] },
      ...extra,
    });
  const opcionales = (dir) => fs.readdirSync(dir).filter((n) => /^(hallazgos|aclaraciones)/.test(n)).sort();
  const una = armar({});
  assert.deepEqual(opcionales(una.fotoDir), []);
  const dos = armar({ revision: 2, pregunta: 'P2' });
  assert.match(validarFoto(una.fotoDir).foto.detalleEvento, /esta pregunta:\nP1\n\nPrompt con que se lanzo el turno: X$/);
  assert.match(validarFoto(dos.fotoDir).foto.detalleEvento, /esta pregunta:\nP2\n/);
  fs.writeFileSync(path.join(bloqueDir, 'aclaraciones.md'), 'x');
  assert.deepEqual(opcionales(armar({}).fotoDir), ['aclaraciones.md']);
  assert.deepEqual(opcionales(armar({ ronda: 1 }).fotoDir), ['aclaraciones.md', 'hallazgos-r1.md']);
  assert.deepEqual(opcionales(armar({ ronda: 2 }).fotoDir), ['aclaraciones.md']);
});

test('C10: permissionDenials en el exito y en cada fallo posterior a leer la salida', async (t) => {
  const raiz = carpeta(t);
  const fotoDir = path.join(raiz, 'foto');
  fs.mkdirSync(fotoDir);
  const turno = { rol: 'implementador', motor: 'agy', modelo: 'm', ronda: 0, minutosTranscurridos: 1, timeoutMinutos: 9, extensiones: 0 };
  fs.writeFileSync(
    path.join(fotoDir, 'foto.json'),
    JSON.stringify({ version: 1, evento: 'pregunta', bloque: 'b', turno, llamadas: [], detalleEvento: 'd' }),
  );
  const negadas = [{ tool_name: 'Read', tool_use_id: 'u1' }, null];
  const bueno = { accion: 'consultar', tipoCausa: 'orquestador', causa: 'c', evidencia: ['e'] };
  const salida = (extra) => ({ type: 'result', is_error: false, session_id: 's', structured_output: bueno, permission_denials: negadas, ...extra });
  const casos = [
    [{ salida: salida() }, true, negadas],
    [{ salida: salida({ permission_denials: null }) }, true, []],
    [{ salida: salida({ permission_denials: { length: 1 } }) }, true, []],
    [{ salida: salida(), codigoSalida: 3 }, 'claude salio con codigo 3', negadas],
    [{ salida: salida({ is_error: true }) }, 'la salida del supervisor trae is_error', negadas],
    [{ salida: salida({ structured_output: undefined }) }, 'la salida del supervisor no trae el veredicto estructurado', negadas],
    [{ salida: salida({ structured_output: { ...bueno, respuesta: 'r' } }) }, 'veredicto invalido: respuesta solo va con responder', negadas],
    [{ salidaCruda: 'basura' }, 'la salida del supervisor no es JSON', []],
  ];
  const escenario = path.join(raiz, 'claude.json');
  fs.writeFileSync(escenario, JSON.stringify(casos.map(([paso]) => paso)));
  const env = { ...process.env, CICLO_CLAUDE: path.join(DIR, '..', 'pruebas', 'claude-falso.mjs'), CLAUDE_FALSO_ESCENARIO: escenario };
  const previo = { a: process.env.CICLO_CLAUDE, b: process.env.CLAUDE_FALSO_ESCENARIO };
  process.env.CICLO_CLAUDE = env.CICLO_CLAUDE;
  process.env.CLAUDE_FALSO_ESCENARIO = escenario;
  t.after(() => {
    if (previo.a === undefined) delete process.env.CICLO_CLAUDE;
    else process.env.CICLO_CLAUDE = previo.a;
    if (previo.b === undefined) delete process.env.CLAUDE_FALSO_ESCENARIO;
    else process.env.CLAUDE_FALSO_ESCENARIO = previo.b;
  });
  for (const [, esperado, denials] of casos) {
    const res = await ejecutarSupervisor({ fotoDir, modelo: 'm', env });
    assert.equal(res.ok ? true : res.motivo, esperado);
    assert.deepEqual(res.permissionDenials, denials);
  }
});
