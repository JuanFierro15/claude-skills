# Ganchos de git

Estos ganchos viven en `hooks/git/` y se activan como `core.hooksPath` global.
Ponen la regla de Juan en git mismo: `main` y `master` no se mueven ni reciben
empujes desde una sesión de Claude Code. Todo cambio va en una rama nueva y
llega a `main` por un PR.

## Qué bloquea

- Cualquier actualización de `refs/heads/main` o `refs/heads/master` (commit,
  merge, cherry-pick, revert, `git am`, `git reset --hard`, etc.) que deje la
  rama en un commit que no esté en la rama del mismo nombre de algún remoto con
  URL no local (`refs/remotes/<remoto>/main` o `.../master`). Lo revisa
  `reference-transaction` en el estado `prepared`.
- Cualquier `git push` que actualice o borre `refs/heads/main` o
  `refs/heads/master` de un remoto cuya URL configurada
  (`remote.<nombre>.url`) no sea local. Lo revisa `pre-push`. La revisión usa
  la configuración del remoto, no la URL reescrita que recibe el gancho.

Al rechazar, el mensaje en español dice qué se intentó, que el flujo es una
rama nueva y un PR, y que no se busque otra forma de hacerlo.

## Qué deja pasar

- Un commit en una rama de trabajo.
- `git switch main`.
- `git pull` y `git merge --ff-only origin/main` cuando `main` avanza a un
  commit que ya está en `origin/main`.
- `git reset --hard origin/main`.
- `git clone` de un remoto (la rama se crea desde cero).
- Borrar una rama local que no sea la actual.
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
- Los remotos con URL local no cuentan: un repositorio cuyos remotos son todos
  locales no se protege. Es a propósito, para no romper pruebas ni clones
  locales.
- Si el remoto no local todavía no tiene la rama de seguimiento
  (`refs/remotes/<remoto>/main`) o el commit no está en ella, la actualización
  de `main` se rechaza. Hay que traer primero el remoto con `git fetch`.
- Un push directo a una URL suelta, sin remoto configurado, no se puede
  clasificar y se deja pasar.
