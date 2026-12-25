# Ganchos de git

Estos ganchos viven en `hooks/git/` y se activan como `core.hooksPath` global.
Ponen la regla de Juan en git mismo: `main` y `master` no se mueven ni reciben
empujes desde una sesión de Claude Code. Todo cambio va en una rama nueva y
llega a `main` por un PR.

## Qué bloquea

- Cualquier actualización de `refs/heads/main` o `refs/heads/master` (commit,
  merge, cherry-pick, revert, `git am`, `git reset --hard`, etc.) que deje la
  rama en un commit que no esté en la rama del mismo nombre de algún remoto no
  local (`refs/remotes/<remoto>/main` o `.../master`), y también su
  borrado (40 o 64 ceros como valor nuevo), que es lo que usan `git branch -D`
  y `git branch -M` por dentro. Lo revisa `reference-transaction` en el estado
  `prepared`.
- Cualquier `git push` que actualice o borre `refs/heads/main` o
  `refs/heads/master` de un remoto no local. Un remoto es no local si alguna de
  sus `remote.<nombre>.url` o `remote.<nombre>.pushurl` (se leen todas) no es
  local, o si no tiene ninguna URL. Lo revisa `pre-push`. La revisión usa la
  configuración del remoto, no la URL reescrita que recibe el gancho. Un push
  directo a una URL escrita en el comando, sin remoto con nombre, se clasifica
  por esa URL: si es local pasa y si no, se rechaza.

Al rechazar, el mensaje en español dice qué se intentó, que el flujo es una
rama nueva y un PR, y que no se busque otra forma de hacerlo.

## Qué deja pasar

- Un commit en una rama de trabajo.
- `git switch main`.
- `git pull` y `git merge --ff-only origin/main` cuando `main` avanza a un
  commit que ya está en `origin/main`.
- `git reset --hard origin/main`.
- `git clone` de un remoto (la rama se crea desde cero).
- Borrar o renombrar una rama local que no sea `main` ni `master`.
- `git fetch`.
- `git push origin <rama>` y `git push --tags`, mientras no empujen `main` ni
  `master`.
- Todo en repos cuyos remotos son todos locales (una ruta de disco o
  `file://`) o que no tienen remotos. Así las pruebas que crean repos
  temporales siguen funcionando.

## Cómo se activa

```sh
git config --global core.hooksPath "$HOME/.claude/skills/hooks/git"
```

Después, cada comando de git busca los ganchos en esa carpeta. No hay que
copiar nada a cada repositorio.

## Cómo se desactiva

```sh
git config --global --unset core.hooksPath
```

Con eso git vuelve a usar `.git/hooks` de cada repositorio.

## Encadenar con los ganchos del repositorio

Con `core.hooksPath` global, git deja de correr los ganchos de `.git/hooks`.
Por eso cada script de `hooks/git/` llama al gancho local del mismo nombre, en
`<git-common-dir>/hooks/<nombre>`, si existe y es ejecutable, con los mismos
argumentos y la misma entrada estándar, y devuelve su código de salida. En un
worktree el gancho local es el del repositorio principal.

Hay un archivo por cada gancho que git conoce, aunque solo
`reference-transaction` y `pre-push` revisan `main` y `master`. Falta a
propósito `push-to-checkout`: si existe, git lo usa en lugar de su
comportamiento por defecto con `receive.denyCurrentBranch=updateInstead`, así
que un paso directo que sale con 0 dejaría sin actualizar el árbol del repo que
recibe el push. Un `push-to-checkout` local deja de correr con estos ganchos.

## Límites

- Solo actúa si la variable de entorno `CLAUDECODE` no está vacía. Claude Code
  la pone en todos sus comandos. Fuera de Claude Code los ganchos no bloquean
  nada; solo encadenan al gancho local.
- Un repositorio con su propio `core.hooksPath` (por ejemplo husky) se salta
  estos ganchos: su configuración local gana sobre la global.
- `git push --no-verify` se salta el `pre-push`. La revisión de
  `reference-transaction` no tiene una opción equivalente para saltarla.
- Los remotos cuyas únicas URL y pushurl son locales no cuentan: un
  repositorio cuyos remotos son todos locales no se protege. Es a propósito,
  para no romper pruebas ni clones locales.
