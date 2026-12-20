// JSON del veredicto, verificacion.md, hallazgos y criterios.

import { REGEX_CRITERIO_ID, esObjetoPlano, quitarBom } from './comun.mjs';

function encontrarFinObjetoJson(texto, inicio) {
  let profundidad = 0;
  let enCadena = false;
  let escapado = false;

  for (let i = inicio; i < texto.length; i += 1) {
    const ch = texto[i];
    if (enCadena) {
      if (escapado) {
        escapado = false;
      } else if (ch === '\\') {
        escapado = true;
      } else if (ch === '"') {
        enCadena = false;
      }
      continue;
    }
    if (ch === '"') {
      enCadena = true;
    } else if (ch === '{') {
      profundidad += 1;
    } else if (ch === '}') {
      profundidad -= 1;
      if (profundidad === 0) return i;
    }
  }
  return -1;
}

/**
 * Busca en `texto` el ultimo objeto JSON valido y devuelve tambien donde empieza
 * y termina, para poder separar lo que queda fuera de el.
 */
export function ultimoObjetoJsonConSpan(texto) {
  if (typeof texto !== 'string') return null;
  const limpio = texto.trim();
  if (!limpio) return null;

  try {
    const directo = JSON.parse(limpio);
    if (esObjetoPlano(directo)) {
      const inicio = texto.indexOf(limpio);
      return { objeto: directo, inicio, fin: inicio + limpio.length - 1 };
    }
  } catch {
    // Seguir buscando el ultimo bloque JSON
  }

  let ultimo = null;
  let i = 0;
  while (i < texto.length) {
    if (texto[i] !== '{') {
      i += 1;
      continue;
    }
    const fin = encontrarFinObjetoJson(texto, i);
    if (fin !== -1) {
      const candidato = texto.slice(i, fin + 1);
      try {
        const parsed = JSON.parse(candidato);
        if (esObjetoPlano(parsed)) {
          ultimo = { objeto: parsed, inicio: i, fin };
          i = fin + 1;
          continue;
        }
      } catch {
        // Ignorar bloque no valido
      }
    }
    i += 1;
  }
  return ultimo;
}

/**
 * Parsea la salida de stdout de agy intentando primero todo el texto y luego
 * el ultimo bloque que empiece con `{` y parsee como objeto JSON.
 */
export function parsearSalidaAgy(stdout) {
  return ultimoObjetoJsonConSpan(stdout)?.objeto ?? null;
}

const ESCAPES_JSON_VALIDOS = '"\\/bfnrt';
const CUATRO_HEXADECIMALES = /^[0-9a-fA-F]{4}$/;

/**
 * Duplica las barras invertidas que no inician un escape JSON valido dentro de
 * las cadenas de un texto JSON; fuera de las cadenas no cambia nada.
 */
export function repararBarrasJson(texto) {
  let salida = '';
  let enCadena = false;
  let i = 0;
  while (i < texto.length) {
    const ch = texto[i];
    if (!enCadena) {
      if (ch === '"') enCadena = true;
      salida += ch;
      i += 1;
      continue;
    }
    if (ch === '"') {
      enCadena = false;
      salida += ch;
      i += 1;
      continue;
    }
    if (ch === '\\') {
      const siguiente = texto[i + 1];
      if (siguiente !== undefined && ESCAPES_JSON_VALIDOS.includes(siguiente)) {
        salida += ch + siguiente;
        i += 2;
        continue;
      }
      if (siguiente === 'u' && CUATRO_HEXADECIMALES.test(texto.slice(i + 2, i + 6))) {
        salida += texto.slice(i, i + 6);
        i += 6;
        continue;
      }
      salida += '\\\\';
      i += 1;
      continue;
    }
    salida += ch;
    i += 1;
  }
  return salida;
}

