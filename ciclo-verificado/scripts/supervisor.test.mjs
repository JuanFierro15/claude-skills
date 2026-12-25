import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  ACCIONES_POR_EVENTO,
  ACCIONES_SUPERVISOR,
  EVENTOS_SUPERVISOR,
  TIPOS_CAUSA_SUPERVISOR,
  armarFotoPregunta,
  ejecutarSupervisor,
  leerArgumentosSupervisar,
  validarFoto,
  validarVeredictoSupervisor,
} from './ciclo.mjs';

const DIR_SCRIPTS = path.dirname(fileURLToPath(import.meta.url));
const RUTA_CICLO = path.join(DIR_SCRIPTS, 'ciclo.mjs');
const RUTA_CLAUDE_FALSO = path.join(DIR_SCRIPTS, 'pruebas', 'claude-falso.mjs');
const RUTA_ESQUEMA = path.join(DIR_SCRIPTS, '..', 'esquemas', 'supervisor.json');

function crearRaiz(t) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'ciclo-supervisor-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  return raiz;
}

function escribirFoto(dir, foto) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'foto.json'), `${JSON.stringify(foto, null, 2)}\n`, 'utf8');
}

function turnoBase() {
  return {
    rol: 'verificador',
    motor: 'claude',
    modelo: 'sonnet',
    ronda: 0,
    minutosTranscurridos: 80,
    timeoutMinutos: 100,
    extensiones: 0,
  };
}

function fotoBase(evento = 'tiempo') {
  const foto = {
    version: 1,
    evento,
    bloque: 'B4.1-sintaxis-rara',
    turno: turnoBase(),
    detalleEvento: 'el turno llego al 80 % de timeoutMinutos',
    llamadas: [
      { herramienta: 'bash', detalle: 'node --test ciclo-verificado/scripts/ciclo.test.mjs' },
      { herramienta: 'read', detalle: 'C:/repo/x.mjs', negado: true },
    ],
    revisionAnterior: null,
  };
  if (evento === 'revision-previa' || evento === 'revision-pr') delete foto.turno;
  if (evento === 'revision-pr') foto.revisionPr = revisionPrBase();
  return foto;
}

const ARCHIVOS_REVISION_PR = ['ronda-1.md', 'ronda-2.md', 'propuesta.md', 'diff.patch'];

function revisionPrBase() {
  return { pr: 51, rondas: 2, modeloPropuesta: 'opus', revisores: ['gemini-4-neon-medium', 'una persona'] };
}

function conFoto(raiz, foto, nombre = 'foto') {
  const dir = path.join(raiz, nombre);
  escribirFoto(dir, foto);
  if (foto.evento === 'revision-pr') {
    for (const archivo of ARCHIVOS_REVISION_PR) fs.writeFileSync(path.join(dir, archivo), `texto de ${archivo}\n`, 'utf8');
  }
  return dir;
}

// Un veredicto valido para cada accion, sin ayuda de las constantes del producto.
function veredictoValido(accion) {
  const base = { causa: 'una causa', evidencia: ['llamadas[0]'] };
  switch (accion) {
    case 'continuar':
    case 'extender':
    case 'permitir':
      return { accion, tipoCausa: 'ninguna', ...base };
    case 'cancelar':
    case 'negar':
      return { accion, tipoCausa: 'contenido', ...base };
    case 'avisar':
      return { accion, tipoCausa: 'orquestador', ...base };
    case 'responder':
      return { accion, tipoCausa: 'orquestador', ...base, respuesta: 'una respuesta' };
    case 'consultar':
      return { accion, tipoCausa: 'orquestador', ...base };
    default:
      return { accion, tipoCausa: 'infraestructura', ...base };
  }
}

// Tabla escrita a mano, independiente de las constantes del producto.
const TABLA = {
  'revision-previa': ['continuar', 'avisar'],
  tiempo: ['extender', 'cancelar', 'relanzar', 'avisar'],
  negacion: ['relanzar', 'cancelar', 'avisar'],
  'veredicto-invalido': ['relanzar', 'avisar'],
  pregunta: ['responder', 'consultar'],
  permiso: ['permitir', 'negar'],
  'revision-pr': ['continuar', 'consultar'],
};

const TODAS_LAS_ACCIONES = ['continuar', 'extender', 'cancelar', 'relanzar', 'avisar', 'responder', 'consultar', 'permitir', 'negar'];

function conEntorno(t, variables) {
  const previo = {};
  for (const [nombre, valor] of Object.entries(variables)) {
    previo[nombre] = process.env[nombre];
    if (valor === undefined) delete process.env[nombre];
    else process.env[nombre] = valor;
  }
  t.after(() => {
    for (const [nombre, valor] of Object.entries(previo)) {
      if (valor === undefined) delete process.env[nombre];
      else process.env[nombre] = valor;
    }
  });
}

function crearEscenario(raiz, pasos, nombre = 'escenario.json') {
  const ruta = path.join(raiz, nombre);
  fs.writeFileSync(ruta, JSON.stringify(pasos), 'utf8');
  return ruta;
}

function leerLlamadas(escenario) {
  const ruta = `${escenario}.llamadas.jsonl`;
  if (!fs.existsSync(ruta)) return [];
  return fs
    .readFileSync(ruta, 'utf8')
    .split('\n')
    .filter((linea) => linea.length > 0)
    .map((linea) => JSON.parse(linea));
}

function salidaClaude(structured, extra = {}) {
  return {
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: '',
    session_id: 'sesion-supervisor',
    structured_output: structured,
    usage: { input_tokens: 10, cache_creation_input_tokens: 2, cache_read_input_tokens: 3, output_tokens: 5 },
    total_cost_usd: 0.01,
    ...extra,
  };
}

let contadorEscenarios = 0;

function prepararMotor(t, raiz, pasos) {
  contadorEscenarios += 1;
  const escenario = crearEscenario(raiz, pasos, `escenario-${contadorEscenarios}.json`);
  conEntorno(t, {
    CICLO_CLAUDE: RUTA_CLAUDE_FALSO,
    CLAUDE_FALSO_ESCENARIO: escenario,
    CICLO_TIMEOUT_AGY_MS: undefined,
  });
  return escenario;
}

function valorDe(argv, opcion) {
  const i = argv.indexOf(opcion);
  assert.notEqual(i, -1, `falta ${opcion} en ${JSON.stringify(argv)}`);
  return argv[i + 1];
}

function instantanea(dir) {
  const resultado = {};
  for (const nombre of fs.readdirSync(dir).sort()) {
    resultado[nombre] = fs.readFileSync(path.join(dir, nombre), 'utf8');
  }
  return resultado;
}

function rutaReal(ruta) {
  return fs.realpathSync.native(ruta).toLowerCase();
}

// ---------------------------------------------------------------- validarFoto

test('C1: validarFoto acepta una foto valida de cada evento, con y sin llamadas y revisionAnterior', (t) => {
  const raiz = crearRaiz(t);
  const revision = { hora: '2026-12-15T10:00:00Z', accion: 'extender', causa: 'avanza' };
  let n = 0;
  for (const evento of ['negacion', 'tiempo', 'veredicto-invalido']) {
    for (const llamadas of [[], fotoBase().llamadas]) {
      for (const revisionAnterior of [null, revision, undefined]) {
        const foto = { ...fotoBase(evento), llamadas, revisionAnterior };
        const dir = conFoto(raiz, foto, `f${n}`);
        n += 1;
        const res = validarFoto(dir);
        assert.equal(res.ok, true, `${evento}: ${res.motivo}`);
        assert.equal(res.foto.evento, evento);
        assert.deepEqual(res.foto.llamadas, llamadas);
      }
    }
  }
  const sinTurno = fotoBase('revision-previa');
  assert.equal(sinTurno.turno, undefined);
  assert.equal(validarFoto(conFoto(raiz, sinTurno, 'sin-turno')).ok, true);
  const turnoNulo = { ...fotoBase('revision-previa'), turno: null };
  assert.equal(validarFoto(conFoto(raiz, turnoNulo, 'turno-nulo')).ok, true);
  const conRevision = { ...fotoBase('revision-previa'), revisionAnterior: revision };
  assert.equal(validarFoto(conFoto(raiz, conRevision, 'con-revision')).ok, true);
});

test('C1: validarFoto acepta el rol implementador, negado false y foto.json con BOM', (t) => {
  const raiz = crearRaiz(t);
  const foto = fotoBase('negacion');
  foto.turno.rol = 'implementador';
  foto.llamadas = [{ herramienta: 'bash', detalle: 'ls', negado: false }];
  assert.equal(validarFoto(conFoto(raiz, foto, 'a')).ok, true);
  const dirBom = conFoto(raiz, fotoBase(), 'b');
  const rutaFoto = path.join(dirBom, 'foto.json');
  fs.writeFileSync(rutaFoto, `\uFEFF${fs.readFileSync(rutaFoto, 'utf8')}`, 'utf8');
  assert.equal(validarFoto(dirBom).ok, true);
});

test('C2: validarFoto rechaza una carpeta sin foto.json, o sin leer, sin lanzar', (t) => {
  const raiz = crearRaiz(t);
  const vacia = path.join(raiz, 'vacia');
  fs.mkdirSync(vacia);
  const sinFoto = validarFoto(vacia);
  assert.equal(sinFoto.ok, false);
  assert.match(sinFoto.motivo, /^foto invalida: no se pudo leer foto\.json/);

  const comoCarpeta = path.join(raiz, 'foto-carpeta');
  fs.mkdirSync(path.join(comoCarpeta, 'foto.json'), { recursive: true });
  assert.match(validarFoto(comoCarpeta).motivo, /^foto invalida: no se pudo leer foto\.json/);

  for (const invalido of [undefined, null, '', 42, {}]) {
    const res = validarFoto(invalido);
    assert.equal(res.ok, false);
    assert.match(res.motivo, /^foto invalida: fotoDir debe ser texto no vacio$/);
  }
});

test('C2: validarFoto rechaza foto.json que no es JSON o no es un objeto', (t) => {
  const raiz = crearRaiz(t);
  const dir = path.join(raiz, 'f');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'foto.json'), '{ no es json', 'utf8');
  assert.equal(validarFoto(dir).motivo, 'foto invalida: foto.json no es JSON');
  for (const contenido of ['[]', '"texto"', '7', 'null', 'true']) {
    fs.writeFileSync(path.join(dir, 'foto.json'), contenido, 'utf8');
    const res = validarFoto(dir);
    assert.equal(res.ok, false, contenido);
    assert.equal(res.motivo, 'foto invalida: foto.json debe ser un objeto', contenido);
  }
});

const CASOS_FOTO_INVALIDA = [
  ['version 2', 'tiempo', (f) => { f.version = 2; }, 'foto invalida: version debe ser 1'],
  ['version como texto', 'tiempo', (f) => { f.version = '1'; }, 'foto invalida: version debe ser 1'],
  ['version ausente', 'tiempo', (f) => { delete f.version; }, 'foto invalida: version debe ser 1'],
  ['evento desconocido', 'tiempo', (f) => { f.evento = 'otro'; }, 'foto invalida: evento'],
  ['evento ausente', 'tiempo', (f) => { delete f.evento; }, 'foto invalida: evento'],
  ['bloque numerico', 'tiempo', (f) => { f.bloque = 7; }, 'foto invalida: bloque debe ser texto'],
  ['bloque ausente', 'tiempo', (f) => { delete f.bloque; }, 'foto invalida: bloque debe ser texto'],
  ['detalleEvento numerico', 'tiempo', (f) => { f.detalleEvento = 7; }, 'foto invalida: detalleEvento debe ser texto'],
  ['detalleEvento ausente', 'tiempo', (f) => { delete f.detalleEvento; }, 'foto invalida: detalleEvento debe ser texto'],
  ['turno ausente en tiempo', 'tiempo', (f) => { delete f.turno; }, 'foto invalida: turno debe ser un objeto'],
  ['turno nulo en tiempo', 'tiempo', (f) => { f.turno = null; }, 'foto invalida: turno debe ser un objeto'],
  ['turno ausente en negacion', 'negacion', (f) => { delete f.turno; }, 'foto invalida: turno debe ser un objeto'],
  ['turno nulo en veredicto-invalido', 'veredicto-invalido', (f) => { f.turno = null; }, 'foto invalida: turno debe ser un objeto'],
  ['turno texto', 'tiempo', (f) => { f.turno = 'x'; }, 'foto invalida: turno debe ser un objeto'],
  ['turno arreglo', 'tiempo', (f) => { f.turno = []; }, 'foto invalida: turno debe ser un objeto'],
  ['turno mal armado en revision-previa', 'revision-previa', (f) => { f.turno = { rol: 'otro' }; }, 'foto invalida: turno.rol'],
  ['rol desconocido', 'tiempo', (f) => { f.turno.rol = 'supervisor'; }, 'foto invalida: turno.rol debe ser implementador o verificador'],
  ['rol ausente', 'tiempo', (f) => { delete f.turno.rol; }, 'foto invalida: turno.rol'],
  ['motor numerico', 'tiempo', (f) => { f.turno.motor = 1; }, 'foto invalida: turno.motor debe ser texto'],
  ['motor ausente', 'tiempo', (f) => { delete f.turno.motor; }, 'foto invalida: turno.motor debe ser texto'],
  ['modelo numerico', 'tiempo', (f) => { f.turno.modelo = 1; }, 'foto invalida: turno.modelo debe ser texto'],
  ['modelo ausente', 'tiempo', (f) => { delete f.turno.modelo; }, 'foto invalida: turno.modelo debe ser texto'],
  ['llamadas texto', 'tiempo', (f) => { f.llamadas = 'x'; }, 'foto invalida: llamadas debe ser un arreglo'],
  ['llamadas objeto', 'tiempo', (f) => { f.llamadas = {}; }, 'foto invalida: llamadas debe ser un arreglo'],
  ['llamadas ausente', 'tiempo', (f) => { delete f.llamadas; }, 'foto invalida: llamadas debe ser un arreglo'],
  ['llamada que no es objeto', 'tiempo', (f) => { f.llamadas = ['x']; }, 'foto invalida: llamadas[0] debe ser un objeto'],
  ['llamada nula', 'tiempo', (f) => { f.llamadas = [null]; }, 'foto invalida: llamadas[0] debe ser un objeto'],
  ['primera llamada sin herramienta', 'tiempo', (f) => { f.llamadas = [{ detalle: 'x' }]; }, 'foto invalida: llamadas[0].herramienta debe ser texto'],
  ['herramienta numerica', 'tiempo', (f) => { f.llamadas = [{ herramienta: 1, detalle: 'x' }]; }, 'foto invalida: llamadas[0].herramienta debe ser texto'],
  ['primera llamada sin detalle', 'tiempo', (f) => { f.llamadas = [{ herramienta: 'bash' }]; }, 'foto invalida: llamadas[0].detalle debe ser texto'],
  ['segunda llamada sin herramienta', 'tiempo', (f) => { f.llamadas.push({ detalle: 'x' }); f.llamadas.push({ herramienta: 'a', detalle: 'b' }); }, 'foto invalida: llamadas[2].herramienta debe ser texto'],
  ['segunda llamada sin detalle', 'tiempo', (f) => { f.llamadas = [f.llamadas[0], { herramienta: 'bash' }]; }, 'foto invalida: llamadas[1].detalle debe ser texto'],
  ['ultima llamada con negado como texto', 'tiempo', (f) => { f.llamadas[1].negado = 'si'; }, 'foto invalida: llamadas[1].negado debe ser booleano'],
  ['primera llamada con negado numerico', 'tiempo', (f) => { f.llamadas[0].negado = 1; }, 'foto invalida: llamadas[0].negado debe ser booleano'],
  ['negado nulo', 'tiempo', (f) => { f.llamadas[0].negado = null; }, 'foto invalida: llamadas[0].negado debe ser booleano'],
  ['revisionAnterior texto', 'tiempo', (f) => { f.revisionAnterior = 'x'; }, 'foto invalida: revisionAnterior debe ser null o un objeto'],
  ['revisionAnterior sin hora', 'tiempo', (f) => { f.revisionAnterior = { accion: 'a', causa: 'c' }; }, 'foto invalida: revisionAnterior.hora debe ser texto'],
  ['revisionAnterior sin accion', 'tiempo', (f) => { f.revisionAnterior = { hora: 'h', causa: 'c' }; }, 'foto invalida: revisionAnterior.accion debe ser texto'],
  ['revisionAnterior sin causa', 'tiempo', (f) => { f.revisionAnterior = { hora: 'h', accion: 'a' }; }, 'foto invalida: revisionAnterior.causa debe ser texto'],
  ['revisionAnterior con hora numerica', 'tiempo', (f) => { f.revisionAnterior = { hora: 5, accion: 'a', causa: 'c' }; }, 'foto invalida: revisionAnterior.hora debe ser texto'],
];

