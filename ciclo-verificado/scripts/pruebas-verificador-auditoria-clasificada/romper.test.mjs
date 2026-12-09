// Intentos de rompimiento adicionales del verificador: bordes, repetidos y
// casos que los criterios no nombran.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { auditarAccesosOpencode } from '../ciclo.mjs';

const DIR_AQUI = path.dirname(fileURLToPath(import.meta.url));

const REPO = 'C:/Users/ana/Mis Proyectos/app';
const BLOQUE = 'C:/Users/ana/plan/bloques/b1';
const TEMP1 = 'C:/Users/ana/AppData/Local/Temp';
const TEMP2 = 'C:/Users/ana/.local/share/opencode';
const BASE = { repo: REPO, bloqueDir: BLOQUE, temporales: [TEMP1, TEMP2] };

function evento(tool, input, estado = {}) {
  return {
    type: 'tool_use',
    sessionID: 's',
    part: { type: 'tool', tool, state: { status: 'completed', input, output: 'ok', ...estado } },
  };
}

const auditar = (eventos, alcance = BASE) => auditarAccesosOpencode(eventos, alcance);
const comando = (command, input = {}, estado = {}, alcance = BASE) =>
  auditar([evento('bash', { command, ...input }, estado)], alcance);
const clases = (accesos) => accesos.map((a) => a.clase);

