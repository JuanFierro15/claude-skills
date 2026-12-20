// Pruebas del verificador del bloque issue-68-salidas: fallos provocados en el traslado.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function git(repo, args) {
  const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', windowsHide: true });
  assert.equal(r.status, 0, r.stderr);
}

const salida = (sesion, texto) => [
  { type: 'text', sessionID: sesion, part: { type: 'text', text: texto } },
  { type: 'step_finish', sessionID: sesion, part: { tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } } } },
];

function correr(t, { escribir, preparar, preload }) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-salidas-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const repo = path.join(raiz, 'repo');
  const bloque = path.join(raiz, 'bloque');
  fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
  fs.mkdirSync(bloque, { recursive: true });
  git(repo, ['init']);
  git(repo, ['config', 'user.name', 'T']);
  git(repo, ['config', 'user.email', 't@example.com']);
  git(repo, ['config', 'core.autocrlf', 'false']);
  fs.writeFileSync(path.join(repo, 'src', 'base.js'), 'x\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-m', 'inicial']);
  preparar?.(repo);
  fs.writeFileSync(path.join(bloque, 'ciclo.json'), JSON.stringify({
    repo,
    implementador: { motor: 'opencode', modelo: 'nan/deepseek-v4-flash#high' },
    verificador: { motor: 'opencode', modelo: 'nan/glm5.3-flash#high' },
    permitidos: ['src/**'],
    pruebasVerificador: 'tests/verif',
    comandoPrueba: 'node -e 0',
    maxCorrecciones: 0,
    timeoutMinutos: 60,
  }));
  fs.writeFileSync(path.join(bloque, 'instruccion.md'), '[MODO EJECUTOR]\n\nx\n');
  fs.writeFileSync(path.join(bloque, 'criterios.md'), '- C1: algo.\n');
  const veredicto = { veredicto: 'APROBADO', criterios: [{ id: 'C1', cumple: true, evidencia: 'ok' }], hallazgos: [], resumen: 'ok' };
  const escenario = path.join(raiz, 'opencode.json');
  fs.writeFileSync(escenario, JSON.stringify([
    { escribir: { 'src/app.js': 'ok\n' }, salida: salida('ses-i', 'listo') },
    { escribir, salida: salida('ses-v', JSON.stringify(veredicto)) },
  ]));
  const env = {
    ...process.env,
    CICLO_OPENCODE: path.join(SCRIPTS, 'pruebas', 'opencode-falso.mjs'),
    OPENCODE_FALSO_ESCENARIO: escenario,
    CICLO_ESTADO_CUOTA: path.join(raiz, 'estado.json'),
    CICLO_PROCESOS_CMD: 'ninguno',
    CICLO_CUPO_NAN: path.join(raiz, 'sin-cupo.json'),
    CLAUDE_CONFIG_DIR: path.join(raiz, 'claude-config'),
  };
  if (preload) {
    const archivo = path.join(raiz, 'preload.mjs');
    fs.writeFileSync(archivo, preload);
    env.NODE_OPTIONS = `--import=${pathToFileURL(archivo).href}`;
  }
  const res = spawnSync(process.execPath, [path.join(SCRIPTS, 'ciclo.mjs'), bloque], { encoding: 'utf8', windowsHide: true, env });
  return { repo, bloque, stderr: res.stderr, resultado: JSON.parse(res.stdout) };
}

const trackedEnSalidas = (repo) => {
  fs.mkdirSync(path.join(repo, 'salidas'));
  fs.writeFileSync(path.join(repo, 'salidas', 'en-head.log'), 'inicial\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-m', 'log']);
};

test('si git status falla, no se mueve un archivo con seguimiento', (t) => {
  const r = correr(t, {
    preparar: trackedEnSalidas,
    escribir: { 'salidas/en-head.log': 'cambiado\n' },
    preload: `
      import cp from 'node:child_process';
      import { syncBuiltinESMExports } from 'node:module';
      const original = cp.spawnSync;
      cp.spawnSync = function (cmd, args, opts) {
        if (cmd === 'git' && args.includes('status') && args.includes('salidas/')) {
          return { status: 128, stdout: Buffer.alloc(0), stderr: Buffer.from('fatal: fallo simulado') };
        }
        return original.apply(this, arguments);
      };
      syncBuiltinESMExports();
    `,
  });
  t.diagnostic(`${r.resultado.estado} ${r.resultado.codigo} movidas=${JSON.stringify(r.resultado.salidasMovidas)}`);
  assert.equal(fs.existsSync(path.join(r.repo, 'salidas', 'en-head.log')), true, 'el archivo con seguimiento salio del repositorio');
  assert.equal(r.resultado.estado, 'ESCALADO');
  assert.equal(r.resultado.codigo, 'VERIFICADOR_FUERA_DE_CARPETA');
  assert.deepEqual(r.resultado.salidasMovidas, []);
});

test('si falla el borrado del original, el motivo nombra la copia que quedo en el destino', (t) => {
  const r = correr(t, {
    escribir: { 'salidas/a.log': 'a\n' },
    preload: `
      import fs from 'node:fs';
      const original = fs.unlinkSync;
      fs.unlinkSync = function (ruta) {
        if (String(ruta).replace(/\\\\/g, '/').endsWith('repo/salidas/a.log')) {
          throw Object.assign(new Error("EPERM: operation not permitted, unlink '" + ruta + "'"), { code: 'EPERM' });
        }
        return original.apply(this, arguments);
      };
    `,
  });
  const copia = path.join(r.bloque, 'salidas', 'raiz-r0-verificador', 'a.log');
  t.diagnostic(`copia=${fs.existsSync(copia)} motivo=${r.resultado.motivo}`);
  assert.equal(r.resultado.codigo, 'VERIFICADOR_FUERA_DE_CARPETA');
  assert.equal(fs.existsSync(copia), true);
  assert.match(r.resultado.motivo, /raiz-r0-verificador/);
});

