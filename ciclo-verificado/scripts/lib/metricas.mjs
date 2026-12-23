// Recopila los resultado.json de una carpeta y los presenta como metricas del ciclo.

import fs from 'node:fs';
import path from 'node:path';

import { esObjetoPlano, normalizarRuta, numeroOnull, quitarBom } from './comun.mjs';

const REGEX_RESULTADO = /^resultado(?:-intento([1-9]\d*))?\.json$/;

const CARPETAS_IGNORADAS = new Set(['node_modules', '.git']);

function esNumero(valor) {
  return typeof valor === 'number' && Number.isFinite(valor);
}

function textoNoVacioOnull(valor) {
  return typeof valor === 'string' && valor.length > 0 ? valor : null;
}

function enteroOnull(valor) {
  return Number.isInteger(valor) && valor >= 0 ? valor : null;
}

function sumarTokens(turno, campo) {
  return esNumero(turno?.[campo]) ? turno[campo] : 0;
}

function claveModelo(turno) {
  const motor = typeof turno?.motor === 'string' && turno.motor.length > 0 ? turno.motor : '?';
  const modelo = typeof turno?.modelo === 'string' && turno.modelo.length > 0 ? turno.modelo : '?';
  return `${motor}:${modelo}`;
}

function acumularModelo(destino, clave, turno) {
  const actual = destino.get(clave) ?? {
    turnos: 0,
    tokensEntrada: 0,
    tokensCache: 0,
    tokensSalida: 0,
    costoUsd: null,
  };
  actual.turnos += 1;
  actual.tokensEntrada += sumarTokens(turno, 'tokensEntrada');
  actual.tokensCache += sumarTokens(turno, 'tokensCache');
  actual.tokensSalida += sumarTokens(turno, 'tokensSalida');
  const costo = numeroOnull(turno?.costoUsd);
  if (costo !== null) actual.costoUsd = (actual.costoUsd ?? 0) + costo;
  destino.set(clave, actual);
}

function fusionarPorModelo(destino, origen) {
  for (const [clave, datos] of Object.entries(origen ?? {})) {
    const actual = destino.get(clave) ?? {
      turnos: 0,
      tokensEntrada: 0,
      tokensCache: 0,
      tokensSalida: 0,
      costoUsd: null,
    };
    actual.turnos += datos.turnos;
    actual.tokensEntrada += datos.tokensEntrada;
    actual.tokensCache += datos.tokensCache;
    actual.tokensSalida += datos.tokensSalida;
    if (datos.costoUsd !== null) actual.costoUsd = (actual.costoUsd ?? 0) + datos.costoUsd;
    destino.set(clave, actual);
  }
}

// Junta los archivos resultado de la carpeta sin entrar en node_modules, .git ni enlaces.
function buscarResultados(dir, encontrados) {
  let entradas;
  try {
    entradas = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  entradas.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const entrada of entradas) {
    const ruta = path.join(dir, entrada.name);
    let info;
    try {
      info = fs.lstatSync(ruta);
    } catch {
      continue;
    }
    if (info.isSymbolicLink()) continue;
    if (info.isDirectory()) {
      if (CARPETAS_IGNORADAS.has(entrada.name)) continue;
      buscarResultados(ruta, encontrados);
      continue;
    }
    if (!info.isFile()) continue;
    const coincidencia = REGEX_RESULTADO.exec(entrada.name);
    if (!coincidencia) continue;
    encontrados.push({
      ruta,
      intento: coincidencia[1] === undefined ? null : Number(coincidencia[1]),
    });
  }
}

function leerResultado(ruta) {
  try {
    const datos = JSON.parse(quitarBom(fs.readFileSync(ruta, 'utf8')));
    if (!esObjetoPlano(datos)) return { ok: false, motivo: 'no es un objeto' };
    return { ok: true, datos };
  } catch (err) {
    return { ok: false, motivo: `no es JSON valido: ${err.message}` };
  }
}

function elegirFinal(validos) {
  const definitivo = validos.find((archivo) => archivo.intento === null);
  if (definitivo) return definitivo;
  const intentos = validos.filter((archivo) => archivo.intento !== null);
  intentos.sort((a, b) => b.intento - a.intento);
  return intentos[0] ?? null;
}

