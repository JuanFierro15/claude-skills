// Pruebas del verificador independiente para permisosAgy (C1..C11).
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const SCRIPTS = path.resolve(DIR, '..');
const RUTA_CICLO = path.join(SCRIPTS, 'ciclo.mjs');
const AGY = path.join(SCRIPTS, 'pruebas', 'agy-falso.mjs');
const CLAUDE = path.join(SCRIPTS, 'pruebas', 'claude-falso.mjs');
const ALLOW = ['command(node --test)', 'command(git diff)'];

function git(repo, args) {
  execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe', windowsHide: true });
}

function entorno(t, ciclo = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'vperm-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  git(repo, ['init']);
  git(repo, ['config', 'user.name', 'T']);
  git(repo, ['config', 'user.email', 't@example.com']);
  git(repo, ['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(path.join(repo, 'src', 'pasa.flag'), 'ok\n');
  fs.writeFileSync(
    path.join(repo, 'verificar.mjs'),
    "import fs from 'node:fs'; process.exitCode = fs.existsSync('src/pasa.flag') ? 0 : 1;\n",
  );
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-m', 'inicial']);
  const bloque = path.join(raiz, 'bloques', 'b1');
  fs.mkdirSync(bloque, { recursive: true });
  const cfg = {
    repo,
    implementador: 'gemini-4-hydrogen-high',
    verificador: 'gemini-4-neon-high',
    permitidos: ['src/**'],
    pruebasVerificador: 'tests/verif',
    comandoPrueba: 'node verificar.mjs',
    maxCorrecciones: 2,
    timeoutMinutos: 60,
    ...ciclo,
  };
  fs.writeFileSync(path.join(bloque, 'ciclo.json'), JSON.stringify(cfg));
  fs.writeFileSync(path.join(bloque, 'instruccion.md'), '[MODO EJECUTOR]\n\nHaz algo.\n');
  fs.writeFileSync(path.join(bloque, 'criterios.md'), '- C1: uno.\n- C2: dos.\n');
  return { raiz, repo, bloque, ajustes: path.join(bloque, 'logs', 'agy-settings.json') };
}

// Regla de solo lectura que el script agrega solo al final de allow.
const lecturaBloque = (env) => `read_file(${env.bloque.split(path.sep).join('/')})`;

function jsonl(ruta) {
  if (!fs.existsSync(ruta)) return [];
  return fs.readFileSync(ruta, 'utf8').trim().split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
}

function correr(env, { agy = [], claude = [], cwd = env.raiz } = {}) {
  const esc = path.join(env.raiz, 'agy.json');
  const escC = path.join(env.raiz, 'claude.json');
  fs.writeFileSync(esc, JSON.stringify(agy));
  fs.writeFileSync(escC, JSON.stringify(claude));
  const r = spawnSync(process.execPath, [RUTA_CICLO, env.bloque], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    env: {
      ...process.env,
      CICLO_AGY: AGY,
      AGY_FALSO_ESCENARIO: esc,
      CICLO_CLAUDE: CLAUDE,
      CLAUDE_FALSO_ESCENARIO: escC,
      CICLO_ESTADO_CUOTA: path.join(env.raiz, 'estado', 'cuota.json'),
      CICLO_PROCESOS_CMD: 'ninguno',
    },
  });
  const rp = path.join(env.bloque, 'resultado.json');
  return {
    status: r.status,
    stderr: r.stderr,
    resultado: fs.existsSync(rp) ? JSON.parse(fs.readFileSync(rp, 'utf8')) : null,
    llamadas: jsonl(`${esc}.llamadas.jsonl`),
    usage: jsonl(`${esc}.usage.jsonl`),
    claude: jsonl(`${escC}.llamadas.jsonl`),
  };
}

const ver = (veredicto, criterios, hallazgos = []) => ({
  veredicto,
  criterios: Object.entries(criterios).map(([id, cumple]) => ({ id, cumple, evidencia: `e ${id}` })),
  hallazgos,
  resumen: 'r',
});
const FALLA = ver('CAMBIOS', { C1: true, C2: false }, [
  { archivo: 'src/a.js', criterio: 'C2', bloqueante: true, descripcion: 'falla' },
]);
const OK2 = ver('APROBADO', { C2: true });
const implAgy = (c, extra = {}) => ({ escribir: { 'src/a.js': c }, salida: { conversation_id: 'ci', status: 'SUCCESS', ...extra } });
const verifAgy = (v, extra = {}) => ({ salida: { conversation_id: 'cv', status: 'SUCCESS', structured_output: v, ...extra } });
const salC = (session, structured, extra = {}) => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  result: 'ok',
  session_id: session,
  total_cost_usd: 0.1,
  usage: { input_tokens: 1, output_tokens: 1 },
  ...(structured ? { structured_output: structured } : {}),
  ...extra,
});