for (const campo of ['ronda', 'minutosTranscurridos', 'timeoutMinutos', 'extensiones']) {
  const esperado = `foto invalida: turno.${campo} debe ser un entero >= 0`;
  CASOS_FOTO_INVALIDA.push(
    [`${campo} ausente`, 'tiempo', (f) => { delete f.turno[campo]; }, esperado],
    [`${campo} negativo`, 'tiempo', (f) => { f.turno[campo] = -1; }, esperado],
    [`${campo} decimal`, 'tiempo', (f) => { f.turno[campo] = 1.5; }, esperado],
    [`${campo} como texto`, 'tiempo', (f) => { f.turno[campo] = '3'; }, esperado],
    [`${campo} nulo`, 'tiempo', (f) => { f.turno[campo] = null; }, esperado],
  );
}

for (const [nombre, evento, mutar, esperado] of CASOS_FOTO_INVALIDA) {
  test(`C2: validarFoto rechaza ${nombre}`, (t) => {
    const raiz = crearRaiz(t);
    const foto = fotoBase(evento);
    mutar(foto);
    const res = validarFoto(conFoto(raiz, foto));
    assert.equal(res.ok, false);
    assert.ok(res.motivo.startsWith(esperado), `motivo: ${res.motivo}`);
  });
}

test('C2: validarFoto acepta el entero cero en los cuatro campos numericos del turno', (t) => {
  const raiz = crearRaiz(t);
  const foto = fotoBase();
  foto.turno = { ...turnoBase(), ronda: 0, minutosTranscurridos: 0, timeoutMinutos: 0, extensiones: 0 };
  assert.equal(validarFoto(conFoto(raiz, foto)).ok, true);
});

// -------------------------------------------------- validarVeredictoSupervisor

test('C3: validarVeredictoSupervisor acepta exactamente la tabla de 4 eventos x 5 acciones', () => {
  for (const evento of Object.keys(TABLA)) {
    for (const accion of TODAS_LAS_ACCIONES) {
      const veredicto = veredictoValido(accion);
      const res = validarVeredictoSupervisor(veredicto, evento);
      if (TABLA[evento].includes(accion)) {
        assert.equal(res.valido, true, `${evento} + ${accion}: ${res.motivo}`);
        assert.deepEqual(res.veredicto, veredicto);
      } else {
        assert.equal(res.valido, false, `${evento} + ${accion} debia rechazarse`);
        assert.ok(res.motivo.includes(accion) && res.motivo.includes(evento), res.motivo);
      }
    }
  }
});

test('C3: validarVeredictoSupervisor rechaza un evento desconocido', () => {
  for (const evento of ['otro', '', undefined, null, 'constructor', '__proto__', 'toString']) {
    const res = validarVeredictoSupervisor(veredictoValido('avisar'), evento);
    assert.equal(res.valido, false, String(evento));
    assert.match(res.motivo, /evento desconocido/);
  }
});

test('C3: validarVeredictoSupervisor rechaza lo que no es un objeto', () => {
  for (const crudo of [null, undefined, 'avisar', 5, [], [veredictoValido('avisar')]]) {
    const res = validarVeredictoSupervisor(crudo, 'tiempo');
    assert.equal(res.valido, false);
    assert.equal(res.motivo, 'veredicto invalido: debe ser un objeto');
  }
});

test('C3: validarVeredictoSupervisor rechaza campos de mas', () => {
  const res = validarVeredictoSupervisor({ ...veredictoValido('avisar'), extra: 1 }, 'tiempo');
  assert.equal(res.valido, false);
  assert.equal(res.motivo, 'veredicto invalido: campo no permitido: extra');
});

test('C3: validarVeredictoSupervisor rechaza accion y tipoCausa fuera de los enum', () => {
  for (const accion of ['reiniciar', '', undefined, 3, null]) {
    const res = validarVeredictoSupervisor({ ...veredictoValido('avisar'), accion }, 'tiempo');
    assert.equal(res.valido, false);
    assert.match(res.motivo, /^veredicto invalido: accion debe ser una de /);
  }
  for (const tipoCausa of ['humano', '', undefined, 3, null]) {
    const res = validarVeredictoSupervisor({ ...veredictoValido('avisar'), tipoCausa }, 'tiempo');
    assert.equal(res.valido, false);
    assert.match(res.motivo, /^veredicto invalido: tipoCausa debe ser uno de /);
  }
});

test('C3: validarVeredictoSupervisor rechaza causa vacia, ausente o que no es texto', () => {
  for (const causa of ['', undefined, 3, null, ['x']]) {
    const res = validarVeredictoSupervisor({ ...veredictoValido('avisar'), causa }, 'tiempo');
    assert.equal(res.valido, false);
    assert.equal(res.motivo, 'veredicto invalido: causa debe ser texto no vacio');
  }
});

test('C3: validarVeredictoSupervisor rechaza evidencia vacia, ausente o con elementos que no son texto', () => {
  for (const evidencia of [[], undefined, 'texto', {}, null]) {
    const res = validarVeredictoSupervisor({ ...veredictoValido('avisar'), evidencia }, 'tiempo');
    assert.equal(res.valido, false);
    assert.equal(res.motivo, 'veredicto invalido: evidencia debe ser un arreglo con al menos un texto');
  }
  const casos = [
    [[''], 0],
    [[5], 0],
    [[null], 0],
    [['ok', ''], 1],
    [['ok', 'ok', 7], 2],
  ];
  for (const [evidencia, indice] of casos) {
    const res = validarVeredictoSupervisor({ ...veredictoValido('avisar'), evidencia }, 'tiempo');
    assert.equal(res.valido, false);
    assert.equal(res.motivo, `veredicto invalido: evidencia[${indice}] debe ser texto no vacio`);
  }
  assert.equal(
    validarVeredictoSupervisor({ ...veredictoValido('avisar'), evidencia: ['a', 'b', 'c'] }, 'tiempo').valido,
    true,
  );
});

test('C3: validarVeredictoSupervisor rechaza un mensajeAgente que no es texto no vacio', () => {
  for (const mensajeAgente of ['', 5, null, ['x']]) {
    const veredicto = { ...veredictoValido('relanzar'), tipoCausa: 'agente', mensajeAgente };
    const res = validarVeredictoSupervisor(veredicto, 'tiempo');
    assert.equal(res.valido, false);
    assert.equal(res.motivo, 'veredicto invalido: mensajeAgente debe ser texto no vacio');
  }
});

test('C3: continuar y extender exigen tipoCausa ninguna', () => {
  const casos = [['continuar', 'revision-previa'], ['extender', 'tiempo']];
  for (const [accion, evento] of casos) {
    for (const tipoCausa of TIPOS_CAUSA_SUPERVISOR.filter((tipo) => tipo !== 'ninguna')) {
      const res = validarVeredictoSupervisor({ ...veredictoValido(accion), tipoCausa }, evento);
      assert.equal(res.valido, false, `${accion} + ${tipoCausa}`);
      assert.equal(res.motivo, `veredicto invalido: ${accion} exige tipoCausa ninguna`);
    }
  }
});

test('C3: avisar y cancelar exigen un tipoCausa distinto de ninguna y aceptan los otros cuatro', () => {
  const casos = [['avisar', 'tiempo'], ['cancelar', 'tiempo']];
  for (const [accion, evento] of casos) {
    const res = validarVeredictoSupervisor({ ...veredictoValido(accion), tipoCausa: 'ninguna' }, evento);
    assert.equal(res.valido, false, accion);
    assert.equal(res.motivo, `veredicto invalido: ${accion} exige un tipoCausa distinto de ninguna`);
    for (const tipoCausa of ['infraestructura', 'agente', 'orquestador', 'contenido']) {
      const ok = validarVeredictoSupervisor({ ...veredictoValido(accion), tipoCausa }, evento);
      assert.equal(ok.valido, true, `${accion} + ${tipoCausa}: ${ok.motivo}`);
    }
  }
});

test('C3: relanzar exige tipoCausa infraestructura o agente', () => {
  for (const tipoCausa of ['contenido', 'orquestador', 'ninguna']) {
    const res = validarVeredictoSupervisor({ ...veredictoValido('relanzar'), tipoCausa }, 'tiempo');
    assert.equal(res.valido, false, tipoCausa);
    assert.equal(res.motivo, 'veredicto invalido: relanzar exige tipoCausa infraestructura o agente');
  }
});

test('C3: mensajeAgente es obligatorio con relanzar + agente y esta prohibido en cualquier otro caso', () => {
  const sinMensaje = { ...veredictoValido('relanzar'), tipoCausa: 'agente' };
  const faltante = validarVeredictoSupervisor(sinMensaje, 'negacion');
  assert.equal(faltante.valido, false);
  assert.equal(faltante.motivo, 'veredicto invalido: relanzar con tipoCausa agente exige mensajeAgente');
  const conMensaje = { ...sinMensaje, mensajeAgente: 'usa una ruta dentro del repositorio' };
  assert.equal(validarVeredictoSupervisor(conMensaje, 'negacion').valido, true);

  for (const accion of TODAS_LAS_ACCIONES) {
    for (const evento of Object.keys(TABLA)) {
      if (!TABLA[evento].includes(accion)) continue;
      const base = veredictoValido(accion);
      if (accion === 'relanzar') {
        // relanzar + infraestructura no lleva mensaje.
        const prohibido = validarVeredictoSupervisor({ ...base, mensajeAgente: 'x' }, evento);
        assert.equal(prohibido.valido, false, `${evento} + relanzar + infraestructura`);
        assert.equal(prohibido.motivo, 'veredicto invalido: mensajeAgente solo va con relanzar y tipoCausa agente');
      } else {
        const prohibido = validarVeredictoSupervisor({ ...base, mensajeAgente: 'x' }, evento);
        assert.equal(prohibido.valido, false, `${evento} + ${accion}`);
        assert.equal(prohibido.motivo, 'veredicto invalido: mensajeAgente solo va con relanzar y tipoCausa agente');
      }
    }
  }
});

test('C3: relanzar con agente y mensajeAgente vale en los tres eventos que permiten relanzar', () => {
  for (const evento of ['tiempo', 'negacion', 'veredicto-invalido']) {
    const veredicto = { ...veredictoValido('relanzar'), tipoCausa: 'agente', mensajeAgente: 'corrige la ruta' };
    assert.equal(validarVeredictoSupervisor(veredicto, evento).valido, true, evento);
  }
});

// ------------------------------------------------------------------- esquema

test('C4: esquemas/supervisor.json es JSON valido, sin campos extra, y sus enum son las constantes', () => {
  const esquema = JSON.parse(fs.readFileSync(RUTA_ESQUEMA, 'utf8'));
  assert.equal(esquema.type, 'object');
  assert.equal(esquema.additionalProperties, false);
  assert.deepEqual(esquema.properties.accion.enum, ACCIONES_SUPERVISOR);
  assert.deepEqual(esquema.properties.tipoCausa.enum, TIPOS_CAUSA_SUPERVISOR);
  assert.deepEqual(esquema.properties.accion.enum, TODAS_LAS_ACCIONES);
  assert.deepEqual(esquema.properties.tipoCausa.enum, [
    'infraestructura',
    'agente',
    'orquestador',
    'contenido',
    'ninguna',
  ]);
  assert.deepEqual(esquema.required, ['accion', 'tipoCausa', 'causa', 'evidencia']);
  assert.deepEqual(Object.keys(esquema.properties).sort(), [
    'accion',
    'causa',
    'evidencia',
    'mensajeAgente',
    'respuesta',
    'tipoCausa',
  ]);
  assert.equal(esquema.properties.evidencia.minItems, 1);
});

test('C4: la tabla y los eventos exportados son los de la tarea', () => {
  assert.deepEqual(ACCIONES_POR_EVENTO, TABLA);
  assert.deepEqual([...EVENTOS_SUPERVISOR].sort(), Object.keys(TABLA).sort());
});

// ------------------------------------------------------- ejecutarSupervisor

test('C5: ejecutarSupervisor devuelve el veredicto, el consumo y los segundos, y lanza claude solo con lectura', async (t) => {
  const raiz = crearRaiz(t);
  const veredicto = veredictoValido('extender');
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredicto) }]);
  const fotoDir = conFoto(raiz, fotoBase('tiempo'));
  fs.writeFileSync(path.join(fotoDir, 'criterios.md'), '- C1: algo\n', 'utf8');
  const antes = instantanea(fotoDir);

  const res = await ejecutarSupervisor({ fotoDir, modelo: 'sonnet-falso' });

  assert.equal(res.ok, true, res.motivo);
  assert.deepEqual(res.veredicto, veredicto);
  assert.equal(typeof res.segundos, 'number');
  assert.ok(res.segundos >= 0);
  assert.deepEqual(
    { ...res.consumo, duracionSegundos: undefined },
    {
      turno: 'supervisor',
      motor: 'claude',
      modelo: 'sonnet-falso',
      effort: null,
      estado: 'SUCCESS',
      tokensEntrada: 12,
      tokensCache: 3,
      tokensSalida: 5,
      costoUsd: 0.01,
      duracionSegundos: undefined,
      accionesNegadas: null,
    },
  );
  assert.equal(typeof res.consumo.duracionSegundos, 'number');

  const llamadas = leerLlamadas(escenario);
  assert.equal(llamadas.length, 1);
  const { argv, cwd } = llamadas[0];
  assert.equal(rutaReal(cwd), rutaReal(fotoDir));
  assert.equal(argv[0], '-p');
  assert.equal(valorDe(argv, '--model'), 'sonnet-falso');
  assert.equal(valorDe(argv, '--tools'), 'Read,Glob,Grep');
  assert.ok(argv.includes('--strict-mcp-config'));
  assert.equal(valorDe(argv, '--permission-mode'), 'dontAsk');
  assert.equal(valorDe(argv, '--output-format'), 'json');
  const esquemaLinea = valorDe(argv, '--json-schema');
  assert.ok(!esquemaLinea.includes('\n'));
  assert.deepEqual(JSON.parse(esquemaLinea), JSON.parse(fs.readFileSync(RUTA_ESQUEMA, 'utf8')));
  const modoSupervisor = valorDe(argv, '--append-system-prompt');
  assert.match(modoSupervisor, /supervisor/);
  assert.ok(!argv.includes('--effort'));
  for (const prohibido of ['--resume', '--dangerously-skip-permissions', '--add-dir', '--mcp-config']) {
    assert.ok(!argv.includes(prohibido), prohibido);
  }
  for (const herramienta of ['Bash', 'Write', 'Edit', 'NotebookEdit', 'WebSearch', 'Task']) {
    assert.ok(!valorDe(argv, '--tools').includes(herramienta), herramienta);
  }

  assert.deepEqual(instantanea(fotoDir), antes);
});

test('C5: --effort aparece solo cuando se pasa', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [
    { salida: salidaClaude(veredictoValido('extender')) },
    { salida: salidaClaude(veredictoValido('extender')) },
  ]);
  const fotoDir = conFoto(raiz, fotoBase('tiempo'));

  const sin = await ejecutarSupervisor({ fotoDir, modelo: 'm1' });
  const con = await ejecutarSupervisor({ fotoDir, modelo: 'm2', effort: 'high' });

  assert.equal(sin.ok, true, sin.motivo);
  assert.equal(con.ok, true, con.motivo);
  const [primera, segunda] = leerLlamadas(escenario);
  assert.ok(!primera.argv.includes('--effort'));
  assert.equal(valorDe(segunda.argv, '--effort'), 'high');
  assert.equal(valorDe(segunda.argv, '--model'), 'm2');
  assert.equal(con.consumo.effort, 'high');
  assert.equal(con.consumo.modelo, 'm2');
});

