// Supervisor: foto, veredicto, plantilla y `--supervisar`.
// Un modelo de Claude Code, solo con lectura, mira una foto de lo que pasa en un
// bloque y devuelve un veredicto en JSON. El supervisor nunca actua: el script
// decide que hacer con el veredicto.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { TEXTO_TERMINAL_OPENCODE, esObjetoPlano, quitarBom } from './comun.mjs';
import { ejecutarMotor, extraerConsumo, normalizarSalidaClaude } from './motores.mjs';
import { parsearSalidaAgy } from './veredicto.mjs';

const RAIZ_SKILL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export const RUTA_PLANTILLA_SUPERVISOR = path.join(RAIZ_SKILL, 'plantillas', 'supervisor.md');

export const RUTA_ESQUEMA_SUPERVISOR = path.join(RAIZ_SKILL, 'esquemas', 'supervisor.json');

// Las de la revision previa con material; sin el, sigue con las de arriba.
export const RUTA_PLANTILLA_REVISION_PREVIA = path.join(RAIZ_SKILL, 'plantillas', 'revision-previa.md');

export const RUTA_ESQUEMA_REVISION_PREVIA = path.join(RAIZ_SKILL, 'esquemas', 'revision-previa.json');

// Archivos de la foto que el veredicto puede citar, ademas del material.
const ARCHIVOS_CITABLES = ['instruccion.md', 'criterios.md', 'ciclo.json', 'aclaraciones.md', 'agy-settings.json'];

export const EVENTOS_SUPERVISOR = ['revision-previa', 'negacion', 'tiempo', 'veredicto-invalido', 'pregunta', 'permiso', 'revision-pr'];

export const ACCIONES_SUPERVISOR = ['continuar', 'extender', 'cancelar', 'relanzar', 'avisar', 'responder', 'consultar', 'permitir', 'negar'];

export const TIPOS_CAUSA_SUPERVISOR = ['infraestructura', 'agente', 'orquestador', 'contenido', 'ninguna'];

export const ACCIONES_POR_EVENTO = {
  'revision-previa': ['continuar', 'avisar'],
  tiempo: ['extender', 'cancelar', 'relanzar', 'avisar'],
  negacion: ['relanzar', 'cancelar', 'avisar'],
  'veredicto-invalido': ['relanzar', 'avisar'],
  pregunta: ['responder', 'consultar'],
  permiso: ['permitir', 'negar'],
  'revision-pr': ['continuar', 'consultar'],
};

// En revision-pr la foto trae estos archivos (`foto.json` se comprueba igual que
// ellos) y el supervisor no puede ser del mismo modelo que propuso el arreglo ni
// que reviso alguna ronda.
const ARCHIVOS_REVISION_PR = ['ronda-1.md', 'ronda-2.md', 'propuesta.md', 'diff.patch'];
const EVENTOS_SIN_TURNO = ['revision-previa', 'revision-pr'];
const FAMILIAS_CLAUDE = ['opus', 'sonnet', 'haiku', 'fable'];

// Lista cerrada de formas de un nombre de modelo en revision-pr (ya sin blancos
// de los lados y en minusculas): Claude, Gemini, NaN o una persona. No queda
// ninguna parte libre salvo los numeros de version de Claude.
const FORMA_CLAUDE = new RegExp(
  String.raw`^(?:claude-)?(?:${FAMILIAS_CLAUDE.join('|')})(?:-?\d+(?:[.-]\d+)*)?(?:\[1m\])?$`,
);
const FORMAS_DE_MODELO = [
  FORMA_CLAUDE,
  /^(?:gemini-4-(?:neon|carbon|hydrogen)|gemini-helium)-(?:low|medium|high|xhigh)$/,
  /^(?:nan\/)?(?:deepseek-v4-flash|glm5\.3-flash)(?:#high)?$/,
  /^una persona$/,
];

export const HERRAMIENTAS_SUPERVISOR = 'Read,Glob,Grep';

export const TEXTO_MODO_SUPERVISOR =
  'Modo supervisor: solo lees la carpeta de la foto (foto.json y los archivos de texto que lo acompanan) con Read, Glob y Grep. No modificas nada, no corres comandos, no preguntas ni esperas respuesta y no delegas: no lances subagentes, agy ni otras sesiones. Respondes solo con el JSON del esquema.';

const ROLES_TURNO = ['implementador', 'verificador'];

const CAMPOS_TURNO_TEXTO = ['motor', 'modelo'];

const CAMPOS_TURNO_ENTERO = ['ronda', 'minutosTranscurridos', 'timeoutMinutos', 'extensiones'];

const CAMPOS_VEREDICTO = ['accion', 'tipoCausa', 'causa', 'evidencia', 'mensajeAgente', 'respuesta'];

const MARCADORES_PLANTILLA = ['{{EVENTO}}', '{{FOTO}}', '{{ACCIONES}}'];

const USO_SUPERVISAR =
  'uso: node ciclo-verificado/scripts/ciclo.mjs --supervisar <fotoDir> --modelo <modelo> [--effort <effort>] [--timeout <minutos>]';

const LIMITE_LLAMADAS_FOTO = 30;
const LIMITE_DIFF_CARACTERES = 200000;
const LIMITE_LINEAS_LOG_COLA = 200;

function fotoInvalida(campo, requisito) {
  return { ok: false, motivo: `foto invalida: ${campo} ${requisito}` };
}

function esTexto(valor) {
  return typeof valor === 'string';
}

function esEnteroNoNegativo(valor) {
  return Number.isInteger(valor) && valor >= 0;
}

function validarTurno(turno) {
  if (!esObjetoPlano(turno)) return fotoInvalida('turno', 'debe ser un objeto');
  if (!ROLES_TURNO.includes(turno.rol)) {
    return fotoInvalida('turno.rol', 'debe ser implementador o verificador');
  }
  for (const campo of CAMPOS_TURNO_TEXTO) {
    if (!esTexto(turno[campo])) return fotoInvalida(`turno.${campo}`, 'debe ser texto');
  }
  for (const campo of CAMPOS_TURNO_ENTERO) {
    if (!esEnteroNoNegativo(turno[campo])) {
      return fotoInvalida(`turno.${campo}`, 'debe ser un entero >= 0');
    }
  }
  return null;
}

function validarLlamadas(llamadas) {
  if (!Array.isArray(llamadas)) return fotoInvalida('llamadas', 'debe ser un arreglo');
  for (let i = 0; i < llamadas.length; i += 1) {
    const llamada = llamadas[i];
    if (!esObjetoPlano(llamada)) return fotoInvalida(`llamadas[${i}]`, 'debe ser un objeto');
    if (!esTexto(llamada.herramienta)) return fotoInvalida(`llamadas[${i}].herramienta`, 'debe ser texto');
    if (!esTexto(llamada.detalle)) return fotoInvalida(`llamadas[${i}].detalle`, 'debe ser texto');
    if (Object.hasOwn(llamada, 'negado') && typeof llamada.negado !== 'boolean') {
      return fotoInvalida(`llamadas[${i}].negado`, 'debe ser booleano');
    }
  }
  return null;
}

function validarRevisionAnterior(revision) {
  if (!esObjetoPlano(revision)) return fotoInvalida('revisionAnterior', 'debe ser null o un objeto');
  for (const campo of ['hora', 'accion', 'causa']) {
    if (!esTexto(revision[campo])) return fotoInvalida(`revisionAnterior.${campo}`, 'debe ser texto');
    if (revision[campo].length === 0) return fotoInvalida(`revisionAnterior.${campo}`, 'no puede ser vacio');
  }
  return null;
}

function tieneTexto(valor) {
  return esTexto(valor) && valor.trim().length > 0;
}

// `lstatSync` antes de leer: un enlace, una carpeta o una tuberia no cuentan como
// archivo. Solo vale texto en UTF-8 y sin caracteres nulos.
function esArchivoConTexto(ruta) {
  try {
    if (!fs.lstatSync(ruta).isFile()) return false;
    const texto = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(ruta));
    return !texto.includes('\0') && tieneTexto(texto);
  } catch {
    return false;
  }
}

