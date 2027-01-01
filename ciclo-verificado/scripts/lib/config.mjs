// Lectura y validacion de ciclo.json, roles, respaldo y permisos de agy.

import fs from 'node:fs';
import path from 'node:path';

import { COSTO_ESTIMADO_BLOQUE_DEFECTO, CUOTA_MINIMA_DEFECTO, EFFORTS_CLAUDE, ESPERA_CUOTA_MAX_MINUTOS_DEFECTO, MOTIVO_COSTO_INVALIDO, MOTIVO_RESERVA_INVALIDA, RESERVA_REVISION_DEFECTO, RUTA_PLANTILLA_VERIFICADOR, TOOL_PERMISSIONS_AGY, TOOL_PERMISSION_AGY_DEFECTO, esFraccionValida, esObjetoPlano, familiasDeClaude, normalizarRuta, quitarBom } from './comun.mjs';
import { ejecutarGit } from './archivos.mjs';
import { extraerIdsCriterios, extraerTextoCriterios, generarVerificacionMd } from './veredicto.mjs';

/**
 * Normaliza `implementador` / `verificador` de ciclo.json: un texto (modelo de agy)
 * o un objeto { motor, modelo, effort }.
 */
function parsearRol(valor, campo) {
  if (typeof valor === 'string') {
    if (valor.trim().length === 0) return { ok: false, motivo: `configuracion: falta el campo ${campo}` };
    return { ok: true, rol: { motor: 'agy', modelo: valor, effort: null } };
  }
  if (!esObjetoPlano(valor)) {
    return { ok: false, motivo: `configuracion: falta el campo ${campo}` };
  }
  const motor = valor.motor === undefined ? 'agy' : valor.motor;
  if (motor !== 'agy' && motor !== 'claude' && motor !== 'opencode') {
    return { ok: false, motivo: `configuracion: motor de ${campo} debe ser agy, claude u opencode` };
  }
  if (typeof valor.modelo !== 'string' || valor.modelo.trim().length === 0) {
    return { ok: false, motivo: `configuracion: modelo de ${campo} debe ser un texto no vacio` };
  }
  // Un alias como `opusplan` o `default` no dice que modelo corre.
  if (motor === 'claude' && familiasDeClaude(valor.modelo).length !== 1) {
    return { ok: false, motivo: `configuracion: modelo de ${campo} debe nombrar opus, sonnet, haiku o fable` };
  }
  let effort = null;
  if (valor.effort !== undefined && valor.effort !== null) {
    if (motor !== 'claude') {
      return { ok: false, motivo: `configuracion: effort de ${campo} solo vale con motor claude` };
    }
    if (!EFFORTS_CLAUDE.includes(valor.effort)) {
      return {
        ok: false,
        motivo: `configuracion: effort de ${campo} debe ser uno de ${EFFORTS_CLAUDE.join(', ')}`,
      };
    }
    effort = valor.effort;
  }
  // Opus y Sonnet implementan y verifican siempre en `medium` (decision de Juan).
  if (motor === 'claude' && ['opus', 'sonnet'].includes(familiasDeClaude(valor.modelo)[0])) {
    effort ??= 'medium';
    if (effort !== 'medium') {
      return { ok: false, motivo: `configuracion: effort de ${campo} debe ser medium: Opus y Sonnet no corren en otro` };
    }
  }
  return { ok: true, rol: { motor, modelo: valor.modelo, effort } };
}

function etiquetaRol(rol) {
  return rol.motor === 'claude'
    ? `claude:${rol.modelo}${rol.effort ? `@${rol.effort}` : ''}`
    : `${rol.motor}:${rol.modelo}`;
}

export function etiquetasPar(par) {
  return {
    implementador: etiquetaRol(par.implementador),
    verificador: etiquetaRol(par.verificador),
  };
}

// En opencode lo que va desde el `#` es la variante: el modelo es el mismo.
function modeloComparable({ motor, modelo }) {
  const enMinusculas = modelo.toLowerCase();
  return motor === 'opencode' ? enMinusculas.split('#')[0] : enMinusculas;
}

function mismoModelo({ implementador, verificador }) {
  return (
    implementador.motor === verificador.motor &&
    modeloComparable(implementador) === modeloComparable(verificador)
  );
}