test('C5: el parametro env llega al motor y no se mezcla con el entorno del proceso', async (t) => {
  const raiz = crearRaiz(t);
  const señuelo = crearEscenario(raiz, [{ salida: salidaClaude(veredictoValido('avisar')) }], 'senuelo.json');
  const real = crearEscenario(raiz, [{ salida: salidaClaude(veredictoValido('extender')) }], 'real.json');
  conEntorno(t, { CICLO_CLAUDE: RUTA_CLAUDE_FALSO, CLAUDE_FALSO_ESCENARIO: señuelo, CICLO_TIMEOUT_AGY_MS: undefined });
  const fotoDir = conFoto(raiz, fotoBase('tiempo'));

  const res = await ejecutarSupervisor({
    fotoDir,
    modelo: 'm',
    env: { ...process.env, CLAUDE_FALSO_ESCENARIO: real },
  });

  assert.equal(res.ok, true, res.motivo);
  assert.equal(res.veredicto.accion, 'extender');
  assert.equal(leerLlamadas(real).length, 1);
  assert.equal(leerLlamadas(señuelo).length, 0);
});

test('C6: el prompt trae el evento, la ruta absoluta de la foto y solo las acciones del evento', async (t) => {
  const raiz = crearRaiz(t);
  const casos = [
    ['revision-previa', 'continuar, avisar', 'avisar'],
    ['tiempo', 'extender, cancelar, relanzar, avisar', 'extender'],
    ['negacion', 'relanzar, cancelar, avisar', 'avisar'],
    ['veredicto-invalido', 'relanzar, avisar', 'avisar'],
  ];
  for (const [evento, acciones, accionDelVeredicto] of casos) {
    const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido(accionDelVeredicto)) }]);
    const fotoDir = conFoto(raiz, fotoBase(evento), `foto-${evento}`);

    const res = await ejecutarSupervisor({ fotoDir, modelo: 'm' });

    assert.equal(res.ok, true, `${evento}: ${res.motivo}`);
    const prompt = valorDe(leerLlamadas(escenario)[0].argv, '-p');
    assert.ok(prompt.includes(`\`${evento}\``), `${evento}: falta el evento`);
    assert.ok(prompt.includes(path.resolve(fotoDir)), `${evento}: falta la ruta absoluta`);
    assert.ok(path.isAbsolute(path.resolve(fotoDir)));
    assert.ok(prompt.includes(`de estas: ${acciones}.`), `${evento}: faltan las acciones ${acciones}`);
    assert.ok(!prompt.includes('{{'), `${evento}: quedo un marcador`);
    assert.ok(!prompt.includes('}}'), `${evento}: quedo un marcador`);
  }
});

test('C6: con revision-previa las acciones permitidas son solo continuar y avisar', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('continuar')) }]);
  const fotoDir = conFoto(raiz, fotoBase('revision-previa'));
  await ejecutarSupervisor({ fotoDir, modelo: 'm' });
  const prompt = valorDe(leerLlamadas(escenario)[0].argv, '-p');
  const linea = prompt.split('\n').find((l) => l.includes('de estas:'));
  assert.ok(linea.includes('de estas: continuar, avisar.'), linea);
  for (const otra of ['extender', 'cancelar', 'relanzar']) {
    assert.ok(!linea.includes(otra), `${otra} en ${linea}`);
  }
});

test('C6: una plantilla con un marcador desconocido da ok false con motivo plantilla: y no lanza el motor', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('extender')) }]);
  const fotoDir = conFoto(raiz, fotoBase('tiempo'));
  const rutaPlantilla = path.join(raiz, 'plantilla.md');
  fs.writeFileSync(rutaPlantilla, '{{EVENTO}} {{FOTO}} {{ACCIONES}} {{OTRO}}\n', 'utf8');

  const res = await ejecutarSupervisor({ fotoDir, modelo: 'm', rutaPlantilla });

  assert.equal(res.ok, false);
  assert.equal(res.motivo, 'plantilla: marcador sin reemplazar {{OTRO}}');
  assert.equal(leerLlamadas(escenario).length, 0);
  assert.equal(fs.existsSync(`${escenario}.llamadas.jsonl`), false);
});

test('C6: una plantilla con llaves dobles sueltas tambien se rechaza y una completa se arma entera', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('extender')) }]);
  const fotoDir = conFoto(raiz, fotoBase('tiempo'));
  const rutaPlantilla = path.join(raiz, 'plantilla.md');

  fs.writeFileSync(rutaPlantilla, '{{EVENTO}} {{ sin cerrar\n', 'utf8');
  const suelta = await ejecutarSupervisor({ fotoDir, modelo: 'm', rutaPlantilla });
  assert.equal(suelta.ok, false);
  assert.equal(suelta.motivo, 'plantilla: marcador sin reemplazar {{');
  assert.equal(leerLlamadas(escenario).length, 0);

  fs.writeFileSync(rutaPlantilla, '{{EVENTO}} {{\nOTRO}}\n', 'utf8');
  const partido = await ejecutarSupervisor({ fotoDir, modelo: 'm', rutaPlantilla });
  assert.equal(partido.ok, false);
  assert.equal(partido.motivo, 'plantilla: marcador sin reemplazar {{\nOTRO}}');
  assert.equal(leerLlamadas(escenario).length, 0);

  // Llaves dentro del marcador: el nombre no puede contener `{` ni `}`.
  const casosLlaves = [
    ['{{EVENTO}} {{A{{B}}\n', '{{B}}'],
    ['{{EVENTO}} {{A}}B}}\n', '{{A}}'],
  ];
  for (const [texto, marcador] of casosLlaves) {
    fs.writeFileSync(rutaPlantilla, texto, 'utf8');
    const conLlaves = await ejecutarSupervisor({ fotoDir, modelo: 'm', rutaPlantilla });
    assert.equal(conLlaves.ok, false, texto);
    assert.equal(conLlaves.motivo, `plantilla: marcador sin reemplazar ${marcador}`, texto);
  }
  assert.equal(leerLlamadas(escenario).length, 0);

  fs.writeFileSync(rutaPlantilla, 'E={{EVENTO}} E2={{EVENTO}} F={{FOTO}} A={{ACCIONES}}\n', 'utf8');
  const completa = await ejecutarSupervisor({ fotoDir, modelo: 'm', rutaPlantilla });
  assert.equal(completa.ok, true, completa.motivo);
  const prompt = valorDe(leerLlamadas(escenario)[0].argv, '-p');
  assert.equal(
    prompt.trim(),
    `E=tiempo E2=tiempo F=${path.resolve(fotoDir)} A=extender, cancelar, relanzar, avisar`,
  );
});

test('C6: una ruta de foto que parece un marcador entra tal cual al prompt', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('extender')) }]);
  const fotoDir = conFoto(raiz, fotoBase('tiempo'), '{{ACCIONES}}');
  const rutaPlantilla = path.join(raiz, 'plantilla.md');
  fs.writeFileSync(rutaPlantilla, 'F={{FOTO}} A={{ACCIONES}}\n', 'utf8');

  const res = await ejecutarSupervisor({ fotoDir, modelo: 'm', rutaPlantilla });

  assert.equal(res.ok, true, res.motivo);
  const prompt = valorDe(leerLlamadas(escenario)[0].argv, '-p');
  assert.equal(prompt.trim(), `F=${path.resolve(fotoDir)} A=extender, cancelar, relanzar, avisar`);
});

test('C6: una plantilla que no se puede leer da ok false con motivo plantilla: y no lanza el motor', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('extender')) }]);
  const fotoDir = conFoto(raiz, fotoBase('tiempo'));
  const res = await ejecutarSupervisor({ fotoDir, modelo: 'm', rutaPlantilla: path.join(raiz, 'no-existe.md') });
  assert.equal(res.ok, false);
  assert.match(res.motivo, /^plantilla: no se pudo leer /);
  assert.equal(leerLlamadas(escenario).length, 0);
});

test('C7: una foto invalida da ok false sin lanzar el motor', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('extender')) }]);
  const foto = fotoBase('tiempo');
  foto.turno.minutosTranscurridos = -1;
  const fotoDir = conFoto(raiz, foto);

  const res = await ejecutarSupervisor({ fotoDir, modelo: 'm' });

  assert.deepEqual(res, {
    ok: false,
    motivo: 'foto invalida: turno.minutosTranscurridos debe ser un entero >= 0',
  });
  assert.equal(fs.existsSync(`${escenario}.llamadas.jsonl`), false);
});

test('C7: sin modelo da ok false sin lanzar el motor', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('extender')) }]);
  const fotoDir = conFoto(raiz, fotoBase('tiempo'));
  for (const modelo of [undefined, '', 5]) {
    const res = await ejecutarSupervisor({ fotoDir, modelo });
    assert.deepEqual(res, { ok: false, motivo: 'configuracion: modelo debe ser texto no vacio' });
  }
  assert.equal(fs.existsSync(`${escenario}.llamadas.jsonl`), false);
});

test('C7: CICLO_CLAUDE a un archivo que no existe da ok false con la causa', async (t) => {
  const raiz = crearRaiz(t);
  const inexistente = path.join(raiz, 'no-existe-claude.mjs');
  conEntorno(t, { CICLO_CLAUDE: inexistente, CICLO_TIMEOUT_AGY_MS: undefined });
  const fotoDir = conFoto(raiz, fotoBase('tiempo'));

  const res = await ejecutarSupervisor({ fotoDir, modelo: 'm' });

  assert.equal(res.ok, false);
  assert.equal(
    res.motivo,
    `no se pudo ejecutar claude: CICLO_CLAUDE apunta a un archivo inexistente: ${path.resolve(inexistente)}`,
  );
  assert.equal(res.consumo, null);
  assert.equal(typeof res.segundos, 'number');
});

test('C7: un codigo de salida distinto de 0 da ok false aunque la salida traiga un veredicto', async (t) => {
  const raiz = crearRaiz(t);
  prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('extender')), codigoSalida: 3 }]);
  const fotoDir = conFoto(raiz, fotoBase('tiempo'));

  const res = await ejecutarSupervisor({ fotoDir, modelo: 'm' });

  assert.equal(res.ok, false);
  assert.equal(res.motivo, 'claude salio con codigo 3');
  assert.equal(res.consumo.tokensSalida, 5);
  assert.equal(typeof res.segundos, 'number');
});

test('C7: un codigo de salida distinto de 0 sin salida da ok false con consumo null', async (t) => {
  const raiz = crearRaiz(t);
  prepararMotor(t, raiz, [{ codigoSalida: 1, stderr: 'boom\n' }]);
  const fotoDir = conFoto(raiz, fotoBase('tiempo'));
  const res = await ejecutarSupervisor({ fotoDir, modelo: 'm' });
  assert.equal(res.ok, false);
  assert.equal(res.motivo, 'claude salio con codigo 1');
  assert.equal(res.consumo, null);
});

test('C7: pasarse del tiempo da ok false y no un veredicto', async (t) => {
  const raiz = crearRaiz(t);
  prepararMotor(t, raiz, [{ esperarMs: 8000, salida: salidaClaude(veredictoValido('extender')) }]);
  conEntorno(t, { CICLO_TIMEOUT_AGY_MS: '400' });
  const fotoDir = conFoto(raiz, fotoBase('tiempo'));

  const inicio = Date.now();
  const res = await ejecutarSupervisor({ fotoDir, modelo: 'm' });

  assert.ok(Date.now() - inicio < 7000, 'debia cortar antes de que el motor termine solo');
  assert.equal(res.ok, false);
  assert.equal(res.motivo, 'el supervisor se paso del tiempo');
  assert.equal(res.consumo, null);
  assert.equal(typeof res.segundos, 'number');
});

test('C7: una salida que no es JSON da ok false', async (t) => {
  const raiz = crearRaiz(t);
  prepararMotor(t, raiz, [{ salidaCruda: 'esto no es json\n' }]);
  const fotoDir = conFoto(raiz, fotoBase('tiempo'));
  const res = await ejecutarSupervisor({ fotoDir, modelo: 'm' });
  assert.equal(res.ok, false);
  assert.equal(res.motivo, 'la salida del supervisor no es JSON');
  assert.equal(res.consumo, null);
});

test('C7: una salida con is_error true da ok false aunque traiga un veredicto', async (t) => {
  const raiz = crearRaiz(t);
  prepararMotor(t, raiz, [
    { salida: salidaClaude(veredictoValido('extender'), { is_error: true, subtype: 'error_during_execution' }) },
  ]);
  const fotoDir = conFoto(raiz, fotoBase('tiempo'));
  const res = await ejecutarSupervisor({ fotoDir, modelo: 'm' });
  assert.equal(res.ok, false);
  assert.equal(res.motivo, 'la salida del supervisor trae is_error');
  assert.equal(res.consumo.tokensEntrada, 12);
});

test('C7: una salida sin veredicto estructurado da ok false', async (t) => {
  const raiz = crearRaiz(t);
  prepararMotor(t, raiz, [
    { salida: salidaClaude(undefined, { result: 'texto sin estructura' }) },
    { salida: salidaClaude(null) },
  ]);
  const fotoDir = conFoto(raiz, fotoBase('tiempo'));
  for (let i = 0; i < 2; i += 1) {
    const res = await ejecutarSupervisor({ fotoDir, modelo: 'm' });
    assert.equal(res.ok, false);
    assert.equal(res.motivo, 'la salida del supervisor no trae el veredicto estructurado');
    assert.equal(res.consumo.tokensSalida, 5);
  }
});

test('C7: un veredicto que no cumple la tabla del evento da ok false con el motivo del validador', async (t) => {
  const raiz = crearRaiz(t);
  prepararMotor(t, raiz, [
    { salida: salidaClaude(veredictoValido('extender')) },
    { salida: salidaClaude('no soy un objeto') },
  ]);
  const fotoDir = conFoto(raiz, fotoBase('revision-previa'));

  const fuera = await ejecutarSupervisor({ fotoDir, modelo: 'm' });
  assert.equal(fuera.ok, false);
  assert.equal(fuera.motivo, 'veredicto invalido: la accion extender no esta permitida en el evento revision-previa');
  assert.equal(fuera.consumo.tokensSalida, 5);

  const texto = await ejecutarSupervisor({ fotoDir, modelo: 'm' });
  assert.equal(texto.ok, false);
  assert.equal(texto.motivo, 'veredicto invalido: debe ser un objeto');
});

test('C7: un fallo inesperado al lanzar da ok false con error interno, sin lanzar', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('extender')) }]);
  const fotoDir = conFoto(raiz, fotoBase('tiempo'));

  // Un `env` cuyo acceso lanza rompe la ejecucion antes de lanzar nada.
  const res = await ejecutarSupervisor({
    fotoDir,
    modelo: 'm',
    get env() {
      throw new Error('env roto');
    },
  });

  assert.equal(res.ok, false);
  assert.match(res.motivo, /^error interno: /);
  assert.equal(leerLlamadas(escenario).length, 0);
});

// -------------------------------------------------------------- --supervisar

function correrSupervisar(args, env = {}, cwd) {
  return spawnSync(process.execPath, [RUTA_CICLO, '--supervisar', ...args], {
    encoding: 'utf8',
    windowsHide: true,
    cwd,
    env: { ...process.env, ...env },
  });
}

test('C8: --supervisar imprime un solo JSON y sale con 0 cuando ok es true', (t) => {
  const raiz = crearRaiz(t);
  const veredicto = veredictoValido('extender');
  const escenario = crearEscenario(raiz, [{ salida: salidaClaude(veredicto) }]);
  const fotoDir = conFoto(raiz, fotoBase('tiempo'));
  const cwd = path.join(raiz, 'cwd');
  fs.mkdirSync(cwd);
  const antes = instantanea(fotoDir);

  const res = correrSupervisar(
    [fotoDir, '--modelo', 'sonnet-falso', '--effort', 'high', '--timeout', '7'],
    { CICLO_CLAUDE: RUTA_CLAUDE_FALSO, CLAUDE_FALSO_ESCENARIO: escenario },
    cwd,
  );

  assert.equal(res.status, 0, res.stderr);
  const salida = JSON.parse(res.stdout);
  assert.equal(salida.ok, true);
  assert.deepEqual(salida.veredicto, veredicto);
  assert.equal(typeof salida.segundos, 'number');
  assert.equal(salida.consumo.modelo, 'sonnet-falso');
  assert.equal(res.stdout.trim().split('\n').filter((l) => l === '{').length, 1);
  const llamadas = leerLlamadas(escenario);
  assert.equal(llamadas.length, 1);
  assert.equal(valorDe(llamadas[0].argv, '--model'), 'sonnet-falso');
  assert.equal(valorDe(llamadas[0].argv, '--effort'), 'high');
  assert.deepEqual(fs.readdirSync(cwd), []);
  assert.deepEqual(instantanea(fotoDir), antes);
  assert.equal(fs.existsSync(path.join(fotoDir, 'resultado.json')), false);
  assert.equal(fs.existsSync(path.join(cwd, 'resultado.json')), false);
});

