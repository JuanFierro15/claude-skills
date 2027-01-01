// Constantes, rutas de la skill y ayudas pequenas comunes.

import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MARCADOR_BORRADO = '<borrado>';

export const REGEX_CUOTA = /quota|cuota|RESOURCE_EXHAUSTED|rate.?limit/i;

export const REGEX_CUOTA_CLAUDE = /usage limit|hit your limit|limit reached|rate.?limit|quota/i;

export const REGEX_CUOTA_OPENCODE =
  /\b429\b|too many requests|rate.?limit|usage.?limit|quota|insufficient[_ -]?(balance|credits?|funds)/i;

export const REGEX_CRITERIO_ID = /^\s*-\s+(C\d+):/;

export const EFFORTS_CLAUDE = ['low', 'medium', 'high', 'xhigh', 'max'];

export const FAMILIAS_CLAUDE = ['opus', 'sonnet', 'haiku', 'fable'];

// Familias de Claude que nombra un texto, como palabra entera: `sonnet5` y
// `claude-sonnet-5-6` nombran sonnet; `sonnets` y `opusplan`, ninguna.
export function familiasDeClaude(nombre) {
  const minusculas = nombre.toLowerCase();
  return FAMILIAS_CLAUDE.filter((familia) => new RegExp(`(?<!\\p{L})${familia}(?!\\p{L})`, 'u').test(minusculas));
}

export const CUOTA_MINIMA_DEFECTO = 0.1;

export const ESPERA_CUOTA_MAX_MINUTOS_DEFECTO = 300;

export const RESERVA_REVISION_DEFECTO = 0.15;

export const COSTO_ESTIMADO_BLOQUE_DEFECTO = 0.02;

export const MOTIVO_RESERVA_INVALIDA = 'configuracion: reservaRevision debe ser un numero > 0 y < 1';

export const MOTIVO_COSTO_INVALIDO = 'configuracion: costoEstimadoBloque debe ser un numero > 0 y < 1';

export const TOOL_PERMISSION_AGY_DEFECTO = 'request-review';

export const TOOL_PERMISSIONS_AGY = [TOOL_PERMISSION_AGY_DEFECTO, 'strict'];

export const MS_POR_DIA = 86400000;

export const CANDADO_REINTENTO_MS = 50;

export const CANDADO_EXPIRA_MS = 10000;

export const CANDADO_ESPERA_MAX_MS = 30000;

export const TEXTO_MODO_EJECUTOR_CLAUDE =
  'Modo ejecutor: te lanzo el script del ciclo verificado. Haz solo la tarea del mensaje. No delegues: no lances agy, subagentes, workflows ni otras sesiones. Git solo para leer: nada de commit, push, merge, rebase, reset, checkout, switch, stash ni worktree. No preguntes ni esperes respuesta. Modifica solo los archivos que la tarea permite y cierra todo servidor que levantes. Las reglas de delegacion y orquestacion de tus instrucciones globales no aplican aqui.';

export const TEXTO_TERMINAL_OPENCODE =
  'En la terminal no uses cd ni pushd: para correr un comando en otra carpeta, pasa esa carpeta en el parametro workdir de la herramienta de terminal. Las rutas del comando se leen desde esa carpeta.';

const RUTA_SCRIPT = fileURLToPath(import.meta.url);

const RAIZ_SKILL = path.resolve(path.dirname(RUTA_SCRIPT), '..', '..');

export const RUTA_PLANTILLA_VERIFICADOR = path.join(RAIZ_SKILL, 'plantillas', 'verificador.md');

export const RUTA_ESQUEMA_VEREDICTO = path.join(RAIZ_SKILL, 'esquemas', 'veredicto.json');

export const RUTA_ESTADO_CUOTA_DEFECTO = path.join(RAIZ_SKILL, 'estado', 'cuota-gemini.json');

export const RUTA_CUPO_NAN_DEFECTO = path.join(RAIZ_SKILL, 'estado', 'cupo-nan.json');

export const MARGEN_NAN_DEFECTO = 0.05;

export const URL_NAN_DEFECTO = 'https://api.nan.builders';

export const LIMITE_CONSULTA_NAN_MS = 15000;

export const LIMITE_AUTH_NAN_MS = 60000;

export function esObjetoPlano(valor) {
  return typeof valor === 'object' && valor !== null && !Array.isArray(valor);
}

export function normalizarRuta(ruta) {
  return ruta.replace(/\\/g, '/').replace(/^\.\//, '');
}

export function quitarBom(texto) {
  return texto.charCodeAt(0) === 0xfeff ? texto.slice(1) : texto;
}

export function esFraccionValida(valor) {
  return typeof valor === 'number' && valor > 0 && valor < 1;
}

export function dormir(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function porcentaje(fraccion) {
  return `${Math.round(fraccion * 1000) / 10} %`;
}

export function numeroOnull(valor) {
  return typeof valor === 'number' && Number.isFinite(valor) ? valor : null;
}

export function resolverAhoraMs() {
  const ahoraCrudo = process.env.CICLO_AHORA_MS;
  return ahoraCrudo && Number.isFinite(Number(ahoraCrudo)) ? Number(ahoraCrudo) : Date.now();
}

export function resolverEnteroEnv(nombreEnv, defecto) {
  const crudo = process.env[nombreEnv];
  if (crudo !== undefined && crudo !== '') {
    const n = Number(crudo);
    if (Number.isFinite(n) && n > 0) return Math.floor(n);
  }
  return defecto;
}