describe('verificador rompe: orden, repetidos y bordes', () => {
  test('el orden de la lista es el de los eventos: primero, segundo y ultimo', () => {
    const accesos = auditar([
      evento('read', { filePath: `${REPO}/src/primero.js` }),
      evento('read', { filePath: `${TEMP1}/segundo.log` }),
      evento('read', { filePath: 'C:/otra/ultimo.txt' }),
      evento('read', { filePath: `${REPO}/src/dentro.js` }),
    ]);
    assert.deepEqual(accesos.map((a) => [a.detalle, a.clase]), [
      [`${TEMP1}/segundo.log`, 'temporal'],
      ['C:/otra/ultimo.txt', 'fuera'],
    ]);
  });

  test('la misma llamada repetida se informa dos veces', () => {
    const accesos = auditar([
      evento('read', { filePath: 'C:/otra/x' }),
      evento('read', { filePath: 'C:/otra/x' }),
      evento('read', { filePath: 'C:/otra/x' }),
    ]);
    assert.equal(accesos.length, 3);
    assert.deepEqual(clases(accesos), ['fuera', 'fuera', 'fuera']);
  });

  test('mv y cp llevan la marca de escritura con cualquiera de sus rutas fuera', () => {
    // mv: la primera ruta dentro, la segunda fuera: escribe fuera.
    assert.deepEqual(comando('mv src/a ../../otra/b', { workdir: REPO }).map((a) => a.escritura), [true]);
    // mv con la ultima ruta dentro y la primera fuera tambien escribe.
    assert.deepEqual(comando('mv ../../otra/a src/b', { workdir: REPO }).map((a) => a.escritura), [true]);
    // cp: siempre marca escritura, tambien cuando el origen es de fuera.
    assert.deepEqual(comando('cp ../../otra/a src/b', { workdir: REPO }).map((a) => a.escritura), [true]);
  });

  test('cp --target-directory= y tee con varias rutas', () => {
    assert.deepEqual(comando('cp --target-directory=../../otra src/a.txt', { workdir: REPO }).map((a) => a.escritura), [
      true,
    ]);
    assert.deepEqual(comando('tee src/a.txt ../../otra/b.txt', { workdir: REPO }).map((a) => a.escritura), [true]);
  });

  test('negado sin distinguir mayusculas y con el temporal y fuera a la vez', () => {
    assert.deepEqual(
      clases(auditar([evento('read', { filePath: `${REPO}/src/a.js` }, {
        status: 'error',
        error: 'PERMISSION DENIED',
      })])),
      ['negado'],
    );
    // Un negado que toca fuera y temporal a la vez es fuera con negado.
    const mezcla = comando(`cat "${TEMP1}/a.log" ../../otra/x`, { workdir: REPO }, {
      status: 'error',
      error: 'Permission denied',
    });
    assert.deepEqual(mezcla.map((a) => [a.clase, a.negado]), [['fuera', true]]);
  });

  test('tilde de otro usuario es fuera y la del propio usuario tambien', () => {
    assert.deepEqual(clases(comando('cat ~usuario/x', { workdir: REPO })), ['fuera']);
    assert.deepEqual(clases(comando('cat ~/secreto', { workdir: REPO })), ['fuera']);
  });

  test('la carpeta exacta de cada temporal cuenta y una vecina no', () => {
    assert.deepEqual(clases(auditar([evento('read', { filePath: TEMP1 })])), ['temporal']);
    assert.deepEqual(clases(auditar([evento('read', { filePath: TEMP2 })])), ['temporal']);
    assert.deepEqual(clases(auditar([evento('read', { filePath: `${TEMP1}2/x` })])), ['fuera']);
    assert.deepEqual(clases(auditar([evento('read', { filePath: `${TEMP2}-viejo/x` })])), ['fuera']);
  });

  test('un webfetch negado sigue siendo fuera', () => {
    assert.deepEqual(
      auditar([evento('webfetch', { url: 'https://ejemplo.test' }, {
        status: 'error',
        error: 'Permission denied',
      })]).map((a) => [a.clase, a.negado, a.escritura]),
      [['fuera', true, false]],
    );
  });

  test('heredoc: el cuerpo tambien se lee y nada queda oculto', () => {
    // El diseno nuevo no quita el cuerpo del heredoc: se analiza como texto del
    // comando, asi que lo que sale dentro tambien se informa.
    assert.deepEqual(
      clases(comando("cat <<'EOF'\n  EOF\ncat ../../otra/b")),
      ['fuera'],
    );
    assert.deepEqual(
      clases(comando("cat <<'EOF'\ncat C:/otra/a\nEOF\ncat <<'FIN'\nbody\nFIN\ncat ../../otra/b")),
      ['fuera'],
    );
    assert.deepEqual(
      clases(comando("cat <<'EOF'\ncat C:/otra/a\nEOF\ncat <<'FIN'\ncat ../../otra/b\nFIN")),
      ['fuera'],
    );
  });

  test('una variable del temporal sola no es una ruta y va a su clase', () => {
    assert.deepEqual(clases(comando('echo $TMPDIR')), ['variable']);
    assert.deepEqual(clases(comando('cat $TMPDIR/x')), ['variable']);
    assert.deepEqual(comando('git status'), []);
  });

  test('par de Claude Code: las cuatro listas vacias y sin lineas de auditoria', () => {
    const rutaClaudeFalso = path.join(DIR_AQUI, '..', 'pruebas', 'claude-falso.mjs');
    const rutaCiclo = path.join(DIR_AQUI, '..', 'ciclo.mjs');
    const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'verif-rompe-claude-'));
    try {
      const repo = path.join(raiz, 'repo');
      fs.mkdirSync(repo, { recursive: true });
      execFileSync('git', ['-C', repo, 'init'], { stdio: 'ignore' });
      execFileSync('git', ['-C', repo, 'config', 'user.name', 'T'], { stdio: 'ignore' });
      execFileSync('git', ['-C', repo, 'config', 'user.email', 't@t.test'], { stdio: 'ignore' });
      fs.writeFileSync(path.join(repo, 'verificar.mjs'), "console.log('PRUEBA_OK');\n", 'utf8');
      fs.mkdirSync(path.join(repo, 'src'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'src', 'a.js'), 'ok\n', 'utf8');
      execFileSync('git', ['-C', repo, 'add', '-A'], { stdio: 'ignore' });
      execFileSync('git', ['-C', repo, 'commit', '-m', 'i'], { stdio: 'ignore' });
      const bloque = path.join(raiz, 'bloques', 'b-claude');
      fs.mkdirSync(bloque, { recursive: true });
      const cicloConfig = {
        repo,
        implementador: { motor: 'claude', modelo: 'opus' },
        verificador: { motor: 'claude', modelo: 'sonnet' },
        permitidos: ['src/**'],
        pruebasVerificador: 'tests/verif',
        comandoPrueba: 'node verificar.mjs',
        maxCorrecciones: 2,
        timeoutMinutos: 60,
      };
      fs.writeFileSync(path.join(bloque, 'ciclo.json'), JSON.stringify(cicloConfig, null, 2), 'utf8');
      fs.writeFileSync(path.join(bloque, 'instruccion.md'), '[MODO EJECUTOR]\n\nImplementa.\n', 'utf8');
      fs.writeFileSync(
        path.join(bloque, 'criterios.md'),
        '- C1: algo.\n- C2: algo.\n- C3: algo.\n',
        'utf8',
      );
      const escenario = path.join(raiz, 'claude.json');
      const salidaClaude = (extras) => ({
        type: 'result',
        subtype: 'success',
        is_error: false,
        api_error_status: null,
        result: 'ok',
        session_id: 's',
        total_cost_usd: 0.2,
        usage: { input_tokens: 2, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 8 },
        ...extras,
      });
      const veredicto = {
        veredicto: 'APROBADO',
        criterios: [
          { id: 'C1', cumple: true, evidencia: 'ok' },
          { id: 'C2', cumple: true, evidencia: 'ok' },
          { id: 'C3', cumple: true, evidencia: 'ok' },
        ],
        hallazgos: [],
        resumen: 'ok',
      };
      fs.writeFileSync(
        escenario,
        JSON.stringify([
          { escribir: { 'src/app.js': 'ok\n' }, salida: salidaClaude({ session_id: 'sess-i' }) },
          { salida: salidaClaude({ session_id: 'sess-v', structured_output: veredicto }) },
        ], null, 2),
        'utf8',
      );
      const res = spawnSync(process.execPath, [rutaCiclo, bloque], {
        encoding: 'utf8',
        windowsHide: true,
        env: {
          ...process.env,
          CICLO_CLAUDE: rutaClaudeFalso,
          CLAUDE_FALSO_ESCENARIO: escenario,
          CICLO_PROCESOS_CMD: 'ninguno',
          CICLO_CUPO_NAN: path.join(raiz, 'sin-cupo-nan.json'),
        },
      });
      assert.equal(res.status, 0, res.stderr);
      const resultado = JSON.parse(fs.readFileSync(path.join(bloque, 'resultado.json'), 'utf8'));
      assert.deepEqual(resultado.accesosFuera, []);
      assert.deepEqual(resultado.accesosTemporal, []);
      assert.deepEqual(resultado.accesosNegados, []);
      assert.deepEqual(resultado.accesosVariable, []);
      assert.equal(res.stderr.includes('auditoria:'), false);
    } finally {
      fs.rmSync(raiz, { recursive: true, force: true });
    }
  });

  test('una ruta del bloque con subcarpetas y el repo con barras mezcladas', () => {
    assert.deepEqual(auditar([evento('read', { filePath: `${BLOQUE}/salidas/x.md` })]), []);
    assert.deepEqual(
      auditar([evento('read', { filePath: 'C:\\Users\\ana\\Mis Proyectos\\app\\src\\x.ts' })]),
      [],
    );
  });
});