test('C8: --supervisar sale con 1 y el motivo cuando ok es false', (t) => {
  const raiz = crearRaiz(t);
  const escenario = crearEscenario(raiz, [{ salida: salidaClaude(veredictoValido('extender')), codigoSalida: 3 }]);
  const fotoDir = conFoto(raiz, fotoBase('tiempo'));
  const res = correrSupervisar([fotoDir, '--modelo', 'm'], {
    CICLO_CLAUDE: RUTA_CLAUDE_FALSO,
    CLAUDE_FALSO_ESCENARIO: escenario,
  });
  assert.equal(res.status, 1, res.stderr);
  const salida = JSON.parse(res.stdout);
  assert.equal(salida.ok, false);
  assert.equal(salida.motivo, 'claude salio con codigo 3');
});

test('C8: --supervisar con una foto invalida sale con 1 sin lanzar el motor', (t) => {
  const raiz = crearRaiz(t);
  const escenario = crearEscenario(raiz, [{ salida: salidaClaude(veredictoValido('extender')) }]);
  const vacia = path.join(raiz, 'vacia');
  fs.mkdirSync(vacia);
  const res = correrSupervisar([vacia, '--modelo', 'm'], {
    CICLO_CLAUDE: RUTA_CLAUDE_FALSO,
    CLAUDE_FALSO_ESCENARIO: escenario,
  });
  assert.equal(res.status, 1, res.stderr);
  assert.match(JSON.parse(res.stdout).motivo, /^foto invalida: /);
  assert.equal(fs.existsSync(`${escenario}.llamadas.jsonl`), false);
});

const USOS_INVALIDOS = [
  ['sin argumentos', []],
  ['sin carpeta', ['--modelo', 'm']],
  ['sin --modelo', ['FOTO']],
  ['--modelo sin valor', ['FOTO', '--modelo']],
  ['--modelo vacio', ['FOTO', '--modelo', '']],
  ['--timeout 0', ['FOTO', '--modelo', 'm', '--timeout', '0']],
  ['--timeout -1', ['FOTO', '--modelo', 'm', '--timeout', '-1']],
  ['--timeout 1.5', ['FOTO', '--modelo', 'm', '--timeout', '1.5']],
  ['--timeout abc', ['FOTO', '--modelo', 'm', '--timeout', 'abc']],
  ['--timeout vacio', ['FOTO', '--modelo', 'm', '--timeout', '']],
  ['--timeout sin valor', ['FOTO', '--modelo', 'm', '--timeout']],
  ['--effort sin valor', ['FOTO', '--modelo', 'm', '--effort']],
  ['una segunda carpeta', ['FOTO', 'OTRA', '--modelo', 'm']],
  ['una opcion desconocida', ['FOTO', '--modelo', 'm', '--otra']],
  ['una opcion desconocida antes de la carpeta', ['--otra', 'FOTO', '--modelo', 'm']],
  ['una opcion desconocida y sin carpeta', ['--otra', '--modelo', 'm']],
];

for (const [nombre, argumentos] of USOS_INVALIDOS) {
  test(`C8: --supervisar ${nombre} escribe el uso en stderr y sale con 2 sin lanzar el motor`, (t) => {
    const raiz = crearRaiz(t);
    const escenario = crearEscenario(raiz, [{ salida: salidaClaude(veredictoValido('extender')) }]);
    const fotoDir = conFoto(raiz, fotoBase('tiempo'));
    const args = argumentos.map((a) => (a === 'FOTO' ? fotoDir : a === 'OTRA' ? raiz : a));
    const res = correrSupervisar(args, { CICLO_CLAUDE: RUTA_CLAUDE_FALSO, CLAUDE_FALSO_ESCENARIO: escenario });
    assert.equal(res.status, 2, res.stdout);
    assert.match(res.stderr, /^uso: node ciclo-verificado\/scripts\/ciclo\.mjs --supervisar <fotoDir> --modelo <modelo>/);
    assert.equal(res.stdout, '');
    assert.equal(fs.existsSync(`${escenario}.llamadas.jsonl`), false);
  });
}

test('C8: leerArgumentosSupervisar lee la carpeta, el modelo, el effort y el timeout en cualquier orden', () => {
  assert.deepEqual(leerArgumentosSupervisar(['/f', '--modelo', 'sonnet']), {
    fotoDir: '/f',
    modelo: 'sonnet',
    effort: undefined,
    timeoutMinutos: undefined,
  });
  assert.deepEqual(leerArgumentosSupervisar(['--timeout', '7', '--effort', 'high', '--modelo', 'opus', '/f']), {
    fotoDir: '/f',
    modelo: 'opus',
    effort: 'high',
    timeoutMinutos: 7,
  });
  assert.equal(leerArgumentosSupervisar(['/f', '--modelo', 'm', '--timeout', '10']).timeoutMinutos, 10);
  assert.equal(leerArgumentosSupervisar(['--otra', '--modelo', 'm']), null);
  assert.equal(leerArgumentosSupervisar(['--otra', '/f', '--modelo', 'm']), null);
  assert.equal(leerArgumentosSupervisar(['/f', '--modelo', 'm', '--otra']), null);
  assert.equal(leerArgumentosSupervisar(['/f', '--modelo', 'm', '--timeout', '01']), null);
  assert.equal(leerArgumentosSupervisar(['/f', '--modelo', 'm', '--timeout', '1e3']), null);
  assert.equal(leerArgumentosSupervisar(['/f', '--modelo', 'm', '--timeout', ' 5']), null);
});

test('C9: ciclo.mjs importa supervisor.mjs en una sola linea y lo reexporta en otra', () => {
  const texto = fs.readFileSync(RUTA_CICLO, 'utf8');
  const lineas = texto.split('\n').filter((linea) => linea.includes('supervisor.mjs'));
  assert.equal(lineas.length, 2, lineas.join('\n'));
  assert.ok(lineas.some((linea) => /^import \{[^}]*\bmostrarSupervisor\b[^}]*\} from '\.\/lib\/supervisor\.mjs';$/.test(linea.trim())));
  assert.ok(lineas.some((linea) => linea.startsWith('export {')));
  assert.equal(texto.match(/mostrarSupervisor/g).length, 2);
});

test('C10: supervisor.mjs importa solo de modulos anteriores en la tabla de referencia/script.md', () => {
  const dirLib = path.join(DIR_SCRIPTS, 'lib');
  const fuente = fs.readFileSync(path.join(dirLib, 'supervisor.mjs'), 'utf8');
  const importados = [...fuente.matchAll(/from '(\.\/[^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(importados.sort(), ['./comun.mjs', './motores.mjs', './veredicto.mjs']);

  const referencia = fs.readFileSync(path.join(DIR_SCRIPTS, '..', 'referencia', 'script.md'), 'utf8');
  const modulos = [...referencia.matchAll(/^\| `([\w-]+\.mjs)` \|/gm)].map((m) => m[1]);
  assert.equal(modulos.at(-1), 'supervisor.mjs');
  assert.equal(modulos.at(-2), 'metricas.mjs');
  for (const importado of importados) {
    const nombre = importado.replace('./', '');
    assert.ok(modulos.indexOf(nombre) !== -1 && modulos.indexOf(nombre) < modulos.indexOf('supervisor.mjs'), nombre);
  }
});

// ------------------------------------------------ correcciones del PR #64 (B6.1b)

test('B6.1b C1: leerArgumentosSupervisar rechaza los casos ambiguos y acepta los validos', () => {
  const rechazados = [
    ['foto', '--modelo', '--effort'],
    ['--modelo', '--effort', 'foto'],
    ['foto', '--modelo', 's', '--effort', '--timeout'],
    ['foto', '--modelo', 'haiku', '--modelo', 'opus'],
    ['foto', '--modelo', 's', '--effort', 'low', '--effort', 'high'],
    ['foto', '--modelo', 's', '--timeout', '5', '--timeout', '6'],
    ['foto', '--modelo', '', '--modelo', 's'],
    ['foto', '--modelo', 's', '--effort', ''],
    ['', '--modelo', 's'],
    ['-foto', '--modelo', 's'],
  ];
  for (const args of rechazados) assert.equal(leerArgumentosSupervisar(args), null, JSON.stringify(args));

  assert.deepEqual(leerArgumentosSupervisar(['foto', '--modelo', 's']), {
    fotoDir: 'foto',
    modelo: 's',
    effort: undefined,
    timeoutMinutos: undefined,
  });
  assert.deepEqual(leerArgumentosSupervisar(['--modelo', 's', 'foto']), {
    fotoDir: 'foto',
    modelo: 's',
    effort: undefined,
    timeoutMinutos: undefined,
  });
  assert.deepEqual(leerArgumentosSupervisar(['--effort', 'low', 'foto', '--timeout', '5', '--modelo', 's']), {
    fotoDir: 'foto',
    modelo: 's',
    effort: 'low',
    timeoutMinutos: 5,
  });
});

for (const [nombre, argumentos] of [
  ['--modelo sin valor seguido de otra opcion', ['./foto', '--modelo', '--effort']],
  ['--modelo repetido', ['./foto', '--modelo', 'haiku', '--modelo', 'opus']],
]) {
  test(`B6.1b C2: --supervisar con ${nombre} escribe el uso en stderr y sale con 2 sin lanzar el motor`, (t) => {
    const raiz = crearRaiz(t);
    const escenario = crearEscenario(raiz, [{ salida: salidaClaude(veredictoValido('extender')) }]);
    conFoto(raiz, fotoBase('tiempo'), 'foto');
    const res = correrSupervisar(argumentos, { CICLO_CLAUDE: RUTA_CLAUDE_FALSO, CLAUDE_FALSO_ESCENARIO: escenario }, raiz);
    assert.equal(res.status, 2, res.stdout);
    assert.match(res.stderr, /^uso: node ciclo-verificado\/scripts\/ciclo\.mjs --supervisar /);
    assert.equal(res.stdout, '');
    assert.equal(leerLlamadas(escenario).length, 0);
  });
}

test('B6.1b C1: un valor de --modelo o --effort que empieza con un solo guion se rechaza', () => {
  assert.equal(leerArgumentosSupervisar(['foto', '--modelo', '-s']), null);
  assert.equal(leerArgumentosSupervisar(['foto', '--modelo', 's', '--effort', '-x']), null);
});

test('B6.1b C3: un marcador desconocido que empieza como uno conocido se rechaza', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('extender')) }]);
  const fotoDir = conFoto(raiz, fotoBase('tiempo'));
  const rutaPlantilla = path.join(raiz, 'plantilla-fotos.md');
  fs.writeFileSync(rutaPlantilla, 'inicio {{FOTOS}} fin', 'utf8');
  const res = await ejecutarSupervisor({ fotoDir, modelo: 'm', rutaPlantilla });
  assert.equal(res.ok, false);
  assert.match(res.motivo, /^plantilla: marcador sin reemplazar \{\{FOTOS\}\}/);
  assert.equal(leerLlamadas(escenario).length, 0);
});

test('B6.1b C3: una plantilla con marcadores anidados se rechaza sin lanzar el motor', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('extender')) }]);
  const fotoDir = conFoto(raiz, fotoBase('tiempo'));
  let n = 0;
  for (const texto of ['{{FO{{EVENTO}}TO}}', '{{{{EVENTO}}FOTO}}', '{{{{FOTO}}}}']) {
    n += 1;
    const rutaPlantilla = path.join(raiz, `plantilla-${n}.md`);
    fs.writeFileSync(rutaPlantilla, `inicio ${texto} fin`, 'utf8');
    const res = await ejecutarSupervisor({ fotoDir, modelo: 'm', rutaPlantilla });
    assert.equal(res.ok, false, texto);
    assert.match(res.motivo, /^plantilla: marcador sin reemplazar/, texto);
  }
  assert.equal(leerLlamadas(escenario).length, 0);
});

test('B6.1b C3: una plantilla con los tres marcadores repetidos y en otro orden se acepta', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('extender')) }]);
  const fotoDir = conFoto(raiz, fotoBase('tiempo'));
  const rutaPlantilla = path.join(raiz, 'plantilla.md');
  fs.writeFileSync(rutaPlantilla, '{{ACCIONES}}|{{FOTO}}|{{EVENTO}}|{{FOTO}}|{{ACCIONES}}|{{EVENTO}}', 'utf8');

  const res = await ejecutarSupervisor({ fotoDir, modelo: 'm', rutaPlantilla });

  assert.equal(res.ok, true, res.motivo);
  const prompt = leerLlamadas(escenario)[0].argv[1];
  const acciones = TABLA.tiempo.join(', ');
  assert.equal(prompt, `${acciones}|${path.resolve(fotoDir)}|tiempo|${path.resolve(fotoDir)}|${acciones}|tiempo`);
});

test('B6.1b C4: el argv trae --permission-mode dontAsk y ningun auto', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('extender')) }]);
  const fotoDir = conFoto(raiz, fotoBase('tiempo'));
  const res = await ejecutarSupervisor({ fotoDir, modelo: 'm' });
  assert.equal(res.ok, true, res.motivo);
  const { argv } = leerLlamadas(escenario)[0];
  assert.equal(valorDe(argv, '--permission-mode'), 'dontAsk');
  assert.ok(!argv.includes('auto'));
});

test('B6.1b C5: ejecutarSupervisor rechaza entradas invalidas con configuracion sin lanzar el motor', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('extender')) }]);
  const fotoDir = conFoto(raiz, fotoBase('tiempo'));

  for (const entrada of [undefined, null, 'x', 5, ['a']]) {
    const res = await ejecutarSupervisor(entrada);
    assert.equal(res.ok, false, String(entrada));
    assert.match(res.motivo, /^configuracion: /, String(entrada));
  }
  const casos = [
    [{ modelo: '   ' }, /^configuracion: modelo /],
    [{ modelo: 5 }, /^configuracion: modelo /],
    [{ modelo: 'm', effort: '' }, /^configuracion: effort /],
    [{ modelo: 'm', effort: '  ' }, /^configuracion: effort /],
    [{ modelo: 'm', effort: 3 }, /^configuracion: effort /],
    [{ modelo: 'm', effort: null }, /^configuracion: effort /],
    [{ modelo: 'm', timeoutMinutos: '10' }, /^configuracion: timeoutMinutos /],
    [{ modelo: 'm', timeoutMinutos: 0 }, /^configuracion: timeoutMinutos /],
    [{ modelo: 'm', timeoutMinutos: -1 }, /^configuracion: timeoutMinutos /],
    [{ modelo: 'm', timeoutMinutos: 1.5 }, /^configuracion: timeoutMinutos /],
    [{ modelo: 'm', timeoutMinutos: 1n }, /^configuracion: timeoutMinutos /],
    [{ modelo: 'm', timeoutMinutos: NaN }, /^configuracion: timeoutMinutos /],
    [{ modelo: 'm', timeoutMinutos: null }, /^configuracion: timeoutMinutos /],
  ];
  for (const [extra, patron] of casos) {
    const res = await ejecutarSupervisor({ fotoDir, ...extra });
    assert.equal(res.ok, false, JSON.stringify(extra, (_, v) => (typeof v === 'bigint' ? String(v) : v)));
    assert.match(res.motivo, patron);
  }
  assert.equal(leerLlamadas(escenario).length, 0);

  // La foto se valida antes que el modelo.
  const sinFoto = await ejecutarSupervisor({ fotoDir: path.join(raiz, 'no-existe'), modelo: '' });
  assert.match(sinFoto.motivo, /^foto invalida: /);
});