test('salidas/ con solo una subcarpeta que conserva un ignorado: se deja y el ciclo aprueba', (t) => {
  const r = correr(t, {
    preparar: (repo) => {
      fs.writeFileSync(path.join(repo, '.gitignore'), '*.tmp\n');
      git(repo, ['add', '-A']);
      git(repo, ['commit', '-m', 'ignore']);
      fs.mkdirSync(path.join(repo, 'salidas', 'sub'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'salidas', 'sub', 'viejo.tmp'), 'v\n');
    },
    escribir: { 'salidas/sub/a.log': 'a\n' },
  });
  assert.equal(r.resultado.estado, 'APROBADO', r.stderr);
  assert.equal(fs.existsSync(path.join(r.repo, 'salidas', 'sub', 'viejo.tmp')), true);
});

test('segundo y ultimo archivo con nombres permitidos: se mueven con su ruta', (t) => {
  const r = correr(t, { escribir: { 'salidas/uno.log': '1\n', 'salidas/sub_dos/dos.log': '2\n', 'salidas/z/z/z.log': '3\n' } });
  assert.equal(r.resultado.estado, 'APROBADO', r.stderr);
  const base = path.join(r.bloque, 'salidas', 'raiz-r0-verificador');
  assert.equal(fs.readFileSync(path.join(base, 'sub_dos', 'dos.log'), 'utf8'), '2\n');
  assert.equal(fs.readFileSync(path.join(base, 'z', 'z', 'z.log'), 'utf8'), '3\n');
  assert.equal(fs.existsSync(path.join(r.repo, 'salidas')), false);
});

test('un log nuevo con espacios y tildes escala nombrandolo y no mueve ninguno', (t) => {
  const r = correr(t, { escribir: { 'salidas/uno.log': '1\n', 'salidas/sub dos/año.log': '2\n' } });
  assert.equal(r.resultado.estado, 'ESCALADO');
  assert.equal(r.resultado.codigo, 'VERIFICADOR_FUERA_DE_CARPETA');
  assert.match(r.resultado.motivo, /no cumplen: "salidas\/sub dos\/año\.log"$/);
  assert.equal(fs.readFileSync(path.join(r.repo, 'salidas', 'uno.log'), 'utf8'), '1\n');
  assert.equal(fs.readFileSync(path.join(r.repo, 'salidas', 'sub dos', 'año.log'), 'utf8'), '2\n');
  assert.deepEqual(r.resultado.salidasMovidas, []);
});

test('un archivo con seguimiento y nombre con tilde en salidas/ escala y no se mueve', (t) => {
  const r = correr(t, {
    preparar: (repo) => {
      fs.mkdirSync(path.join(repo, 'salidas'));
      fs.writeFileSync(path.join(repo, 'salidas', 'año.log'), 'inicial\n');
      git(repo, ['add', '-A']);
      git(repo, ['commit', '-m', 'log']);
    },
    escribir: { 'salidas/año.log': 'cambiado\n' },
  });
  assert.equal(r.resultado.codigo, 'VERIFICADOR_FUERA_DE_CARPETA');
  assert.equal(fs.existsSync(path.join(r.repo, 'salidas', 'año.log')), true);
});

test('un archivo de salidas/ quitado con git rm en el turno escala con el motivo de siempre', (t) => {
  const r = correr(t, {
    preparar: trackedEnSalidas,
    escribir: { 'salidas/en-head.log': 'marca\n' },
    preload: `
      import fs from 'node:fs';
      import { spawnSync } from 'node:child_process';
      if (process.argv[1]?.endsWith('opencode-falso.mjs')) {
        process.on('exit', () => {
          if (fs.existsSync('salidas/en-head.log') && fs.readFileSync('salidas/en-head.log', 'utf8') === 'marca\\n') {
            spawnSync('git', ['rm', '-f', '-q', 'salidas/en-head.log']);
          }
        });
      }
    `,
  });
  assert.equal(r.resultado.codigo, 'VERIFICADOR_FUERA_DE_CARPETA');
  assert.equal(r.resultado.motivo, 'el verificador modifico archivos fuera de su carpeta: salidas/en-head.log');
});

test('si falla el borrado del segundo archivo, el motivo nombra su copia y el primero como ya movido', (t) => {
  const r = correr(t, {
    escribir: { 'salidas/a.log': 'a\n', 'salidas/b.log': 'b\n' },
    preload: `
      import fs from 'node:fs';
      const original = fs.unlinkSync;
      fs.unlinkSync = function (ruta) {
        if (String(ruta).replace(/\\\\/g, '/').endsWith('repo/salidas/b.log')) {
          throw Object.assign(new Error('EBUSY: fallo simulado'), { code: 'EBUSY' });
        }
        return original.apply(this, arguments);
      };
    `,
  });
  const copiaB = path.join(r.bloque, 'salidas', 'raiz-r0-verificador', 'b.log').replace(/\\/g, '/');
  assert.equal(r.resultado.motivo, `el verificador modifico archivos fuera de su carpeta: salidas/a.log, salidas/b.log; no se pudieron mover a la carpeta del bloque: EBUSY: fallo simulado; quedo copia en ${copiaB}; ya movidos: salidas/a.log`);
  assert.deepEqual(r.resultado.salidasMovidas.map((m) => m.desde), ['salidas/a.log']);
  assert.deepEqual(r.resultado.archivosVerificador, ['salidas/b.log']);
});
