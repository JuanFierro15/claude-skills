// Entre Opus y Sonnet, Opus implementa y Sonnet verifica: el par al reves no
// corre nunca, en ninguno de los tres lugares de ciclo.json de donde sale un par.
// Y los dos corren siempre en effort medium.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { validarYLeerConfiguracion } from './lib/config.mjs';

const CICLO = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ciclo.mjs');
const claude = (modelo) => ({ motor: 'claude', modelo, effort: 'medium' });
const opencode = (modelo) => ({ motor: 'opencode', modelo });
const DEEPSEEK = opencode('nan/deepseek-v4-flash#high');
const GLM = opencode('nan/glm5.3-flash#high');
const regla = (campos) =>
  `configuracion: ${campos}: Sonnet no implementa con Opus verificando; Opus implementa y Sonnet verifica`;

let raiz;
let repo;
let bloque;

before(() => {
  raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'par-claude-'));
  repo = path.join(raiz, 'repo');
  bloque = path.join(raiz, 'bloque');
  fs.mkdirSync(repo);
  fs.mkdirSync(bloque);
  const git = (...args) => execFileSync('git', args, { cwd: repo, windowsHide: true });
  git('init', '-q');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'base');
  fs.writeFileSync(path.join(bloque, 'instruccion.md'), '[MODO EJECUTOR]\nhacer algo\n');
  fs.writeFileSync(path.join(bloque, 'criterios.md'), '- C1: algo pasa\n');
});

after(() => fs.rmSync(raiz, { recursive: true, force: true }));

function escribir(ciclo) {
  const datos = { repo, permitidos: ['src/**'], comandoPrueba: 'node -v', ...ciclo };
  fs.writeFileSync(path.join(bloque, 'ciclo.json'), JSON.stringify(datos));
}

function validar(ciclo) {
  escribir(ciclo);
  return validarYLeerConfiguracion(bloque, 'bloque');
}

// Los tres lugares de donde sale un par, con el nombre que da el motivo.
const LUGARES = [
  ['implementador y verificador', (i, v) => ({ implementador: i, verificador: v })],
  ['respaldo', (i, v) => ({ implementador: DEEPSEEK, verificador: GLM, respaldo: { implementador: i, verificador: v } })],
  ['implementador y respaldoVerificador', (i, v) => ({ implementador: i, verificador: GLM, respaldoVerificador: v })],
];

