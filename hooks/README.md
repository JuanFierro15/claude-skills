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

`hooks/claude/tablero.mjs` mantiene al día las issues, los PR y su tablero de
GitHub Projects, para que se vea quién trabaja en qué y quién revisa qué. La
tabla es para un repositorio con tablero; en uno sin tablero puede cuidar solo la
etiqueta y la asignación (ver «Repositorios de solo etiqueta»):

| Cuando Claude… | El gancho… |
|---|---|
| crea la rama de una issue (`fix/39-telefono`) | le pone la etiqueta `en proceso`, la asigna a quien tiene la sesión de `gh` y pasa su tarjeta a «En proceso» (si no está en el tablero, la agrega) |
| va a crear la rama de una issue que tiene otra persona | no deja correr el comando y dice quién la tiene |
| crea una rama sin número | lo recuerda en una línea |
| crea una issue | la agrega al tablero en «Planteado» |
| lanza un revisor (`agy` o `claude` de solo lectura) sobre un PR | pone «Revisa» y «Estado revisión» en «En curso» antes de que corra; si otra persona ya la tiene en curso, no deja correrlo |
| abre un PR | pasa a «En revisión» las tarjetas de las issues que cierra (`Closes #39`), y la suya a «En revisión», o a «En proceso» si es borrador |
| fusiona un PR (`gh pr merge`) | les quita la etiqueta `en proceso` a las issues que cierra (y a las del nombre de su rama), si quedaron cerradas |
| cierra una issue (`gh issue close`) | le quita la etiqueta |

Pasar a «Hecho» lo hace la automatización del tablero al cerrar la issue.

Lo de las revisiones y la tarjeta del propio PR están apagados mientras el tablero no
tenga `personas` en `tablero.json` (ver «Cómo se activa»).

Una issue abierta la tiene otra persona si está asignada a alguien y no a ti, o
si nadie está asignado y la etiqueta la puso otro. El gancho nunca le quita la
asignación a nadie, y no aprueba comandos ni cambia permisos.

La tarjeta del PR solo sale de sin columna, «Planteado» o «En proceso» (en
borrador, de sin columna o «Planteado»). Si no tenía columna, el gancho espera
10 segundos y, si una automatización del tablero la devolvió a «Planteado», la
mueve otra vez. Si no le queda tiempo para eso, lo dice.

Al cerrarse una issue solo se quita la etiqueta: la asignación, la columna y las demás
etiquetas quedan igual. La fusión se lee escrita como en «La forma de fusionar», con el
número justo después de `merge` y el `-R`; de otra forma avisa que quedó sin hacer. Una
issue que sigue abierta no se toca, y se dice en una línea. GitHub
cierra las de un PR hasta 2 segundos después de fusionarlo: si alguna sigue abierta, el
gancho espera 1,5 segundos y la mira otra vez, hasta tres veces. Si no le queda tiempo
para eso, lo dice.

Si GitHub falla o no responde, el comando sigue y el gancho dice qué quedó sin
hacer. Antes del comando espera como máximo 4 segundos por las ramas y 10 por
la revisión.

## Repositorios de solo etiqueta

Un repositorio que usa la etiqueta pero no tiene tablero va en `soloEtiqueta`, en
`tablero.json` (ver «Cómo se activa»). Ahí el gancho:

- al crear la rama de una issue, pone la etiqueta y la asigna, no deja correr el comando
  si la issue es de otra persona y recuerda la rama sin número;
- al fusionar un PR o cerrar una issue, quita la etiqueta, y `--cerradas` también lo mira;
- no consulta ni cambia ningún tablero: al crear una issue o abrir un PR no hace ni dice
  nada, y al lanzar un revisor no anota quién revisa. `REVISA_PR` se pide igual si algún
  tablero tiene `personas`, porque se pide antes de saber qué PR es, y `--revision` dice
  que ahí no se anotan revisiones y no lo cuenta como falla.

Si el repositorio también está en un tablero, manda el tablero.

## Quién revisa un PR

Lanzar un revisor gasta un cupo que se comparte, así que cada vez se dice qué PR
revisa, con `REVISA_PR` pegado a la orden que lo lanza:

