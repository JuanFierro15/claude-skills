import test from 'node:test';
import assert from 'node:assert/strict';
import { procesar } from '../suite-en-github.mjs';

const MOTIVO_FUSION = 'Escribe la fusión sola y completa: gh pr merge <número> -R <dueño>/<repo> --merge. Si antes hay un push, va en otro comando.';
const rechaza = (command) => {
  const salida = procesar({ tool_name: 'Bash', tool_input: { command } }, { env: { CICLO_TURNO: '1' }, ejecutarGh: () => assert.fail('llamó a gh') });
  assert.notEqual(salida, '', command);
  const h = JSON.parse(salida).hookSpecificOutput;
  assert.equal(h.permissionDecision, 'deny', command);
  assert.equal(h.permissionDecisionReason, MOTIVO_FUSION, command);
};

test('C4: un \\r en cualquier parte hace que el heredoc se revise entero', () => {
  for (const comando of [
    "cat > a.md <<'EOF'\ntexto\nEOF\r\ngh pr merge 22\nEOF",
    "cat > a.md <<'EOF'\ntexto\nE\rOF\ngh pr merge 22\nEOF",
    "cat > a.md <<'EOF'\ntexto\n\rEOF\ngh pr merge 22\nEOF",
    "echo a\rb\ncat > a.md <<'EOF'\ngh pr merge 22\nEOF",
    "cat > a.md <<'EOF'\ngh pr merge 22\nEOF\necho a\r",
    "cat > a.md <<'EOF'\ntexto\nEOF\ncat > b.md <<'EOF'\ntexto\nEO\rF\ngh pr merge 22\nEOF",
  ]) rechaza(comando);
});

test('C4: un subíndice abierto tras letra, número o guion bajo no deja quitar el heredoc', () => {
  for (const nombre of ['a', 'a1', 'a_']) rechaza(`declare -A ${nombre}\n${nombre}[\ncat > a.md <<"EOF"\n]=1; gh pr merge 22\nEOF`);
});

test('C4: destino, marca y orden que casi cumplen', () => {
  for (const comando of [
    'cat > "a.sh" <<\'EOF\'\ngh pr merge 22\nEOF',
    "cat > 'a.sh' <<'EOF'\ngh pr merge 22\nEOF",
    "cat > a b.md <<'EOF'\ngh pr merge 22\nEOF",
    "cat > .md <<'EOF'\ngh pr merge 22\nEOF",
    "cat > a.md <<'E F'\ngh pr merge 22\nE F",
    "bash > a.md <<'EOF'\ngh pr merge 22\nEOF",
  ]) rechaza(comando);
});