function ultimoObjetoJsonReparado(texto) {
  if (typeof texto !== 'string') return null;
  const limpio = texto.trim();
  if (!limpio) return null;

  let directo = null;
  try {
    directo = JSON.parse(limpio);
  } catch {
    try {
      directo = JSON.parse(repararBarrasJson(limpio));
    } catch {
      // Seguir buscando el ultimo bloque JSON
    }
  }
  if (esObjetoPlano(directo)) return directo;

  let ultimo = null;
  let i = 0;
  while (i < texto.length) {
    if (texto[i] !== '{') {
      i += 1;
      continue;
    }
    const fin = encontrarFinObjetoJson(texto, i);
    if (fin !== -1) {
      const candidato = texto.slice(i, fin + 1);
      let parsed = null;
      try {
        parsed = JSON.parse(candidato);
      } catch {
        try {
          parsed = JSON.parse(repararBarrasJson(candidato));
        } catch {
          // Ignorar bloque no valido
        }
      }
      if (esObjetoPlano(parsed)) {
        ultimo = parsed;
        i = fin + 1;
        continue;
      }
    }
    i += 1;
  }
  return ultimo;
}

function extraerObjetoVeredicto(salidaAgy) {
  if (!esObjetoPlano(salidaAgy)) return null;
  if (salidaAgy.structured_output !== undefined && salidaAgy.structured_output !== null) {
    if (esObjetoPlano(salidaAgy.structured_output)) return salidaAgy.structured_output;
    if (typeof salidaAgy.structured_output === 'string') {
      return parsearSalidaAgy(salidaAgy.structured_output);
    }
    return null;
  }
  if (esObjetoPlano(salidaAgy.response)) return salidaAgy.response;
  if (typeof salidaAgy.response === 'string') return parsearSalidaAgy(salidaAgy.response);
  return null;
}

function textoDeVeredicto(salidaAgy) {
  if (!esObjetoPlano(salidaAgy)) return null;
  if (salidaAgy.structured_output !== undefined && salidaAgy.structured_output !== null) {
    return typeof salidaAgy.structured_output === 'string' ? salidaAgy.structured_output : null;
  }
  return typeof salidaAgy.response === 'string' ? salidaAgy.response : null;
}

function validarVeredictoCore(salidaAgy, requeridos, conocidos) {
  const texto = textoDeVeredicto(salidaAgy);
  const obj = texto !== null ? ultimoObjetoJsonReparado(texto) : extraerObjetoVeredicto(salidaAgy);
  if (!obj) {
    return { valido: false, motivo: 'sin JSON' };
  }
  if (
    (obj.veredicto !== 'APROBADO' && obj.veredicto !== 'CAMBIOS') ||
    !Array.isArray(obj.criterios) ||
    !Array.isArray(obj.hallazgos)
  ) {
    return { valido: false, motivo: 'veredicto ausente o invalido' };
  }

  const porId = new Map();
  for (const item of obj.criterios) {
    if (esObjetoPlano(item) && typeof item.id === 'string' && typeof item.cumple === 'boolean') {
      porId.set(item.id, {
        id: item.id,
        cumple: item.cumple,
        evidencia: typeof item.evidencia === 'string' ? item.evidencia : '',
      });
    }
  }

  const faltantes = requeridos.filter((id) => !porId.has(id));
  if (faltantes.length > 0) {
    return { valido: false, motivo: `faltan criterios: ${faltantes.join(', ')}` };
  }

  const criterios = conocidos.filter((id) => porId.has(id)).map((id) => porId.get(id));
  const hallazgos = obj.hallazgos.map((h) => {
    const item = {
      archivo: typeof h?.archivo === 'string' ? h.archivo : '',
      criterio: typeof h?.criterio === 'string' ? h.criterio : '',
      bloqueante: Boolean(h?.bloqueante),
      descripcion: typeof h?.descripcion === 'string' ? h.descripcion : '',
    };
    if (Number.isInteger(h?.linea) && h.linea > 0) {
      item.linea = h.linea;
    }
    return item;
  });

  return {
    valido: true,
    veredicto: {
      veredicto: obj.veredicto,
      criterios,
      hallazgos,
      resumen: typeof obj.resumen === 'string' ? obj.resumen : '',
    },
  };
}