// Entre Opus y Sonnet, Opus implementa y Sonnet verifica, con cualquier motor:
// el par al reves no corre nunca, ni como respaldo (decision de Juan).
function parAlReves({ implementador, verificador }) {
  return (
    familiasDeClaude(implementador.modelo).includes('sonnet') && familiasDeClaude(verificador.modelo).includes('opus')
  );
}

function motivoParAlReves(campos) {
  return `configuracion: ${campos}: Sonnet no implementa con Opus verificando; Opus implementa y Sonnet verifica`;
}

/**
 * Valida el par de respaldo de ciclo.json: dos roles con motor claude y distinto modelo.
 */
function parsearRespaldo(valor) {
  if (!esObjetoPlano(valor)) {
    return { ok: false, motivo: 'configuracion: respaldo debe ser un objeto con implementador y verificador' };
  }
  const par = {};
  for (const campo of ['implementador', 'verificador']) {
    const nombre = `respaldo.${campo}`;
    const rol = parsearRol(valor[campo], nombre);
    if (!rol.ok) return rol;
    if (rol.rol.motor !== 'claude') {
      return { ok: false, motivo: `configuracion: ${nombre} debe usar motor claude` };
    }
    par[campo] = rol.rol;
  }
  if (mismoModelo(par)) {
    return {
      ok: false,
      motivo: 'configuracion: el verificador de respaldo no puede ser el mismo modelo que el implementador de respaldo',
    };
  }
  if (parAlReves(par)) return { ok: false, motivo: motivoParAlReves('respaldo') };
  return { ok: true, par };
}

function parsearRespaldoVerificador(valor) {
  if (!esObjetoPlano(valor)) {
    return { ok: false, motivo: 'configuracion: respaldoVerificador debe ser un rol de Claude Code' };
  }
  const rol = parsearRol(valor, 'respaldoVerificador');
  if (!rol.ok) return rol;
  if (rol.rol.motor !== 'claude') {
    return { ok: false, motivo: 'configuracion: respaldoVerificador debe usar motor claude' };
  }
  return { ok: true, rol: rol.rol };
}

// Las rutas relativas de permisosAgy cuelgan de la carpeta del bloque.
function resolverRutaPermisosAgy(valor, bloqueDir) {
  return typeof valor === 'string' && valor.trim().length > 0 ? path.resolve(bloqueDir, valor) : null;
}

// Ruta declarada en ciclo.json, para que resultado.json la traiga aunque la configuracion falle.
export function leerRutaPermisosAgy(bloqueDir) {
  try {
    const cfg = JSON.parse(quitarBom(fs.readFileSync(path.join(bloqueDir, 'ciclo.json'), 'utf8')));
    return resolverRutaPermisosAgy(cfg?.permisosAgy, bloqueDir);
  } catch {
    return null;
  }
}

/**
 * Valida el archivo de `permisosAgy` y devuelve las claves de settings.json que recibe agy.
 * Solo se aceptan permissions.allow y toolPermission: cualquier otra clave (por ejemplo
 * permissions.deny) reemplazaria ajustes globales del usuario.
 */