test('B6.1b C5: timeoutMinutos 1 y effort low lanzan el motor normal', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('extender')) }]);
  const fotoDir = conFoto(raiz, fotoBase('tiempo'));
  const res = await ejecutarSupervisor({ fotoDir, modelo: 'm', timeoutMinutos: 1, effort: 'low' });
  assert.equal(res.ok, true, res.motivo);
  const llamadas = leerLlamadas(escenario);
  assert.equal(llamadas.length, 1);
  assert.equal(valorDe(llamadas[0].argv, '--effort'), 'low');
});

test('B6.1b C7: revisionAnterior con hora, accion o causa vacios se rechaza uno por campo', (t) => {
  const raiz = crearRaiz(t);
  const completa = { hora: 'h', accion: 'a', causa: 'c' };
  for (const campo of ['hora', 'accion', 'causa']) {
    const foto = { ...fotoBase('tiempo'), revisionAnterior: { ...completa, [campo]: '' } };
    const res = validarFoto(conFoto(raiz, foto, `vacio-${campo}`));
    assert.deepEqual(res, { ok: false, motivo: `foto invalida: revisionAnterior.${campo} no puede ser vacio` });

    const { [campo]: _quitado, ...sinCampo } = completa;
    const faltante = validarFoto(conFoto(raiz, { ...fotoBase('tiempo'), revisionAnterior: sinCampo }, `falta-${campo}`));
    assert.deepEqual(faltante, { ok: false, motivo: `foto invalida: revisionAnterior.${campo} debe ser texto` });
  }
  const orden = validarFoto(
    conFoto(raiz, { ...fotoBase('tiempo'), revisionAnterior: { hora: '', accion: '', causa: '' } }, 'todos'),
  );
  assert.equal(orden.motivo, 'foto invalida: revisionAnterior.hora no puede ser vacio');
  const valida = validarFoto(conFoto(raiz, { ...fotoBase('tiempo'), revisionAnterior: completa }, 'valida'));
  assert.equal(valida.ok, true);
});

test('B6.1b C8: referencia/script.md documenta dontAsk, los argumentos, las entradas y revisionAnterior', () => {
  const texto = fs.readFileSync(path.join(DIR_SCRIPTS, '..', 'referencia', 'script.md'), 'utf8');
  const seccion = texto.slice(texto.indexOf('## Supervisor (`--supervisar`)'), texto.indexOf('## Paso a paso'));
  assert.match(seccion, /--permission-mode dontAsk/);
  assert.ok(!/--permission-mode auto/.test(seccion));
  assert.match(seccion, /solo\s+lee la carpeta de la foto/);
  assert.match(seccion, /una sola vez/);
  assert.match(seccion, /`configuracion: `/);
  assert.match(seccion, /revisionAnterior\.<campo> no puede ser vacio/);
});

// ------------------------------------------------ detalles del PR #64 (B6.1c)

test('B6.1c C1: --modelo o --effort hechos solo de espacios se rechazan y con texto se aceptan sin recortar', () => {
  assert.equal(leerArgumentosSupervisar(['foto', '--modelo', '   ']), null);
  assert.equal(leerArgumentosSupervisar(['foto', '--modelo', '\t']), null);
  assert.equal(leerArgumentosSupervisar(['foto', '--modelo', 's', '--effort', '   ']), null);
  assert.deepEqual(leerArgumentosSupervisar(['foto', '--modelo', ' s ']), {
    fotoDir: 'foto',
    modelo: ' s ',
    effort: undefined,
    timeoutMinutos: undefined,
  });
  assert.deepEqual(leerArgumentosSupervisar(['foto', '--modelo', 's', '--effort', 'low']), {
    fotoDir: 'foto',
    modelo: 's',
    effort: 'low',
    timeoutMinutos: undefined,
  });
});

test('B6.1c C2: --timeout que no cabe en un numero se rechaza y uno de 308 digitos se acepta', () => {
  assert.equal(leerArgumentosSupervisar(['foto', '--modelo', 's', '--timeout', '9'.repeat(309)]), null);
  const opciones = leerArgumentosSupervisar(['foto', '--modelo', 's', '--timeout', '9'.repeat(308)]);
  assert.notEqual(opciones, null);
  assert.ok(Number.isInteger(opciones.timeoutMinutos));
});

for (const [nombre, argumentos] of [
  ['--modelo hecho de espacios', ['./foto', '--modelo', '   ']],
  ['--timeout de 309 digitos', ['./foto', '--modelo', 's', '--timeout', '9'.repeat(309)]],
]) {
  test(`B6.1c C3: --supervisar con ${nombre} escribe el uso en stderr y sale con 2 sin lanzar el motor`, (t) => {
    const raiz = crearRaiz(t);
    const escenario = crearEscenario(raiz, [{ salida: salidaClaude(veredictoValido('extender')) }]);
    conFoto(raiz, fotoBase('tiempo'), 'foto');
    const res = correrSupervisar(argumentos, { CICLO_CLAUDE: RUTA_CLAUDE_FALSO, CLAUDE_FALSO_ESCENARIO: escenario }, raiz);
    assert.equal(res.status, 2, res.stdout);
    assert.match(res.stderr, /^uso: node ciclo-verificado\/scripts\/ciclo\.mjs --supervisar /);
    assert.equal(res.stdout, '');
    assert.equal(leerLlamadas(escenario).length, 0);
  });
}

test('B6.1c C4: referencia/script.md documenta el effort de solo espacios, los valores no vacios y el timeout entero', () => {
  const texto = fs.readFileSync(path.join(DIR_SCRIPTS, '..', 'referencia', 'script.md'), 'utf8');
  const seccion = texto.slice(texto.indexOf('## Supervisor (`--supervisar`)'), texto.indexOf('## Paso a paso'));
  assert.match(seccion, /un `effort` presente que no es texto, está\s+vacío o solo tiene espacios/);
  assert.match(seccion, /de `--modelo` y de `--effort` es texto no vacío ni solo espacios/);
  assert.match(seccion, /el valor debe dar un entero/);
});

// ------------------------------------------- evento pregunta y su foto (B6.4a1)

test('B6.4a1 C8: responder exige una respuesta con texto y acepta cualquier tipoCausa', () => {
  const base = veredictoValido('responder');
  for (const tipoCausa of ['infraestructura', 'agente', 'orquestador', 'contenido', 'ninguna']) {
    const res = validarVeredictoSupervisor({ ...base, tipoCausa }, 'pregunta');
    assert.equal(res.valido, true, `${tipoCausa}: ${res.motivo}`);
  }
  for (const respuesta of ['', '   ', '\n\t', 5, null, ['x']]) {
    assert.deepEqual(validarVeredictoSupervisor({ ...base, respuesta }, 'pregunta'), {
      valido: false,
      motivo: 'veredicto invalido: respuesta debe ser texto no vacio',
    });
  }
  const { respuesta: _quitada, ...sinRespuesta } = base;
  assert.deepEqual(validarVeredictoSupervisor(sinRespuesta, 'pregunta'), {
    valido: false,
    motivo: 'veredicto invalido: responder exige respuesta',
  });
  assert.deepEqual(validarVeredictoSupervisor({ ...base, mensajeAgente: 'x' }, 'pregunta'), {
    valido: false,
    motivo: 'veredicto invalido: mensajeAgente solo va con relanzar y tipoCausa agente',
  });
});

test('B6.4a1 C8: respuesta solo va con responder y consultar exige un tipoCausa distinto de ninguna', () => {
  for (const [evento, acciones] of Object.entries(TABLA)) {
    for (const accion of acciones.filter((nombre) => nombre !== 'responder')) {
      const veredicto = { ...veredictoValido(accion), respuesta: 'una respuesta' };
      assert.deepEqual(
        validarVeredictoSupervisor(veredicto, evento),
        { valido: false, motivo: 'veredicto invalido: respuesta solo va con responder' },
        `${evento} + ${accion}`,
      );
    }
  }
  const consultar = veredictoValido('consultar');
  assert.deepEqual(validarVeredictoSupervisor({ ...consultar, tipoCausa: 'ninguna' }, 'pregunta'), {
    valido: false,
    motivo: 'veredicto invalido: consultar exige un tipoCausa distinto de ninguna',
  });
  for (const tipoCausa of ['infraestructura', 'agente', 'orquestador', 'contenido']) {
    assert.equal(validarVeredictoSupervisor({ ...consultar, tipoCausa }, 'pregunta').valido, true, tipoCausa);
  }
});

test('B6.4a1 C8: con una foto de pregunta, el prompt ofrece responder y consultar y el veredicto llega', async (t) => {
  const raiz = crearRaiz(t);
  const veredicto = veredictoValido('responder');
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredicto) }]);
  const fotoDir = conFoto(raiz, fotoBase('pregunta'));

  const res = await ejecutarSupervisor({ fotoDir, modelo: 'm' });

  assert.equal(res.ok, true, res.motivo);
  assert.deepEqual(res.veredicto, veredicto);
  const prompt = valorDe(leerLlamadas(escenario)[0].argv, '-p');
  assert.ok(prompt.includes('de estas: responder, consultar.'));
  for (const frase of ['- `pregunta`:', '`responder` cuando', '`consultar` cuando', '- `respuesta`:', 'aclaraciones.md']) {
    assert.ok(prompt.includes(frase), frase);
  }
});

test('B6.4a1 C10: ejecutarSupervisor devuelve permissionDenials, tambien cuando falla tras leer la salida', async (t) => {
  const raiz = crearRaiz(t);
  const negadas = [{ tool_name: 'Read', tool_use_id: 'u1' }];
  const veredicto = veredictoValido('extender');
  prepararMotor(t, raiz, [
    { salida: salidaClaude(veredicto, { permission_denials: negadas }) },
    { salida: salidaClaude(veredicto) },
    { salida: salidaClaude(veredicto, { permission_denials: 'no es un arreglo' }) },
    { salida: salidaClaude(veredicto, { permission_denials: negadas, is_error: true }) },
    { salidaCruda: 'basura', codigoSalida: 1 },
  ]);
  const fotoDir = conFoto(raiz, fotoBase('tiempo'));
  const correr = () => ejecutarSupervisor({ fotoDir, modelo: 'm' });

  const con = await correr();
  assert.equal(con.ok, true, con.motivo);
  assert.deepEqual(con.permissionDenials, negadas);
  assert.deepEqual((await correr()).permissionDenials, []);
  assert.deepEqual((await correr()).permissionDenials, []);
  const fallida = await correr();
  assert.equal(fallida.ok, false);
  assert.deepEqual(fallida.permissionDenials, negadas);
  const sinSalida = await correr();
  assert.equal(sinSalida.ok, false);
  assert.deepEqual(sinSalida.permissionDenials, []);
});

function escenarioPregunta(t) {
  const raiz = crearRaiz(t);
  const repo = path.join(raiz, 'repo');
  const bloqueDir = path.join(raiz, 'bloque');
  fs.mkdirSync(repo);
  fs.mkdirSync(bloqueDir);
  const git = spawnSync('git', ['-C', repo, 'init'], { windowsHide: true });
  assert.equal(git.status, 0);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n', 'utf8');
  for (const args of [['add', '-A'], ['-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-m', 'inicial']]) {
    assert.equal(spawnSync('git', ['-C', repo, ...args], { windowsHide: true }).status, 0, args.join(' '));
  }
  for (const nombre of ['ciclo.json', 'instruccion.md', 'criterios.md']) {
    fs.writeFileSync(path.join(bloqueDir, nombre), `contenido de ${nombre}\n`, 'utf8');
  }
  const opciones = {
    bloqueDir,
    bloque: 'b-pregunta',
    repo,
    rol: 'implementador',
    motor: 'agy',
    modelo: 'm',
    ronda: 0,
    revision: 1,
    minutosTranscurridos: 4.8,
    timeoutMinutos: 60,
    extensiones: 1,
    pregunta: 'Cual manda?',
    prompt: 'Prompt original',
    lecturaLlamadas: { disponible: true, llamadas: [] },
  };
  return { bloqueDir, opciones };
}

test('B6.4a1 C9: armarFotoPregunta deja los archivos de la tarea en una foto que validarFoto acepta', (t) => {
  const { bloqueDir, opciones } = escenarioPregunta(t);
  const esperada = path.join(bloqueDir, 'supervisor', 'pregunta-r0-implementador-1');
  fs.mkdirSync(esperada, { recursive: true });
  fs.writeFileSync(path.join(esperada, 'sobra.txt'), 'x', 'utf8');
  // En la ronda 0 no se copia ningun hallazgos, aunque existan.
  fs.writeFileSync(path.join(bloqueDir, 'hallazgos-r0.md'), 'h0\n', 'utf8');
  fs.writeFileSync(path.join(bloqueDir, 'hallazgos-r1.md'), 'h1\n', 'utf8');

  const res = armarFotoPregunta(opciones);

  assert.equal(res.fotoDir, esperada);
  assert.deepEqual(fs.readdirSync(esperada).sort(), [
    'ciclo.json',
    'criterios.md',
    'diff.txt',
    'foto.json',
    'instruccion.md',
    'log-cola.txt',
  ]);
  for (const nombre of ['ciclo.json', 'instruccion.md', 'criterios.md']) {
    assert.equal(fs.readFileSync(path.join(esperada, nombre), 'utf8'), `contenido de ${nombre}\n`);
  }
  assert.equal(fs.readFileSync(path.join(esperada, 'log-cola.txt'), 'utf8'), '');
  const val = validarFoto(esperada);
  assert.equal(val.ok, true, val.motivo);
  assert.deepEqual(val.foto, res.foto);
  assert.deepEqual(val.foto, {
    version: 1,
    evento: 'pregunta',
    bloque: 'b-pregunta',
    turno: {
      rol: 'implementador',
      motor: 'agy',
      modelo: 'm',
      ronda: 0,
      minutosTranscurridos: 4,
      timeoutMinutos: 60,
      extensiones: 1,
    },
    llamadas: [],
    revisionAnterior: null,
    detalleEvento:
      'El implementador termino su turno con esta pregunta:\nCual manda?\n\nPrompt con que se lanzo el turno: Prompt original',
  });
});

test('B6.4a1 C9: armarFotoPregunta suma aclaraciones, hallazgos de la ronda y permisos, sin pisar la foto anterior', (t) => {
  const { bloqueDir, opciones } = escenarioPregunta(t);
  fs.writeFileSync(path.join(bloqueDir, 'aclaraciones.md'), 'aclarado\n', 'utf8');
  fs.writeFileSync(path.join(bloqueDir, 'hallazgos-r1.md'), 'h1\n', 'utf8');
  fs.writeFileSync(path.join(bloqueDir, 'hallazgos-r2.md'), 'h2\n', 'utf8');
  const ajustes = { permissions: { allow: ['command(git status)'] } };
  const llamadas = Array.from({ length: 35 }, (_, i) => ({ herramienta: 'bash', detalle: `cmd-${i}` }));

  const primera = armarFotoPregunta({
    ...opciones,
    ronda: 1,
    ajustesAgy: ajustes,
    salidaParcial: 'linea 1\nlinea 2\n',
    minutosTranscurridos: -3,
    lecturaLlamadas: { disponible: false, motivo: 'sin db', llamadas },
  });
  const segunda = armarFotoPregunta({ ...opciones, ronda: 1, revision: 2 });

  assert.equal(primera.fotoDir, path.join(bloqueDir, 'supervisor', 'pregunta-r1-implementador-1'));
  assert.equal(segunda.fotoDir, path.join(bloqueDir, 'supervisor', 'pregunta-r1-implementador-2'));
  assert.deepEqual(fs.readdirSync(primera.fotoDir).sort(), [
    'aclaraciones.md',
    'agy-settings.json',
    'ciclo.json',
    'criterios.md',
    'diff.txt',
    'foto.json',
    'hallazgos-r1.md',
    'instruccion.md',
    'log-cola.txt',
  ]);
  assert.equal(fs.readFileSync(path.join(primera.fotoDir, 'aclaraciones.md'), 'utf8'), 'aclarado\n');
  assert.equal(fs.readFileSync(path.join(primera.fotoDir, 'hallazgos-r1.md'), 'utf8'), 'h1\n');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(primera.fotoDir, 'agy-settings.json'), 'utf8')), ajustes);
  assert.equal(fs.readFileSync(path.join(primera.fotoDir, 'log-cola.txt'), 'utf8'), 'linea 1\nlinea 2');
  assert.equal(primera.foto.turno.minutosTranscurridos, 0);
  assert.equal(primera.foto.llamadas.length, 30);
  assert.ok(primera.foto.detalleEvento.endsWith('\n\nLlamadas no disponibles: sin db'));
  assert.equal(validarFoto(primera.fotoDir).ok, true);
  assert.equal(validarFoto(segunda.fotoDir).ok, true);
});

