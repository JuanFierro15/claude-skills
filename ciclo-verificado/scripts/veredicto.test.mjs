import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  parsearSalidaAgy,
  repararBarrasJson,
  ultimoObjetoJsonConSpan,
  validarVeredicto,
  validarVeredictoParcial,
} from './lib/veredicto.mjs';

// Lectura de antes, sin reparar: el texto se lee con `parsearSalidaAgy`, que no
// cambia (C8), y el objeto que da se valida por la via de objetos, que tampoco
// repara. Un texto que no da objeto queda como en el codigo anterior: `response`
// sin valor y `structured_output` con un valor que no es objeto ni texto, para
// que tampoco se pase a leer `response`.
function validarSinReparar(salida, requeridos) {
  if (salida === null || typeof salida !== 'object' || Array.isArray(salida)) {
    return validarVeredicto(salida, requeridos);
  }
  const copia = { ...salida };
  if (copia.structured_output !== undefined && copia.structured_output !== null) {
    if (typeof copia.structured_output === 'string') {
      copia.structured_output = parsearSalidaAgy(copia.structured_output) ?? false;
    }
  } else if (typeof copia.response === 'string') {
    copia.response = parsearSalidaAgy(copia.response) ?? undefined;
  }
  return validarVeredicto(copia, requeridos);
}

const main = { validarVeredicto: validarSinReparar };

const DESCRIPCION_ROTA = "'!/^\\d+$/.test(v)' → false";
const DESCRIPCION_BIEN_ESCAPADA = "'!/^\\\\d+$/.test(v)' → false";

function textoC1({
  evidencia1 = 'ok',
  descripcion2 = 'segundo',
  descripcion3 = 'tercero',
  resumen = 'hay cambios',
} = {}) {
  return `{
  "veredicto": "CAMBIOS",
  "criterios": [
    { "id": "C1", "cumple": false, "evidencia": "${evidencia1}" },
    { "id": "C2", "cumple": true, "evidencia": "ok" }
  ],
  "hallazgos": [
    { "archivo": "src/a.js", "criterio": "C1", "bloqueante": false, "descripcion": "primero" },
    { "archivo": "src/b.js", "criterio": "C1", "bloqueante": true, "descripcion": "${descripcion2}" },
    { "archivo": "src/c.js", "criterio": "C2", "bloqueante": false, "descripcion": "${descripcion3}" }
  ],
  "resumen": "${resumen}"
}`;
}

function textoC2(barra) {
  const hallazgos = [];
  for (let i = 1; i <= 35; i += 1) {
    if (i === 7) {
      hallazgos.push(
        `{"archivo":"src/h${i}.js","criterio":"C1","bloqueante":false,"descripcion":"falla con ${barra}d en el hallazgo ${i}"}`,
      );
    } else if (i === 35) {
      hallazgos.push(
        `{"archivo":"src/h${i}.js","criterio":"C2","bloqueante":false,"descripcion":"control ${barra}x07 al final"}`,
      );
    } else {
      hallazgos.push(
        `{"archivo":"src/h${i}.js","criterio":"C1","bloqueante":false,"descripcion":"hallazgo ${i}"}`,
      );
    }
  }
  return `{"veredicto":"CAMBIOS","criterios":[{"id":"C1","cumple":false,"evidencia":"falla"},{"id":"C2","cumple":false,"evidencia":"falla"}],"hallazgos":[${hallazgos.join(',')}],"resumen":"35 hallazgos"}`;
}