function validarRevisionPr(revisionPr, fotoDir) {
  if (!esObjetoPlano(revisionPr)) return fotoInvalida('revisionPr', 'debe ser un objeto');
  const { pr, rondas, modeloPropuesta, revisores } = revisionPr;
  if (!Number.isInteger(pr) || pr <= 0) return fotoInvalida('revisionPr.pr', 'debe ser un entero mayor que 0');
  if (rondas !== 2) {
    const sobran = Number.isInteger(rondas) && rondas >= 3;
    return fotoInvalida(
      'revisionPr.rondas',
      sobran ? `es ${rondas}: desde la cuarta ronda decide una persona` : 'debe ser 2',
    );
  }
  if (!tieneTexto(modeloPropuesta)) return fotoInvalida('revisionPr.modeloPropuesta', 'debe ser texto no vacio');
  if (!Array.isArray(revisores) || revisores.length === 0) {
    return fotoInvalida('revisionPr.revisores', 'debe ser un arreglo con al menos un texto');
  }
  for (let i = 0; i < revisores.length; i += 1) {
    if (!tieneTexto(revisores[i])) return fotoInvalida(`revisionPr.revisores[${i}]`, 'debe ser texto no vacio');
  }
  for (const nombre of ARCHIVOS_REVISION_PR) {
    if (!esArchivoConTexto(path.join(fotoDir, nombre))) return fotoInvalida(nombre, 'debe ser un archivo con texto');
  }
  return null;
}

/**
 * Lee y valida `foto.json` de una carpeta. Devuelve `{ ok: true, foto }` o
 * `{ ok: false, motivo }`; nunca lanza.
 */
export function validarFoto(fotoDir) {
  if (!esTexto(fotoDir) || fotoDir.length === 0) {
    return { ok: false, motivo: 'foto invalida: fotoDir debe ser texto no vacio' };
  }
  const rutaFoto = path.join(fotoDir, 'foto.json');
  let contenido;
  try {
    contenido = fs.readFileSync(rutaFoto, 'utf8');
  } catch (err) {
    return { ok: false, motivo: `foto invalida: no se pudo leer foto.json (${err.code ?? err.message})` };
  }
  let foto;
  try {
    foto = JSON.parse(quitarBom(contenido));
  } catch {
    return { ok: false, motivo: 'foto invalida: foto.json no es JSON' };
  }
  if (!esObjetoPlano(foto)) return fotoInvalida('foto.json', 'debe ser un objeto');
  if (foto.version !== 1) return fotoInvalida('version', 'debe ser 1');
  if (!EVENTOS_SUPERVISOR.includes(foto.evento)) {
    return fotoInvalida('evento', `debe ser uno de ${EVENTOS_SUPERVISOR.join(', ')}`);
  }
  if (foto.evento === 'revision-pr' && !esArchivoConTexto(rutaFoto)) {
    return fotoInvalida('foto.json', 'debe ser un archivo con texto');
  }
  if (!esTexto(foto.bloque)) return fotoInvalida('bloque', 'debe ser texto');
  if (!esTexto(foto.detalleEvento)) return fotoInvalida('detalleEvento', 'debe ser texto');

  const turnoOpcional = EVENTOS_SIN_TURNO.includes(foto.evento) && (foto.turno === undefined || foto.turno === null);
  if (!turnoOpcional) {
    const falla = validarTurno(foto.turno);
    if (falla) return falla;
  }
  const fallaLlamadas = validarLlamadas(foto.llamadas);
  if (fallaLlamadas) return fallaLlamadas;
  if (foto.revisionAnterior !== undefined && foto.revisionAnterior !== null) {
    const falla = validarRevisionAnterior(foto.revisionAnterior);
    if (falla) return falla;
  }
  if (foto.evento === 'revision-pr') {
    const falla = validarRevisionPr(foto.revisionPr, fotoDir);
    if (falla) return falla;
  }
  return { ok: true, foto };
}

function veredictoInvalido(motivo) {
  return { valido: false, motivo: `veredicto invalido: ${motivo}` };
}

function esTextoNoVacio(valor) {
  return typeof valor === 'string' && valor.length > 0;
}