test('B6.4a1 C9: armarFotoPregunta usa el turno logico que se le pasa y no exige el hallazgos de la ronda', (t) => {
  const { bloqueDir, opciones } = escenarioPregunta(t);
  const res = armarFotoPregunta({ ...opciones, ronda: 2, turno: 'r2-implementador-relanzado' });
  assert.equal(res.fotoDir, path.join(bloqueDir, 'supervisor', 'pregunta-r2-implementador-relanzado-1'));
  assert.equal(fs.existsSync(path.join(res.fotoDir, 'hallazgos-r2.md')), false);
  assert.equal(validarFoto(res.fotoDir).ok, true);
});

// --------------------------------------------------- evento revision-pr (B10.1)

// Una foto de revision-pr con `cambios` encima de `revisionPr`.
function conRevisionPr(raiz, cambios = {}, nombre = 'foto') {
  const foto = fotoBase('revision-pr');
  Object.assign(foto.revisionPr, cambios);
  return conFoto(raiz, foto, nombre);
}

function sinMotor(escenario) {
  assert.equal(fs.existsSync(`${escenario}.llamadas.jsonl`), false, 'no debia lanzar el motor');
}

test('B10.1 C1: revision-pr acepta continuar con ninguna y consultar con otra causa', () => {
  for (const tipoCausa of ['infraestructura', 'agente', 'orquestador', 'contenido', 'ninguna']) {
    const continuar = validarVeredictoSupervisor({ ...veredictoValido('continuar'), tipoCausa }, 'revision-pr');
    assert.equal(continuar.valido, tipoCausa === 'ninguna', `continuar + ${tipoCausa}`);
    const consultar = validarVeredictoSupervisor({ ...veredictoValido('consultar'), tipoCausa }, 'revision-pr');
    assert.equal(consultar.valido, tipoCausa !== 'ninguna', `consultar + ${tipoCausa}`);
    if (tipoCausa !== 'ninguna') {
      assert.equal(continuar.motivo, 'veredicto invalido: continuar exige tipoCausa ninguna');
    } else {
      assert.equal(consultar.motivo, 'veredicto invalido: consultar exige un tipoCausa distinto de ninguna');
    }
  }
});

test('B10.1 C2: revision-pr vale sin turno o con turno nulo y rechaza un turno mal armado', (t) => {
  const raiz = crearRaiz(t);
  const foto = fotoBase('revision-pr');
  assert.equal(Object.hasOwn(foto, 'turno'), false);
  for (const [nombre, extra] of [['sin', {}], ['nulo', { turno: null }], ['completo', { turno: turnoBase() }]]) {
    const res = validarFoto(conFoto(raiz, { ...foto, ...extra }, nombre));
    assert.equal(res.ok, true, `${nombre}: ${res.motivo}`);
  }
  assert.deepEqual(validarFoto(conFoto(raiz, { ...foto, turno: { rol: 'otro' } }, 'mal')), {
    ok: false,
    motivo: 'foto invalida: turno.rol debe ser implementador o verificador',
  });
  for (const evento of ['tiempo', 'negacion', 'veredicto-invalido', 'pregunta', 'permiso']) {
    const res = validarFoto(conFoto(raiz, { ...fotoBase(evento), turno: null }, evento));
    assert.deepEqual(res, { ok: false, motivo: 'foto invalida: turno debe ser un objeto' }, evento);
  }
});

test('B10.1 C3: revisionPr.rondas solo admite 2 y desde 3 dice que decide una persona', (t) => {
  const raiz = crearRaiz(t);
  assert.equal(validarFoto(conRevisionPr(raiz, { rondas: 2 }, 'dos')).ok, true);
  for (const rondas of [3, 4]) {
    assert.deepEqual(validarFoto(conRevisionPr(raiz, { rondas }, `r${rondas}`)), {
      ok: false,
      motivo: `foto invalida: revisionPr.rondas es ${rondas}: desde la cuarta ronda decide una persona`,
    });
  }
  [0, 1, -2, 2.5, 3.5, '2', '3', null, undefined].forEach((rondas, i) => {
    assert.deepEqual(
      validarFoto(conRevisionPr(raiz, { rondas }, `malo-${i}`)),
      { ok: false, motivo: 'foto invalida: revisionPr.rondas debe ser 2' },
      String(rondas),
    );
  });
});

test('B10.1 C4: cada archivo ausente, vacio, en blanco o como carpeta invalida la foto y lo nombra', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('continuar')) }]);
  const casos = [
    ['ausente', () => {}],
    ['vacio', (ruta) => fs.writeFileSync(ruta, '', 'utf8')],
    ['blancos', (ruta) => fs.writeFileSync(ruta, ' \n\t\r\n', 'utf8')],
    ['carpeta', (ruta) => fs.mkdirSync(ruta)],
  ];
  for (const archivo of ARCHIVOS_REVISION_PR) {
    for (const [nombre, preparar] of casos) {
      const fotoDir = conRevisionPr(raiz, {}, `${archivo}-${nombre}`);
      const ruta = path.join(fotoDir, archivo);
      fs.rmSync(ruta);
      preparar(ruta);
      const esperado = { ok: false, motivo: `foto invalida: ${archivo} debe ser un archivo con texto` };
      assert.deepEqual(validarFoto(fotoDir), esperado, `${archivo} ${nombre}`);
      assert.deepEqual(await ejecutarSupervisor({ fotoDir, modelo: 'sonnet' }), esperado, `${archivo} ${nombre}`);
    }
  }
  sinMotor(escenario);
});

test('B10.1 C4: un archivo que no es normal o que no se puede leer invalida la foto sin lanzar', (t) => {
  const raiz = crearRaiz(t);
  const fotoDir = conRevisionPr(raiz);
  const esperado = { ok: false, motivo: 'foto invalida: propuesta.md debe ser un archivo con texto' };
  const rutaPropuesta = path.join(fotoDir, 'propuesta.md');

  // Una tuberia o un dispositivo no se pueden crear aqui: se simula con el stat.
  const statOriginal = fs.lstatSync;
  const stat = t.mock.method(fs, 'lstatSync', (ruta, ...resto) =>
    ruta === rutaPropuesta ? { isFile: () => false } : statOriginal(ruta, ...resto),
  );
  assert.deepEqual(validarFoto(fotoDir), esperado);
  stat.mock.restore();

  const leerOriginal = fs.readFileSync;
  const leer = t.mock.method(fs, 'readFileSync', (ruta, ...resto) => {
    if (ruta === rutaPropuesta) throw Object.assign(new Error('sin permiso'), { code: 'EACCES' });
    return leerOriginal(ruta, ...resto);
  });
  assert.deepEqual(validarFoto(fotoDir), esperado);
  leer.mock.restore();

  assert.equal(validarFoto(fotoDir).ok, true);
});

test('B10.1 C5: cada campo mal armado de revisionPr da su motivo exacto', (t) => {
  const raiz = crearRaiz(t);
  const objeto = 'revisionPr debe ser un objeto';
  const pr = 'revisionPr.pr debe ser un entero mayor que 0';
  const modelo = 'revisionPr.modeloPropuesta debe ser texto no vacio';
  const arreglo = 'revisionPr.revisores debe ser un arreglo con al menos un texto';
  const casos = [
    [(f) => { delete f.revisionPr; }, objeto],
    [(f) => { f.revisionPr = null; }, objeto],
    [(f) => { f.revisionPr = []; }, objeto],
    [(f) => { f.revisionPr = 'x'; }, objeto],
    ...[0, -1, 1.5, '51', null, undefined].map((valor) => [(f) => { f.revisionPr.pr = valor; }, pr]),
    ...[undefined, '', '  \n', 5, null].map((valor) => [(f) => { f.revisionPr.modeloPropuesta = valor; }, modelo]),
    ...[undefined, [], 'sonnet', {}, null].map((valor) => [(f) => { f.revisionPr.revisores = valor; }, arreglo]),
    [(f) => { f.revisionPr.revisores = ['a', '']; }, 'revisionPr.revisores[1] debe ser texto no vacio'],
    [(f) => { f.revisionPr.revisores = ['a', ' \t']; }, 'revisionPr.revisores[1] debe ser texto no vacio'],
    [(f) => { f.revisionPr.revisores = [7, 'a']; }, 'revisionPr.revisores[0] debe ser texto no vacio'],
  ];
  casos.forEach(([mutar, motivo], i) => {
    const foto = fotoBase('revision-pr');
    mutar(foto);
    assert.deepEqual(validarFoto(conFoto(raiz, foto, `c${i}`)), { ok: false, motivo: `foto invalida: ${motivo}` }, `caso ${i}`);
  });
  assert.equal(validarFoto(conRevisionPr(raiz, { pr: 1 }, 'uno')).ok, true);
});

test('B10.1 C5: los chequeos de revisionPr van en orden y despues de los de siempre', (t) => {
  const raiz = crearRaiz(t);
  const foto = fotoBase('revision-pr');
  foto.llamadas = 'x';
  foto.revisionPr = { pr: 0, rondas: 1, modeloPropuesta: '', revisores: [] };
  const fotoDir = conFoto(raiz, foto);
  for (const archivo of ARCHIVOS_REVISION_PR) fs.rmSync(path.join(fotoDir, archivo));
  const rechazo = (motivo) => assert.deepEqual(validarFoto(fotoDir), { ok: false, motivo });
  const reescribir = () => escribirFoto(fotoDir, foto);

  rechazo('foto invalida: llamadas debe ser un arreglo');
  foto.llamadas = [];
  for (const [campo, valor, esperado] of [
    ['pr', 51, 'foto invalida: revisionPr.pr debe ser un entero mayor que 0'],
    ['rondas', 2, 'foto invalida: revisionPr.rondas debe ser 2'],
    ['modeloPropuesta', 'opus', 'foto invalida: revisionPr.modeloPropuesta debe ser texto no vacio'],
    ['revisores', ['a'], 'foto invalida: revisionPr.revisores debe ser un arreglo con al menos un texto'],
  ]) {
    reescribir();
    rechazo(esperado);
    foto.revisionPr[campo] = valor;
  }
  reescribir();
  for (const archivo of ARCHIVOS_REVISION_PR) {
    rechazo(`foto invalida: ${archivo} debe ser un archivo con texto`);
    fs.writeFileSync(path.join(fotoDir, archivo), 'texto\n', 'utf8');
  }
  assert.equal(validarFoto(fotoDir).ok, true);
});

const MISMO_AUTOR = (familia) => ({
  ok: false,
  motivo: `configuracion: el supervisor (${familia}) es el mismo modelo que propuso el arreglo`,
});
const MISMO_REVISOR = (familia) => ({
  ok: false,
  motivo: `configuracion: el supervisor (${familia}) es el mismo modelo que reviso una de las rondas`,
});

test('B10.1 C6: el supervisor no puede ser el autor ni un revisor, se escriba como se escriba', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('continuar')) }]);
  let n = 0;
  for (const nombre of ['sonnet', 'claude-sonnet-5-6', 'Claude-Sonnet-5-6', ' Sonnet ', 'x-sonnet-5', 'sonnet5', 'claude5sonnet']) {
    const casos = [
      [{ modeloPropuesta: nombre }, MISMO_AUTOR('sonnet')],
      [{ revisores: [nombre, 'una persona'] }, MISMO_REVISOR('sonnet')],
      [{ revisores: ['una persona', nombre] }, MISMO_REVISOR('sonnet')],
    ];
    for (const [cambios, esperado] of casos) {
      n += 1;
      const fotoDir = conRevisionPr(raiz, cambios, `f${n}`);
      assert.deepEqual(await ejecutarSupervisor({ fotoDir, modelo: 'sonnet' }), esperado, `${nombre} ${n}`);
    }
  }
  const alReves = conRevisionPr(raiz, { revisores: ['sonnet'] }, 'al-reves');
  for (const modelo of ['claude-sonnet-5-6', ' SONNET ']) {
    assert.deepEqual(await ejecutarSupervisor({ fotoDir: alReves, modelo }), MISMO_REVISOR('sonnet'), modelo);
  }
  for (const familia of ['opus', 'sonnet', 'haiku', 'fable']) {
    const fotoDir = conRevisionPr(raiz, { modeloPropuesta: `claude-${familia}-5`, revisores: ['gemini'] }, familia);
    assert.deepEqual(await ejecutarSupervisor({ fotoDir, modelo: familia }), MISMO_AUTOR(familia));
  }
  sinMotor(escenario);
});

test('B10.1 C7: un modelo distinto del autor y de los revisores llega al motor', async (t) => {
  const raiz = crearRaiz(t);
  const veredicto = veredictoValido('continuar');
  const fotoDir = conRevisionPr(raiz);
  for (const modelo of ['sonnet', 'haiku', 'fable', 'sonnet5']) {
    const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredicto) }]);
    const res = await ejecutarSupervisor({ fotoDir, modelo });
    assert.equal(res.ok, true, `${modelo}: ${res.motivo}`);
    assert.deepEqual(res.veredicto, veredicto);
    const { argv } = leerLlamadas(escenario)[0];
    assert.equal(valorDe(argv, '--model'), modelo);
    assert.ok(valorDe(argv, '-p').includes('de estas: continuar, consultar.'));
  }
});

test('B10.1 C8: un supervisor que no nombra exactamente un modelo de Claude se rechaza', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('continuar')) }]);
  const fotoDir = conRevisionPr(raiz);
  const esperado = { ok: false, motivo: 'configuracion: en revision-pr modelo debe nombrar opus, sonnet, haiku o fable' };
  const largo = 'a'.repeat(100000);
  const nombres = ['opusplan', 'default', 'claude-opus-sonnet', 'misonnet', 'sonnets', 'ñsonnet', 'sonneté', 'claude'];
  for (const modelo of nombres) {
    assert.deepEqual(await ejecutarSupervisor({ fotoDir, modelo }), esperado, modelo);
  }
  const inicio = Date.now();
  assert.deepEqual(await ejecutarSupervisor({ fotoDir, modelo: largo }), esperado, 'texto largo');
  assert.ok(Date.now() - inicio < 1000, 'debia resolver en menos de un segundo');
  sinMotor(escenario);
});

test('B10.1 C8: un autor o revisor de Claude que no dice cual es se rechaza con su campo', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('continuar')) }]);
  let n = 0;
  for (const nombre of ['claude', 'claude-x', 'CLAUDE', 'claude-opus-sonnet', 'claude-sonnets']) {
    const casos = [
      [{ modeloPropuesta: nombre }, 'revisionPr.modeloPropuesta'],
      [{ revisores: [nombre] }, 'revisionPr.revisores[0]'],
      [{ revisores: ['una persona', nombre] }, 'revisionPr.revisores[1]'],
    ];
    for (const [cambios, campo] of casos) {
      n += 1;
      const fotoDir = conRevisionPr(raiz, cambios, `f${n}`);
      assert.deepEqual(
        await ejecutarSupervisor({ fotoDir, modelo: 'sonnet' }),
        { ok: false, motivo: `configuracion: ${campo} no dice que modelo de Claude es` },
        `${nombre} en ${campo}`,
      );
    }
  }
  sinMotor(escenario);
});

const NO_RECONOCIDO = (campo) => ({
  ok: false,
  motivo: `configuracion: ${campo} no es un nombre de modelo reconocido`,
});

test('B10.1 C8: un autor o revisor sin claude que no nombra un modelo se rechaza', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('continuar')) }]);
  const autor = conRevisionPr(raiz, { modeloPropuesta: 'default' }, 'autor');
  assert.deepEqual(await ejecutarSupervisor({ fotoDir: autor, modelo: 'sonnet' }), NO_RECONOCIDO('revisionPr.modeloPropuesta'));
  for (const [i, nombre] of ['opusplan', 'misonnet', 'sonnets', 'a'.repeat(100000)].entries()) {
    const fotoDir = conRevisionPr(raiz, { revisores: [nombre] }, `f${i}`);
    assert.deepEqual(await ejecutarSupervisor({ fotoDir, modelo: 'sonnet' }), NO_RECONOCIDO('revisionPr.revisores[0]'), `caso ${i}`);
  }
  sinMotor(escenario);
});