```sh
REVISA_PR=<dueño>/<repo>#<n> agy -p "$(cat pedido.md)" --mode plan
REVISA_PR=<dueño>/<repo>#<n> node ~/.claude/herramientas/procesos/con-limite.mjs --turno gemini --minutos 30 --log revision.log -- agy -p "$(cat pedido.md)" --mode plan
```

- `<dueño>/<repo>#<n>`, o varios separados por comas sin espacios.
- `relevo:<dueño>/<repo>#<n>`: toma una revisión que otra persona tiene en
  curso, cuando ya lo acordaron.
- `ninguno`: el comando no es la revisión de un PR.

Va escrito tal cual, sin variables; si la orden está dentro de una función, el
dato va ahí dentro. Un revisor es `agy` con `-p`, `--print` o `--prompt` en
`--mode plan`, o `claude` con `-p` o `--print`, con `sonnet` u `opus` y solo
lectura (`--tools` con `Read`, `Grep` y `Glob`, o `--disallowedTools` o
`--disallowed-tools` con `Edit` y `Write`). Un `--mode` o un `--model` en una
variable también cuentan.

En cada orden solo se mira el programa que corre: el que queda después de las
asignaciones y de los envoltorios (`env`, `nohup`, `time`, `timeout`, `sudo`,
`node ... --` y las palabras de la terminal, como `if` o `do`). Un `echo`, un `grep`
o el texto de un PR que nombran a un revisor no cuentan. Si el programa es `bash`,
`sh`, `zsh` o `dash`, se lee cada texto que le sigue, tenga `-c` o no, y si es
`eval`, lo que ejecuta, aunque lleven variables.

Se escriben «Revisa» y «Estado revisión», o ninguno de los dos: si falta un campo, una
opción o tu usuario en `personas`, el comando sigue y se avisa qué falta.

Al terminar, se anota cómo quedó:

```sh
node ~/.claude/skills/hooks/claude/tablero.mjs --revision <estado> <dueño>/<repo>#<n>
```

`<estado>` es `falta-otro` (falta otro revisor), `correcciones` o `aprobado`, y
admite varios PR. Con dos revisores a la vez, se corre cuando acaban los dos.
Solo escribe si «Revisa» es quien lo corre. Sale con 0 si anotó todo, con 1 si
algo no se anotó (y dice cuál y por qué) y con 2 si los argumentos no tienen esa
forma.

## Issues cerradas que siguen con la etiqueta

Las que se cierran de otra forma (desde la web, por ejemplo) se limpian a mano:

```sh
node ~/.claude/skills/hooks/claude/tablero.mjs --cerradas
node ~/.claude/skills/hooks/claude/tablero.mjs --cerradas --quitar <dueño>/<repo> [<dueño>/<repo> ...]
node ~/.claude/skills/hooks/claude/tablero.mjs --cerradas --quitar --todos
```

La primera muestra las issues cerradas con la etiqueta de los repositorios de
`tablero.json`, también los de solo etiqueta, sin cambiar nada. Las otras se la quitan a
las de esos repositorios, o a las de todos. Lee hasta 100 por repositorio y dice si hay
más. Sale con 0 si todo salió bien, con 1 si algo falló (y dice qué y por qué) y con 2 si
está mal escrita.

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

   Los repositorios sin tablero van en `soloEtiqueta`, opcional, que se agrega a mano. Va
   en la raíz, junto a `tableros`: dentro de un tablero no hace nada. `tableros` sigue
   siendo obligatoria.

   ```json
   {
     "etiqueta": "en proceso",
     "tableros": [
       { "url": "https://github.com/users/<dueño>/projects/<n>", "repos": ["<dueño>/<repo>"] }
     ],
     "soloEtiqueta": ["<dueño>/<repo-sin-tablero>"]
   }
   ```

   Para la revisión, cada tablero admite además, todos opcionales:

   ```json
   "campoRevisa": "Revisa",
   "campoEstadoRevision": "Estado revisión",
   "estadosRevision": { "enCurso": "En curso", "faltaOtro": "Falta otro revisor", "correcciones": "Correcciones", "aprobado": "Aprobado" },
   "personas": { "<usuario de GitHub>": "<nombre en «Revisa»>" }
   ```

   Son los valores por defecto, menos `personas`, que no tiene: sin ella, en ese
   tablero no se pide `REVISA_PR`, no se anota quién revisa y no se mueve la tarjeta
   del PR al abrirlo. De `estadosRevision` se puede cambiar uno solo. En el tablero,
   «Revisa» y «Estado revisión» son campos de selección única; «Estado revisión» se
   crea con esas cuatro opciones.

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
(`gh auth refresh -s project`; sin él, solo pone la etiqueta y la asignación). Un
repositorio de solo etiqueta no necesita ese permiso.
Sin `tablero.json` no hace nada. Con él, en las ramas, issues y PR de un
repositorio que no está en ningún tablero ni en `soloEtiqueta` tampoco; la excepción
es uno que falta en las dos listas pero es de un dueño que aparece en un tablero: al
crear la rama de una issue, avisa en una línea que no la tocó. Un revisor, en
cambio, pide `REVISA_PR` se lance desde donde se lance, si algún tablero tiene
`personas`.