/**
 * Valida el veredicto del supervisor contra el esquema y contra la tabla de
 * acciones del evento. Devuelve `{ valido: true, veredicto }` o
 * `{ valido: false, motivo }`.
 */
export function validarVeredictoSupervisor(veredicto, evento) {
  if (!Object.hasOwn(ACCIONES_POR_EVENTO, evento)) {
    return veredictoInvalido(`evento desconocido: ${String(evento)}`);
  }
  if (!esObjetoPlano(veredicto)) return veredictoInvalido('debe ser un objeto');
  for (const campo of Object.keys(veredicto)) {
    if (!CAMPOS_VEREDICTO.includes(campo)) return veredictoInvalido(`campo no permitido: ${campo}`);
  }
  if (!ACCIONES_SUPERVISOR.includes(veredicto.accion)) {
    return veredictoInvalido(`accion debe ser una de ${ACCIONES_SUPERVISOR.join(', ')}`);
  }
  if (!TIPOS_CAUSA_SUPERVISOR.includes(veredicto.tipoCausa)) {
    return veredictoInvalido(`tipoCausa debe ser uno de ${TIPOS_CAUSA_SUPERVISOR.join(', ')}`);
  }
  if (!esTextoNoVacio(veredicto.causa)) return veredictoInvalido('causa debe ser texto no vacio');
  if (!Array.isArray(veredicto.evidencia) || veredicto.evidencia.length === 0) {
    return veredictoInvalido('evidencia debe ser un arreglo con al menos un texto');
  }
  for (let i = 0; i < veredicto.evidencia.length; i += 1) {
    if (!esTextoNoVacio(veredicto.evidencia[i])) {
      return veredictoInvalido(`evidencia[${i}] debe ser texto no vacio`);
    }
  }
  const tieneMensaje = Object.hasOwn(veredicto, 'mensajeAgente');
  if (tieneMensaje && !esTextoNoVacio(veredicto.mensajeAgente)) {
    return veredictoInvalido('mensajeAgente debe ser texto no vacio');
  }

  const { accion, tipoCausa } = veredicto;
  if (!ACCIONES_POR_EVENTO[evento].includes(accion)) {
    return veredictoInvalido(`la accion ${accion} no esta permitida en el evento ${evento}`);
  }
  if ((accion === 'continuar' || accion === 'extender' || accion === 'permitir') && tipoCausa !== 'ninguna') {
    return veredictoInvalido(`${accion} exige tipoCausa ninguna`);
  }
  if ((accion === 'avisar' || accion === 'cancelar' || accion === 'negar') && tipoCausa === 'ninguna') {
    return veredictoInvalido(`${accion} exige un tipoCausa distinto de ninguna`);
  }
  if (accion === 'relanzar' && tipoCausa !== 'infraestructura' && tipoCausa !== 'agente') {
    return veredictoInvalido('relanzar exige tipoCausa infraestructura o agente');
  }
  const exigeMensaje = accion === 'relanzar' && tipoCausa === 'agente';
  if (exigeMensaje && !tieneMensaje) {
    return veredictoInvalido('relanzar con tipoCausa agente exige mensajeAgente');
  }
  if (!exigeMensaje && tieneMensaje) {
    return veredictoInvalido('mensajeAgente solo va con relanzar y tipoCausa agente');
  }
  const tieneRespuesta = Object.hasOwn(veredicto, 'respuesta');
  if (tieneRespuesta && (!esTexto(veredicto.respuesta) || veredicto.respuesta.trim().length === 0)) {
    return veredictoInvalido('respuesta debe ser texto no vacio');
  }
  if (accion === 'responder' && !tieneRespuesta) return veredictoInvalido('responder exige respuesta');
  if (accion !== 'responder' && tieneRespuesta) return veredictoInvalido('respuesta solo va con responder');
  if (accion === 'consultar' && tipoCausa === 'ninguna') {
    return veredictoInvalido('consultar exige un tipoCausa distinto de ninguna');
  }
  return { valido: true, veredicto };
}

// Reemplaza los marcadores de la plantilla. Un `{{` que no es uno de los tres
// marcadores conocidos es un error de la plantilla: no se lanza el motor.
function armarPrompt(plantilla, { evento, fotoDir, acciones }) {
  // Una sola pasada, con un separador que no puede formar `{{`: quitar un
  // marcador no debe armar otro (`{{FO{{EVENTO}}TO}}`).
  const sinConocidos = plantilla.replace(/\{\{(?:EVENTO|FOTO|ACCIONES)\}\}/g, '\0');
  if (sinConocidos.includes('{{')) {
    const desconocido = plantilla.match(/\{\{[^{}]*\}\}/g)?.find((m) => !MARCADORES_PLANTILLA.includes(m));
    return { ok: false, motivo: `plantilla: marcador sin reemplazar ${desconocido ?? '{{'}` };
  }
  // Una sola pasada: el valor de un marcador (la ruta de la foto, por ejemplo)
  // nunca se vuelve a leer como marcador.
  const valores = { '{{EVENTO}}': evento, '{{FOTO}}': fotoDir, '{{ACCIONES}}': acciones.join(', ') };
  const prompt = plantilla.replace(/\{\{[A-Z]+\}\}/g, (marcador) => valores[marcador]);
  return { ok: true, prompt };
}

function segundosDesde(inicioMs) {
  return Math.round((Date.now() - inicioMs) / 100) / 10;
}

function etiquetaRol(rol) {
  return rol.motor === 'claude'
    ? `claude:${rol.modelo}${rol.effort ? `@${rol.effort}` : ''}`
    : `${rol.motor}:${rol.modelo}`;
}

export function promptPrimerTurnoImplementador(rutaInstruccion, motor, textoPreguntar = null) {
  const encargo = `[MODO EJECUTOR] Lee el archivo ${rutaInstruccion} (UTF-8) y ejecuta al pie de la letra la instruccion completa que contiene. Ese archivo es tu unica tarea.`;
  const base = textoPreguntar ? `${encargo}\n\n${textoPreguntar}` : encargo;
  return motor === 'opencode' ? `${base}\n\n${TEXTO_TERMINAL_OPENCODE}` : base;
}