test('B10.1 C6: el mismo modelo se mira despues de la configuracion y antes de la plantilla', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('continuar')) }]);
  const fotoDir = conRevisionPr(raiz, { modeloPropuesta: 'sonnet' });
  const correr = (extra) => ejecutarSupervisor({ fotoDir, modelo: 'sonnet', ...extra });

  assert.deepEqual(await correr({ effort: ' ' }), { ok: false, motivo: 'configuracion: effort debe ser texto no vacio' });
  assert.deepEqual(await correr({ timeoutMinutos: 0 }), {
    ok: false,
    motivo: 'configuracion: timeoutMinutos debe ser un entero mayor que 0',
  });
  assert.deepEqual(await correr({ modelo: ' ' }), { ok: false, motivo: 'configuracion: modelo debe ser texto no vacio' });
  assert.deepEqual(await correr({ rutaPlantilla: path.join(raiz, 'no-existe.md') }), MISMO_AUTOR('sonnet'));
  sinMotor(escenario);
});

test('B10.1 C9: en otros eventos no se piden los archivos ni se compara el modelo', async (t) => {
  const raiz = crearRaiz(t);
  prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('extender')) }]);
  const foto = { ...fotoBase('tiempo'), revisionPr: { rondas: 9, modeloPropuesta: 'opusplan' } };
  const fotoDir = conFoto(raiz, foto);
  const res = await ejecutarSupervisor({ fotoDir, modelo: 'opusplan' });
  assert.equal(res.ok, true, res.motivo);
});

test('B10.1 C10: --supervisar con revision-pr sale con 0 o con 1 y no cambia la foto', (t) => {
  const raiz = crearRaiz(t);
  const veredicto = veredictoValido('continuar');
  const escenario = crearEscenario(raiz, [
    { salida: salidaClaude(veredicto) },
    { salida: salidaClaude(veredicto) },
  ]);
  const env = { CICLO_CLAUDE: RUTA_CLAUDE_FALSO, CLAUDE_FALSO_ESCENARIO: escenario };
  const buena = conRevisionPr(raiz, {}, 'buena');
  const antes = instantanea(buena);
  for (let i = 0; i < 2; i += 1) {
    const res = correrSupervisar([buena, '--modelo', 'sonnet', '--effort', 'medium'], env);
    assert.equal(res.status, 0, res.stderr);
    assert.deepEqual(JSON.parse(res.stdout).veredicto, veredicto);
  }
  assert.deepEqual(instantanea(buena), antes);

  const malas = [
    [conRevisionPr(raiz, { rondas: 3 }, 'tres'), 'foto invalida: revisionPr.rondas es 3: desde la cuarta ronda decide una persona'],
    [conRevisionPr(raiz, { modeloPropuesta: 'sonnet' }, 'mismo'), MISMO_AUTOR('sonnet').motivo],
  ];
  for (const [fotoDir, motivo] of malas) {
    const previo = instantanea(fotoDir);
    for (let i = 0; i < 2; i += 1) {
      const res = correrSupervisar([fotoDir, '--modelo', 'sonnet'], env);
      assert.equal(res.status, 1, res.stderr);
      assert.deepEqual(JSON.parse(res.stdout), { ok: false, motivo });
    }
    assert.deepEqual(instantanea(fotoDir), previo);
  }
  assert.equal(leerLlamadas(escenario).length, 2);
});

test('B10.1 C11: la plantilla describe revision-pr, sus archivos y a quien se consulta', () => {
  const plantilla = fs.readFileSync(path.join(DIR_SCRIPTS, '..', 'plantillas', 'supervisor.md'), 'utf8').replace(/\s+/g, ' ');
  for (const frase of [
    '`hallazgos-r<ronda>.md`, y en `revision-pr`, `ronda-1.md`, `ronda-2.md`, `propuesta.md` y `diff.patch`). No modificas',
    '- `revision-pr`: un PR sigue con bloqueantes después de dos rondas de revisión.',
    '**Completo:**',
    '**De raíz:**',
    '**Dentro del PR:**',
    '**Sin contratos ni seguridad:**',
    '`consultar` pasa la duda al orquestador (en `revision-pr`, a una persona) y lleva',
  ]) {
    assert.ok(plantilla.includes(frase), frase);
  }
  assert.deepEqual([...new Set(plantilla.match(/\{\{[^{}]*\}\}/g))].sort(), ['{{ACCIONES}}', '{{EVENTO}}', '{{FOTO}}']);
});

test('B10.1 C12: el foto.json de revision-pr.md pasa validarFoto', (t) => {
  const raiz = crearRaiz(t);
  const texto = fs.readFileSync(path.join(DIR_SCRIPTS, '..', 'referencia', 'revision-pr.md'), 'utf8');
  const seccion = texto.slice(texto.indexOf('### Antes de la tercera ronda'), texto.indexOf('## 6. Cuándo se fusiona'));
  const ejemplo = seccion.match(/```json\r?\n([\s\S]*?)```/)[1].replaceAll('<n>', '7');
  const res = validarFoto(conFoto(raiz, JSON.parse(ejemplo)));
  assert.equal(res.ok, true, res.motivo);
  assert.equal(res.foto.evento, 'revision-pr');
  for (const archivo of ARCHIVOS_REVISION_PR) assert.ok(seccion.includes(`\`${archivo}\``), archivo);
});

test('B10.1 C12: referencia/script.md documenta revision-pr con los motivos del codigo', () => {
  const texto = fs.readFileSync(path.join(DIR_SCRIPTS, '..', 'referencia', 'script.md'), 'utf8');
  const seccion = texto.slice(texto.indexOf('## Supervisor (`--supervisar`)'), texto.indexOf('## Paso a paso')).replace(/\s+/g, ' ');
  for (const frase of [
    '| `revision-pr` | `continuar`, `consultar` |',
    'salvo en `revision-previa` y `revision-pr`',
    'foto invalida: revisionPr debe ser un objeto',
    'foto invalida: revisionPr.pr debe ser un entero mayor que 0',
    'foto invalida: revisionPr.rondas debe ser 2',
    'foto invalida: revisionPr.rondas es <n>: desde la cuarta ronda decide una persona',
    'foto invalida: revisionPr.modeloPropuesta debe ser texto no vacio',
    'foto invalida: revisionPr.revisores debe ser un arreglo con al menos un texto',
    'foto invalida: revisionPr.revisores[<i>] debe ser texto no vacio',
    'foto invalida: <nombre> debe ser un archivo con texto',
    'configuracion: en revision-pr modelo debe nombrar opus, sonnet, haiku o fable',
    'configuracion: <campo> no dice que modelo de Claude es',
    'configuracion: el supervisor (<familia>) es el mismo modelo que propuso el arreglo',
    'configuracion: el supervisor (<familia>) es el mismo modelo que reviso una de las rondas',
    'configuracion: <campo> no es un nombre de modelo reconocido',
    'foto invalida: foto.json debe ser un archivo con texto',
    'configuracion: modelo no es un nombre de modelo reconocido',
    '[revision-pr.md](revision-pr.md), sección 5',
  ]) {
    assert.ok(seccion.includes(frase), frase);
  }
});

// --------------------------------- nombres de modelo y archivos de la foto (B10.2)

test('B10.2 C1: un nombre sin una forma aceptada se rechaza con su campo y sin lanzar el motor', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('continuar')) }]);
  const nombres = [
    'opusplan', 'default', 'anthropic', 'anthropic/default', 'misonnet', 'gemini', 'gemini-x',
    'nan/gemini-4-neon-medium', 'opus, default', 'opus y opusplan', 'opus-default',
    'gemini-4-neon-medium default', 'una persona y default', 'a'.repeat(100000),
    // Forma de Claude: anclas, prefijo, region, version y sufijos.
    'anthropicxopus', 'us-anthropic.opus', 'u.anthropic.claude-opus-5', 'abcdefg.anthropic.opus',
    'u2.anthropic.opus', 'claude-3opus', 'claude--opus', 'claude-claude-opus', 'opus-', 'opus.',
    'opus--5', 'opus-v1', 'opus-5-v2', 'opus-5-v1:1', 'opus[2m]', 'opus[1m]x',
    // Forma de otra casa.
    'mi-gemini-4', 'gemini4', 'gemini-4_x', 'gemini-4#high', 'xglm5', 'xan/glm5', 'glm-5', 'glmx',
    'deepseek-4', 'deepseek-vx', 'glm5#', 'glm5#2', 'glm5#high default', 'glm5 default',
    // Una persona.
    'no una persona', 'una persona mas',
    // Salen de la lista en B10.3.
    'claude-3-5-haiku-20241022', 'anthropic/claude-opus-5-6', 'us.anthropic.claude-opus-5-6-v1:0',
    'anthropic.claude-opus-5', 'ab.anthropic.opus', 'abcdef.anthropic.opus', '3-opus', 'claude-10-5-opus',
    'claude-opus-5-6-v1', 'gemini-3.1-pro', 'glm5',
  ];
  let n = 0;
  for (const nombre of nombres) {
    const casos = [
      [{ modeloPropuesta: nombre }, 'revisionPr.modeloPropuesta'],
      [{ revisores: [nombre, 'una persona'] }, 'revisionPr.revisores[0]'],
      [{ revisores: ['una persona', nombre] }, 'revisionPr.revisores[1]'],
    ];
    for (const [cambios, campo] of casos) {
      n += 1;
      const fotoDir = conRevisionPr(raiz, cambios, `f${n}`);
      assert.deepEqual(
        await ejecutarSupervisor({ fotoDir, modelo: 'sonnet' }),
        NO_RECONOCIDO(campo),
        `${nombre.slice(0, 40)} en ${campo}`,
      );
    }
  }
  sinMotor(escenario);
});

test('B10.2 C2: cada forma aceptada llega al motor como autor y como revisor', async (t) => {
  const raiz = crearRaiz(t);
  const paso = { salida: salidaClaude(veredictoValido('continuar')) };
  // El segundo elemento es el supervisor: uno que no choque con el nombre.
  const casos = [
    ...[
      'opus', ' Opus ', 'opus[1m]', 'claude-opus-5-6', 'claude-opus-5-6[1m]',
      'haiku5', 'gemini-4-neon-medium', 'gemini-4-carbon-high',
      'deepseek-v4-flash', 'nan/deepseek-v4-flash#high', 'nan/glm5.3-flash#high', 'una persona',
      // Cada parte opcional de las formas.
      'fable', 'haiku', 'opus-4.5', ' Una Persona ',
    ].map((nombre) => [nombre, 'sonnet']),
    ['sonnet', 'opus'],
    ['claude-sonnet-5-6', 'opus'],
  ];
  for (const [i, [nombre, supervisor]] of casos.entries()) {
    const escenario = prepararMotor(t, raiz, [paso, paso]);
    const otro = 'una persona';
    for (const [j, cambios] of [
      { modeloPropuesta: nombre, revisores: [otro] },
      { modeloPropuesta: otro, revisores: [otro, nombre] },
    ].entries()) {
      const fotoDir = conRevisionPr(raiz, cambios, `f${i}-${j}`);
      const res = await ejecutarSupervisor({ fotoDir, modelo: supervisor });
      assert.equal(res.ok, true, `${nombre}: ${res.motivo}`);
    }
    assert.equal(leerLlamadas(escenario).length, 2, nombre);
  }
});

test('B10.2 C3: los chequeos de los nombres van en orden y el autor se mira primero', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('continuar')) }]);
  const casos = [
    [
      { modeloPropuesta: 'claude', revisores: ['default'] },
      { ok: false, motivo: 'configuracion: revisionPr.modeloPropuesta no dice que modelo de Claude es' },
    ],
    [{ modeloPropuesta: 'default', revisores: ['claude'] }, NO_RECONOCIDO('revisionPr.modeloPropuesta')],
    [{ modeloPropuesta: 'default', revisores: ['sonnet'] }, NO_RECONOCIDO('revisionPr.modeloPropuesta')],
    [{ modeloPropuesta: 'sonnet default', revisores: ['default'] }, MISMO_AUTOR('sonnet')],
    [{ revisores: ['sonnet default'] }, MISMO_REVISOR('sonnet')],
  ];
  for (const [i, [cambios, esperado]] of casos.entries()) {
    const fotoDir = conRevisionPr(raiz, cambios, `f${i}`);
    assert.deepEqual(await ejecutarSupervisor({ fotoDir, modelo: 'sonnet' }), esperado, `caso ${i}`);
  }
  sinMotor(escenario);
});

test('B10.2 C4: un nombre hecho para demorar la expresion se rechaza en menos de un segundo', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('continuar')) }]);
  const nombres = [
    `${'1-'.repeat(100000)}!`,
    `${'1-'.repeat(100000)}opus!`,
    `${'claude-'.repeat(100000)}opus!`,
    `${'a.'.repeat(100000)}opus!`,
    `opus5${'-'.repeat(100000)}!`,
    `gemini-4${'-'.repeat(100000)}!`,
    `nan/glm5${'.'.repeat(100000)}!`,
  ];
  for (const [i, nombre] of nombres.entries()) {
    const fotoDir = conRevisionPr(raiz, { revisores: [nombre] }, `f${i}`);
    const inicio = Date.now();
    const res = await ejecutarSupervisor({ fotoDir, modelo: 'sonnet' });
    assert.ok(Date.now() - inicio < 1000, `caso ${i}: debia resolver en menos de un segundo`);
    assert.deepEqual(res, NO_RECONOCIDO('revisionPr.revisores[0]'), `caso ${i}`);
  }
  sinMotor(escenario);
});

test('B10.2 C5: un archivo que no es texto en UTF-8 invalida la foto', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('continuar')) }]);
  const malos = [
    ['utf16-con-marca', Buffer.from('\ufefftexto\r\n', 'utf16le')],
    ['utf16-sin-marca', Buffer.from('texto\r\n', 'utf16le')],
    ['con-nulo', Buffer.from('texto\0bueno\n', 'utf8')],
    ['no-utf8', Buffer.from([0x68, 0xe9, 0x0a])],
  ];
  const buenos = ['revisión con tildes: ñ é\n', '\ufeffrevisión con marca\n', 'uno\r\ndos\r\n'];
  for (const archivo of ARCHIVOS_REVISION_PR) {
    for (const [nombre, bytes] of malos) {
      const fotoDir = conRevisionPr(raiz, {}, `${archivo}-${nombre}`);
      fs.writeFileSync(path.join(fotoDir, archivo), bytes);
      const esperado = { ok: false, motivo: `foto invalida: ${archivo} debe ser un archivo con texto` };
      assert.deepEqual(validarFoto(fotoDir), esperado, `${archivo} ${nombre}`);
      assert.deepEqual(await ejecutarSupervisor({ fotoDir, modelo: 'sonnet' }), esperado, `${archivo} ${nombre}`);
    }
    for (const [i, contenido] of buenos.entries()) {
      const fotoDir = conRevisionPr(raiz, {}, `${archivo}-bueno-${i}`);
      fs.writeFileSync(path.join(fotoDir, archivo), contenido, 'utf8');
      assert.equal(validarFoto(fotoDir).ok, true, `${archivo} bueno ${i}`);
    }
  }
  sinMotor(escenario);
});

test('B10.2 C6: un enlace no vale aunque apunte a un archivo bueno', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('continuar')) }]);
  const fotoDir = conRevisionPr(raiz);
  // Crear un enlace en Windows pide permiso: se simula lo que diria lstat.
  const lstatOriginal = fs.lstatSync;
  for (const archivo of ARCHIVOS_REVISION_PR) {
    const rutaEnlace = path.join(fotoDir, archivo);
    const lstat = t.mock.method(fs, 'lstatSync', (ruta, ...resto) =>
      ruta === rutaEnlace ? { isFile: () => false, isSymbolicLink: () => true } : lstatOriginal(ruta, ...resto),
    );
    const esperado = { ok: false, motivo: `foto invalida: ${archivo} debe ser un archivo con texto` };
    assert.deepEqual(validarFoto(fotoDir), esperado, archivo);
    assert.deepEqual(await ejecutarSupervisor({ fotoDir, modelo: 'sonnet' }), esperado, archivo);
    lstat.mock.restore();
  }
  sinMotor(escenario);
});

