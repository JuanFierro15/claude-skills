import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { procesar } from '../suite-en-github.mjs';

const DENY_SUITE = 'GitHub Actions ya corre la suite completa en este PR. En el PC corre solo las pruebas de lo que cambió.';

const carpeta = mkdtempSync(join(tmpdir(), 'verif-heredoc-r1-'));
mkdirSync(join(carpeta, '.git'));
mkdirSync(join(carpeta, '.github', 'workflows'), { recursive: true });
writeFileSync(join(carpeta, 'package.json'), JSON.stringify({ scripts: { test: 'vitest' } }));
writeFileSync(join(carpeta, '.github', 'workflows', 'ci.yml'), 'on:\n  pull_request:\njobs:\n  a:\n    steps:\n      - run: npm test\n');
test.after(() => rmSync(carpeta, { recursive: true, force: true }));

function rechazaSuite(command) {
  const ejecutarGh = (args) => ({
    status: 0,
    stderr: '',
    stdout: JSON.stringify(args[1] === 'view' ? { number: 22, state: 'OPEN' } : [{ name: 'pruebas', bucket: 'pass', workflow: 'CI' }]),
  });
  const salida = procesar({ tool_name: 'Bash', tool_input: { command }, cwd: carpeta }, { ejecutarGh, env: {} });
  assert.notEqual(salida, '', `sin revisión:\n${command}`);
  const h = JSON.parse(salida).hookSpecificOutput;
  assert.equal(h.permissionDecision, 'deny', command);
  assert.equal(h.permissionDecisionReason, DENY_SUITE, command);
}

// 3997c1e los rechaza y bash ejecuta la suite. El cuerpo quitado trae el inicio
// de un envoltorio, y otro texto igual va después, fuera del cuerpo.
for (const [nombre, comando] of Object.entries({
  'en una línea posterior': `cat > a.md <<'EOF'\n -c "\nEOF\necho ' -c "'\nbash -c "npm test"`,
  'en la cabecera del segundo heredoc': `cat > a.md <<'EOF'\n -c "\nEOF\ncat > 'x -c "y.md' <<'EOF'\nz\nEOF\nbash -c "npm test"`,
  'con comillas simples': `cat > a.md <<'EOF'\n -c '\nEOF\necho " -c '"\nbash -c 'npm test'`,
})) {
  test(`C2: un envoltorio en el cuerpo del heredoc y otro ${nombre} no ocultan la suite`, () => rechazaSuite(comando));
}