/**
 * Arma la foto de revision-previa en `<bloqueDir>/supervisor/revision-previa`,
 * vaciandola primero si existia.
 */
export function armarFotoRevisionPrevia({
  bloqueDir,
  bloque,
  rutaInstruccion,
  rutaCriterios,
  rutaCiclo,
  promptImplementador,
  implementador,
  verificador,
  ajustesAgy,
}) {
  const fotoDir = path.join(bloqueDir, 'supervisor', 'revision-previa');
  fs.rmSync(fotoDir, { recursive: true, force: true });
  fs.mkdirSync(fotoDir, { recursive: true });

  const detalleEvento = [
    `Par elegido: implementador ${etiquetaRol(implementador)}, verificador ${etiquetaRol(verificador)}.`,
    '',
    'Prompt del primer turno del implementador:',
    promptImplementador,
  ].join('\n');

  const foto = {
    version: 1,
    evento: 'revision-previa',
    bloque,
    turno: null,
    llamadas: [],
    detalleEvento,
  };
  fs.writeFileSync(path.join(fotoDir, 'foto.json'), `${JSON.stringify(foto, null, 2)}\n`, 'utf8');
  fs.copyFileSync(rutaInstruccion, path.join(fotoDir, 'instruccion.md'));
  fs.copyFileSync(rutaCriterios, path.join(fotoDir, 'criterios.md'));
  fs.copyFileSync(rutaCiclo, path.join(fotoDir, 'ciclo.json'));
  const rutaAclaraciones = path.join(bloqueDir, 'aclaraciones.md');
  if (fs.statSync(rutaAclaraciones, { throwIfNoEntry: false })?.isFile()) {
    fs.copyFileSync(rutaAclaraciones, path.join(fotoDir, 'aclaraciones.md'));
  }

  const parUsaAgy = implementador.motor === 'agy' || verificador.motor === 'agy';
  if (parUsaAgy && ajustesAgy) {
    fs.writeFileSync(path.join(fotoDir, 'agy-settings.json'), `${JSON.stringify(ajustesAgy, null, 2)}\n`, 'utf8');
  }
  return fotoDir;
}

function ultimasLineasTexto(texto, n) {
  const limpio = String(texto ?? '').replace(/\r?\n$/, '');
  if (!limpio) return '';
  return limpio.split(/\r?\n/).slice(-n).join('\n');
}

/**
 * Convierte eventos JSON de OpenCode en `{ herramienta, detalle, negado? }`
 * (hasta las ultimas 30 llamadas).
 */
export function llamadasDesdeEventos(eventos) {
  if (!Array.isArray(eventos)) return [];
  const llamadas = [];
  for (const ev of eventos) {
    if (!esObjetoPlano(ev)) continue;
    const part = esObjetoPlano(ev.part) ? ev.part : {};
    const esTool = ev.type === 'tool_use' || part.type === 'tool';
    if (!esTool) continue;
    const st = esObjetoPlano(part.state) ? part.state : {};
    const entrada = esObjetoPlano(st.input) ? st.input : {};
    const valor =
      entrada.command ??
      entrada.CommandLine ??
      entrada.filePath ??
      entrada.file_path ??
      entrada.path ??
      entrada.pattern ??
      entrada.url ??
      entrada.query;
    const detalleCrudo =
      valor !== undefined && valor !== null ? String(valor) : JSON.stringify(entrada).slice(0, 400);
    const llamada = {
      herramienta: String(part.tool ?? 'desconocida'),
      detalle: detalleCrudo.slice(0, 600),
    };
    if (st.status === 'denied' || /permission denied/i.test(String(st.error ?? ''))) {
      llamada.negado = true;
    }
    llamadas.push(llamada);
  }
  return llamadas.slice(-LIMITE_LLAMADAS_FOTO);
}

function correrGitFoto(repo, args) {
  const res = spawnSync('git', ['-C', repo, ...args], {
    encoding: 'buffer',
    windowsHide: true,
    maxBuffer: 50 * 1024 * 1024,
  });
  if (res.status !== 0) {
    throw new Error(`no se pudo ejecutar git ${args.join(' ')}`);
  }
  return res.stdout.toString('utf8').trimEnd();
}

function escribirDiffYLogCola({ fotoDir, repo, salidaParcial }) {
  const statusTxt = correrGitFoto(repo, ['status', '--short']);
  const diffHeadTxt = correrGitFoto(repo, ['diff', 'HEAD']);
  const statActual = correrGitFoto(repo, ['diff', 'HEAD', '--stat']);

  let diffTexto = [
    '## git status --short',
    statusTxt || '(sin cambios)',
    '',
    '## git diff HEAD',
    diffHeadTxt || '(sin cambios)',
    '',
  ].join('\n');
  if (diffTexto.length > LIMITE_DIFF_CARACTERES) {
    const sufijo = '\n[diff cortado]\n';
    diffTexto = `${diffTexto.slice(0, LIMITE_DIFF_CARACTERES - sufijo.length)}${sufijo}`;
  }
  fs.writeFileSync(path.join(fotoDir, 'diff.txt'), diffTexto, 'utf8');
  fs.writeFileSync(path.join(fotoDir, 'log-cola.txt'), ultimasLineasTexto(salidaParcial, LIMITE_LINEAS_LOG_COLA), 'utf8');
  return statActual;
}

function construirLlamadasYDetalle(detalleBase, lecturaLlamadas) {
  const llamadas = lecturaLlamadas.llamadas.slice(-LIMITE_LLAMADAS_FOTO);
  const detalleEvento = lecturaLlamadas.disponible
    ? detalleBase
    : `${detalleBase}\n\nLlamadas no disponibles: ${lecturaLlamadas.motivo}`;
  return { llamadas, detalleEvento };
}

/**
 * Arma la foto del evento `tiempo` en `<bloqueDir>/supervisor/tiempo-<turno>-<revision>/`,
 * vaciandola antes si existia. `turno` es el nombre del turno logico
 * (`r<ronda>-<rol>` si no se indica).
 */