// ------------------------------- lista exacta de modelos y foto.json (B10.3)

const SUPERVISOR_NO_RECONOCIDO = { ok: false, motivo: 'configuracion: modelo no es un nombre de modelo reconocido' };
const SUPERVISOR_SIN_FAMILIA = {
  ok: false,
  motivo: 'configuracion: en revision-pr modelo debe nombrar opus, sonnet, haiku o fable',
};
const FOTO_SIN_TEXTO = { ok: false, motivo: 'foto invalida: foto.json debe ser un archivo con texto' };

test('B10.3 C1: un nombre fuera de la lista exacta se rechaza como autor y como revisor', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('continuar')) }]);
  const nombres = [
    // Claude.
    'opus.anthropic.haiku', 'anthropic/claude-opus-5-6', 'anthropic.opus', 'us.anthropic.claude-opus-5-6-v1:0',
    'claude-3-5-haiku-20241022', '3-opus', 'claude-opus-5-6-v1', 'opus-5-', 'opus5..6', 'opus-5.-6', 'opus--5',
    'opus.5', 'opus[1m]5', 'opus[1m][1m]', 'opus[1]', 'opus[m]',
    // Gemini.
    'gemini-4', 'gemini-4-default', 'gemini-4-neon', 'gemini-helium', 'gemini-4-neon-y-carbon', 'gemini-4-opus',
    'gemini-4-neon-max', 'gemini-4-neon-high-low', 'gemini-3-neon-high', 'gemini-4-helium-high',
    'gemini-pro-orchestrator', 'gemini-neon-high', 'gemini-4-neonhigh', 'gemini-heliumhigh',
    'mi-gemini-4-neon-high', 'mi-gemini-helium-high',
    // NaN.
    'deepseek-v4', 'deepseek-v4-default', 'glm5', 'glm5#default', 'glm5.3-flash#max', 'glm5x3-flash',
    'nan/nan/glm5.3-flash', 'nan/opus', 'nanglm5.3-flash', 'xglm5.3-flash', 'xan/glm5.3-flash',
    'xdeepseek-v4-flash', 'glm5.3-flashx', 'glm5.3-flash#highx', 'glm5.3-flashhigh', 'glm5.3-flash#high#high',
  ];
  let n = 0;
  for (const nombre of nombres) {
    for (const [cambios, campo] of [
      [{ modeloPropuesta: nombre }, 'revisionPr.modeloPropuesta'],
      [{ revisores: [nombre, 'una persona'] }, 'revisionPr.revisores[0]'],
      [{ revisores: ['una persona', nombre] }, 'revisionPr.revisores[1]'],
    ]) {
      n += 1;
      const fotoDir = conRevisionPr(raiz, cambios, `f${n}`);
      assert.deepEqual(
        await ejecutarSupervisor({ fotoDir, modelo: 'sonnet' }),
        NO_RECONOCIDO(campo),
        `${nombre} en ${campo}`,
      );
    }
  }
  sinMotor(escenario);
});

test('B10.3 C2: cada nombre de la lista exacta llega al motor como autor y como revisor', async (t) => {
  const raiz = crearRaiz(t);
  const paso = { salida: salidaClaude(veredictoValido('continuar')) };
  const niveles = ['low', 'medium', 'high', 'xhigh'];
  const gemini = ['gemini-4-neon', 'gemini-4-carbon', 'gemini-4-hydrogen', 'gemini-helium'].flatMap((base) =>
    niveles.map((nivel) => `${base}-${nivel}`),
  );
  const casos = [
    ...[
      'opus', ' Opus ', 'opus[1m]', 'claude-opus-5-6', 'claude-opus-5-6[1m]', 'haiku5', 'opus-4.5', 'opus-10',
      'claude-haiku-4-5-20251001', 'fable', ...gemini, 'deepseek-v4-flash', 'deepseek-v4-flash#high',
      'nan/deepseek-v4-flash', 'nan/deepseek-v4-flash#high', 'glm5.3-flash', 'glm5.3-flash#high',
      'nan/glm5.3-flash', 'nan/glm5.3-flash#high', 'una persona',
    ].map((nombre) => [nombre, 'sonnet']),
    ['claude-sonnet-5-6', 'opus'],
  ];
  for (const [i, [nombre, supervisor]] of casos.entries()) {
    const escenario = prepararMotor(t, raiz, [paso, paso]);
    for (const [j, cambios] of [
      { modeloPropuesta: nombre, revisores: ['una persona'] },
      { modeloPropuesta: 'una persona', revisores: ['una persona', nombre] },
    ].entries()) {
      const fotoDir = conRevisionPr(raiz, cambios, `f${i}-${j}`);
      const res = await ejecutarSupervisor({ fotoDir, modelo: supervisor });
      assert.equal(res.ok, true, `${nombre}: ${res.motivo}`);
    }
    assert.equal(leerLlamadas(escenario).length, 2, nombre);
  }
});

test('B10.3 C3: el supervisor sin la forma de Claude se rechaza sin lanzar el motor', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('continuar')) }]);
  const fotoDir = conRevisionPr(raiz);
  const nombres = [
    'opusplan-sonnet', 'sonnet default', 'gemini-4-sonnet', '-sonnet', 'anthropic/claude-sonnet-5-6',
    'us.anthropic.claude-sonnet-5-6-v1:0', 'claude-3-5-sonnet',
    'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/sonnet',
  ];
  for (const modelo of nombres) {
    assert.deepEqual(await ejecutarSupervisor({ fotoDir, modelo }), SUPERVISOR_NO_RECONOCIDO, modelo);
  }
  const env = { CICLO_CLAUDE: RUTA_CLAUDE_FALSO, CLAUDE_FALSO_ESCENARIO: escenario };
  // El que empieza con guion no llega aqui: la linea de comandos lo toma por una opcion.
  for (const modelo of nombres.filter((nombre) => !nombre.startsWith('-'))) {
    const res = correrSupervisar([fotoDir, '--modelo', modelo], env);
    assert.equal(res.status, 1, `${modelo}: ${res.stderr}`);
    assert.deepEqual(JSON.parse(res.stdout), SUPERVISOR_NO_RECONOCIDO, modelo);
  }
  const conGuion = correrSupervisar([fotoDir, '--modelo', '-sonnet'], env);
  assert.equal(conGuion.status, 2, conGuion.stdout);
  assert.equal(conGuion.stdout, '');
  assert.ok(conGuion.stderr.startsWith('uso: node ciclo-verificado/scripts/ciclo.mjs --supervisar '), conGuion.stderr);
  sinMotor(escenario);
});

test('B10.3 C4: un supervisor valido llega al motor con el texto que se le dio', async (t) => {
  const raiz = crearRaiz(t);
  const paso = { salida: salidaClaude(veredictoValido('continuar')) };
  const fotoDir = conRevisionPr(raiz);
  const nombres = [
    'sonnet', 'Sonnet', ' Sonnet ', 'claude-sonnet-5-6', 'claude-sonnet-5-6[1m]', 'sonnet5', 'haiku', 'fable',
  ];
  for (const modelo of nombres) {
    const escenario = prepararMotor(t, raiz, [paso]);
    const res = await ejecutarSupervisor({ fotoDir, modelo });
    assert.equal(res.ok, true, `${modelo}: ${res.motivo}`);
    assert.equal(valorDe(leerLlamadas(escenario)[0].argv, '--model'), modelo);
  }
  const escenario = crearEscenario(raiz, [paso], 'por-linea.json');
  const env = { CICLO_CLAUDE: RUTA_CLAUDE_FALSO, CLAUDE_FALSO_ESCENARIO: escenario };
  const res = correrSupervisar([fotoDir, '--modelo', 'sonnet'], env);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(valorDe(leerLlamadas(escenario)[0].argv, '--model'), 'sonnet');
});

test('B10.3 C5: la familia del supervisor va antes que su forma y los otros nombres despues', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('continuar')) }]);
  const casos = [
    ['opusplan', { modeloPropuesta: 'default' }, SUPERVISOR_SIN_FAMILIA],
    ['claude-opus-sonnet', { modeloPropuesta: 'default' }, SUPERVISOR_SIN_FAMILIA],
    ['sonnet default', { modeloPropuesta: 'sonnet' }, SUPERVISOR_NO_RECONOCIDO],
    ['anthropic/claude-sonnet-5-6', { modeloPropuesta: 'claude' }, SUPERVISOR_NO_RECONOCIDO],
    ['sonnet default', { modeloPropuesta: 'default' }, SUPERVISOR_NO_RECONOCIDO],
    [
      'sonnet',
      { modeloPropuesta: 'claude', revisores: ['default'] },
      { ok: false, motivo: 'configuracion: revisionPr.modeloPropuesta no dice que modelo de Claude es' },
    ],
    ['sonnet', { modeloPropuesta: 'sonnet', revisores: ['default'] }, MISMO_AUTOR('sonnet')],
    ['sonnet', { modeloPropuesta: 'default', revisores: ['sonnet'] }, NO_RECONOCIDO('revisionPr.modeloPropuesta')],
  ];
  for (const [i, [modelo, cambios, esperado]] of casos.entries()) {
    const fotoDir = conRevisionPr(raiz, cambios, `f${i}`);
    assert.deepEqual(await ejecutarSupervisor({ fotoDir, modelo }), esperado, `caso ${i}`);
  }
  sinMotor(escenario);
});

// Una foto de `evento` cuyo foto.json queda en Windows-1252, con una tilde.
function conFotoWindows1252(raiz, evento, nombre, cambios = {}) {
  const foto = { ...fotoBase(evento), detalleEvento: 'revisi\u00f3n', ...cambios };
  const fotoDir = conFoto(raiz, foto, nombre);
  fs.writeFileSync(path.join(fotoDir, 'foto.json'), Buffer.from(JSON.stringify(foto), 'latin1'));
  return fotoDir;
}

// Simula lo que diria lstat de foto.json si fuera un enlace.
function simularEnlaceFoto(t, fotoDir) {
  const rutaFoto = path.join(fotoDir, 'foto.json');
  const lstatOriginal = fs.lstatSync;
  return t.mock.method(fs, 'lstatSync', (ruta, ...resto) =>
    ruta === rutaFoto ? { isFile: () => false, isSymbolicLink: () => true } : lstatOriginal(ruta, ...resto),
  );
}

test('B10.3 C6: en revision-pr, foto.json que no es texto en UTF-8 invalida la foto', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('continuar')) }]);
  const posteriores = [{}, { bloque: 5 }, { llamadas: 'x' }, { revisionPr: null }];
  for (const [i, cambios] of posteriores.entries()) {
    const fotoDir = conFotoWindows1252(raiz, 'revision-pr', `latin-${i}`, cambios);
    assert.deepEqual(validarFoto(fotoDir), FOTO_SIN_TEXTO, `caso ${i}`);
    assert.deepEqual(await ejecutarSupervisor({ fotoDir, modelo: 'sonnet' }), FOTO_SIN_TEXTO, `caso ${i}`);
  }

  const enlace = conRevisionPr(raiz, {}, 'enlace');
  const lstat = simularEnlaceFoto(t, enlace);
  assert.deepEqual(validarFoto(enlace), FOTO_SIN_TEXTO);
  assert.deepEqual(await ejecutarSupervisor({ fotoDir: enlace, modelo: 'sonnet' }), FOTO_SIN_TEXTO);
  lstat.mock.restore();

  const conTildes = JSON.stringify({ ...fotoBase('revision-pr'), detalleEvento: 'revisi\u00f3n \u00f1' }, null, 2);
  const buenos = [conTildes, `\ufeff${conTildes}`, conTildes.replaceAll('\n', '\r\n')];
  for (const [i, contenido] of buenos.entries()) {
    const fotoDir = conRevisionPr(raiz, {}, `bueno-${i}`);
    fs.writeFileSync(path.join(fotoDir, 'foto.json'), contenido, 'utf8');
    const res = validarFoto(fotoDir);
    assert.equal(res.ok, true, `bueno ${i}: ${res.motivo}`);
  }
  sinMotor(escenario);
});

test('B10.3 C6: lo que ya se rechazaba de foto.json conserva su motivo', (t) => {
  const raiz = crearRaiz(t);
  const vacia = path.join(raiz, 'vacia');
  fs.mkdirSync(vacia);
  assert.deepEqual(validarFoto(vacia), { ok: false, motivo: 'foto invalida: no se pudo leer foto.json (ENOENT)' });

  const utf16 = Buffer.from(`\ufeff${JSON.stringify(fotoBase('revision-pr'))}`, 'utf16le');
  for (const [i, contenido] of [Buffer.from('no es json'), utf16].entries()) {
    const fotoDir = conRevisionPr(raiz, {}, `no-json-${i}`);
    fs.writeFileSync(path.join(fotoDir, 'foto.json'), contenido);
    assert.deepEqual(validarFoto(fotoDir), { ok: false, motivo: 'foto invalida: foto.json no es JSON' }, `caso ${i}`);
  }

  const version = conFotoWindows1252(raiz, 'revision-pr', 'version', { version: 2 });
  assert.deepEqual(validarFoto(version), { ok: false, motivo: 'foto invalida: version debe ser 1' });
  const evento = conFotoWindows1252(raiz, 'revision-pr', 'evento', { evento: 'otro' });
  assert.deepEqual(validarFoto(evento), {
    ok: false,
    motivo:
      'foto invalida: evento debe ser uno de revision-previa, negacion, tiempo, veredicto-invalido, pregunta, permiso, revision-pr',
  });
});

test('B10.3 C7: en los otros eventos foto.json no se comprueba como archivo de texto', (t) => {
  const raiz = crearRaiz(t);
  for (const evento of ['revision-previa', 'negacion', 'tiempo', 'veredicto-invalido', 'pregunta', 'permiso']) {
    const latin = conFotoWindows1252(raiz, evento, `latin-${evento}`);
    assert.equal(validarFoto(latin).ok, true, evento);

    const enlace = conFoto(raiz, fotoBase(evento), `enlace-${evento}`);
    const lstat = simularEnlaceFoto(t, enlace);
    assert.equal(validarFoto(enlace).ok, true, evento);
    lstat.mock.restore();
  }
});

test('B10.3 C8: un nombre hecho para demorar las expresiones responde en menos de un segundo', async (t) => {
  const raiz = crearRaiz(t);
  const escenario = prepararMotor(t, raiz, [{ salida: salidaClaude(veredictoValido('continuar')) }]);
  const n = 100000;
  const sinDecirCual = { ok: false, motivo: 'configuracion: revisionPr.revisores[0] no dice que modelo de Claude es' };
  const revisor = NO_RECONOCIDO('revisionPr.revisores[0]');
  const casos = [
    [`opus${'-5'.repeat(n)}!`, revisor, SUPERVISOR_NO_RECONOCIDO],
    [`opus${'5.'.repeat(n)}!`, revisor, SUPERVISOR_NO_RECONOCIDO],
    [`opus${'5'.repeat(n)}!`, revisor, SUPERVISOR_NO_RECONOCIDO],
    [`${'claude-'.repeat(n)}!`, sinDecirCual, SUPERVISOR_SIN_FAMILIA],
    [`${'claude-'.repeat(n)}opus!`, revisor, SUPERVISOR_NO_RECONOCIDO],
    [`gemini-4-neon-high${'-'.repeat(n)}!`, revisor, SUPERVISOR_SIN_FAMILIA],
  ];
  const medir = async (fotoDir, modelo, esperado, caso) => {
    const inicio = Date.now();
    const res = await ejecutarSupervisor({ fotoDir, modelo });
    assert.ok(Date.now() - inicio < 1000, `${caso}: debia resolver en menos de un segundo`);
    assert.deepEqual(res, esperado, caso);
  };
  const buena = conRevisionPr(raiz, {}, 'buena');
  for (const [i, [nombre, comoRevisor, comoSupervisor]] of casos.entries()) {
    const fotoDir = conRevisionPr(raiz, { revisores: [nombre] }, `f${i}`);
    await medir(fotoDir, 'sonnet', comoRevisor, `revisor ${i}`);
    await medir(buena, nombre, comoSupervisor, `supervisor ${i}`);
  }
  sinMotor(escenario);
});