// Ordena los intentos del bloque por numero y deja el final al ultimo.
function ordenarIntentos(validos, final) {
  const intentos = validos
    .filter((archivo) => archivo.intento !== null && archivo !== final)
    .sort((a, b) => a.intento - b.intento);
  return final ? [...intentos, final] : intentos;
}

// Valor completo del implementador de un intento: modelos.implementador o parUsado.
function implementadorCompleto(datos) {
  const modelos = esObjetoPlano(datos?.modelos) ? datos.modelos : null;
  return textoNoVacioOnull(modelos?.implementador) ?? textoNoVacioOnull(datos?.parUsado);
}

// Texto despues del primer ':' del implementador; null si no queda nada.
function textoImplementador(valor) {
  if (typeof valor !== 'string') return null;
  const corte = valor.indexOf(':');
  const resto = corte === -1 ? valor : valor.slice(corte + 1);
  return resto.length > 0 ? resto : null;
}

function acumularConsumo(porModelo, totales, clave, turno) {
  totales.tokensEntrada += sumarTokens(turno, 'tokensEntrada');
  totales.tokensCache += sumarTokens(turno, 'tokensCache');
  totales.tokensSalida += sumarTokens(turno, 'tokensSalida');
  const costo = numeroOnull(turno.costoUsd);
  if (costo !== null) totales.costoUsd = (totales.costoUsd ?? 0) + costo;
  acumularModelo(porModelo, clave, turno);
}

// `intentoMaximo` es el numero mas alto entre los resultado-intento<N>.json de
// la carpeta, validos o rotos (0 si no hay ninguno).
function construirBloque(nombre, validos, intentoMaximo) {
  const final = elegirFinal(validos);
  const datosFinal = final ? final.datos : {};
  const ordenados = ordenarIntentos(validos, final);
  const anteriores = ordenados.filter((archivo) => archivo !== final);
  const porModelo = new Map();
  const totalesConsumo = { tokensEntrada: 0, tokensCache: 0, tokensSalida: 0, costoUsd: null };
  let duracionSegundos = 0;
  let tieneSupervisor = false;
  const resumenSup = {
    llamadas: 0,
    fallas: 0,
    extensiones: 0,
    cancelaciones: 0,
    relanzamientos: 0,
    avisos: 0,
    costoUsd: null,
  };

  for (const archivo of validos) {
    const datos = archivo.datos;
    const consumo = Array.isArray(datos.consumo) ? datos.consumo : [];
    for (const crudo of consumo) {
      if (!esObjetoPlano(crudo)) continue;
      acumularConsumo(porModelo, totalesConsumo, claveModelo(crudo), crudo);
    }
    if (esObjetoPlano(datos.supervisor)) {
      tieneSupervisor = true;
      const llamadas = Array.isArray(datos.supervisor.llamadas) ? datos.supervisor.llamadas : [];
      const fallas = Array.isArray(datos.supervisor.fallas) ? datos.supervisor.fallas : [];
      for (const llamada of llamadas) {
        if (!esObjetoPlano(llamada)) continue;
        resumenSup.llamadas += 1;
        const accion = textoNoVacioOnull(llamada.accionAplicada) ?? textoNoVacioOnull(llamada.accion);
        if (accion === 'extender') resumenSup.extensiones += 1;
        else if (accion === 'cancelar') resumenSup.cancelaciones += 1;
        else if (accion === 'relanzar') resumenSup.relanzamientos += 1;
        else if (accion === 'avisar') resumenSup.avisos += 1;
        if (esObjetoPlano(llamada.consumo)) {
          acumularConsumo(porModelo, totalesConsumo, `supervisor ${claveModelo(llamada.consumo)}`, llamada.consumo);
          const costo = numeroOnull(llamada.consumo.costoUsd);
          if (costo !== null) resumenSup.costoUsd = (resumenSup.costoUsd ?? 0) + costo;
        }
      }
      for (const falla of fallas) {
        if (!esObjetoPlano(falla)) continue;
        resumenSup.fallas += 1;
        if (esObjetoPlano(falla.consumo)) {
          acumularConsumo(porModelo, totalesConsumo, `supervisor ${claveModelo(falla.consumo)}`, falla.consumo);
          const costo = numeroOnull(falla.consumo.costoUsd);
          if (costo !== null) resumenSup.costoUsd = (resumenSup.costoUsd ?? 0) + costo;
        }
      }
    }
    duracionSegundos += esNumero(datos.duracionSegundos) ? datos.duracionSegundos : 0;
  }

  const relanzamientos = [];
  for (let i = 0; i < ordenados.length - 1; i += 1) {
    const actual = ordenados[i];
    const siguiente = ordenados[i + 1];
    // Si falta un intento o esta roto, la diferencia sumaria su duracion entera.
    const consecutivos =
      siguiente.intento === null ? actual.intento === intentoMaximo : siguiente.intento === actual.intento + 1;
    if (!consecutivos) continue;
    if (actual.datos?.estado !== 'ESCALADO') continue;
    const horaEscalado = textoNoVacioOnull(actual.datos.horaEscalado);
    const horaInicio = textoNoVacioOnull(siguiente.datos?.horaInicio);
    if (!horaEscalado || !horaInicio) continue;
    const tEsc = Date.parse(horaEscalado);
    const tIni = Date.parse(horaInicio);
    if (!Number.isFinite(tEsc) || !Number.isFinite(tIni) || tIni < tEsc) continue;
    const minutos = Math.round(((tIni - tEsc) / 60000) * 10) / 10;
    relanzamientos.push({ intento: actual.intento, minutos });
  }

  let correccionesAnteriores = 0;
  for (const archivo of anteriores) {
    const correcciones = enteroOnull(archivo.datos.correcciones);
    if (correcciones === null) {
      correccionesAnteriores = null;
      break;
    }
    correccionesAnteriores += correcciones;
  }

  return {
    bloque: nombre,
    estado: textoNoVacioOnull(datosFinal.estado),
    codigo: textoNoVacioOnull(datosFinal.codigo),
    parUsado: textoNoVacioOnull(datosFinal.parUsado),
    correcciones: enteroOnull(datosFinal.correcciones),
    correccionesAnteriores,
    modelos: esObjetoPlano(datosFinal.modelos) ? datosFinal.modelos : null,
    implementadores: ordenados.map((archivo) => implementadorCompleto(archivo.datos)),
    intentos: validos.length,
    tokensEntrada: totalesConsumo.tokensEntrada,
    tokensCache: totalesConsumo.tokensCache,
    tokensSalida: totalesConsumo.tokensSalida,
    costoUsd: totalesConsumo.costoUsd,
    duracionSegundos,
    porModelo: Object.fromEntries(porModelo),
    ...(tieneSupervisor ? { supervisor: resumenSup } : {}),
    ...(relanzamientos.length > 0 ? { relanzamientos } : {}),
  };
}