describe('par de Opus y Sonnet', () => {
  for (const [campos, armar] of LUGARES) {
    test(`${campos}: rechaza a Sonnet implementando con Opus verificando, se escriba como se escriba`, () => {
      const nombres = [
        ['sonnet', 'opus'],
        ['claude-sonnet-5-6', 'claude-opus-5-6'],
        ['SONNET', 'Opus'],
        ['claude-sonnet-5-6[1m]', 'opus'],
        ['sonnet', 'us.anthropic.claude-opus-5-6'],
      ];
      for (const [i, v] of nombres) {
        assert.deepEqual(validar(armar(claude(i), claude(v))), { ok: false, motivo: regla(campos) }, `${i} > ${v}`);
      }
    });

    test(`${campos}: acepta a Opus implementando con Sonnet verificando`, () => {
      const r = validar(armar(claude('opus'), claude('sonnet')));
      assert.equal(r.ok, true, r.motivo);
    });

    test(`${campos}: rechaza un nombre de Claude que no dice que modelo corre`, () => {
      for (const alias of ['opusplan', 'default', 'best', 'opus-sonnet']) {
        for (const [i, v] of [[alias, 'opus'], ['sonnet', alias]]) {
          const r = validar(armar(claude(i), claude(v)));
          assert.equal(r.ok, false, `${i} > ${v}`);
          assert.match(r.motivo, /^configuracion: modelo de [\w.]+ debe nombrar opus, sonnet, haiku o fable$/);
        }
      }
    });
  }

  test('el motor no cambia la regla', () => {
    for (const [i, v] of [
      [opencode('anthropic/claude-sonnet-5-6#medium'), claude('opus')],
      [claude('sonnet'), opencode('anthropic/claude-opus-5-6')],
      ['Claude Sonnet 5.5', 'Claude Opus 5.5'],
    ]) {
      assert.deepEqual(validar({ implementador: i, verificador: v }), {
        ok: false,
        motivo: regla('implementador y verificador'),
      });
    }
  });

  test('los demas pares siguen valiendo', () => {
    for (const [i, v] of [
      [DEEPSEEK, GLM],
      [DEEPSEEK, claude('sonnet')],
      [DEEPSEEK, claude('opus')],
      [claude('sonnet'), GLM],
      [claude('sonnet'), claude('haiku')],
      [claude('fable'), claude('opus')],
      [opencode('openai/gpt-6.1-sol#medium'), claude('opus')],
    ]) {
      const r = validar({ implementador: i, verificador: v });
      assert.equal(r.ok, true, `${JSON.stringify([i, v])}: ${r.motivo}`);
    }
  });

  // El campo de cada rol, como lo nombra el motivo.
  const ROLES = [
    ['implementador', (r) => ({ implementador: r, verificador: GLM })],
    ['verificador', (r) => ({ implementador: DEEPSEEK, verificador: r })],
    ['respaldo.implementador', (r) => ({ implementador: DEEPSEEK, verificador: GLM, respaldo: { implementador: r, verificador: claude('haiku') } })],
    ['respaldo.verificador', (r) => ({ implementador: DEEPSEEK, verificador: GLM, respaldo: { implementador: claude('haiku'), verificador: r } })],
    ['respaldoVerificador', (r) => ({ implementador: DEEPSEEK, verificador: GLM, respaldoVerificador: r })],
  ];
  const leer = (config, campo) => campo.split('.').reduce((o, c) => o[c], config);

  for (const [campo, armar] of ROLES) {
    test(`${campo}: Opus y Sonnet solo corren en medium`, () => {
      for (const modelo of ['opus', 'sonnet', 'claude-opus-5-6', 'Claude-Sonnet-5-6[1m]']) {
        for (const effort of ['low', 'high', 'xhigh', 'max']) {
          assert.deepEqual(validar(armar({ motor: 'claude', modelo, effort })), {
            ok: false,
            motivo: `configuracion: effort de ${campo} debe ser medium: Opus y Sonnet no corren en otro`,
          }, `${modelo} ${effort}`);
        }
        for (const rol of [{ effort: 'medium' }, { effort: null }, {}]) {
          const r = validar(armar({ motor: 'claude', modelo, ...rol }));
          assert.equal(r.ok, true, r.motivo);
          assert.equal(leer(r.config, campo).effort, 'medium', `${modelo} ${JSON.stringify(rol)}`);
        }
      }
    });

    test(`${campo}: Haiku y Fable conservan el effort que se pida`, () => {
      const otro = campo.startsWith('respaldo.') ? 'fable' : 'haiku';
      const r = validar(armar({ motor: 'claude', modelo: otro, effort: 'high' }));
      assert.equal(r.ok, true, r.motivo);
      assert.equal(leer(r.config, campo).effort, 'high');
      assert.equal(leer(validar(armar({ motor: 'claude', modelo: otro })).config, campo).effort, null);
    });
  }

  test('cada turno fija su effort por encima del entorno y de los settings.json', () => {
    const registro = path.join(raiz, 'turnos.jsonl');
    const falso = path.join(raiz, 'registra.mjs');
    fs.writeFileSync(falso, `import fs from 'node:fs';
const a = process.argv;
fs.appendFileSync(${JSON.stringify(registro)}, JSON.stringify([a[a.indexOf('--model') + 1], a[a.indexOf('--effort') + 1], JSON.parse(a[a.indexOf('--settings') + 1])]) + '\\n');
const v = { veredicto: 'APROBADO', criterios: [{ id: 'C1', cumple: true, evidencia: 'e' }], hallazgos: [], resumen: 'r' };
console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: 's', structured_output: v }));
`);
    escribir({ implementador: { motor: 'claude', modelo: 'opus' }, verificador: claude('sonnet') });
    const r = spawnSync(process.execPath, [CICLO, bloque], {
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, CICLO_CLAUDE: falso, CICLO_ESTADO_CUOTA: path.join(raiz, 'cuota.json'), CICLO_PROCESOS_CMD: 'ninguno' },
    });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const turnos = fs.readFileSync(registro, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    const ajustes = { env: { CLAUDE_CODE_EFFORT_LEVEL: 'medium' } };
    assert.deepEqual(turnos, [['opus', 'medium', ajustes], ['sonnet', 'medium', ajustes]]);
  });

  test('el ciclo termina con codigo 2 y no lanza a nadie', () => {
    const huella = path.join(raiz, 'lanzado.txt');
    const falso = path.join(raiz, 'agente.mjs');
    fs.writeFileSync(falso, `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(huella)}, 'x');\n`);
    const correr = () =>
      spawnSync(process.execPath, [CICLO, bloque], {
        encoding: 'utf8',
        windowsHide: true,
        env: {
          ...process.env,
          CICLO_CLAUDE: falso,
          CICLO_OPENCODE: falso,
          CICLO_AGY: falso,
          CICLO_CUPO_NAN: path.join(raiz, 'sin-cupo.json'),
          CICLO_ESTADO_CUOTA: path.join(raiz, 'cuota.json'),
          CICLO_PROCESOS_CMD: 'ninguno',
        },
      });
    for (const [campos, armar] of LUGARES) {
      escribir(armar(claude('sonnet'), claude('opus')));
      const r = correr();
      assert.equal(r.status, 2, r.stderr);
      const resultado = JSON.parse(fs.readFileSync(path.join(bloque, 'resultado.json'), 'utf8'));
      assert.equal(resultado.codigo, 'CONFIGURACION');
      assert.equal(resultado.motivo, regla(campos));
      assert.equal(fs.existsSync(huella), false);
    }
    // Control: con el par permitido el mismo agente falso si se lanza.
    escribir(LUGARES[0][1](claude('opus'), claude('sonnet')));
    assert.notEqual(correr().status, 2);
    assert.equal(fs.existsSync(huella), true);
  });
});