export function armarFotoTiempo({
  bloqueDir,
  bloque,
  repo,
  rol,
  motor,
  modelo,
  ronda,
  turno = `r${ronda}-${rol}`,
  revision,
  minutosTranscurridos,
  timeoutMinutos,
  extensiones,
  prompt,
  salidaParcial = '',
  revisionAnterior = null,
  statAnterior = null,
  lecturaLlamadas,
}) {
  const fotoDir = path.join(bloqueDir, 'supervisor', `tiempo-${turno}-${revision}`);
  fs.rmSync(fotoDir, { recursive: true, force: true });
  fs.mkdirSync(fotoDir, { recursive: true });

  const statActual = escribirDiffYLogCola({ fotoDir, repo, salidaParcial });

  if (revision >= 2 && typeof statAnterior === 'string') {
    const diffRevision = [
      '## Revision anterior',
      statAnterior || '(sin cambios)',
      '',
      '## Ahora',
      statActual || '(sin cambios)',
      '',
    ].join('\n');
    fs.writeFileSync(path.join(fotoDir, 'diff-desde-revision.txt'), diffRevision, 'utf8');
  }

  const { llamadas, detalleEvento } = construirLlamadasYDetalle(prompt, lecturaLlamadas);

  const foto = {
    version: 1,
    evento: 'tiempo',
    bloque,
    turno: {
      rol,
      motor,
      modelo,
      ronda,
      minutosTranscurridos: Math.max(0, Math.floor(minutosTranscurridos)),
      timeoutMinutos,
      extensiones,
    },
    llamadas,
    revisionAnterior: revisionAnterior ?? null,
    detalleEvento,
  };
  fs.writeFileSync(path.join(fotoDir, 'foto.json'), `${JSON.stringify(foto, null, 2)}\n`, 'utf8');
  return { fotoDir, foto, statActual };
}

/**
 * Arma la foto del evento `negacion` en `<bloqueDir>/supervisor/negacion-<turno>-<revision>/`,
 * vaciandola antes si existia. `turno` es el nombre del turno logico
 * (`r<ronda>-<rol>` si no se indica).
 */
export function armarFotoNegacion({
  bloqueDir,
  bloque,
  repo,
  rol,
  motor,
  modelo,
  ronda,
  turno = `r${ronda}-${rol}`,
  revision,
  minutosTranscurridos,
  timeoutMinutos,
  extensiones,
  motivoNegacion,
  prompt,
  salidaParcial = '',
  revisionAnterior = null,
  lecturaLlamadas,
  ajustesAgy = null,
  porPuente = false,
}) {
  const fotoDir = path.join(bloqueDir, 'supervisor', `negacion-${turno}-${revision}`);
  fs.rmSync(fotoDir, { recursive: true, force: true });
  fs.mkdirSync(fotoDir, { recursive: true });

  const statActual = escribirDiffYLogCola({ fotoDir, repo, salidaParcial });
  fs.copyFileSync(path.join(bloqueDir, 'ciclo.json'), path.join(fotoDir, 'ciclo.json'));
  fs.copyFileSync(path.join(bloqueDir, 'instruccion.md'), path.join(fotoDir, 'instruccion.md'));
  if (ajustesAgy) {
    fs.writeFileSync(path.join(fotoDir, 'agy-settings.json'), `${JSON.stringify(ajustesAgy, null, 2)}\n`, 'utf8');
  }

  const detalleBase = [
    motivoNegacion,
    porPuente
      ? 'Por agy acp, el turno siguio 5 veces tras negar y se agoto.'
      : 'En -p, agy cancela el turno entero al negar.',
    `Prompt con que se lanzo el turno: ${prompt}`,
  ].join('\n');
  const { llamadas, detalleEvento } = construirLlamadasYDetalle(detalleBase, lecturaLlamadas);

  const foto = {
    version: 1,
    evento: 'negacion',
    bloque,
    turno: {
      rol,
      motor,
      modelo,
      ronda,
      minutosTranscurridos: Math.max(0, Math.floor(minutosTranscurridos)),
      timeoutMinutos,
      extensiones,
    },
    llamadas,
    revisionAnterior: revisionAnterior ?? null,
    detalleEvento,
  };
  fs.writeFileSync(path.join(fotoDir, 'foto.json'), `${JSON.stringify(foto, null, 2)}\n`, 'utf8');
  return { fotoDir, foto, statActual };
}

/**
 * Arma la foto del evento `veredicto-invalido` en `<bloqueDir>/supervisor/veredicto-invalido-r<ronda>/`,
 * vaciandola antes si existia.
 */
export function armarFotoVeredictoInvalido({
  bloqueDir,
  bloque,
  repo,
  motor,
  modelo,
  ronda,
  minutosTranscurridos,
  timeoutMinutos,
  extensiones,
  motivo,
  prompt,
  salidaParcial = '',
  stdoutTurno = '',
  lecturaLlamadas,
}) {
  const fotoDir = path.join(bloqueDir, 'supervisor', `veredicto-invalido-r${ronda}`);
  fs.rmSync(fotoDir, { recursive: true, force: true });
  fs.mkdirSync(fotoDir, { recursive: true });

  escribirDiffYLogCola({ fotoDir, repo, salidaParcial });

  let salidaTexto = String(stdoutTurno ?? '');
  if (salidaTexto.length > LIMITE_DIFF_CARACTERES) {
    const sufijo = '\n[salida cortada]\n';
    salidaTexto = `${salidaTexto.slice(0, LIMITE_DIFF_CARACTERES - sufijo.length)}${sufijo}`;
  }
  fs.writeFileSync(path.join(fotoDir, 'salida-turno.txt'), salidaTexto, 'utf8');

  const detalleBase = [
    `el verificador no devolvio un veredicto valido: ${motivo} (tambien en el reintento)`,
    `Prompt con que se lanzo el turno: ${prompt}`,
  ].join('\n');
  const { llamadas, detalleEvento } = construirLlamadasYDetalle(detalleBase, lecturaLlamadas);

  const foto = {
    version: 1,
    evento: 'veredicto-invalido',
    bloque,
    turno: {
      rol: 'verificador',
      motor,
      modelo,
      ronda,
      minutosTranscurridos: Math.max(0, Math.floor(minutosTranscurridos)),
      timeoutMinutos,
      extensiones,
    },
    llamadas,
    revisionAnterior: null,
    detalleEvento,
  };
  fs.writeFileSync(path.join(fotoDir, 'foto.json'), `${JSON.stringify(foto, null, 2)}\n`, 'utf8');
  return { fotoDir, foto };
}