function calcularTotales(bloques) {
  const aprobadosPorRonda = new Map();
  const aprobadosTrasRelanzarPorRonda = new Map();
  const escalados = new Map();
  const porModelo = new Map();
  const totales = {
    bloques: bloques.length,
    aprobados: 0,
    aprobadosPorRonda: {},
    aprobadosTrasRelanzarPorRonda: {},
    escalados: {},
    errores: 0,
    otros: 0,
    relanzados: 0,
    tokensEntrada: 0,
    tokensCache: 0,
    tokensSalida: 0,
    costoUsd: null,
    duracionSegundos: 0,
    porModelo: {},
  };

  const supTotales = {
    llamadas: 0,
    fallas: 0,
    extensiones: 0,
    cancelaciones: 0,
    relanzamientos: 0,
    avisos: 0,
    costoUsd: null,
  };
  let huboSupervisor = false;

  for (const bloque of bloques) {
    if (bloque.estado === 'APROBADO') {
      totales.aprobados += 1;
      const ronda = bloque.correcciones === null ? '?' : String(bloque.correcciones);
      const destino = bloque.intentos > 1 ? aprobadosTrasRelanzarPorRonda : aprobadosPorRonda;
      destino.set(ronda, (destino.get(ronda) ?? 0) + 1);
    } else if (bloque.estado === 'ESCALADO') {
      const codigo = bloque.codigo === null ? '?' : bloque.codigo;
      escalados.set(codigo, (escalados.get(codigo) ?? 0) + 1);
    } else if (bloque.estado === 'ERROR') {
      totales.errores += 1;
    } else {
      totales.otros += 1;
    }
    if (bloque.intentos > 1) totales.relanzados += 1;
    totales.tokensEntrada += bloque.tokensEntrada;
    totales.tokensCache += bloque.tokensCache;
    totales.tokensSalida += bloque.tokensSalida;
    if (bloque.costoUsd !== null) totales.costoUsd = (totales.costoUsd ?? 0) + bloque.costoUsd;
    totales.duracionSegundos += bloque.duracionSegundos;
    fusionarPorModelo(porModelo, bloque.porModelo);
    if (esObjetoPlano(bloque.supervisor)) {
      huboSupervisor = true;
      supTotales.llamadas += bloque.supervisor.llamadas;
      supTotales.fallas += bloque.supervisor.fallas;
      supTotales.extensiones += bloque.supervisor.extensiones;
      supTotales.cancelaciones += bloque.supervisor.cancelaciones;
      supTotales.relanzamientos += bloque.supervisor.relanzamientos;
      supTotales.avisos += bloque.supervisor.avisos;
      if (bloque.supervisor.costoUsd !== null) {
        supTotales.costoUsd = (supTotales.costoUsd ?? 0) + bloque.supervisor.costoUsd;
      }
    }
  }

  totales.aprobadosPorRonda = Object.fromEntries(aprobadosPorRonda);
  totales.aprobadosTrasRelanzarPorRonda = Object.fromEntries(aprobadosTrasRelanzarPorRonda);
  totales.escalados = Object.fromEntries(escalados);
  totales.porModelo = Object.fromEntries(porModelo);
  if (huboSupervisor) totales.supervisor = supTotales;
  return totales;
}