## Límites

- Lee el comando, no lo adivina: no ve una rama creada dentro de un script, con
  un alias, con `gh issue develop`, `git stash branch` o `git push
  origin HEAD:<rama>`, con las herramientas de worktrees de Claude Code ni
  fuera de Claude Code.
- Si el nombre de la rama no se puede leer en el comando (viene de otra orden),
  no la detiene: la revisa después de creada, y solo con `git switch` y `git
  checkout`.
- **En PowerShell solo recuerda** hacerlo a mano: no frena nada ni toca GitHub.
- Si no sabe de qué repositorio es, el aviso nombra la tarjeta aunque el repositorio sea de
  solo etiqueta. Le pasa en PowerShell, donde no lee la carpeta, con el recordatorio de las
  ramas, el de los revisores y el de una issue o un PR creado sin `-R` y sin enlace a la
  vista; en Bash, cuando no sabe en qué carpeta corre la orden; y cuando el gancho falla.
- No ve un revisor lanzado desde un script guardado en un archivo, ni con el
  nombre del programa en una variable, ni detrás de `xargs`, `find -exec`, `ssh` u
  otro envoltorio que no conoce, ni de uno con el valor de una opción suelto
  (`env -u X agy ...`). En PowerShell tampoco ve algunas formas de guardar la salida
  (`$x += agy ...`). Tampoco lo que una terminal recibe por la
  entrada (`bash <<< "..."`, un heredoc, `| bash`), ni lee los escapes de
  `$'...'`: en `bash -c $'cd x\nagy ...'` toma `\n` por una `n` y no ve el
  revisor.
- Frena algún ensayo que no es una revisión (un `agy -p ... --mode plan`
  cualquiera) y un texto así que solo se le pasa a un script
  (`bash script.sh "agy -p ... --mode plan"`): se pasa con `REVISA_PR=ninguno`.
- Si el comando no llega a correr o la revisión se corta, el PR queda «En
  curso» hasta que se corrija.
- La etiqueta no se quita sola en estos casos. Si el repositorio de la issue está en
  `tablero.json`, se limpian con `--cerradas --quitar`:
  - la issue se cierra, o el PR se fusiona, desde la web, en PowerShell (solo lo recuerda)
    o fuera de Claude Code;
  - es de otro repositorio que el PR (lo dice), o el `Closes` está solo en un commit y no
    en el texto del PR;
  - el PR se fusiona después: con `gh pr merge --auto` dice que todavía no está
    fusionado, y con `run_in_background` el gancho mira antes de que termine;
  - no se ve lo que escribe `gh issue close` (va a un archivo o a `/dev/null`), o el `gh`
    es anterior a marzo de 2024, que no escribe el repositorio: avisa que quedó sin hacer;
  - el permiso para correr el comando tarda más de una hora en aprobarse: lo que el gancho
    anota antes de una fusión o un cierre vale ese tiempo.
- Dos personas que lanzan la revisión en el mismo segundo pueden pasar las dos.
- `--revision` solo encuentra la tarjeta entre las primeras 100 de PR abiertos
  de su repositorio.
- Si el nombre no está en `personas`, o falta el campo «Revisa», no puede saber
  si una revisión «En curso» es propia: deja pasar el comando y lo avisa.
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
- Una rama que ya existía no toma la issue ni frena, salvo que el comando la borre
  y la cree otra vez: entonces la toma si está libre y, si es de otra persona, lo dice
  después, sin frenar. No se entera si la rama había nacido en ese mismo segundo, ni si
  git no guarda el historial de las ramas (`core.logAllRefUpdates=false`).