- Si el remoto no local todavía no tiene la rama de seguimiento
  (`refs/remotes/<remoto>/main`) o el commit no está en ella, la actualización
  de `main` se rechaza. Hay que traer primero el remoto con `git fetch`.
- En el backend `files`, algunos comandos escriben el ref sin abrir una
  transacción: si `main` todavía no existe, `git branch -m feat main` (y
  `-C`) la crea sin pasar por `reference-transaction`; y `git branch -C` sobre
  una `main` existente la sobrescribe sin transacción. El `pre-push` sigue
  impidiendo empujar esa `main`.
- La revisión confía en `refs/remotes/<remoto>/main`: `git update-ref
  refs/remotes/origin/main HEAD` o `git fetch . HEAD:refs/remotes/origin/main`
  la mueven a mano y después permiten avanzar `main` local a ese commit.
- `git clone --bare` de una URL no local se rechaza, porque escribe
  `refs/heads/main` sin rama de seguimiento.
- Un `url.<base>.insteadOf` o `pushInsteadOf` que convierta una URL local en no
  local no se ve: se clasifica la URL configurada, no la reescrita.

# Gancho de Claude Code: la suite completa en GitHub

`hooks/claude/suite-en-github.mjs` es un gancho `PreToolUse`: Claude Code lo
corre antes de cada comando de `Bash` o `PowerShell`. Hace cumplir dos reglas:

1. **No se fusiona un PR sin el CI en verde.** Si un chequeo falló, sigue
   corriendo o todavía no empieza, o la rama es anterior al CI y no tiene
   corridas, rechaza la fusión y dice por qué. Si no
   puede consultar a GitHub, le pregunta a la persona.
2. **No se corre la suite completa en el PC si GitHub ya la corre.** Solo la
   frena cuando la rama tiene un PR abierto y su CI va en curso o pasó. Las
   pruebas sueltas (`npm test -- tests/a.spec.ts`) siempre pasan, y si el CI
   falló, también la suite completa.

Un repositorio sin chequeos ni flujos que corran en los PR (`pull_request`)
sigue como siempre, salvo por la forma de escribir la fusión.

## La forma de fusionar

La fusión se acepta escrita solo así, al principio del comando:

```sh
gh pr merge <número> -R <dueño>/<repo> --merge
```

`--repo` vale igual que `-R`, y las opciones pueden ser `--merge`, `--squash`,
`--rebase` y `--delete-branch` (o `-m`, `-s`, `-r` y `-d`). Después puede ir
otra orden, si no es otra fusión. Cualquier otra forma se rechaza y el mensaje
muestra esta. Es a propósito: así no hay que interpretar el comando, y un
`git push` no puede ir delante de una fusión que miraría el CI del commit
anterior.

## Cómo se activa

En `~/.claude/settings.json`, dentro de `hooks`:

```json
"PreToolUse": [
  {
    "matcher": "Bash|PowerShell",
    "hooks": [
      {
        "type": "command",
        "command": "node \"$HOME/.claude/skills/hooks/claude/suite-en-github.mjs\"",
        "timeout": 60
      }
    ]
  }
]
```

Necesita Node y `gh` con la sesión iniciada. Se desactiva quitando ese bloque.

## Límites

- Es un seguro contra olvidos, no una barrera: una fusión escrita de una forma
  rara (dentro de un script, con un alias, con `eval` o `bash -xc`), desde la
  web de GitHub o fuera de Claude Code no la ve.
- No revisa el texto que en Bash se guarda con `cat > archivo.md <<'EOF'` (o
  `>>`, `.txt`, `<<"EOF"`), porque ahí la terminal no ejecuta nada. Sí puede
  rechazar de más otros textos con la orden al inicio de una línea o después de
  un separador o una comilla invertida: un argumento,
  `git commit -m "$(cat <<'EOF' ...)"` o un heredoc hacia otro tipo de archivo.
  La salida es guardarlo antes en un `.md` y pasarlo con `-F` o `--body-file`.
  Tampoco ve una fusión guardada en un `.md` o `.txt` que después se ejecute.