/**
 * Recorre `carpeta` y devuelve los bloques con sus consumos y los totales.
 * Solo lee: no escribe, no lanza procesos y no usa la red.
 */
export function recolectarMetricas(carpeta) {
  const rutaCarpeta = path.resolve(carpeta);
  const encontrados = [];
  buscarResultados(rutaCarpeta, encontrados);

  const errores = [];
  const porCarpeta = new Map();
  const intentoMaximoPorCarpeta = new Map();
  for (const encontrado of encontrados) {
    const dir = path.dirname(encontrado.ruta);
    // resultado.json trae intento null, que Math.max cuenta como 0.
    intentoMaximoPorCarpeta.set(dir, Math.max(encontrado.intento, intentoMaximoPorCarpeta.get(dir) ?? 0));
    const lectura = leerResultado(encontrado.ruta);
    if (!lectura.ok) {
      errores.push({
        archivo: normalizarRuta(path.relative(rutaCarpeta, encontrado.ruta)),
        motivo: lectura.motivo,
      });
      continue;
    }
    if (!porCarpeta.has(dir)) porCarpeta.set(dir, []);
    porCarpeta.get(dir).push({ intento: encontrado.intento, datos: lectura.datos });
  }

  const bloques = [];
  for (const [dir, validos] of porCarpeta) {
    const relativa = path.relative(rutaCarpeta, dir);
    const nombre = relativa === '' ? '.' : normalizarRuta(relativa);
    bloques.push(construirBloque(nombre, validos, intentoMaximoPorCarpeta.get(dir)));
  }
  bloques.sort((a, b) => (a.bloque < b.bloque ? -1 : a.bloque > b.bloque ? 1 : 0));
  errores.sort((a, b) => (a.archivo < b.archivo ? -1 : a.archivo > b.archivo ? 1 : 0));

  return {
    carpeta: rutaCarpeta,
    bloques,
    totales: calcularTotales(bloques),
    errores,
  };
}

