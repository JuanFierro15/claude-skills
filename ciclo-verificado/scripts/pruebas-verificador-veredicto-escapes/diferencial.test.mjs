// Pruebas del verificador (issue #67): el texto con barras rotas debe leerse igual
// que el mismo texto bien escapado. El oraculo usa parsearSalidaAgy, que este
// cambio no toca: es la lectura sin reparar.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  parsearSalidaAgy,
  repararBarrasJson,
  validarVeredicto,
} from '../lib/veredicto.mjs';

const B = '\\';

function sinReparar(texto, ids) {
  return validarVeredicto({ response: parsearSalidaAgy(texto) ?? undefined }, ids);
}

// [como lo escribe el verificador, como deberia haberlo escrito]
const ATOMOS = [
  ['a', 'a'], [' ', ' '], ['{', '{'], ['}', '}'], ['[', '['], [',', ','], [':', ':'], ['é', 'é'],
  [`${B}"`, `${B}"`], [`${B}${B}`, `${B}${B}`], [`${B}/`, `${B}/`], [`${B}b`, `${B}b`],
  [`${B}f`, `${B}f`], [`${B}n`, `${B}n`], [`${B}r`, `${B}r`], [`${B}t`, `${B}t`],
  [`${B}u00e9`, `${B}u00e9`], [`${B}uABCF`, `${B}uABCF`],
  [`${B}d`, `${B}${B}d`], [`${B}x07`, `${B}${B}x07`], [`${B} `, `${B}${B} `],
  [`${B}uZZZZ`, `${B}${B}uZZZZ`], [`${B}u12`, `${B}${B}u12`], [`${B}u123g`, `${B}${B}u123g`],
  [`${B}U0041`, `${B}${B}U0041`], [`${B}${B}${B}d`, `${B}${B}${B}${B}d`],
  [`${B}{`, `${B}${B}{`], [`${B}}`, `${B}${B}}`],
];

function generador(semilla) {
  let s = semilla;
  const azar = (n) => {
    s = (s * 48271) % 2147483647;
    return s % n;
  };
  const elegir = (l) => l[azar(l.length)];

  const cadena = () => {
    let roto = '';
    let bien = '';
    const n = azar(5);
    for (let i = 0; i < n; i += 1) {
      const [r, b] = elegir(ATOMOS);
      roto += r;
      bien += b;
    }
    return [`"${roto}"`, `"${bien}"`];
  };
  const unir = (...partes) => [
    partes.map((p) => (typeof p === 'string' ? p : p[0])).join(''),
    partes.map((p) => (typeof p === 'string' ? p : p[1])).join(''),
  ];
  const coma = () => (azar(25) === 0 ? ' ' : ',');
  const veredicto = () =>
    unir(
      '{"veredicto":', elegir(['"APROBADO"', '"CAMBIOS"', '"OTRO"']),
      coma(), '"criterios":[{"id":"C1","cumple":', elegir(['true', 'false']), ',"evidencia":', cadena(), '}]',
      coma(), '"hallazgos":[{"archivo":"a","bloqueante":false,"descripcion":', cadena(), '}]',
      coma(), '"resumen":', cadena(), '}',
    );
  const objeto = (nivel) => {
    const tipo = azar(nivel > 1 ? 2 : 4);
    if (tipo === 0) return unir('{"nota":', cadena(), '}');
    if (tipo === 1) return veredicto();
    if (tipo === 2) return unir('{"nota":', cadena(), coma(), '"final":', objeto(nivel + 1), '}');
    return unir('{"x":', objeto(nivel + 1), coma(), '"y":', objeto(nivel + 1), '}');
  };
  return () => {
    const partes = [];
    const n = 1 + azar(3);
    for (let i = 0; i < n; i += 1) {
      partes.push(elegir(['', '', '\n', ' log { ', ' } ', ' "cita" ', ' [1] ', ` C:${B}temp${B}x `, '```json\n', '  ']));
      partes.push(objeto(0));
    }
    partes.push(elegir(['', '', ' fin', ' {', ' }', '\n```']));
    let [roto, bien] = unir(...partes);
    if (azar(8) === 0) {
      const corte = azar(12);
      roto = roto.slice(0, roto.length - corte);
      bien = bien.slice(0, bien.length - corte);
    }
    return [roto, bien];
  };
}

describe('verificador: diferencial de barras rotas', () => {
  test('40000 textos al azar se leen igual que bien escapados', () => {
    const siguiente = generador(20261220);
    let rotos = 0;
    let validos = 0;
    for (let i = 0; i < 40000; i += 1) {
      const [roto, bien] = siguiente();
      if (roto !== bien) rotos += 1;
      const real = validarVeredicto({ response: roto }, ['C1']);
      if (real.valido && roto !== bien) validos += 1;
      assert.deepStrictEqual(real, sinReparar(bien, ['C1']), JSON.stringify({ i, roto, bien }));
    }
    assert.ok(rotos > 10000, String(rotos));
    assert.ok(validos > 2000, String(validos));
  });

  test('cada escape valido queda igual y cada caracter invalido se duplica', () => {
    const validos = ['"', B, '/', 'b', 'f', 'n', 'r', 't'];
    for (const c of validos) {
      assert.equal(repararBarrasJson(`"${B}${c}"`), `"${B}${c}"`, c);
    }
    for (let codigo = 32; codigo < 127; codigo += 1) {
      const c = String.fromCharCode(codigo);
      if (validos.includes(c)) continue;
      assert.equal(repararBarrasJson(`"${B}${c}"`), `"${B}${B}${c}"`, c);
    }
    for (const hex of ['0000', '9999', 'aaaa', 'ffff', 'AAAA', 'FFFF', '0aF9']) {
      assert.equal(repararBarrasJson(`"${B}u${hex}"`), `"${B}u${hex}"`, hex);
    }
    for (const mal of ['', '1', '12', '123', 'g000', '000g', 'G000', ' 000', '/000', ':000', '@000', '`000']) {
      assert.equal(repararBarrasJson(`"${B}u${mal}"`), `"${B}${B}u${mal}"`, mal);
    }
  });

  test('texto cortado justo despues de una barra no se cuelga', () => {
    assert.equal(repararBarrasJson(`"abc${B}`), `"abc${B}${B}`);
    assert.deepStrictEqual(validarVeredicto({ response: `{"a":"${B}` }, []), {
      valido: false,
      motivo: 'sin JSON',
    });
  });

  test('un arreglo de nivel superior con barras rotas toma su ultimo objeto', () => {
    const v = (e) => `{"veredicto":"${e}","criterios":[],"hallazgos":[],"resumen":"${B}d"}`;
    const res = validarVeredicto({ response: `[${v('APROBADO')},${v('CAMBIOS')}]` }, []);
    assert.equal(res.veredicto.veredicto, 'CAMBIOS');
    assert.equal(res.veredicto.resumen, `${B}d`);
  });
});
