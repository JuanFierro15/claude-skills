import test from 'node:test';
import assert from 'node:assert/strict';
import { procesar } from '../suite-en-github.mjs';

const MOTIVO_FUSION = 'Escribe la fusión sola y completa: gh pr merge <número> -R <dueño>/<repo> --merge. Si antes hay un push, va en otro comando.';
const T = "\ncat > a.md <<'EOF'\ngh pr merge 22\nEOF";
// Mide CPU y no reloj: con el equipo cargado el reloj se multiplica por 10.
const n = (parte, largo = 120000) => parte.repeat(Math.ceil(largo / parte.length));

const RECHAZADAS = {
  'cabeceras sin cierre': `${n("cat > a.md <<'EOF'\n")}gh pr merge 22`,
  'cabeceras sin cierre con marcas distintas': `${Array.from({ length: 6000 }, (_, i) => `cat > a.md <<'M${i}'`).join('\n')}\ngh pr merge 22`,
  'pares dobles': `${n('""')}#${T}`,
  'pares simples': `${n("''")}#${T}`,
  'comilla doble al final': `${n('"a"')}"${T}`,
  'a;': `${n('a;')}#${T}`,
  '&& cat >': `x ${n('&& cat > ')}#${T}`,
  '; cat > a.md <<': `${n("; cat > a.md <<'E' x")}${T}`,
  '; cat > "': `${n('; cat > "a.md" ')}#${T}`,
  '.md en destino': `cat > ${n('.md')} <<'EOF' x\ngh pr merge 22\nEOF`,
  '.md en destino doble': `cat > "${n('.md')}" <<'EOF' x\ngh pr merge 22\nEOF`,
  '.md en destino simple': `cat > '${n('.md')}' <<'EOF' x\ngh pr merge 22\nEOF`,
  '.md en destino después': `cat <<'EOF' > ${n('.md')}x\ngh pr merge 22\nEOF`,
  'espacios antes de cat': `;${n(' ')}cat > a.md <<'EOF' x\ngh pr merge 22\nEOF`,
  'espacios al final': `cat > a.md <<'EOF'${n(' ')}x\ngh pr merge 22\nEOF`,
  'variables': `${n('$a')}#${T}`,
  'llave sin cierre': `\${${n('a')}${T}`,
  'corchetes': `${n('[')}#${T}`,
  'marca larga': `cat > a.md <<'${n('E')}\ngh pr merge 22\nEOF`,
};
for (const [nombre, comando] of Object.entries(RECHAZADAS)) {
  test(`C6: ${nombre}`, () => {
    assert.ok(comando.length > 100000);
    const t0 = process.cpuUsage();
    const salida = procesar({ tool_name: 'Bash', tool_input: { command: comando } }, { env: { CICLO_TURNO: '1' }, ejecutarGh: () => assert.fail('llamó a gh') });
    const uso = process.cpuUsage(t0), ms = (uso.user + uso.system) / 1000;
    console.log(`${nombre}: ${Math.round(ms)} ms`);
    assert.equal(JSON.parse(salida).hookSpecificOutput.permissionDecisionReason, MOTIVO_FUSION);
    assert.ok(ms < 1000, `${ms} ms`);
  });
}
test('C6: heredocs completos y un cuerpo muy largo', () => {
  for (const c of [n("cat > a.md <<'EOF'\ngh pr merge 22\nEOF\n"), `cat > a.md <<'EOF'\n${n('gh pr merge 22\n', 1000000)}EOF`]) {
    const t0 = process.cpuUsage();
    assert.equal(procesar({ tool_name: 'Bash', tool_input: { command: c } }, { env: {}, ejecutarGh: () => assert.fail('llamó a gh') }), '');
    const uso = process.cpuUsage(t0), ms = (uso.user + uso.system) / 1000;
    console.log(`completos ${c.length}: ${Math.round(ms)} ms`);
    assert.ok(ms < 1000, `${ms} ms`);
  }
});