- Reconoce como suite las órdenes de prueba escritas en el flujo: `npm test`,
  `npm run test...`, `pytest`, `node --test`, y `playwright test`, `vitest` y
  `jest`, con `npx` o sin él. También la que corre el script `test` de
  `package.json`. Otras (`yarn test`, `make test`) no las reconoce.
- Puede no ver la suite de un `bash -c "npm test"` si antes hay un texto que
  parece otro (`echo ' -c "'`) y además una forma del lenguaje que no conoce.
- Tampoco si, además de ese texto, hay un apóstrofo suelto en un heredoc sin
  comillas o en un `@"..."@` que la lanza con `$(...)`.
- Puede rechazar de más un texto con un envoltorio escrito dentro (`echo "... bash
  -c \"npm test\""`). En el mensaje de un commit se evita con `git commit -F`.
- Si en un comando hay un `cd` que no va al principio, o con una variable, la
  regla de la suite mira la carpeta de la sesión.
- Los agentes del ciclo verificado llevan `CICLO_TURNO=1` y pueden correr sus
  pruebas; la regla de la fusión sí les aplica.
- Sin minutos de GitHub Actions el CI falla y no deja fusionar: la persona
  fusiona desde la web o con `!` delante del comando.

# Gancho de Claude Code: el tablero al día

`hooks/claude/tablero.mjs` mantiene al día las issues y su tablero de GitHub
Projects, para que se vea quién trabaja en qué:

| Cuando Claude… | El gancho… |
|---|---|
| crea la rama de una issue (`fix/39-telefono`) | le pone la etiqueta `en proceso`, la asigna a quien tiene la sesión de `gh` y pasa su tarjeta a «En proceso» (si no está en el tablero, la agrega) |
| va a crear la rama de una issue que tiene otra persona | no deja correr el comando y dice quién la tiene |
| crea una rama sin número | lo recuerda en una línea |
| crea una issue | la agrega al tablero en «Planteado» |
| abre un PR que cierra issues (`Closes #39`) | pasa sus tarjetas a «En revisión» |

Pasar a «Hecho» lo hace la automatización del tablero al cerrar la issue.

Una issue abierta la tiene otra persona si está asignada a alguien y no a ti, o
si nadie está asignado y la etiqueta la puso otro. El gancho nunca le quita la
asignación a nadie, y no aprueba comandos ni cambia permisos.

Si GitHub falla o no responde, el comando sigue y el gancho dice qué quedó sin
hacer. Antes del comando espera 4 segundos como máximo.

## El nombre de la rama

- `<tipo>/<n>-texto`: `fix/39-telefono`.
- `<tipo>/<n>-<m>-texto`, de menor a mayor: `fix/24-25-formulario`.
- `<tipo>/issue-<n>`: lo que sigue nunca es otra issue (`fix/issue-39-2`).

`<tipo>` es uno de los commits convencionales (`feat`, `fix`, `docs`, `chore`,
`refactor`, `test`, `perf`, `ci`, `build`, `style`, `revert`) o `feature`,
`bugfix` y `hotfix`. No cuentan como issue un año (`docs/2026-notas`), una fecha
(`chore/2026-12-23-x`, `chore/23-12-x`), un número con ceros a la izquierda, ni
los que no van justo después del tipo (`fix/v2-39`, `main2`).

## Cómo se activa

1. Crear `~/.claude/tablero.json`, con la dirección del tablero y los
   repositorios a los que aplica:

   ```sh
   node ~/.claude/skills/hooks/claude/tablero.mjs --configurar https://github.com/users/<dueño>/projects/<n> <dueño>/<repo> <dueño>/<otro-repo>
   ```

   Queda así, y se edita a mano para agregar repositorios u otro tablero, o
   para cambiar los nombres de las columnas. Los identificadores internos no van:
   el gancho los busca por nombre.

   ```json
   {
     "etiqueta": "en proceso",
     "tableros": [
       {
         "url": "https://github.com/users/<dueño>/projects/<n>",
         "repos": ["<dueño>/<repo>", "<dueño>/<otro-repo>"],
         "columnas": { "planteado": "Planteado", "enProceso": "En proceso", "enRevision": "En revisión" }
       }
     ]
   }
   ```

   Si el campo de las columnas no se llama `Status`, se agrega `"campo"`.