export function formatearTokens(n) {
  if (!esNumero(n)) return '—';
  if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace('.', ',')} M`;
  if (n >= 1000) return `${Math.round(n / 1000)} k`;
  return String(n);
}

function formatearUsd(valor) {
  return esNumero(valor) ? valor.toFixed(2).replace('.', ',') : '—';
}

function formatearDuracion(segundos) {
  if (!esNumero(segundos)) return '—';
  return `${Math.round(segundos / 60)} min`;
}

function textoCampo(valor) {
  return valor === null || valor === undefined ? '—' : String(valor);
}

function lineaEstado(bloque) {
  const estado = textoCampo(bloque.estado);
  if (bloque.estado === 'APROBADO') return estado;
  return `${estado} (${textoCampo(bloque.codigo)})`;
}

function ordenRondas(a, b) {
  if (a === '?' && b === '?') return 0;
  if (a === '?') return 1;
  if (b === '?') return -1;
  const numeroA = Number(a);
  const numeroB = Number(b);
  if (Number.isFinite(numeroA) && Number.isFinite(numeroB) && numeroA !== numeroB) {
    return numeroA - numeroB;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

function lineaAprobados(totales) {
  const primero = Object.keys(totales.aprobadosPorRonda)
    .sort(ordenRondas)
    .map((ronda) => `r${ronda}: ${totales.aprobadosPorRonda[ronda]}`);
  const relanzados = Object.keys(totales.aprobadosTrasRelanzarPorRonda ?? {})
    .sort(ordenRondas)
    .map((ronda) => `r${ronda} tras relanzar: ${totales.aprobadosTrasRelanzarPorRonda[ronda]}`);
  const rondas = [...primero, ...relanzados];
  const detalle = rondas.length > 0 ? ` (${rondas.join(', ')})` : '';
  return `- Aprobados: ${totales.aprobados}${detalle}`;
}

function lineaEscalados(totales) {
  const codigos = Object.keys(totales.escalados).sort();
  const total = codigos.reduce((acc, codigo) => acc + totales.escalados[codigo], 0);
  const detalle = codigos.length > 0 ? ` (${codigos.map((codigo) => `${codigo}: ${totales.escalados[codigo]}`).join(', ')})` : '';
  return `- Escalados: ${total}${detalle}`;
}

function celdaImplementadores(bloque) {
  const valores = Array.isArray(bloque.implementadores) ? bloque.implementadores : [];
  // Ningun intento trae modelo ni par: no hay nada que mostrar.
  if (valores.every((valor) => valor === null)) return '—';
  const partes = [];
  for (const valor of valores) {
    const texto = textoImplementador(valor) ?? '?';
    if (partes.length === 0 || partes[partes.length - 1] !== texto) partes.push(texto);
  }
  return partes.length > 0 ? partes.join(' → ') : '—';
}

function celdaRondas(bloque) {
  if ((bloque.intentos ?? 0) <= 1) return textoCampo(bloque.correcciones);
  const antes = bloque.correccionesAnteriores == null ? '?' : String(bloque.correccionesAnteriores);
  return `${textoCampo(bloque.correcciones)} (${antes} antes)`;
}

function tablaBloques(bloques) {
  const lineas = [
    '| Bloque | Estado | Implementó | Rondas | Intentos | Entrada | Caché | Salida | USD | Duración |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  for (const bloque of bloques) {
    lineas.push(
      `| ${bloque.bloque} | ${lineaEstado(bloque)} | ${celdaImplementadores(bloque)} | ${celdaRondas(bloque)} | ${bloque.intentos} | ${formatearTokens(bloque.tokensEntrada)} | ${formatearTokens(bloque.tokensCache)} | ${formatearTokens(bloque.tokensSalida)} | ${formatearUsd(bloque.costoUsd)} | ${formatearDuracion(bloque.duracionSegundos)} |`,
    );
  }
  return lineas.join('\n');
}

function tablaModelos(porModelo) {
  const lineas = [
    '| Modelo | Turnos | Entrada | Caché | Salida | USD |',
    '| --- | --- | --- | --- | --- | --- |',
  ];
  for (const clave of Object.keys(porModelo).sort()) {
    const datos = porModelo[clave];
    lineas.push(
      `| ${clave} | ${datos.turnos} | ${formatearTokens(datos.tokensEntrada)} | ${formatearTokens(datos.tokensCache)} | ${formatearTokens(datos.tokensSalida)} | ${formatearUsd(datos.costoUsd)} |`,
    );
  }
  return lineas.join('\n');
}

function listaErrores(errores) {
  return errores.map((error) => `- ${error.archivo}: ${error.motivo}`).join('\n');
}

export function formatearMetricasMd(metricas) {
  const { carpeta, bloques, totales, errores } = metricas;
  const partes = ['## Métricas del ciclo', ''];

  if (bloques.length === 0) {
    partes.push(`No hay resultados de bloques en ${carpeta}.`);
    if (errores.length > 0) {
      partes.push('', listaErrores(errores));
    }
    return partes.join('\n');
  }

  partes.push(`Carpeta: \`${carpeta}\``, '', tablaBloques(bloques), '', '### Resumen', '');
  partes.push(`- Bloques: ${totales.bloques}`);
  partes.push(lineaAprobados(totales));
  partes.push(lineaEscalados(totales));
  partes.push(`- Errores: ${totales.errores}`);
  partes.push(`- Otros: ${totales.otros}`);
  partes.push(`- Relanzados: ${totales.relanzados}`);
  partes.push(
    `- Tokens: ${formatearTokens(totales.tokensEntrada)} de entrada, ${formatearTokens(totales.tokensCache)} de caché, ${formatearTokens(totales.tokensSalida)} de salida`,
  );
  partes.push(`- USD: ${formatearUsd(totales.costoUsd)}`);
  partes.push(`- Duración: ${formatearDuracion(totales.duracionSegundos)}`);
  partes.push('', '### Por modelo', '', tablaModelos(totales.porModelo));

  if (totales.supervisor) {
    const s = totales.supervisor;
    partes.push(
      '',
      '### Supervisor',
      '',
      `- Llamadas: ${s.llamadas} (${s.fallas} fallas)`,
      `- Extensiones: ${s.extensiones}`,
      `- Cancelaciones: ${s.cancelaciones}`,
      `- Relanzamientos: ${s.relanzamientos}`,
      `- Avisos: ${s.avisos}`,
      `- USD: ${formatearUsd(s.costoUsd)}`,
    );
  }

  const tiemposRelanzar = [];
  for (const bloque of bloques) {
    if (!Array.isArray(bloque.relanzamientos)) continue;
    for (const rel of bloque.relanzamientos) {
      tiemposRelanzar.push({ bloque: bloque.bloque, intento: rel.intento, minutos: rel.minutos });
    }
  }
  if (tiemposRelanzar.length > 0) {
    const sumaMin = tiemposRelanzar.reduce((acc, item) => acc + item.minutos, 0);
    const promedio = Math.round((sumaMin / tiemposRelanzar.length) * 10) / 10;
    partes.push('', '### Tiempo hasta relanzar', '');
    for (const item of tiemposRelanzar) {
      partes.push(`- ${item.bloque}, intento ${item.intento}: ${item.minutos} min`);
    }
    partes.push(`- Promedio: ${promedio} min`);
  }

  if (errores.length > 0) {
    partes.push('', '### Archivos que no se pudieron leer', '', listaErrores(errores));
  }

  return partes.join('\n');
}

