# Propuesta: permisos por bloque de agy en `ciclo-verificado`

**Para:** Juan · **De:** Miguel · **Fecha:** 2026-12-04 · **Estado:** para estudiar; la implementación la decide y la hace Juan.

## Problema

El ciclo lanza agy con `-p --mode accept-edits` y sin `--dangerously-skip-permissions`. En ese modo agy solo corre los comandos de `permissions.allow` de `~/.gemini/antigravity-cli/settings.json`, y **una sola negación cancela el turno completo**. El turno termina sin el trabajo, o el ciclo escala con `VEREDICTO_INVALIDO`.

Hoy hay dos salidas, y las dos son malas:

- **Ampliar la lista global.** Sirve para todos los proyectos a la vez. Con varios stacks (npm, gradle, python…), la lista crece y deja permitido en todas partes lo que solo un proyecto necesita (`node .*`, por ejemplo).
- **`--dangerously-skip-permissions`.** La skill lo prohíbe sin autorización, con razón.

## Qué se comprobó

Con agy 1.5.23, el 2026-12-04:

1. **`agy --settings <archivo>`** ("Settings for this session only, never saved: a JSON object of settings.json keys, inline or as a file path") aplica las claves solo a esa sesión.
2. Su `permissions.allow` **reemplaza** al global, no se suma a él:

   | Prueba | Resultado |
   |---|---|
   | `hostname`: solo en la lista de la sesión | corre |
   | `pwd`: en la global, no en la de la sesión | **negado** |
   | `pwd` sin `--settings` | corre |

3. Las **`deny` globales siguen activas**. `git tag` (en `deny` global) fue negado con `--settings`: "Matches user-configured deny rule". La red de seguridad (commit, push, borrados, npm install) no se pierde.
4. Cuando agy niega algo, su salida JSON lo dice: `"denied_actions": [{ "action": "command", "display_name": "Bash" }]`.
5. **Prueba real en gestor-resmas** (Etapa 4E, bloque B4E.1, issue #34, PR #39):
   - El ciclo corrió con un envoltorio en `CICLO_AGY` que agrega `--settings <bloque>/agy-permisos.json` a las llamadas `-p` y deja pasar `agy usage` sin tocarlo.
   - Hubo 4 turnos de Hydrogen `high` (lint, Playwright y git de solo lectura), con **0 negaciones** (`denied_actions` vacío en los cuatro). El bloque quedó aprobado.
   - Control: por el mismo envoltorio, `node --version` (permitido en la global, no en la del bloque) fue negado.

La lista que usó B4E.1, derivada de `package.json`, `playwright.config.ts` y los criterios del bloque:

```json
{
  "permissions": {
    "allow": [
      "command(regex:npm(\\.cmd)? run (lint|eslint|prettier|typecheck:e2e).*)",
      "command(regex:npx(\\.cmd)? playwright test e2e/verificacion/b4b-1.*)",
      "command(regex:npx(\\.cmd)? (tsc|eslint|prettier) .*)",
      "command(regex:git (status|diff|log|show|ls-files|rev-parse|grep).*)",
      "command(regex:(rg|ls|dir|cat|type|grep|findstr|head|tail|wc|pwd|echo).*)",
      "command(regex:(Get-Content|Get-ChildItem|Select-String|Test-Path|Get-Location|Get-Item|Select-Object|Measure-Object|Write-Output).*)"
    ]
  }
}
```

## Propuesta

1. **Campo opcional `permisosAgy` en `ciclo.json`.** Es la ruta a un JSON con `{ "permissions": { "allow": [ ... ] } }`, relativa a la carpeta del bloque o absoluta.
   - Se valida con los demás campos (`scripts/ciclo.mjs`, junto a `cuotaMinima`, hacia `:687`): el archivo existe, es JSON y `permissions.allow` es una lista no vacía de textos.
   - Si no, `ERROR` de configuración (código 2) sin lanzar agentes.
   - Sin el campo, todo queda como hoy.
2. **`--settings <ruta absoluta>` en toda llamada `-p` de agy:** el implementador, el verificador si es agy, y también al retomar con `--conversation` (donde se arman los argumentos, hacia `:1836`). Nunca en `agy usage`.
3. **`accionesNegadas` en cada entrada de `consumo`** (`extraerConsumo`, hacia `:1038`).
   - En turnos de agy, la lista `denied_actions` de su salida, o `[]` si no viene. En turnos de Claude Code, `null`.
   - Si no está vacía, la línea de fin del turno en el log lo menciona.
   - No cambia el estado ni el código de salida. Escalar por una negación (por ejemplo con un código `PERMISO_NEGADO`) queda a tu criterio.
4. **SKILL.md:**
   - la fila de `permisosAgy` en la tabla de campos;
   - el paso en "Qué hace el script";
   - `accionesNegadas` en "Leer el resultado";
   - en "Límites conocidos": el `allow` de la sesión reemplaza al global, las `deny` globales siguen, y la lista se deriva del proyecto (manifiestos, scripts, runner de pruebas, criterios del bloque) antes de lanzar.
5. **`planificacion-por-etapas`:** en el paso 3 (Bloques), escribir `agy-permisos.json` junto a `ciclo.json` cuando el implementador sea agy.

## Pruebas sugeridas

Con `scripts/pruebas/agy-falso.mjs`, que ya guarda el `argv` de cada llamada:

- Con `permisosAgy` válido, cada llamada `-p` lleva `--settings` y la ruta absoluta (r0, retoma con `--conversation` y verificador agy), y ninguna llamada `usage` lo lleva.
- Una ruta relativa se resuelve contra la carpeta del bloque, no contra el `cwd` ni contra `repo`.
- Si el archivo falta, no es JSON, no tiene `allow`, tiene `allow` vacío o un elemento que no es texto: código 2, `ERROR` y un `motivo` que nombra `permisosAgy`, sin lanzar agentes.
- Sin el campo, los argumentos de agy son idénticos a los de hoy.
- Con un escenario del agy falso que devuelve `denied_actions`, `consumo[].accionesNegadas` lo refleja y el estado no cambia.

## Mientras tanto

El envoltorio que usó B4E.1 funciona sin tocar el script: un `.mjs` en `CICLO_AGY` que, si el primer argumento es `-p`, agrega `--settings` con la ruta de la variable `CICLO_PERMISOS_AGY` y lanza `agy`. Lo comparto si lo quieres para probar antes de implementar.