2. En `~/.claude/settings.json`, dentro de `hooks`, agregar un bloque a cada uno
   de los tres eventos. En `PreToolUse`:

   ```json
   {
     "matcher": "Bash|PowerShell",
     "hooks": [
       {
         "type": "command",
         "command": "[ ! -f \"$HOME/.claude/skills/hooks/claude/tablero.mjs\" ] || node \"$HOME/.claude/skills/hooks/claude/tablero.mjs\"",
         "timeout": 20
       }
     ]
   }
   ```

   Y en `PostToolUse` y en `PostToolUseFailure`, el mismo bloque con este
   comando, que solo arranca node si hay algo pendiente, y con `"timeout": 40`:

   ```json
   "command": "[ ! -f \"$HOME/.claude/skills/hooks/claude/tablero.mjs\" ] || { set -- \"$HOME\"/.claude/tablero-notas/*.json; [ ! -e \"$1\" ] || node \"$HOME/.claude/skills/hooks/claude/tablero.mjs\"; }"
   ```

Necesita Node y `gh` con la sesión iniciada y el permiso `project`
(`gh auth refresh -s project`; sin él, solo pone la etiqueta y la asignación). Sin `tablero.json`, o en un repositorio que no
está en su lista, no hace nada. La excepción es un repositorio que falta en la
lista pero es de un dueño que sí aparece: al crear la rama de una issue, avisa
en una línea que no la tocó.

## Límites

- Lee el comando, no lo adivina: no ve una rama creada dentro de un script, con
  un alias, con `gh issue develop`, `git stash branch` o `git push
  origin HEAD:<rama>`, con las herramientas de worktrees de Claude Code ni
  fuera de Claude Code.
- Si el nombre de la rama no se puede leer en el comando (viene de otra orden),
  no la detiene: la revisa después de creada, y solo con `git switch` y `git
  checkout`.
- **En PowerShell solo recuerda** hacerlo a mano: no frena nada ni toca GitHub.
- Si no sabe con certeza en qué carpeta se crea la rama, tampoco frena ni toca
  nada, y lo avisa en una línea. Le pasa con una carpeta que no existe todavía
  (`git clone` en el mismo comando) o que no es un repositorio, con `pushd`,
  `popd`, `cd -` y `cd "$x"`, dentro de un bucle, y con un `cd` que pudo no correr
  (`cd a || cd b`) o que va después de un `if`, un bucle, un grupo `{ }` o una
  función. Un `cd <ruta>` al principio, `git -C <ruta>` y `( cd <ruta> && ... )`
  siempre funcionan.
- Una fecha de día y mes que sube (`chore/11-12-x`) se lee como dos issues. Una
  rama como `fix/404-pagina` se lee como la issue 404; si no existe o está
  cerrada, no se toca nada. Con `fix/issue-<n>-...` no hay duda.
- Usa el remoto `origin`. En un fork, ese no es el repositorio de las issues.
- De las opciones de `git switch`, `checkout`, `branch` y `worktree add`, solo
  conoce las de crear una rama. Con otra, o con una abreviada (`--forc`), no hace
  nada.
- Una rama que ya existía no toma la issue, salvo que el comando la borre y la
  cree otra vez.
- Bajar la rama de otra persona con su mismo nombre (`git switch -c fix/39-x
  origin/fix/39-x`) no toma la issue.
- Una rama nueva no saca la tarjeta de «En revisión». Tampoco se devuelve nada
  al abandonar una issue: la etiqueta, la asignación y la tarjeta se quitan a
  mano.
- Con `run_in_background`, el gancho mira el resultado apenas se lanza el
  comando: puede no encontrar todavía la rama, la issue o el PR.
- Al crear una issue o un PR busca el enlace que imprime `gh`. Si el comando lo
  guarda en una variable o lo manda a un archivo, avisa que no movió la tarjeta.
- Un `Closes` agregado después de abrir el PR no mueve la tarjeta, y solo cuentan
  las issues del mismo repositorio que el PR.
- Los agentes del ciclo verificado (`CICLO_TURNO=1`) y las sesiones de
  issues-automáticas (`ISSUES_AUTOMATICAS=1`) no lo usan: de las issues se
  encarga quien los lanza.