function parsearPermisosAgy(valor, bloqueDir) {
  const fallo = (motivo) => ({ ok: false, motivo: `configuracion: ${motivo}` });
  const ruta = resolverRutaPermisosAgy(valor, bloqueDir);
  if (ruta === null) return fallo('permisosAgy debe ser la ruta de un archivo JSON');
  if (!fs.existsSync(ruta) || !fs.statSync(ruta).isFile()) {
    return fallo(`permisosAgy no es un archivo: ${ruta}`);
  }

  let datos;
  try {
    datos = JSON.parse(quitarBom(fs.readFileSync(ruta, 'utf8')));
  } catch (err) {
    return fallo(`permisosAgy no es JSON valido: ${err.message}`);
  }

  const allow = datos?.permissions?.allow;
  if (
    !esObjetoPlano(datos) ||
    !esObjetoPlano(datos.permissions) ||
    !Array.isArray(allow) ||
    allow.length === 0 ||
    allow.some((p) => typeof p !== 'string' || p.trim().length === 0)
  ) {
    return fallo('permisosAgy debe tener permissions.allow con al menos un texto');
  }
  if (Object.hasOwn(datos, 'toolPermission') && !TOOL_PERMISSIONS_AGY.includes(datos.toolPermission)) {
    return fallo('permisosAgy.toolPermission debe ser request-review o strict');
  }
  const sobrantes = [
    ...Object.keys(datos).filter((clave) => clave !== 'permissions' && clave !== 'toolPermission'),
    ...Object.keys(datos.permissions)
      .filter((clave) => clave !== 'allow')
      .map((clave) => `permissions.${clave}`),
  ];
  if (sobrantes.length > 0) return fallo(`permisosAgy no acepta la clave ${sobrantes[0]}`);

  // toolPermission va siempre: con always-proceed global la lista no restringiria nada.
  const tuvoToolPermission = Object.hasOwn(datos, 'toolPermission');
  const toolPermission = datos.toolPermission ?? TOOL_PERMISSION_AGY_DEFECTO;
  // Sin esta regla agy en -p no puede leer la carpeta del bloque cuando esta fuera del repo.
  // Es de solo lectura, va al final y sin /** al final (con /** no funciona).
  const carpetaBloque = normalizarRuta(path.resolve(bloqueDir)).replace(/\/+$/, '');
  const lecturaBloque = `read_file(${carpetaBloque})`;
  return {
    ok: true,
    ruta,
    tuvoToolPermission,
    ajustes: { toolPermission, permissions: { allow: [...allow, lecturaBloque] } },
  };
}

/**
 * Valida el campo opcional `supervisor` de ciclo.json: null/ausente o un objeto
 * con `modelo`, `effort`, `permisosEnVivo` y `revisionPrevia` opcionales (por
 * defecto sonnet y medium). `revisionPrevia` solo sale cuando es false.
 */
function parsearSupervisor(valor) {
  if (valor === undefined || valor === null) return { ok: true, supervisor: null };
  if (!esObjetoPlano(valor)) {
    return { ok: false, motivo: 'configuracion: supervisor debe ser un objeto o null' };
  }
  const claves = ['modelo', 'effort', 'permisosEnVivo', 'revisionPrevia'];
  const clavesExtra = Object.keys(valor).filter((clave) => !claves.includes(clave));
  if (clavesExtra.length > 0) {
    return { ok: false, motivo: `configuracion: supervisor no acepta la clave ${clavesExtra[0]}` };
  }
  let modelo = 'sonnet';
  if (valor.modelo !== undefined) {
    if (typeof valor.modelo !== 'string' || valor.modelo.trim().length === 0) {
      return { ok: false, motivo: 'configuracion: supervisor.modelo debe ser texto no vacio' };
    }
    if (valor.modelo.startsWith('-')) {
      return { ok: false, motivo: 'configuracion: supervisor.modelo no puede empezar con -' };
    }
    modelo = valor.modelo;
  }
  let effort = 'medium';
  if (valor.effort !== undefined) {
    if (typeof valor.effort !== 'string' || valor.effort.trim().length === 0) {
      return { ok: false, motivo: 'configuracion: supervisor.effort debe ser texto no vacio' };
    }
    if (!EFFORTS_CLAUDE.includes(valor.effort)) {
      return { ok: false, motivo: `configuracion: supervisor.effort debe ser uno de ${EFFORTS_CLAUDE.join(', ')}` };
    }
    effort = valor.effort;
  }
  let permisosEnVivo = false;
  if (valor.permisosEnVivo !== undefined) {
    if (typeof valor.permisosEnVivo !== 'boolean') {
      return { ok: false, motivo: 'configuracion: supervisor.permisosEnVivo debe ser booleano' };
    }
    permisosEnVivo = valor.permisosEnVivo;
  }
  if (valor.revisionPrevia !== undefined && typeof valor.revisionPrevia !== 'boolean') {
    return { ok: false, motivo: 'configuracion: supervisor.revisionPrevia debe ser booleano' };
  }
  return {
    ok: true,
    supervisor: {
      modelo,
      effort,
      ...(permisosEnVivo ? { permisosEnVivo: true } : {}),
      ...(valor.revisionPrevia === false ? { revisionPrevia: false } : {}),
    },
  };
}

/**
 * Lee y valida el bloque. Con `vigente` (la configuracion en uso, en una
 * recarga), `verificacion.md` conserva su `comandoPrueba` y sus
 * `pruebasVerificador`.
 */