describe('veredicto: barras invertidas sin escapar (issue #67)', () => {
  test('C1: un veredicto con una barra invertida sin escapar se lee completo', () => {
    const res = validarVeredicto({ response: textoC1({ descripcion2: DESCRIPCION_ROTA }) }, ['C1', 'C2']);
    assert.equal(res.valido, true);
    assert.equal(res.veredicto.veredicto, 'CAMBIOS');
    assert.deepEqual(
      res.veredicto.criterios.map((c) => c.id),
      ['C1', 'C2'],
    );
    assert.deepEqual(
      res.veredicto.criterios.map((c) => c.cumple),
      [false, true],
    );
    assert.equal(res.veredicto.hallazgos.length, 3);
    assert.deepEqual(
      res.veredicto.hallazgos.map((h) => h.descripcion),
      ['primero', "'!/^\\d+$/.test(v)' → false", 'tercero'],
    );

    const enUltimoHallazgo = validarVeredicto({ response: textoC1({ descripcion3: DESCRIPCION_ROTA }) }, ['C1', 'C2']);
    assert.equal(enUltimoHallazgo.valido, true);
    assert.deepEqual(
      enUltimoHallazgo.veredicto.hallazgos.map((h) => h.descripcion),
      ['primero', 'segundo', "'!/^\\d+$/.test(v)' → false"],
    );

    const evidenciaRota = 'regex \\d en evidencia';
    const enEvidencia = validarVeredicto({ response: textoC1({ evidencia1: evidenciaRota }) }, ['C1', 'C2']);
    assert.equal(enEvidencia.valido, true);
    assert.equal(enEvidencia.veredicto.criterios[0].evidencia, 'regex \\d en evidencia');

    const resumenRoto = 'cierre con \\d roto';
    const enResumen = validarVeredicto({ response: textoC1({ resumen: resumenRoto }) }, ['C1', 'C2']);
    assert.equal(enResumen.valido, true);
    assert.equal(enResumen.veredicto.resumen, 'cierre con \\d roto');

    const envuelto = `salida { del verificador: {"veredicto":"CAMBIOS","criterios":[],"hallazgos":[],"resumen":"\\d"} }`;
    const enProsa = validarVeredicto({ response: envuelto }, []);
    assert.equal(enProsa.valido, true);
    assert.equal(enProsa.veredicto.veredicto, 'CAMBIOS');
    assert.equal(enProsa.veredicto.resumen, '\\d');
  });

  test('C2: el caso real de 35 hallazgos se lee completo', () => {
    const res = validarVeredicto({ response: textoC2('\\') }, ['C1', 'C2']);
    assert.equal(res.valido, true);
    assert.equal(res.veredicto.hallazgos.length, 35);
    assert.equal(res.veredicto.hallazgos[6].descripcion, 'falla con \\d en el hallazgo 7');
    assert.equal(res.veredicto.hallazgos[34].descripcion, 'control \\x07 al final');
  });

  test('C3: solo se reparan las barras que no inician un escape JSON valido', () => {
    const texto = `{
  "veredicto": "APROBADO",
  "criterios": [
    { "id": "C1", "cumple": true, "evidencia": "comillas \\" barra \\\\ salto \\n tab \\t slash \\/ unicode \\u00e9 retro \\b form \\f retorno \\r mayus \\u00E9" }
  ],
  "hallazgos": [
    { "archivo": "src/a.js", "criterio": "C1", "bloqueante": false, "descripcion": "regex \\d rota" },
    { "archivo": "src/b.js", "criterio": "C1", "bloqueante": false, "descripcion": "doble \\\\d intacta" }
  ],
  "resumen": "ok"
}`;
    const res = validarVeredicto({ response: texto }, ['C1']);
    assert.equal(res.valido, true);
    assert.equal(
      res.veredicto.criterios[0].evidencia,
      'comillas " barra \\ salto \n tab \t slash / unicode é retro \b form \f retorno \r mayus é',
    );
    assert.equal(res.veredicto.hallazgos[0].descripcion, 'regex \\d rota');
    assert.equal(res.veredicto.hallazgos[1].descripcion, 'doble \\d intacta');

    const conUZZZZ = `{"veredicto":"APROBADO","criterios":[{"id":"C1","cumple":true,"evidencia":"ok"}],"hallazgos":[],"resumen":"literal \\uZZZZ fin"}`;
    const rUZZZZ = validarVeredicto({ response: conUZZZZ }, ['C1']);
    assert.equal(rUZZZZ.valido, true);
    assert.equal(rUZZZZ.veredicto.resumen, 'literal \\uZZZZ fin');

    const conU12 = `{"veredicto":"APROBADO","criterios":[{"id":"C1","cumple":true,"evidencia":"ok"}],"hallazgos":[],"resumen":"literal \\u12"}`;
    const rU12 = validarVeredicto({ response: conU12 }, ['C1']);
    assert.equal(rU12.valido, true);
    assert.equal(rU12.veredicto.resumen, 'literal \\u12');

    const conD1234 = `{"veredicto":"APROBADO","criterios":[{"id":"C1","cumple":true,"evidencia":"ok"}],"hallazgos":[],"resumen":"literal \\d1234 fin"}`;
    const rD1234 = validarVeredicto({ response: conD1234 }, ['C1']);
    assert.equal(rD1234.valido, true);
    assert.equal(rD1234.veredicto.resumen, 'literal \\d1234 fin');

    const soloValidos = `"comillas \\" barra \\\\ salto \\n tab \\t slash \\/ unicode \\u00e9 retro \\b form \\f retorno \\r"`;
    assert.equal(repararBarrasJson(soloValidos), soloValidos);

    const textoPlano = 'C:\\temp\\x {"a":"\\d","b":"\\n","c":"\\u00e9","d":"\\u12"} fin\\t';
    const esperado = 'C:\\temp\\x {"a":"\\\\d","b":"\\n","c":"\\u00e9","d":"\\\\u12"} fin\\t';
    assert.equal(repararBarrasJson(textoPlano), esperado);
    assert.equal(repararBarrasJson('"a" \\d'), '"a" \\d');
  });

  test('C4: un texto que ya se puede leer da exactamente lo mismo que main', () => {
    const valido = {
      veredicto: 'APROBADO',
      criterios: [{ id: 'C1', cumple: true, evidencia: 'ok' }],
      hallazgos: [],
      resumen: 'listo',
    };
    const validoTexto = JSON.stringify(valido);
    const conEscapesValidos = JSON.stringify({
      veredicto: 'APROBADO',
      criterios: [
        {
          id: 'C1',
          cumple: true,
          evidencia: 'comillas " barra \\ salto \n tab \t slash / unicode é',
        },
      ],
      hallazgos: [],
      resumen: 'con \\d valido',
    });
    const entradas = [
      {
        salida: { response: `C:\\temp\\x\\d antes\n${validoTexto}\nC:\\temp\\y\\q despues` },
        requeridos: ['C1'],
      },
      { salida: { response: `${validoTexto}\n{"nota": "fin"}` }, requeridos: ['C1'] },
      { salida: { response: 'texto sin ningun objeto' }, requeridos: ['C1'] },
      { salida: { response: '{"a": 1}' }, requeridos: ['C1'] },
      { salida: { response: `{"envoltorio": ${validoTexto}}` }, requeridos: ['C1'] },
      { salida: { response: conEscapesValidos }, requeridos: ['C1'] },
      { salida: { response: '{"veredicto":' }, requeridos: ['C1'] },
      { salida: { response: '[1, 2, 3]' }, requeridos: ['C1'] },
      { salida: { response: validoTexto, structured_output: null }, requeridos: ['C1'] },
      { salida: { structured_output: validoTexto, response: '{"nota":"no"}' }, requeridos: ['C1'] },
      { salida: { structured_output: valido, response: 'esto no es JSON' }, requeridos: ['C1'] },
      { salida: { response: valido }, requeridos: ['C1'] },
      {
        salida: {
          response:
            '{"veredicto":"APROBADO","criterios":[{"id":"C1","cumple":true,"evidencia":"ok"}]}',
        },
        requeridos: ['C1'],
      },
      {
        salida: { response: '{"veredicto":"QUIZAS","criterios":[],"hallazgos":[]}' },
        requeridos: [],
      },
      { salida: {}, requeridos: ['C1'] },
      { salida: { response: 123 }, requeridos: ['C1'] },
      { salida: { response: '   ' }, requeridos: ['C1'] },
    ];
    for (const { salida, requeridos } of entradas) {
      assert.deepEqual(
        validarVeredicto(salida, requeridos),
        main.validarVeredicto(salida, requeridos),
      );
    }
  });

  test('C5: un texto que sigue roto después de reparar da el mismo motivo que hoy', () => {
    assert.deepEqual(validarVeredicto({ response: 'texto sin ningun objeto' }, ['C1']), {
      valido: false,
      motivo: 'sin JSON',
    });

    const comaFalta = `{"veredicto":"CAMBIOS","criterios":[{"id":"C1","cumple":false,"evidencia":"falla"}] "hallazgos":[]} {"archivo":"src/a.js","criterio":"C1","bloqueante":true,"descripcion":"suelto"}`;
    assert.deepEqual(validarVeredicto({ response: comaFalta }, ['C1']), {
      valido: false,
      motivo: 'veredicto ausente o invalido',
    });

    const comaYD = `{"veredicto":"CAMBIOS","criterios":[{"id":"C1","cumple":false,"evidencia":"regex \\d"}] "hallazgos":[]} {"archivo":"src/a.js","criterio":"C1","bloqueante":true,"descripcion":"suelto"}`;
    assert.deepEqual(validarVeredicto({ response: comaYD }, ['C1']), {
      valido: false,
      motivo: 'veredicto ausente o invalido',
    });

    const reparadoSinCriterios = `{"veredicto":"APROBADO","hallazgos":[],"resumen":"con \\d"}`;
    assert.deepEqual(validarVeredicto({ response: reparadoSinCriterios }, ['C1']), {
      valido: false,
      motivo: 'veredicto ausente o invalido',
    });

    const reparadoSinHallazgos = `{"veredicto":"APROBADO","criterios":[{"id":"C1","cumple":true,"evidencia":"con \\d"}]}`;
    assert.deepEqual(validarVeredicto({ response: reparadoSinHallazgos }, ['C1']), {
      valido: false,
      motivo: 'veredicto ausente o invalido',
    });

    const reparadoVeredictoRaro = `{"veredicto":"QUIZAS","criterios":[],"hallazgos":[],"resumen":"con \\d"}`;
    assert.deepEqual(validarVeredicto({ response: reparadoVeredictoRaro }, ['C1']), {
      valido: false,
      motivo: 'veredicto ausente o invalido',
    });

    const directoSinCriterios = { veredicto: 'APROBADO', hallazgos: [] };
    assert.deepEqual(validarVeredicto({ response: directoSinCriterios }, ['C1']), {
      valido: false,
      motivo: 'veredicto ausente o invalido',
    });
  });

  test('C6: con varios objetos se toma el último objeto legible, sea veredicto o no', () => {
    const validoAprobado = JSON.stringify({
      veredicto: 'APROBADO',
      criterios: [{ id: 'C1', cumple: true, evidencia: 'ok' }],
      hallazgos: [],
      resumen: 'aprobado valido',
    });
    const validoCambios = JSON.stringify({
      veredicto: 'CAMBIOS',
      criterios: [{ id: 'C1', cumple: false, evidencia: 'falla' }],
      hallazgos: [{ archivo: 'src/a.js', criterio: 'C1', bloqueante: true, descripcion: 'falla real' }],
      resumen: 'cambios validos',
    });
    const rotoCambios = `{"veredicto":"CAMBIOS","criterios":[],"hallazgos":[],"resumen":"\\d roto"}`;
    const rotoAprobado = `{"veredicto":"APROBADO","criterios":[],"hallazgos":[],"resumen":"\\d aprobado"}`;

    const resA = validarVeredicto({ response: `${validoAprobado}\n${rotoCambios}` }, []);
    assert.equal(resA.valido, true);
    assert.equal(resA.veredicto.veredicto, 'CAMBIOS');
    assert.deepEqual(resA.veredicto.criterios, []);
    assert.deepEqual(resA.veredicto.hallazgos, []);
    assert.equal(resA.veredicto.resumen, '\\d roto');

    const rotoEvidencia = `{"veredicto":"CAMBIOS","criterios":[{"id":"C1","cumple":false,"evidencia":"regex \\d"}],"hallazgos":[]}`;
    const resEvidencia = validarVeredicto({ response: `${validoAprobado}\n${rotoEvidencia}` }, ['C1']);
    assert.equal(resEvidencia.valido, true);
    assert.equal(resEvidencia.veredicto.veredicto, 'CAMBIOS');
    assert.equal(resEvidencia.veredicto.criterios[0].evidencia, 'regex \\d');

    const rotoResumenSinObjetos = `{"veredicto":"CAMBIOS","criterios":[],"hallazgos":[],"resumen":"\\d roto"}`;
    const resResumen = validarVeredicto({ response: `${validoAprobado}\n${rotoResumenSinObjetos}` }, []);
    assert.equal(resResumen.valido, true);
    assert.equal(resResumen.veredicto.veredicto, 'CAMBIOS');
    assert.equal(resResumen.veredicto.resumen, '\\d roto');

    const resB = validarVeredicto({ response: `${rotoAprobado}\n${rotoCambios}` }, []);
    assert.equal(resB.valido, true);
    assert.equal(resB.veredicto.veredicto, 'CAMBIOS');
    assert.equal(resB.veredicto.resumen, '\\d roto');

    const casoC = `${rotoCambios}\n{"nota":"fin"}`;
    const resC1 = validarVeredicto({ response: casoC }, ['C1']);
    const resC2 = validarVeredicto({ response: casoC }, ['C1']);
    assert.deepEqual(resC1, { valido: false, motivo: 'veredicto ausente o invalido' });
    assert.deepEqual(resC1, resC2);

    const casoD = `${validoAprobado}\n{"nota":"\\d","final":${validoCambios}}`;
    const resD1 = validarVeredicto({ response: casoD }, ['C1']);
    const resD2 = validarVeredicto({ response: casoD }, ['C1']);
    assert.deepEqual(resD1, { valido: false, motivo: 'veredicto ausente o invalido' });
    assert.deepEqual(resD1, resD2);

    const conAnidado = `{"veredicto":"CAMBIOS","criterios":[],"hallazgos":[],"x":{"veredicto":"APROBADO","criterios":[],"hallazgos":[]},"y":{"a":1},"resumen":"\\d"}`;
    const resAnidado = validarVeredicto({ response: conAnidado }, []);
    assert.equal(resAnidado.valido, true);
    assert.equal(resAnidado.veredicto.veredicto, 'CAMBIOS');

    const conAnidadoAlFinal = `{"veredicto":"CAMBIOS","criterios":[],"hallazgos":[],"resumen":"\\d","x":{"veredicto":"APROBADO","criterios":[],"hallazgos":[]}}`;
    const resAnidadoAlFinal = validarVeredicto({ response: conAnidadoAlFinal }, []);
    assert.equal(resAnidadoAlFinal.valido, true);
    assert.equal(resAnidadoAlFinal.veredicto.veredicto, 'CAMBIOS');
  });

  test('C7: la reparación cubre response y structured_output de texto, completo y parcial', () => {
    const roto = `{"veredicto":"CAMBIOS","criterios":[{"id":"C1","cumple":true,"evidencia":"ok"},{"id":"C2","cumple":false,"evidencia":"falla \\d"}],"hallazgos":[],"resumen":"revisa \\d"}`;
    for (const salida of [{ response: roto }, { structured_output: roto }]) {
      const completo = validarVeredicto(salida, ['C1', 'C2']);
      assert.equal(completo.valido, true);
      assert.equal(completo.veredicto.veredicto, 'CAMBIOS');
      assert.deepEqual(
        completo.veredicto.criterios.map((c) => c.id),
        ['C1', 'C2'],
      );
      assert.equal(completo.veredicto.criterios[1].evidencia, 'falla \\d');
      assert.equal(completo.veredicto.resumen, 'revisa \\d');

      const parcial = validarVeredictoParcial(salida, ['C2'], ['C1', 'C2']);
      assert.equal(parcial.valido, true);
      assert.equal(parcial.veredicto.veredicto, 'CAMBIOS');
      assert.deepEqual(
        parcial.veredicto.criterios.map((c) => c.id),
        ['C1', 'C2'],
      );

      const faltaC3 = validarVeredictoParcial(salida, ['C3'], ['C1', 'C2', 'C3']);
      assert.deepEqual(faltaC3, { valido: false, motivo: 'faltan criterios: C3' });
    }

    const rotoSoloC2 = `{"veredicto":"CAMBIOS","criterios":[{"id":"C2","cumple":false,"evidencia":"falla \\d"}],"hallazgos":[],"resumen":"revisa \\d"}`;
    for (const salida of [{ response: rotoSoloC2 }, { structured_output: rotoSoloC2 }]) {
      const completo = validarVeredicto(salida, ['C1', 'C2']);
      assert.deepEqual(completo, { valido: false, motivo: 'faltan criterios: C1' });

      const parcial = validarVeredictoParcial(salida, ['C2'], ['C1', 'C2']);
      assert.equal(parcial.valido, true);
      assert.deepEqual(
        parcial.veredicto.criterios.map((c) => c.id),
        ['C2'],
      );
      assert.equal(parcial.veredicto.criterios[0].evidencia, 'falla \\d');
      assert.equal(parcial.veredicto.resumen, 'revisa \\d');
    }

    const objeto = {
      veredicto: 'CAMBIOS',
      criterios: [{ id: 'C2', cumple: false, evidencia: 'falla' }],
      hallazgos: [{ archivo: 'src/a.js', criterio: 'C2', bloqueante: false, descripcion: 'regex \\d' }],
      resumen: 'objeto directo',
    };
    for (const salida of [{ response: objeto }, { structured_output: objeto }]) {
      const res = validarVeredicto(salida, ['C2']);
      assert.equal(res.valido, true);
      assert.equal(res.veredicto.hallazgos[0].descripcion, 'regex \\d');
      assert.deepEqual(res, main.validarVeredicto(salida, ['C2']));
    }

    const conNulo = validarVeredicto({ structured_output: null, response: roto }, ['C1', 'C2']);
    assert.equal(conNulo.valido, true);
    assert.equal(conNulo.veredicto.veredicto, 'CAMBIOS');

    const prioridad = validarVeredicto(
      { structured_output: { nota: 'no es veredicto' }, response: roto },
      ['C1', 'C2'],
    );
    assert.deepEqual(prioridad, { valido: false, motivo: 'veredicto ausente o invalido' });

    const veredictoResponse = {
      veredicto: 'APROBADO',
      criterios: [
        { id: 'C1', cumple: true, evidencia: 'ok' },
        { id: 'C2', cumple: true, evidencia: 'ok' },
      ],
      hallazgos: [],
      resumen: 'ok',
    };
    const prioridadTexto = validarVeredicto(
      { structured_output: rotoSoloC2, response: veredictoResponse },
      ['C1', 'C2'],
    );
    assert.deepEqual(prioridadTexto, { valido: false, motivo: 'faltan criterios: C1' });
  });

  test('C8: ultimoObjetoJsonConSpan y parsearSalidaAgy no reparan nada', () => {
    const texto = `{"veredicto":"CAMBIOS","criterios":[{"id":"C1","cumple":false,"evidencia":"falla"}],"hallazgos":[],"resumen":"\\d roto"} {"archivo":"src/a.js","criterio":"C1","bloqueante":true,"descripcion":"suelto"}`;
    const esperado = {
      archivo: 'src/a.js',
      criterio: 'C1',
      bloqueante: true,
      descripcion: 'suelto',
    };
    const span = ultimoObjetoJsonConSpan(texto);
    assert.deepEqual(span.objeto, esperado);
    assert.equal(span.inicio, texto.lastIndexOf('{"archivo"'));
    assert.equal(span.fin, texto.length - 1);
    assert.deepEqual(parsearSalidaAgy(texto), esperado);
  });

  test('C12: con barras rotas se lee igual que main con el texto bien escapado', () => {
    const c3Roto = `{
  "veredicto": "APROBADO",
  "criterios": [
    { "id": "C1", "cumple": true, "evidencia": "comillas \\" barra \\\\ salto \\n tab \\t slash \\/ unicode \\u00e9 retro \\b form \\f retorno \\r mayus \\u00E9" }
  ],
  "hallazgos": [
    { "archivo": "src/a.js", "criterio": "C1", "bloqueante": false, "descripcion": "regex \\d rota" },
    { "archivo": "src/b.js", "criterio": "C1", "bloqueante": false, "descripcion": "doble \\\\d intacta" }
  ],
  "resumen": "ok"
}`;
    const c3Bien = `{
  "veredicto": "APROBADO",
  "criterios": [
    { "id": "C1", "cumple": true, "evidencia": "comillas \\" barra \\\\ salto \\n tab \\t slash \\/ unicode \\u00e9 retro \\b form \\f retorno \\r mayus \\u00E9" }
  ],
  "hallazgos": [
    { "archivo": "src/a.js", "criterio": "C1", "bloqueante": false, "descripcion": "regex \\\\d rota" },
    { "archivo": "src/b.js", "criterio": "C1", "bloqueante": false, "descripcion": "doble \\\\d intacta" }
  ],
  "resumen": "ok"
}`;

    const c3UzzzzRoto = `{"veredicto":"APROBADO","criterios":[{"id":"C1","cumple":true,"evidencia":"ok"}],"hallazgos":[],"resumen":"literal \\uZZZZ fin"}`;
    const c3UzzzzBien = `{"veredicto":"APROBADO","criterios":[{"id":"C1","cumple":true,"evidencia":"ok"}],"hallazgos":[],"resumen":"literal \\\\uZZZZ fin"}`;
    const c3U12Roto = `{"veredicto":"APROBADO","criterios":[{"id":"C1","cumple":true,"evidencia":"ok"}],"hallazgos":[],"resumen":"literal \\u12"}`;
    const c3U12Bien = `{"veredicto":"APROBADO","criterios":[{"id":"C1","cumple":true,"evidencia":"ok"}],"hallazgos":[],"resumen":"literal \\\\u12"}`;
    const c3D1234Roto = `{"veredicto":"APROBADO","criterios":[{"id":"C1","cumple":true,"evidencia":"ok"}],"hallazgos":[],"resumen":"literal \\d1234 fin"}`;
    const c3D1234Bien = `{"veredicto":"APROBADO","criterios":[{"id":"C1","cumple":true,"evidencia":"ok"}],"hallazgos":[],"resumen":"literal \\\\d1234 fin"}`;

    const c5SinObjetos = 'texto sin ningun objeto';
    const c5ComaFalta = `{"veredicto":"CAMBIOS","criterios":[{"id":"C1","cumple":false,"evidencia":"falla"}] "hallazgos":[]} {"archivo":"src/a.js","criterio":"C1","bloqueante":true,"descripcion":"suelto"}`;
    const c5ComaYDRoto = `{"veredicto":"CAMBIOS","criterios":[{"id":"C1","cumple":false,"evidencia":"regex \\d"}] "hallazgos":[]} {"archivo":"src/a.js","criterio":"C1","bloqueante":true,"descripcion":"suelto"}`;
    const c5ComaYDBien = `{"veredicto":"CAMBIOS","criterios":[{"id":"C1","cumple":false,"evidencia":"regex \\\\d"}] "hallazgos":[]} {"archivo":"src/a.js","criterio":"C1","bloqueante":true,"descripcion":"suelto"}`;
    const c5SinCriteriosRoto = `{"veredicto":"APROBADO","hallazgos":[],"resumen":"con \\d"}`;
    const c5SinCriteriosBien = `{"veredicto":"APROBADO","hallazgos":[],"resumen":"con \\\\d"}`;
    const c5SinHallazgosRoto = `{"veredicto":"APROBADO","criterios":[{"id":"C1","cumple":true,"evidencia":"con \\d"}]}`;
    const c5SinHallazgosBien = `{"veredicto":"APROBADO","criterios":[{"id":"C1","cumple":true,"evidencia":"con \\\\d"}]}`;
    const c5VeredictoRaroRoto = `{"veredicto":"QUIZAS","criterios":[],"hallazgos":[],"resumen":"con \\d"}`;
    const c5VeredictoRaroBien = `{"veredicto":"QUIZAS","criterios":[],"hallazgos":[],"resumen":"con \\\\d"}`;

    const validoAprobado = JSON.stringify({
      veredicto: 'APROBADO',
      criterios: [{ id: 'C1', cumple: true, evidencia: 'ok' }],
      hallazgos: [],
      resumen: 'aprobado valido',
    });
    const validoCambios = JSON.stringify({
      veredicto: 'CAMBIOS',
      criterios: [{ id: 'C1', cumple: false, evidencia: 'falla' }],
      hallazgos: [{ archivo: 'src/a.js', criterio: 'C1', bloqueante: true, descripcion: 'falla real' }],
      resumen: 'cambios validos',
    });
    const c6RotoCambios = `{"veredicto":"CAMBIOS","criterios":[],"hallazgos":[],"resumen":"\\d roto"}`;
    const c6BienCambios = `{"veredicto":"CAMBIOS","criterios":[],"hallazgos":[],"resumen":"\\\\d roto"}`;
    const c6RotoAprobado = `{"veredicto":"APROBADO","criterios":[],"hallazgos":[],"resumen":"\\d aprobado"}`;
    const c6BienAprobado = `{"veredicto":"APROBADO","criterios":[],"hallazgos":[],"resumen":"\\\\d aprobado"}`;
    const c6RotoWrapper = `{"nota":"\\d","final":${validoCambios}}`;
    const c6BienWrapper = `{"nota":"\\\\d","final":${validoCambios}}`;
    const c6RotoAnidado = `{"veredicto":"CAMBIOS","criterios":[],"hallazgos":[],"resumen":"\\d","x":{"veredicto":"APROBADO","criterios":[],"hallazgos":[]}}`;
    const c6BienAnidado = `{"veredicto":"CAMBIOS","criterios":[],"hallazgos":[],"resumen":"\\\\d","x":{"veredicto":"APROBADO","criterios":[],"hallazgos":[]}}`;

    const casos = [
      {
        roto: textoC1({ descripcion2: DESCRIPCION_ROTA }),
        bien: textoC1({ descripcion2: DESCRIPCION_BIEN_ESCAPADA }),
        requeridos: ['C1', 'C2'],
      },
      {
        roto: textoC1({ descripcion3: DESCRIPCION_ROTA }),
        bien: textoC1({ descripcion3: DESCRIPCION_BIEN_ESCAPADA }),
        requeridos: ['C1', 'C2'],
      },
      {
        roto: textoC1({ evidencia1: 'regex \\d en evidencia' }),
        bien: textoC1({ evidencia1: 'regex \\\\d en evidencia' }),
        requeridos: ['C1', 'C2'],
      },
      {
        roto: textoC1({ resumen: 'cierre con \\d roto' }),
        bien: textoC1({ resumen: 'cierre con \\\\d roto' }),
        requeridos: ['C1', 'C2'],
      },
      {
        roto: `salida { del verificador: {"veredicto":"CAMBIOS","criterios":[],"hallazgos":[],"resumen":"\\d"} }`,
        bien: `salida { del verificador: {"veredicto":"CAMBIOS","criterios":[],"hallazgos":[],"resumen":"\\\\d"} }`,
        requeridos: [],
      },
      { roto: textoC2('\\'), bien: textoC2('\\\\'), requeridos: ['C1', 'C2'] },
      { roto: c3Roto, bien: c3Bien, requeridos: ['C1'] },
      { roto: c3UzzzzRoto, bien: c3UzzzzBien, requeridos: ['C1'] },
      { roto: c3U12Roto, bien: c3U12Bien, requeridos: ['C1'] },
      { roto: c3D1234Roto, bien: c3D1234Bien, requeridos: ['C1'] },
      { roto: c5SinObjetos, bien: c5SinObjetos, requeridos: ['C1'] },
      { roto: c5ComaFalta, bien: c5ComaFalta, requeridos: ['C1'] },
      { roto: c5ComaYDRoto, bien: c5ComaYDBien, requeridos: ['C1'] },
      { roto: c5SinCriteriosRoto, bien: c5SinCriteriosBien, requeridos: ['C1'] },
      { roto: c5SinHallazgosRoto, bien: c5SinHallazgosBien, requeridos: ['C1'] },
      { roto: c5VeredictoRaroRoto, bien: c5VeredictoRaroBien, requeridos: ['C1'] },
      {
        roto: `${validoAprobado}\n${c6RotoCambios}`,
        bien: `${validoAprobado}\n${c6BienCambios}`,
        requeridos: [],
      },
      {
        roto: `${c6RotoAprobado}\n${c6RotoCambios}`,
        bien: `${c6BienAprobado}\n${c6BienCambios}`,
        requeridos: [],
      },
      {
        roto: `${c6RotoCambios}\n{"nota":"fin"}`,
        bien: `${c6BienCambios}\n{"nota":"fin"}`,
        requeridos: ['C1'],
      },
      {
        roto: `${validoAprobado}\n${c6RotoWrapper}`,
        bien: `${validoAprobado}\n${c6BienWrapper}`,
        requeridos: ['C1'],
      },
      { roto: c6RotoAnidado, bien: c6BienAnidado, requeridos: [] },
    ];

    for (const { roto, bien, requeridos } of casos) {
      assert.deepEqual(
        validarVeredicto({ response: roto }, requeridos),
        main.validarVeredicto({ response: bien }, requeridos),
      );
    }
  });
});