- Bajar la rama de otra persona con su mismo nombre
  (`git switch -c fix/39-x origin/fix/39-x`) no toma la issue ni frena. Con
  `FETCH_HEAD` vale igual si el `fetch` de esa rama va justo antes, unido con `&&`:
  `git fetch <remoto> fix/39-x && git switch -c fix/39-x FETCH_HEAD`, o con otra orden
  que cree la rama (`git checkout -b`, `git branch`, `git worktree add -b`). El `fetch`
  admite `-q`, `-p` y `-n`, juntas o en su forma larga, `--depth=<n>` y tuberías a
  `tail`, `head`, `grep` o `cat`. De otra forma (con `;`, con otra orden en el medio,
  con `pull/<n>/head`) cuenta como empezar la rama. Si la rama es nueva y lleva el
  número de una issue de un repositorio de `tablero.json`, después mira que su commit
  esté en `FETCH_HEAD` con ese nombre. Si no está (el `fetch` falló y quedó otra rama de
  antes, o el mismo comando siguió con un commit u otro `fetch`), avisa y no toca nada.
  No mira si está al día: si el `fetch` falló y `FETCH_HEAD` ya tenía esa misma rama, nace
  en el commit viejo y no avisa.
- Un nombre que no se lee en el comando (`x=$(...)`, o una variable sin definir) se
  mira después, en la rama en la que quedó la carpeta, y solo cuenta si nació con el
  comando. Con `git branch "$x"` o `git worktree add -b "$x"` no se entera; sin
  historial de ramas, tampoco.
- Si un comando crea o baja más de una rama y una de esas órdenes falla, puede
  equivocarse con las otras: no tomar su issue, no avisar, o tomar la de la rama en la
  que quedó la carpeta, si está libre. Si es de otra persona, no la toca.
- Con `git switch --orphan` o `git checkout --orphan` frena igual si la issue es de
  otra persona, pero después no la toma ni avisa, salvo que el mismo comando haga el
  primer commit: antes de él la rama no existe.
- Frena también si la issue es de otra persona y el comando no llegaría a crear la
  rama: la orden no corre (`false && git switch -c ...`, `cd a || git switch -c
  ...`) o git la rechaza (un nombre inválido, un punto de partida que no existe).
- Puede equivocarse de carpeta si el mismo comando la borra, la mueve o cambia
  `HOME`, si usas `CDPATH` o un `~` entre comillas, si el `cd` falla por su
  redirección o con `trap ... DEBUG`. Y de número, si la variable del nombre cambia
  dentro de `(( ))`. En esos casos puede frenar por una issue que no es, o dejar
  pasar sin avisar.
- No ve la rama, ni avisa, si la orden va detrás de `nice`, `stdbuf`, `xargs`,
  `find -exec`, `coproc`, `time -p`, `exec -a` o de `env` o `timeout` con opciones;
  dentro de `trap '...' EXIT` o de un `$( )` que está en un heredoc, en `$(( ))` o en
  `${x:-...}`; en lo que `bash` recibe por la entrada; con la orden completa en una
  variable (`g="git switch"; $g -c ...`), con llaves que se expanden
  (`{git,switch} -c ...`) o con comillas a mitad de palabra (`gi"t"`); ni con
  `git --attr-source <x>` o `--config-env <x>` (con `=` sí la ve). Tampoco si la crea
  un `git fetch <remoto> main:fix/39-x`.
- Una rama nueva no saca la tarjeta de «En revisión». Tampoco se devuelve nada
  al abandonar una issue: la etiqueta, la asignación y la tarjeta se quitan a
  mano.
- Con `run_in_background`, el gancho mira el resultado apenas se lanza el
  comando: puede no encontrar todavía la rama, la issue o el PR.
- Al crear una issue o un PR en un repositorio con tablero busca el enlace que imprime
  `gh`. Si el comando lo guarda en una variable o lo manda a un archivo, avisa que no
  movió la tarjeta.
- Un `Closes` agregado después de abrir el PR no mueve la tarjeta de la issue, y
  solo cuentan las issues del mismo repositorio que el PR.
- Los agentes del ciclo verificado (`CICLO_TURNO=1`) y las sesiones de
  issues-automáticas (`ISSUES_AUTOMATICAS=1`) no lo usan: de las issues y las
  revisiones se encarga quien los lanza.