export function validarYLeerConfiguracion(bloqueDir, bloqueNombre, vigente = null) {
  const archivos = ['ciclo.json', 'instruccion.md', 'criterios.md'];
  for (const nombre of archivos) {
    const ruta = path.join(bloqueDir, nombre);
    if (!fs.existsSync(ruta) || !fs.statSync(ruta).isFile()) {
      return { ok: false, motivo: `configuracion: falta ${nombre} en ${bloqueDir}` };
    }
  }

  let cfg;
  try {
    const crudo = quitarBom(fs.readFileSync(path.join(bloqueDir, 'ciclo.json'), 'utf8'));
    cfg = JSON.parse(crudo);
    if (!esObjetoPlano(cfg)) {
      return { ok: false, motivo: 'configuracion: ciclo.json no es JSON valido: debe ser un objeto' };
    }
  } catch (err) {
    return { ok: false, motivo: `configuracion: ciclo.json no es JSON valido: ${err.message}` };
  }

  for (const campo of ['repo', 'comandoPrueba']) {
    if (typeof cfg[campo] !== 'string' || cfg[campo].trim().length === 0) {
      return { ok: false, motivo: `configuracion: falta el campo ${campo}` };
    }
  }

  const roles = {};
  for (const campo of ['implementador', 'verificador']) {
    const rol = parsearRol(cfg[campo], campo);
    if (!rol.ok) return { ok: false, motivo: rol.motivo };
    roles[campo] = rol.rol;
  }
  if (mismoModelo(roles)) {
    return {
      ok: false,
      motivo: 'configuracion: el verificador no puede ser el mismo modelo que el implementador',
    };
  }
  if (parAlReves(roles)) return { ok: false, motivo: motivoParAlReves('implementador y verificador') };

  if (
    !Array.isArray(cfg.permitidos) ||
    cfg.permitidos.length === 0 ||
    cfg.permitidos.some((p) => typeof p !== 'string' || p.trim().length === 0)
  ) {
    return { ok: false, motivo: 'configuracion: falta el campo permitidos' };
  }

  let maxCorrecciones = 2;
  if (cfg.maxCorrecciones !== undefined) {
    if (!Number.isInteger(cfg.maxCorrecciones) || cfg.maxCorrecciones < 0) {
      return { ok: false, motivo: 'configuracion: maxCorrecciones debe ser un entero >= 0' };
    }
    maxCorrecciones = cfg.maxCorrecciones;
  }

  let timeoutMinutos = 90;
  if (cfg.timeoutMinutos !== undefined) {
    if (!Number.isInteger(cfg.timeoutMinutos) || cfg.timeoutMinutos <= 0) {
      return { ok: false, motivo: 'configuracion: timeoutMinutos debe ser un entero > 0' };
    }
    timeoutMinutos = cfg.timeoutMinutos;
  }

  let respaldo = null;
  if (cfg.respaldo !== undefined) {
    const parseado = parsearRespaldo(cfg.respaldo);
    if (!parseado.ok) return { ok: false, motivo: parseado.motivo };
    respaldo = parseado.par;
  }

  let respaldoVerificador = null;
  if (cfg.respaldoVerificador !== undefined) {
    const parseado = parsearRespaldoVerificador(cfg.respaldoVerificador);
    if (!parseado.ok) return { ok: false, motivo: parseado.motivo };
    if (mismoModelo({ implementador: roles.implementador, verificador: parseado.rol })) {
      return {
        ok: false,
        motivo: 'configuracion: respaldoVerificador no puede ser el mismo modelo que el implementador',
      };
    }
    if (parAlReves({ implementador: roles.implementador, verificador: parseado.rol })) {
      return { ok: false, motivo: motivoParAlReves('implementador y respaldoVerificador') };
    }
    respaldoVerificador = parseado.rol;
  }

  let reservaRevision = RESERVA_REVISION_DEFECTO;
  if (cfg.reservaRevision !== undefined) {
    if (!esFraccionValida(cfg.reservaRevision)) {
      return { ok: false, motivo: MOTIVO_RESERVA_INVALIDA };
    }
    reservaRevision = cfg.reservaRevision;
  }

  let costoEstimadoBloque = COSTO_ESTIMADO_BLOQUE_DEFECTO;
  if (cfg.costoEstimadoBloque !== undefined) {
    if (!esFraccionValida(cfg.costoEstimadoBloque)) {
      return { ok: false, motivo: MOTIVO_COSTO_INVALIDO };
    }
    costoEstimadoBloque = cfg.costoEstimadoBloque;
  }

  let cuotaMinima = CUOTA_MINIMA_DEFECTO;
  if (cfg.cuotaMinima !== undefined) {
    if (!esFraccionValida(cfg.cuotaMinima)) {
      return { ok: false, motivo: 'configuracion: cuotaMinima debe ser un numero > 0 y < 1' };
    }
    cuotaMinima = cfg.cuotaMinima;
  }

  let esperaCuotaMaxMinutos = ESPERA_CUOTA_MAX_MINUTOS_DEFECTO;
  if (cfg.esperaCuotaMaxMinutos !== undefined) {
    if (!Number.isInteger(cfg.esperaCuotaMaxMinutos) || cfg.esperaCuotaMaxMinutos < 0) {
      return { ok: false, motivo: 'configuracion: esperaCuotaMaxMinutos debe ser un entero >= 0' };
    }
    esperaCuotaMaxMinutos = cfg.esperaCuotaMaxMinutos;
  }

  let pruebasVerificador = null;
  if (cfg.pruebasVerificador !== undefined && cfg.pruebasVerificador !== null) {
    if (typeof cfg.pruebasVerificador !== 'string') {
      return { ok: false, motivo: 'configuracion: pruebasVerificador debe ser texto o null' };
    }
    const norm = normalizarRuta(cfg.pruebasVerificador.trim()).replace(/\/+$/, '');
    pruebasVerificador = norm || null;
  }

  let ignorar = [];
  if (cfg.ignorar !== undefined) {
    if (
      !Array.isArray(cfg.ignorar) ||
      cfg.ignorar.some((p) => typeof p !== 'string' || p.trim().length === 0)
    ) {
      return { ok: false, motivo: 'configuracion: ignorar debe ser un arreglo de globs' };
    }
    ignorar = cfg.ignorar;
  }

  let permisosAgy = null;
  let ajustesAgy = null;
  let tuvoToolPermission = false;
  if (cfg.permisosAgy !== undefined) {
    const parseado = parsearPermisosAgy(cfg.permisosAgy, bloqueDir);
    if (!parseado.ok) return { ok: false, motivo: parseado.motivo };
    permisosAgy = parseado.ruta;
    ajustesAgy = parseado.ajustes;
    tuvoToolPermission = parseado.tuvoToolPermission;
  }

  const sup = parsearSupervisor(cfg.supervisor);
  if (!sup.ok) return { ok: false, motivo: sup.motivo };
  const supervisor = sup.supervisor;
  // En una recarga manda el `supervisor` que ya corre: ese no se recarga.
  const supervisorEnUso = vigente ? vigente.supervisor : supervisor;
  if (supervisorEnUso?.permisosEnVivo && tuvoToolPermission) {
    return {
      ok: false,
      motivo: 'configuracion: permisosAgy.toolPermission no se puede usar con supervisor.permisosEnVivo (agy acp no lo aplica)',
    };
  }

  const instruccionCruda = fs.readFileSync(path.join(bloqueDir, 'instruccion.md'), 'utf8');
  if (!quitarBom(instruccionCruda).trimStart().startsWith('[MODO EJECUTOR]')) {
    return { ok: false, motivo: 'configuracion: instruccion.md no empieza con [MODO EJECUTOR]' };
  }

  const criteriosContenido = fs.readFileSync(path.join(bloqueDir, 'criterios.md'), 'utf8');
  const { ids, repetidos } = extraerIdsCriterios(criteriosContenido);
  if (ids.length === 0) {
    return { ok: false, motivo: 'configuracion: criterios.md no tiene criterios con id (- C1: ...)' };
  }
  if (repetidos.length > 0) {
    return { ok: false, motivo: `configuracion: ids de criterios repetidos: ${repetidos.join(', ')}` };
  }

  const repoAbs = path.resolve(cfg.repo);
  if (!fs.existsSync(repoAbs) || !fs.statSync(repoAbs).isDirectory()) {
    return { ok: false, motivo: `configuracion: repo no es un repositorio git: ${cfg.repo}` };
  }
  const topRes = ejecutarGit(repoAbs, ['rev-parse', '--show-toplevel']);
  if (topRes.error || topRes.status !== 0) {
    return { ok: false, motivo: `configuracion: repo no es un repositorio git: ${cfg.repo}` };
  }
  const headRes = ejecutarGit(repoAbs, ['rev-parse', 'HEAD']);
  if (headRes.error || headRes.status !== 0) {
    return { ok: false, motivo: `configuracion: repo sin commits (no hay HEAD): ${cfg.repo}` };
  }

  const rutaInstruccion = path.join(bloqueDir, 'instruccion.md');
  const plantilla = fs.readFileSync(RUTA_PLANTILLA_VERIFICADOR, 'utf8');
  let verificacionMd;
  const fijos = vigente ?? { pruebasVerificador, comandoPrueba: cfg.comandoPrueba };
  try {
    verificacionMd = generarVerificacionMd({
      plantilla,
      bloque: bloqueNombre,
      rutaInstruccion,
      pruebasVerificador: fijos.pruebasVerificador,
      permitidos: cfg.permitidos,
      comandoPrueba: fijos.comandoPrueba,
      criteriosContenido,
      salidas: path.join(bloqueDir, 'salidas').replace(/\\/g, '/'),
    });
  } catch (err) {
    return { ok: false, motivo: err.message };
  }

  return {
    ok: true,
    config: {
      repo: repoAbs,
      implementador: roles.implementador,
      verificador: roles.verificador,
      respaldo,
      respaldoVerificador,
      reservaRevision,
      costoEstimadoBloque,
      cuotaMinima,
      esperaCuotaMaxMinutos,
      permitidos: cfg.permitidos,
      ignorar,
      permisosAgy,
      ajustesAgy,
      pruebasVerificador,
      comandoPrueba: cfg.comandoPrueba,
      maxCorrecciones,
      timeoutMinutos,
      supervisor,
      criteriosIds: ids,
      criteriosTextos: extraerTextoCriterios(criteriosContenido),
      verificacionMd,
      instruccionTexto: instruccionCruda,
      criteriosContenido,
    },
  };
}