/**
 * Modo `--metricas <carpeta> [--json]`: imprime las metricas o el JSON crudo.
 */
export function mostrarMetricas(args) {
  const responder = (objeto, exitCode) => {
    process.stdout.write(`${JSON.stringify(objeto, null, 2)}\n`);
    process.exitCode = exitCode;
  };

  let carpeta = null;
  let comoJson = false;
  for (const arg of args) {
    if (arg === '--json') {
      comoJson = true;
      continue;
    }
    if (arg.startsWith('--')) {
      return responder({ error: `configuracion: argumento no reconocido: ${arg}` }, 2);
    }
    if (carpeta !== null) {
      return responder({ error: `configuracion: argumento no reconocido: ${arg}` }, 2);
    }
    carpeta = arg;
  }

  if (carpeta === null) return responder({ error: 'configuracion: falta la carpeta de resultados' }, 2);

  let info;
  try {
    info = fs.statSync(carpeta);
  } catch {
    return responder({ error: `configuracion: no existe la carpeta ${carpeta}` }, 2);
  }
  if (!info.isDirectory()) {
    return responder({ error: `configuracion: ${carpeta} no es una carpeta` }, 2);
  }

  const metricas = recolectarMetricas(carpeta);
  if (comoJson) {
    process.stdout.write(`${JSON.stringify(metricas, null, 2)}\n`);
  } else {
    process.stdout.write(`${formatearMetricasMd(metricas)}\n`);
  }
  process.exitCode = 0;
  return undefined;
}
