# proteger-main

Hook `PreToolUse` que revisa cada comando de Bash o PowerShell antes de que se
ejecute y bloquea los que crearían commits sobre `main` o `master`, o los que
empujarían a esas ramas.

## Qué bloquea

- Con `main` o `master` como rama actual del repositorio (sin distinguir
  mayúsculas): `git commit`, `git merge`, `git cherry-pick`, `git revert`,
  `git am` y `git rebase`. Pasan `--abort` y `--quit`; `--continue` se bloquea.
- Todo `git push` que apunte a `main` o `master`, desde cualquier rama:
  - un refspec cuyo destino sea `main` (`feat:main`, `HEAD:main`, `+main`,
    `main`, `HEAD:refs/heads/main`, `:main`) o que borre `main`
    (`--delete main`, `-d main`);
  - `--all`, `--branches` y `--mirror`;
  - sin refspec (`git push`, `git push origin`), o con `HEAD` o `@` como
    refspec sin `:`, cuando la rama actual es `main`.

## Qué deja pasar

Todo lo demás: `reset`, `pull`, `fetch`, `switch`, `checkout`, `status`, `log`,
`stash`, `branch`, `merge-base`, `gh pr merge`, los push a otras ramas y los
push de etiquetas con un refspec explícito (`git push origin v1.0`). También
deja pasar los comandos que no son git.

## Por qué

Para que nadie deje cambios directamente en `main` ni la pise desde otra
rama: el cambio va en una rama `feat/`, `fix/`, `docs/` o `chore/` y se
integra con un PR. El hook solo emite `deny` o no emite nada; nunca emite
`allow` ni `ask`, para no saltarse las preguntas de permisos.

## Cómo registrarlo

Agrega este bloque a `~/.claude/settings.json`, dentro de `hooks`. Si ya hay un
`PreToolUse`, se agrega al arreglo:

```json
"PreToolUse": [
  {
    "matcher": "Bash|PowerShell",
    "hooks": [
      {
        "type": "command",
        "if": "Bash(git *)",
        "command": "[ ! -f \"$HOME/.claude/skills/hooks/proteger-main.mjs\" ] || node \"$HOME/.claude/skills/hooks/proteger-main.mjs\"",
        "timeout": 15,
        "statusMessage": "Revisando que no toque main"
      },
      {
        "type": "command",
        "if": "PowerShell(git *)",
        "command": "[ ! -f \"$HOME/.claude/skills/hooks/proteger-main.mjs\" ] || node \"$HOME/.claude/skills/hooks/proteger-main.mjs\"",
        "timeout": 15,
        "statusMessage": "Revisando que no toque main"
      }
    ]
  }
]
```

Van los dos manejadores porque en
Windows, donde la herramienta PowerShell está encendida, esa es la terminal
principal y un hook registrado solo para `Bash` no se dispara ahí. Un `if`
nombra una sola herramienta, así que cada una lleva su propio manejador.

El filtro `if` es de mejor esfuerzo: solo hace que el hook corra en menos
casos. El que decide es el script, que igual revisa el comando completo y
falla abierto si no puede leerlo.

## Límites conocidos

- Lo que va dentro de `bash -c "..."`, `$(...)` o backticks no se analiza.
- Lo que va dentro de `powershell -c`, `Invoke-Expression`, `Start-Process` o
  `cmd /c` no se analiza.
- Los alias de git no se resuelven.
- `git update-ref` y `git branch -f main` no se bloquean.
- Un `cd` con una variable distinta de la carpeta de usuario (`~`, `$HOME`,
  `$env:USERPROFILE`) deja la carpeta desconocida y los segmentos siguientes
  pasan.
- Un refspec con comodines (`refs/heads/*:refs/heads/*`) no se bloquea.
- Con `push.default` en `upstream` o `matching`, un `git push` sin refspec
  puede apuntar a otra rama de la que el hook supone.
- Solo revisa los comandos que llegan por las herramientas Bash y PowerShell:
  lo que se corre en otra terminal o con otras herramientas no pasa por aquí.