function armarFotoContextual({
  evento,
  bloqueDir,
  bloque,
  repo,
  rol,
  motor,
  modelo,
  ronda,
  turno = `r${ronda}-${rol}`,
  revision,
  minutosTranscurridos,
  timeoutMinutos,
  extensiones,
  detalleBase,
  salidaParcial = '',
  revisionAnterior = null,
  lecturaLlamadas,
  ajustesAgy = null,
}) {
  const fotoDir = path.join(bloqueDir, 'supervisor', `${evento}-${turno}-${revision}`);
  fs.rmSync(fotoDir, { recursive: true, force: true });
  fs.mkdirSync(fotoDir, { recursive: true });

  escribirDiffYLogCola({ fotoDir, repo, salidaParcial });
  for (const nombre of ['ciclo.json', 'instruccion.md', 'criterios.md']) {
    fs.copyFileSync(path.join(bloqueDir, nombre), path.join(fotoDir, nombre));
  }
  const opcionales = ['aclaraciones.md'];
  if (ronda > 0) opcionales.push(`hallazgos-r${ronda}.md`);
  for (const nombre of opcionales) {
    const origen = path.join(bloqueDir, nombre);
    if (fs.statSync(origen, { throwIfNoEntry: false })?.isFile()) fs.copyFileSync(origen, path.join(fotoDir, nombre));
  }
  if (ajustesAgy) {
    fs.writeFileSync(path.join(fotoDir, 'agy-settings.json'), `${JSON.stringify(ajustesAgy, null, 2)}\n`, 'utf8');
  }

  const { llamadas, detalleEvento } = construirLlamadasYDetalle(detalleBase, lecturaLlamadas);

  const foto = {
    version: 1,
    evento,
    bloque,
    turno: {
      rol,
      motor,
      modelo,
      ronda,
      minutosTranscurridos: Math.max(0, Math.floor(minutosTranscurridos)),
      timeoutMinutos,
      extensiones,
    },
    llamadas,
    revisionAnterior,
    detalleEvento,
  };
  fs.writeFileSync(path.join(fotoDir, 'foto.json'), `${JSON.stringify(foto, null, 2)}\n`, 'utf8');
  return { fotoDir, foto };
}

/**
 * Arma la foto del evento `pregunta` en `<bloqueDir>/supervisor/pregunta-<turno>-<revision>/`,
 * vaciandola antes si existia. `turno` es el nombre del turno logico
 * (`r<ronda>-<rol>` si no se indica).
 */
export function armarFotoPregunta({ pregunta, prompt, ...resto }) {
  const detalleBase = [
    'El implementador termino su turno con esta pregunta:',
    pregunta,
    '',
    `Prompt con que se lanzo el turno: ${prompt}`,
  ].join('\n');
  return armarFotoContextual({ evento: 'pregunta', detalleBase, revisionAnterior: null, ...resto });
}

/**
 * Arma la foto del evento `permiso` en `<bloqueDir>/supervisor/permiso-<turno>-<revision>/`,
 * vaciandola antes si existia. `turno` es el nombre del turno logico
 * (`r<ronda>-<rol>` si no se indica).
 */
export function armarFotoPermiso({ accion, detalle, prompt, ...resto }) {
  const detalleBase = [
    `El implementador pide permiso para esta accion (${accion}):`,
    detalle,
    '',
    `Prompt con que se lanzo el turno: ${prompt}`,
  ].join('\n');
  return armarFotoContextual({ evento: 'permiso', detalleBase, ...resto });
}

/**
 * Agrega una entrada al final de `<bloqueDir>/avisos.md`, creandolo si no existe.
 */
export function agregarAvisoMd({
  bloqueDir,
  hora,
  evento = 'tiempo',
  accionAplicada,
  ronda,
  rol,
  motor,
  modelo,
  minutosTranscurridos,
  extensiones,
  tipoCausa,
  causa,
  evidencia,
  nota = null,
}) {
  const ruta = path.join(bloqueDir, 'avisos.md');
  const lineas = [
    `## ${hora} · ${evento} · ${accionAplicada}`,
    '',
    `- Turno: r${ronda} ${rol} (${motor} ${modelo}), ${minutosTranscurridos} min, extensiones ${extensiones}`,
    `- Causa (${tipoCausa}): ${causa}`,
    `- Evidencia: ${evidencia.join(' | ')}`,
  ];
  if (nota) lineas.push(`- Nota: ${nota}`);
  const bloqueTexto = `${lineas.join('\n')}\n`;
  if (fs.existsSync(ruta)) {
    fs.appendFileSync(ruta, `\n${bloqueTexto}`, 'utf8');
  } else {
    fs.writeFileSync(ruta, bloqueTexto, 'utf8');
  }
  return ruta;
}

/**
 * Lanza al supervisor sobre una foto y devuelve su veredicto validado.
 * `rutaPlantilla` permite probar con otra plantilla. `material`, solo en
 * `revision-previa`, es lo que devuelve `armarMaterial`: con el, el resultado trae
 * ademas `decision`. No escribe ni borra nada y nunca lanza.
 */
export async function ejecutarSupervisor(opciones) {
  try {
    return await supervisarFoto(opciones);
  } catch (err) {
    return { ok: false, motivo: `error interno: ${err instanceof Error ? err.message : String(err)}` };
  }
}

function configuracionInvalida(requisito) {
  return { ok: false, motivo: `configuracion: ${requisito}` };
}

// Familias de Claude que nombra un texto, como palabra entera: `sonnet5` y
// `claude-sonnet-5-6` nombran sonnet; `sonnets` y `opusplan`, ninguna.
function familiasDeClaude(nombre) {
  const minusculas = nombre.toLowerCase();
  return FAMILIAS_CLAUDE.filter((familia) => new RegExp(`(?<!\\p{L})${familia}(?!\\p{L})`, 'u').test(minusculas));
}