/**
 * Valida que la salida de agy contenga un veredicto valido cubriendo todos los ids esperados.
 */
export function validarVeredicto(salidaAgy, criteriosEsperados) {
  return validarVeredictoCore(salidaAgy, criteriosEsperados, criteriosEsperados);
}

/**
 * Valida el veredicto de una re-verificacion acotada: exige solo los ids a revisar
 * y conserva, de los criterios reportados, los que estan en `criteriosConocidos`
 * (los ids desconocidos se ignoran).
 */
export function validarVeredictoParcial(salidaAgy, idsARevisar, criteriosConocidos) {
  return validarVeredictoCore(salidaAgy, idsARevisar, criteriosConocidos);
}

/**
 * Calcula la decision efectiva del ciclo a partir de un veredicto valido.
 */
export function decidirVeredicto(veredicto) {
  if (veredicto.veredicto === 'CAMBIOS') return 'CAMBIOS';
  if (veredicto.criterios.some((c) => c.cumple === false)) return 'CAMBIOS';
  if (veredicto.hallazgos.some((h) => h.bloqueante === true)) return 'CAMBIOS';
  return 'APROBADO';
}

function formatearHallazgo(h) {
  const partes = [];
  if (h.archivo) {
    const ubicacion = Number.isInteger(h.linea) && h.linea > 0 ? `${h.archivo}:${h.linea}` : h.archivo;
    partes.push(`\`${ubicacion}\``);
  }
  if (h.criterio) {
    partes.push(`(${h.criterio})`);
  }
  const prefijo = partes.join(' ');
  return prefijo ? `- ${prefijo}: ${h.descripcion}` : `- ${h.descripcion}`;
}

/**
 * Construye el contenido de `hallazgos-r<n>.md` omitiendo secciones vacias.
 */
export function generarHallazgosMd({ ronda, permitidos, pruebasVerificador, criterios, hallazgos }) {
  const globsTexto = permitidos.map((g) => `\`${g}\``).join(', ');
  const reglaPruebas = pruebasVerificador ? ` No modifiques \`${pruebasVerificador}\`.` : '';
  const bloques = [
    `[MODO EJECUTOR]\n\n# Hallazgos de la verificación (ronda ${ronda})\n\nCorrige solo esto. Archivos permitidos: ${globsTexto}.${reglaPruebas}`,
  ];

  const criteriosFallidos = (criterios ?? []).filter((c) => c.cumple === false);
  if (criteriosFallidos.length > 0) {
    const lineas = criteriosFallidos.map((c) => `- ${c.id}: ${c.evidencia}`);
    bloques.push(`## Criterios que no se cumplen\n${lineas.join('\n')}`);
  }

  const bloqueantes = (hallazgos ?? []).filter((h) => h.bloqueante === true);
  if (bloqueantes.length > 0) {
    bloques.push(`## Hallazgos bloqueantes\n${bloqueantes.map(formatearHallazgo).join('\n')}`);
  }

  const detalles = (hallazgos ?? []).filter((h) => !h.bloqueante);
  if (detalles.length > 0) {
    bloques.push(`## Detalles (corrige solo si es barato)\n${detalles.map(formatearHallazgo).join('\n')}`);
  }

  return `${bloques.join('\n\n')}\n`;
}

/**
 * Genera el contenido de `verificacion.md` a partir de la plantilla del verificador.
 */