// Lo unico que una recarga cambia en la configuracion en uso.
const CAMPOS_RECARGABLES = [
  'permitidos',
  'criteriosIds',
  'criteriosTextos',
  'verificacionMd',
  'ajustesAgy',
  'instruccionTexto',
  'criteriosContenido',
];

/**
 * Vuelve a leer el encargo del bloque y lo aplica a `cfg`. Devuelve
 * `{ ok: true, cambios, criteriosCambiados }` o, sin tocar `cfg`,
 * `{ ok: false, motivo }`. El par, `repo`, `comandoPrueba`,
 * `pruebasVerificador` y los limites no se recargan.
 */
export function recargarEncargo(cfg, bloqueDir, bloqueNombre) {
  let leida;
  try {
    leida = validarYLeerConfiguracion(bloqueDir, bloqueNombre, cfg);
  } catch (err) {
    // Un archivo del bloque que existe pero no se puede leer (abierto en exclusiva por otro programa).
    return { ok: false, motivo: `configuracion: no se pudo leer el encargo: ${err.message}` };
  }
  if (!leida.ok) return { ok: false, motivo: leida.motivo };
  const nueva = leida.config;
  const distinto = (campo) => JSON.stringify(cfg[campo]) !== JSON.stringify(nueva[campo]);
  const cambios = [
    ['instruccion.md', 'instruccionTexto'],
    ['criterios.md', 'criteriosContenido'],
    ['permitidos', 'permitidos'],
    ['permisos de agy', 'ajustesAgy'],
  ]
    .filter(([, campo]) => distinto(campo))
    .map(([nombre]) => nombre);
  const criteriosCambiados = nueva.criteriosIds.filter(
    (id) => cfg.criteriosTextos.get(id) !== nueva.criteriosTextos.get(id),
  );
  for (const campo of CAMPOS_RECARGABLES) cfg[campo] = nueva[campo];
  return { ok: true, cambios, criteriosCambiados };
}