// En revision-pr el supervisor no puede ser el autor del arreglo ni un revisor.
// El supervisor tiene que tener la forma de Claude. Un nombre de Claude que no
// dice de que familia es se rechaza, y tambien el que no tiene una de las formas
// aceptadas: no dice que modelo trabajo.
function validarModeloRevisionPr(modelo, { modeloPropuesta, revisores }) {
  const propias = familiasDeClaude(modelo);
  if (propias.length !== 1) {
    return configuracionInvalida('en revision-pr modelo debe nombrar opus, sonnet, haiku o fable');
  }
  if (!FORMA_CLAUDE.test(modelo.trim().toLowerCase())) {
    return configuracionInvalida('modelo no es un nombre de modelo reconocido');
  }
  const [familia] = propias;
  const otros = [
    { campo: 'revisionPr.modeloPropuesta', nombre: modeloPropuesta, hizo: 'propuso el arreglo' },
    ...revisores.map((nombre, i) => ({ campo: `revisionPr.revisores[${i}]`, nombre, hizo: 'reviso una de las rondas' })),
  ];
  for (const { campo, nombre, hizo } of otros) {
    const familias = familiasDeClaude(nombre);
    if (nombre.toLowerCase().includes('claude') && familias.length !== 1) {
      return configuracionInvalida(`${campo} no dice que modelo de Claude es`);
    }
    if (familias.includes(familia)) {
      return configuracionInvalida(`el supervisor (${familia}) es el mismo modelo que ${hizo}`);
    }
    const limpio = nombre.trim().toLowerCase();
    if (!FORMAS_DE_MODELO.some((forma) => forma.test(limpio))) {
      return configuracionInvalida(`${campo} no es un nombre de modelo reconocido`);
    }
  }
  return null;
}

// Los campos de cada lista del veredicto. Una cita corta o vacia no invalida:
// queda sin comprobar.
const LISTAS_VEREDICTO = {
  revisadas: { archivo: tieneTexto, cita: esTexto, exige: tieneTexto },
  choques: { archivo: tieneTexto, cita: esTexto, pide: esTexto, porque: tieneTexto },
  rutas: { ruta: tieneTexto, seCambia: (valor) => typeof valor === 'boolean', cita: (valor) => valor === undefined || esTexto(valor) },
};

/**
 * Separa las listas del veredicto de la revision previa. Una que falta cuenta
 * como vacia. Devuelve `{ ok: true, base, listas }`, con el resto del veredicto en
 * `base`, o `{ ok: false, motivo }` si una lista o una entrada esta mal formada.
 */
export function separarListas(veredicto) {
  if (!esObjetoPlano(veredicto)) return { ok: false, motivo: 'debe ser un objeto' };
  const base = { ...veredicto };
  const listas = {};
  for (const [nombre, campos] of Object.entries(LISTAS_VEREDICTO)) {
    const lista = veredicto[nombre] === undefined ? [] : veredicto[nombre];
    delete base[nombre];
    if (!Array.isArray(lista)) return { ok: false, motivo: `${nombre} debe ser un arreglo` };
    for (let i = 0; i < lista.length; i += 1) {
      const entrada = lista[i];
      if (!esObjetoPlano(entrada)) return { ok: false, motivo: `${nombre}[${i}] debe ser un objeto` };
      const extra = Object.keys(entrada).find((campo) => !Object.hasOwn(campos, campo));
      if (extra !== undefined) return { ok: false, motivo: `${nombre}[${i}]: campo no permitido: ${extra}` };
      const malo = Object.keys(campos).find((campo) => !campos[campo](entrada[campo]));
      if (malo !== undefined) return { ok: false, motivo: `${nombre}[${i}].${malo} falta o no vale` };
    }
    listas[nombre] = lista;
  }
  return { ok: true, base, listas };
}

// Valida el veredicto con sus listas y decide con ellas. Lo que no se pudo
// comprobar vuelve tambien cuando el veredicto no vale.
function juzgarConMaterial(crudo, { material, textosFoto, fotoDir }) {
  const separado = separarListas(crudo);
  if (!separado.ok) return veredictoInvalido(separado.motivo);
  const validacion = validarVeredictoSupervisor(separado.base, 'revision-previa');
  if (!validacion.valido) return validacion;
  const { veredicto } = validacion;
  const { valido, motivo, ...decision } = material.decidir({
    accion: veredicto.accion,
    listas: separado.listas,
    textosFoto,
    fotoDir,
  });
  if (!valido) return { ...veredictoInvalido(motivo), sinComprobar: decision.sinComprobar };
  return { valido: true, veredicto, decision };
}

function leerTextosFoto(fotoDir) {
  const textos = new Map();
  for (const nombre of ARCHIVOS_CITABLES) {
    const ruta = path.join(fotoDir, nombre);
    if (fs.existsSync(ruta)) textos.set(nombre, fs.readFileSync(ruta, 'utf8'));
  }
  return textos;
}

// La llamada es una sola y no se retoma: una cache de una hora, que cuesta mas
// escribir, no se aprovecha.
function entornoConMaterial(env = process.env) {
  return { ...env, CLAUDE_CODE_PROMPT_CACHE_TTL: env.CLAUDE_CODE_PROMPT_CACHE_TTL || '5m' };
}