export function generarVerificacionMd({
  plantilla,
  bloque,
  rutaInstruccion,
  pruebasVerificador,
  permitidos,
  comandoPrueba,
  criteriosContenido,
}) {
  const reglaArchivos = pruebasVerificador
    ? `No modificas ningún archivo fuera de \`${pruebasVerificador}\`. Ahí puedes crear tus propias pruebas para comprobar los criterios y los casos que pueden fallar.`
    : 'No modificas ningún archivo del repositorio: solo lees y ejecutas.';

  const mapa = {
    BLOQUE: bloque,
    INSTRUCCION: rutaInstruccion,
    REGLA_ARCHIVOS: reglaArchivos,
    PERMITIDOS: permitidos.map((g) => `\`${g}\``).join(', '),
    COMANDO_PRUEBA: comandoPrueba,
    CRITERIOS: quitarBom(criteriosContenido).trimEnd(),
  };

  const resultado = plantilla.replace(
    /\{\{(BLOQUE|INSTRUCCION|REGLA_ARCHIVOS|PERMITIDOS|COMANDO_PRUEBA|CRITERIOS)\}\}/g,
    (_, clave) => mapa[clave],
  );

  if (resultado.includes('{{')) {
    throw new Error('configuracion: la plantilla del verificador tiene marcadores sin reemplazar');
  }
  return resultado;
}

/**
 * Extrae los ids de criterios (- C1: ...) y detecta repetidos.
 */
export function extraerIdsCriterios(criteriosContenido) {
  const lineas = quitarBom(criteriosContenido).split(/\r?\n/);
  const ids = [];
  const vistos = new Set();
  const repetidos = [];
  const repetidosSet = new Set();

  for (const linea of lineas) {
    const m = linea.match(REGEX_CRITERIO_ID);
    if (!m) continue;
    const id = m[1];
    if (vistos.has(id)) {
      if (!repetidosSet.has(id)) {
        repetidosSet.add(id);
        repetidos.push(id);
      }
    } else {
      vistos.add(id);
      ids.push(id);
    }
  }
  return { ids, repetidos };
}

/**
 * Devuelve, por id, el texto completo del criterio: la linea `- Cn:` y las lineas
 * con sangria que la siguen.
 */
export function extraerTextoCriterios(criteriosContenido) {
  const lineas = quitarBom(criteriosContenido).split(/\r?\n/);
  const textos = new Map();
  let actual = null;
  for (const linea of lineas) {
    const m = linea.match(REGEX_CRITERIO_ID);
    if (m) {
      actual = m[1];
      if (!textos.has(actual)) textos.set(actual, [linea.trimEnd()]);
      else actual = null;
    } else if (actual && /^\s+\S/.test(linea)) {
      textos.get(actual).push(linea.trimEnd());
    } else {
      actual = null;
    }
  }
  return new Map([...textos].map(([id, partes]) => [id, partes.join('\n')]));
}

/**
 * Genera `reverificacion-r<n>.md`: la re-verificacion acotada de una ronda de correccion.
 */
export function generarReverificacionMd({
  ronda,
  rutaVerificacion,
  rutaHallazgos,
  criteriosARevisar,
  archivosCambiados,
  comandoPrueba,
}) {
  const listaCriterios =
    criteriosARevisar.length > 0 ? criteriosARevisar.map((c) => c.texto).join('\n') : 'ninguno';
  const listaArchivos =
    archivosCambiados.length > 0 ? archivosCambiados.map((a) => `- \`${a}\``).join('\n') : 'ninguno';
  return `[MODO EJECUTOR]

# Re-verificacion acotada (ronda ${ronda})

Las reglas de \`${rutaVerificacion}\` siguen vigentes. El implementador corrigio los hallazgos de \`${rutaHallazgos}\`.

## Criterios a comprobar de nuevo

${listaCriterios}

## Archivos que el implementador cambio en esta ronda

${listaArchivos}

## Tareas

1. Comprueba de nuevo, con pruebas reales, solo los criterios de la lista de arriba.
2. Revisa el diff de los archivos cambiados y, si la correccion rompio otro criterio, incluyelo en \`criterios\` con \`cumple: false\` y agrega un hallazgo bloqueante.
3. Confirma que se corrigieron los hallazgos bloqueantes.
4. Corre el comando de prueba: \`${comandoPrueba}\`

## Respuesta

El mismo formato JSON de siempre, pero en \`criterios\` van solo los criterios que comprobaste en esta ronda.
`;
}