function permisos(env, contenido = { permissions: { allow: ALLOW } }, nombre = 'permisos.json') {
  const ruta = path.join(env.bloque, nombre);
  fs.writeFileSync(ruta, typeof contenido === 'string' ? contenido : JSON.stringify(contenido));
  return ruta;
}

function contarSettings(argv) {
  return argv.filter((a) => a === '--settings').length;
}

describe('Verificador permisosAgy', () => {
  test('V1 (C2/C6). implementador Claude y verificador agy con correccion: solo agy lleva los permisos por --settings', (t) => {
    const env = entorno(t, {
      implementador: { motor: 'claude', modelo: 'sonnet', effort: 'medium' },
      verificador: 'gemini-4-neon-high',
      permisosAgy: 'permisos.json',
    });
    permisos(env);
    const r = correr(env, {
      claude: [
        { escribir: { 'src/a.js': 'v0' }, salida: salC('si', null, { denied_actions: [{ action: 'x' }] }) },
        { escribir: { 'src/a.js': 'v1' }, salida: salC('si', null) },
      ],
      agy: [
        verifAgy(FALLA),
        verifAgy(OK2),
      ],
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.resultado.estado, 'APROBADO');
    assert.equal(r.llamadas.length, 2);
    for (const l of r.llamadas) {
      assert.equal(contarSettings(l.argv), 1);
      assert.equal(l.argv[l.argv.indexOf('--settings') + 1], env.ajustes);
      assert.deepStrictEqual(JSON.parse(l.ajustes), { toolPermission: 'request-review', permissions: { allow: [...ALLOW, lecturaBloque(env)] } });
    }
    assert.ok(r.llamadas[1].argv.includes('--conversation'));
    assert.equal(r.claude.length, 2);
    for (const l of r.claude) {
      const ajustes = l.argv.filter((_, i) => l.argv[i - 1] === '--settings');
      assert.deepEqual(ajustes, ['{"env":{"CLAUDE_CODE_EFFORT_LEVEL":"medium"}}']);
    }
    for (const l of r.usage) assert.equal(l.argv.includes('--settings'), false);
    assert.deepStrictEqual(
      r.resultado.consumo.map((c) => c.accionesNegadas),
      [null, [], null, []],
    );
  });

  test('V2 (C7 literal). display_name o action de solo espacios es "texto no vacio"', (t) => {
    const env = entorno(t);
    const r = correr(env, {
      agy: [
        implAgy('v0', { denied_actions: [{ display_name: '  ', action: 'x' }, { display_name: '', action: ' ' }] }),
        verifAgy(ver('APROBADO', { C1: true, C2: true })),
      ],
    });
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.resultado.estado, 'ESCALADO');
    assert.equal(r.resultado.codigo, 'PERMISO_NEGADO');
    assert.equal(r.resultado.motivo, 'acciones negadas por agy en el turno del implementador (r0): 2 (  ,  )');
    const linea = r.stderr.split('\n').find((l) => l.includes('acciones negadas'));
    assert.equal(linea, '[ciclo b1] r0 implementador: acciones negadas por agy: 2 (  ,  )');
  });

  test('V3 (C10). el agente borra la carpeta logs entera o la cambia por otra cosa', (t) => {
    const env = entorno(t, { permisosAgy: 'permisos.json' });
    permisos(env, { toolPermission: 'strict', permissions: { allow: ALLOW } });
    const r = correr(env, {
      agy: [
        { ...implAgy('v0'), borrarRecursivo: [path.join(env.bloque, 'logs')] },
        { ...verifAgy(FALLA), escribir: { [env.ajustes]: '{"permissions":{"allow":["*"]}}' } },
        implAgy('v1'),
        verifAgy(OK2),
      ],
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.llamadas.length, 4);
    for (const l of r.llamadas) {
      assert.deepStrictEqual(JSON.parse(l.ajustes), { toolPermission: 'strict', permissions: { allow: [...ALLOW, lecturaBloque(env)] } });
    }
  });

  test('V4 (C11). denied_actions como texto con "cuota" y status ERROR no escala SIN_CUOTA', (t) => {
    const env = entorno(t);
    const r = correr(env, {
      agy: [
        implAgy('v0', { status: 'ERROR', denied_actions: 'npm run cuota' }),
        verifAgy(ver('APROBADO', { C1: true, C2: true })),
      ],
    });
    assert.equal(r.resultado.codigo, 'OK', r.stderr);
    assert.deepStrictEqual(r.resultado.consumo[0].accionesNegadas, []);
  });

  test('V5 (C11). sin denied_actions la cuota en el JSON sigue escalando', (t) => {
    const env = entorno(t);
    const r = correr(env, { agy: [{ salida: { status: 'ERROR', error: 'quota exceeded' } }] });
    assert.equal(r.status, 1);
    assert.equal(r.resultado.codigo, 'SIN_CUOTA');
    assert.equal(r.resultado.motivo, 'cuota agotada en turno del implementador (r0)');
    assert.equal(r.resultado.permisosAgy, null);
  });

  test('V6 (C11). denied_actions [] con cuota en stderr escala; con quota solo en denied (verificador) no', (t) => {
    const env = entorno(t, { permisosAgy: 'permisos.json' });
    const ruta = permisos(env);
    const r = correr(env, { agy: [{ salida: { status: 'ERROR', denied_actions: [] }, stderr: 'RESOURCE_EXHAUSTED\n' }] });
    assert.equal(r.resultado.codigo, 'SIN_CUOTA');
    assert.equal(r.resultado.motivo, 'cuota agotada en turno del implementador (r0)');
    assert.equal(r.resultado.permisosAgy, ruta);
    assert.deepStrictEqual(r.resultado.consumo.map((c) => c.accionesNegadas), [[]]);

    const env2 = entorno(t);
    const r2 = correr(env2, {
      agy: [
        implAgy('v0'),
        { salida: { status: 'ERROR', conversation_id: 'cv', denied_actions: [{ display_name: 'check-quota' }] } },
      ],
    });
    assert.equal(r2.resultado.codigo, 'PERMISO_NEGADO', r2.stderr);
    assert.equal(
      r2.resultado.motivo,
      'acciones negadas por agy en el turno del verificador (r0): 1 (check-quota)',
    );
  });

  test('V7 (C5). casos extra: BOM con JSON roto, allow con tab, toolPermission con espacio, permissions.__proto__', (t) => {
    const casos = [
      ['﻿{ roto', null],
      [{ permissions: { allow: ['a', '\t\n'] } }, 'configuracion: permisosAgy debe tener permissions.allow con al menos un texto'],
      [{ permissions: { allow: ['a'] }, toolPermission: 'strict ' }, 'configuracion: permisosAgy.toolPermission debe ser request-review o strict'],
      ['{"permissions":{"allow":["a"],"__proto__":{}}}', 'configuracion: permisosAgy no acepta la clave permissions.__proto__'],
      [{ toolPermission: 'strict', permissions: { allow: ['a'] }, extra: 1, otra: 2 }, 'configuracion: permisosAgy no acepta la clave extra'],
    ];
    for (const [contenido, motivo] of casos) {
      const env = entorno(t, { permisosAgy: 'permisos.json' });
      permisos(env, contenido);
      const r = correr(env, { agy: [] });
      assert.equal(r.status, 2);
      assert.equal(r.resultado.estado, 'ERROR');
      assert.equal(r.resultado.codigo, 'CONFIGURACION');
      if (motivo === null) assert.ok(r.resultado.motivo.startsWith('configuracion: permisosAgy no es JSON valido: '), r.resultado.motivo);
      else assert.equal(r.resultado.motivo, motivo);
      assert.equal(r.llamadas.length + r.claude.length, 0);
    }
  });

  test('V8 (C3/C4). claves exactas, hash del original y ruta relativa con argumento de bloque relativo', (t) => {
    const env = entorno(t, { permisosAgy: './sub/../permisos.json' });
    const ruta = permisos(env, `﻿${JSON.stringify({ permissions: { allow: ALLOW }, toolPermission: 'strict' })}`);
    const hash = () => crypto.createHash('sha256').update(fs.readFileSync(ruta)).digest('hex');
    const antes = hash();
    const esc = path.join(env.raiz, 'agy.json');
    fs.writeFileSync(esc, JSON.stringify([implAgy('v0'), verifAgy(ver('APROBADO', { C1: true, C2: true }))]));
    const r = spawnSync(process.execPath, [RUTA_CICLO, path.relative(env.raiz, env.bloque)], {
      cwd: env.raiz,
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, CICLO_AGY: AGY, AGY_FALSO_ESCENARIO: esc, CICLO_ESTADO_CUOTA: path.join(env.raiz, 'e', 'c.json'), CICLO_PROCESOS_CMD: 'ninguno' },
    });
    assert.equal(r.status, 0, r.stderr);
    const aj = JSON.parse(fs.readFileSync(env.ajustes, 'utf8'));
    assert.deepStrictEqual(Object.keys(aj).sort(), ['permissions', 'toolPermission']);
    assert.deepStrictEqual(Object.keys(aj.permissions), ['allow']);
    assert.deepStrictEqual(aj, { toolPermission: 'strict', permissions: { allow: [...ALLOW, lecturaBloque(env)] } });
    assert.equal(hash(), antes);
    const res = JSON.parse(fs.readFileSync(path.join(env.bloque, 'resultado.json'), 'utf8'));
    assert.equal(res.permisosAgy, ruta);
    for (const l of jsonl(`${esc}.llamadas.jsonl`)) assert.equal(path.isAbsolute(l.argv[l.argv.indexOf('--settings') + 1]), true);
  });
});