async function supervisarFoto(opciones) {
  if (!esObjetoPlano(opciones)) return configuracionInvalida('las opciones deben ser un objeto');
  const { fotoDir, modelo, effort, timeoutMinutos = 10, env, material } = opciones;
  const { rutaPlantilla = material ? RUTA_PLANTILLA_REVISION_PREVIA : RUTA_PLANTILLA_SUPERVISOR } = opciones;
  const lectura = validarFoto(fotoDir);
  if (!lectura.ok) return { ok: false, motivo: lectura.motivo };
  if (!esTextoNoVacio(modelo) || modelo.trim().length === 0) {
    return configuracionInvalida('modelo debe ser texto no vacio');
  }
  if (effort !== undefined && (!esTextoNoVacio(effort) || effort.trim().length === 0)) {
    return configuracionInvalida('effort debe ser texto no vacio');
  }
  if (!Number.isInteger(timeoutMinutos) || timeoutMinutos <= 0) {
    return configuracionInvalida('timeoutMinutos debe ser un entero mayor que 0');
  }
  const { foto } = lectura;
  if (foto.evento === 'revision-pr') {
    const falla = validarModeloRevisionPr(modelo, foto.revisionPr);
    if (falla) return falla;
  }
  if (material && foto.evento !== 'revision-previa') {
    return configuracionInvalida('material solo vale en revision-previa');
  }
  const carpetaFoto = path.resolve(fotoDir);

  let plantilla;
  try {
    plantilla = fs.readFileSync(rutaPlantilla, 'utf8');
  } catch (err) {
    return { ok: false, motivo: `plantilla: no se pudo leer ${rutaPlantilla} (${err.code ?? err.message})` };
  }
  const armado = armarPrompt(plantilla, {
    evento: foto.evento,
    fotoDir: carpetaFoto,
    acciones: ACCIONES_POR_EVENTO[foto.evento],
  });
  if (!armado.ok) return { ok: false, motivo: armado.motivo };

  const inicioMs = Date.now();
  const rutaEsquema = material ? RUTA_ESQUEMA_REVISION_PREVIA : RUTA_ESQUEMA_SUPERVISOR;
  const esquemaLinea = JSON.stringify(JSON.parse(fs.readFileSync(rutaEsquema, 'utf8')));
  const textosFoto = material ? leerTextosFoto(carpetaFoto) : null;
  const args = ['-p', armado.prompt, '--model', modelo];
  if (effort) args.push('--effort', effort);
  args.push(
    '--strict-mcp-config',
    '--tools',
    HERRAMIENTAS_SUPERVISOR,
    '--permission-mode',
    'dontAsk',
    '--output-format',
    'json',
    '--json-schema',
    esquemaLinea,
    '--append-system-prompt',
    TEXTO_MODO_SUPERVISOR,
  );

  const proc = await ejecutarMotor({
    motor: 'claude',
    args,
    cwd: carpetaFoto,
    timeoutMinutos,
    env: material ? entornoConMaterial(env) : env,
  });
  const segundos = segundosDesde(inicioMs);
  if (proc.spawnError) {
    return { ok: false, motivo: `no se pudo ejecutar claude: ${proc.spawnError}`, consumo: null, segundos };
  }
  if (proc.timedOut) {
    return { ok: false, motivo: 'el supervisor se paso del tiempo', consumo: null, segundos };
  }

  const crudo = parsearSalidaAgy(proc.stdout);
  const normalizada = normalizarSalidaClaude(crudo);
  const sessionId = typeof crudo?.session_id === 'string' && crudo.session_id.length > 0 ? crudo.session_id : null;
  const consumo = crudo
    ? extraerConsumo({
        turno: 'supervisor',
        rol: { motor: 'claude', modelo, effort },
        proc,
        salidaCrudo: crudo,
        salidaNormalizada: normalizada,
        duracionMs: Date.now() - inicioMs,
        costosPorSesion: new Map(),
      })
    : null;
  const permissionDenials = Array.isArray(crudo?.permission_denials) ? crudo.permission_denials : [];
  const fallo = (motivo) => ({ ok: false, motivo, consumo, segundos, sessionId, permissionDenials });

  if (proc.exitCode !== 0) return fallo(`claude salio con codigo ${proc.exitCode}`);
  if (!crudo) return fallo('la salida del supervisor no es JSON');
  if (crudo.is_error === true) return fallo('la salida del supervisor trae is_error');
  if (!normalizada.structured_output) {
    return fallo('la salida del supervisor no trae el veredicto estructurado');
  }
  const validacion = material
    ? juzgarConMaterial(normalizada.structured_output, { material, textosFoto, fotoDir: carpetaFoto })
    : validarVeredictoSupervisor(normalizada.structured_output, foto.evento);
  const { valido, motivo, ...juicio } = validacion;
  if (!valido) return { ...fallo(motivo), ...juicio };
  return { ok: true, ...juicio, consumo, segundos, sessionId, permissionDenials };
}

// Lee `--modelo`, `--effort` y `--timeout` de `args`; devuelve null si falta
// algo, sobra algo, una opcion se repite, el valor de `--modelo` o `--effort`
// esta vacio (o solo tiene espacios) o empieza con `-`, o el timeout no es un
// entero > 0 que quepa en un numero.
export function leerArgumentosSupervisar(args) {
  const opciones = { fotoDir: null, modelo: null, effort: undefined, timeoutMinutos: undefined };
  const vistas = new Set();
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '--modelo' || arg === '--effort' || arg === '--timeout') {
      if (vistas.has(arg)) return null;
      vistas.add(arg);
      const valor = args[i + 1];
      if (arg === '--timeout') {
        if (!esTexto(valor) || !/^[1-9]\d*$/.test(valor)) return null;
        if (!Number.isInteger(Number(valor))) return null;
        opciones.timeoutMinutos = Number(valor);
      } else {
        if (!esTextoNoVacio(valor) || valor.trim().length === 0 || valor.startsWith('-')) return null;
        if (arg === '--modelo') opciones.modelo = valor;
        else opciones.effort = valor;
      }
      i += 1;
    } else if (!esTextoNoVacio(arg) || arg.startsWith('-') || opciones.fotoDir !== null) {
      return null;
    } else {
      opciones.fotoDir = arg;
    }
  }
  if (opciones.fotoDir === null || opciones.modelo === null) return null;
  return opciones;
}

/**
 * Modo `--supervisar <fotoDir> --modelo <modelo> [--effort <effort>]
 * [--timeout <minutos>]`: imprime el resultado de `ejecutarSupervisor` como JSON
 * y sale con 0 si `ok` es true, 1 si es false y 2 si los argumentos no sirven.
 */
export async function mostrarSupervisor(args) {
  const opciones = leerArgumentosSupervisar(args);
  if (opciones === null) {
    process.stderr.write(`${USO_SUPERVISAR}\n`);
    process.exitCode = 2;
    return;
  }
  const resultado = await ejecutarSupervisor(opciones);
  process.stdout.write(`${JSON.stringify(resultado, null, 2)}\n`);
  process.exitCode = resultado.ok ? 0 : 1;
}
