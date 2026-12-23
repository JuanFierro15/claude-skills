# Ciclo verificado: bloques con agy

Anexo de [../SKILL.md](../SKILL.md). Gemini no está en el ciclo de Juan: su
cuota es para revisar PR. El motor `agy` sigue en el script para quien no
tiene NaN (Miguel) o si Juan lo pide.

## El par sin NaN

Quien lanza no tiene NaN si no existe `estado/cupo-nan.json` en la skill. Su
par es agy implementando y Sonnet de Claude Code verificando:

| Bloque | Implementa (agy) | Verifica (Claude Code) | Respaldo, sin presupuesto de Gemini |
|---|---|---|---|
| Mecánico | `gemini-4-hydrogen-medium` | Sonnet `medium` | Sonnet `medium` implementa, Opus `medium` verifica |
| Normal | `gemini-4-hydrogen-high` | Sonnet `high` | Sonnet `high` implementa, Opus `high` verifica |
| Delicado | `gemini-4-neon-high` | Sonnet `high` | Sonnet `high` implementa, Opus `high` verifica |

- En `ciclo.json`, el implementador va como `{ "motor": "agy",
  "modelo": "gemini-4-hydrogen-high" }` y el verificador como
  `{ "motor": "claude", "modelo": "sonnet", "effort": "high" }`.
- Con `respaldo`, el script aplica el presupuesto diario de Gemini, no el
  cupo de NaN.
- Si el agy de quien lanza no corre en turbo (`always-proceed`), todo bloque
  lleva `permisosAgy`.
- Un bloque armado con OpenCode por error no se rompe: el script no puede
  leer el cupo de NaN y corre el bloque entero con el respaldo. Pero gasta
  solo Claude, y nada de Gemini.
- El script lanza agy con `--mode accept-edits` y el modelo fijado. Nunca
  `--dangerously-skip-permissions` sin que Juan lo autorice.

### Escalones cuando no converge

| Implementaba | Siguiente par |
|---|---|
| Hydrogen `medium` | Hydrogen `high` con Sonnet `high` |
| Hydrogen `high` | Neon `high` con Sonnet `high` |
| Neon `high` | Opus `high` implementa y Sonnet `high` verifica, en Claude Code |

Un escalón con agy vuelve a pasar por el presupuesto de Gemini; si no
alcanza, el script usa el respaldo.

### Revisión del PR sin NaN

El revisor se elige y se lanza con el procedimiento de
[revision-pr.md](revision-pr.md), que trae el comando y el encargo: de la
lista Neon `medium`, Carbon `high`, Sonnet `high` y Opus `high` se tacha
todo modelo que implementó o verificó algún bloque del PR, Sonnet en los
de contratos o seguridad y el que no tenga cuota, y revisa el primero que
queda (los dos primeros en un PR de contratos o seguridad). Lo
que cuenta es el modelo, no la familia (decisión de Juan).

En el par sin NaN eso da:

- Bloques de Hydrogen: revisa Neon; en contratos o seguridad, Neon y Carbon.
- Algún bloque de Neon: revisa Carbon; en contratos o seguridad, Carbon y
  Opus (solo Carbon, y la fusión espera a Juan, si Opus implementó o
  verificó algún bloque).
- Sin cuota de Gemini: revisa Opus, salvo que haya implementado o
  verificado algún bloque (respaldo o escalón). Si no queda nadie, o el PR
  es de contratos o seguridad, espera a que se renueve la cuota de Gemini.

Sin NaN, el revisor de Gemini sale de la reserva que el presupuesto diario
deja para revisar PR (`reservaRevision`).

## Campos de `ciclo.json` que solo valen con agy

| Campo | Obligatorio | Qué es |
|---|---|---|
| `reservaRevision` | no (0.15) | Solo si el par principal usa agy: fracción de la semanal de Gemini (mayor que 0 y menor que 1) reservada para revisar PR |
| `costoEstimadoBloque` | no (0.02) | Solo si el par principal usa agy: fracción de la semanal de Gemini (mayor que 0 y menor que 1) que se estima que gasta el bloque |
| `cuotaMinima` | no (0.1) | Fracción de cuota de agy (mayor que 0 y menor que 1) por debajo de la cual el script no lanza un turno de agy |
| `esperaCuotaMaxMinutos` | no (300) | Cuánto espera, como máximo, a que se renueve la cuota de 5 h antes de escalar `SIN_CUOTA` |
| `permisosAgy` | no (sin lista) | Ruta al JSON con los comandos que agy puede correr en el bloque. Relativa a la carpeta del bloque, o absoluta |

## Presupuesto diario de Gemini

Con `respaldo` y un par principal con agy, el script aplica el presupuesto
diario de Gemini = (lo que queda de la semanal − `reservaRevision`) ÷ días que
faltan para que se renueve:

- Suma lo gastado hoy, lo que reservaron los bloques en curso y
  `costoEstimadoBloque`. Si no alcanza, corre el bloque entero con el
  respaldo; si alcanza, deja su reserva hasta terminar, para que los bloques
  en paralelo no se pasen entre todos.
- `node scripts/ciclo.mjs --presupuesto [--costo <fracción>]` también muestra
  ese presupuesto, lo reservado y los bloques en curso.

Lo que hace el script:

- Elige el par con la primera lectura de `agy usage`. Usa el respaldo si la
  cuota de 5 h está bajo `cuotaMinima`, si la semanal está dentro de
  `reservaRevision` o si lo gastado hoy, más lo reservado por los bloques en
  curso, más `costoEstimadoBloque` llega al presupuesto del día. Si `agy
  usage` falla, usa el par principal.
- Lo que quedaba al empezar el día y las reservas se guardan en
  `estado/cuota-gemini.json` (o en la ruta de `CICLO_ESTADO_CUOTA`). Se leen
  y escriben bajo el candado `<estado>.lock`: si no lo logra en 30 s, evalúa
  sin reservas y lo anota en el log. Un candado de más de 10 s se da por
  abandonado.
- Con el par principal anota su reserva (`bloque`, `pid`, `inicioMs`,
  `fraccion`) y la quita al terminar, salga como salga. Las reservas de
  procesos que ya no existen o de más de 24 h se descartan.
- Antes de cada turno de agy lee `agy usage`: si la cuota semanal del grupo
  del modelo está por debajo de `cuotaMinima`, escala `SIN_CUOTA`; si lo que
  está bajo es la de 5 h, espera a que se renueve (hasta
  `esperaCuotaMaxMinutos`). Si `agy usage` falla, sigue sin revisar.

En `resultado.json`:

- `cuotaGemini`: `{ inicio, fin }`, cada uno `{ semanal, cincoHoras }` con la
  fracción que quedaba (`null` si no se pudo leer o si el par principal no
  usa agy; con el respaldo se sigue leyendo, aunque no corra ningún turno de
  agy).
- `presupuestoGemini`: `{ presupuestoDia, gastadoHoy, reservado,
  costoEstimado, disponible, motivo }` con lo que decidió el par, o `null` si
  no se evaluó (sin `respaldo`, o el par principal no usa agy).
- `permisosAgy`: la ruta resuelta del archivo, o `null` sin él.

`SIN_CUOTA` de agy: el `motivo` dice cuándo se renueva. Todos los Gemini
comparten cuota, así que pasar a otro Gemini no sirve: relanzar con el
respaldo.

Límites:

- El presupuesto se decide una vez por bloque, con un costo estimado: un
  bloque que gasta más que `costoEstimadoBloque` puede pasar el presupuesto
  del día. Mientras un bloque corre, lo que ya gastó cuenta dos veces (en lo
  gastado hoy y en su reserva); el error va hacia el lado de usar Claude.
- Si Gemini se usa fuera del ciclo (revisar PR, agy a mano) antes de la primera
  lectura del día, ese gasto no cuenta para el día; por eso un hook corre
  `--presupuesto` al abrir cada sesión.
- Si un proceso muere con el candado tomado y dos ciclos lo encuentran
  abandonado en el mismo instante, los dos pueden entrar a la vez. Es muy
  improbable y lo peor que pasa es una reserva que no se cuenta.

## Permisos de agy (`permisosAgy`)

En `-p`, lo que agy puede correr depende de `toolPermission` en su
`settings.json`:

- Con `request-review` (el valor por defecto de agy, el que usa Miguel) solo
  corre lo que está en `permissions.allow`. Si intenta otro comando, lo niega
  y cancela el turno entero.
- Con `always-proceed` (el que tiene Juan) corre todo sin preguntar, salvo lo
  que bloquea su lista `deny` global.

`permisosAgy` le da al bloque su propia lista sin tocar la global. El script
valida el archivo, escribe `logs/agy-settings.json` antes de cada turno de agy
(así un agente no puede cambiar su lista entre turnos) y se lo pasa con
`--settings`, que solo vale para esa sesión. Toda llamada `-p` de agy
(implementador o verificador, también al retomar) lo lleva; `agy usage`
nunca.

- `toolPermission` queda en `request-review` (o en `strict`, si el archivo lo
  pide), aunque la configuración global tenga `always-proceed`.
- El `allow` de la sesión reemplaza al global: lo que el bloque necesita tiene
  que estar en su lista.
- Las `deny` globales siguen activas. Por eso el archivo solo acepta
  `permissions.allow` y `toolPermission`: un `deny` reemplazaría el del
  usuario.
- Una regla `deny` se escribe `command(regex:(?is).*<comando>.*)`, para que
  encuentre el comando en cualquier parte, sin importar mayúsculas
  (PowerShell no las distingue) y también en un comando de varias líneas
  (`(?i)` solo no cruza el salto de línea). Una `deny` gana sobre un `allow`
  exacto. En turbo, una `deny` no cancela el turno ni aparece en
  `denied_actions`: agy recibe el error ("Matches user-configured deny
  rule") y sigue.
- Una regla nueva se prueba con agy real antes de dejarla puesta.

Cuándo se usa:

- Si el agy de quien lanza no tiene `always-proceed`, lo necesita todo bloque
  con agy.
- Con `always-proceed` es opcional: sirve para correr restringido un bloque de
  alto riesgo.

Cómo armar la lista:

- Se deriva del proyecto antes de lanzar: los scripts del manifiesto
  (`package.json` u otro), el runner de pruebas, `comandoPrueba`, los comandos
  que piden los criterios y los de lectura (`git status`, `git diff`, `rg`,
  `Get-Content`...). Antes de lanzar, revisar que la lista los cubra.
- Cada regla es `command(<comando exacto>)` o `command(regex:<expresión>)`.
  La expresión tiene que cubrir el comando entero.
- **La cola de una regex es una lista de caracteres permitidos, nunca `.*`.**
  Con `command(regex:hostname.*)`, agy corrió `hostname; whoami`. Con
  `[^;&|]*` bloqueó el `;`, pero corrió `echo $(whoami)`. La cola segura es
  `[\w ./:=,+'*-]*`: letras, números, espacios y `. / : = , + ' * -`, sin
  `$`, comillas dobles, paréntesis ni separadores.
- **La cola va separada del comando por un espacio:**
  `<comando>( [\w ./:=,+'*-]*)?`. Pegada al comando, la regla lo deja abierto
  como prefijo: `npx(\.cmd)? eslint[\w ./:=,+'*-]*` acepta `npx eslint-otro`
  (un paquete cualquiera), `git diff...` acepta `git difftool` y
  `npm run build...` acepta `npm run build-prod`. Con el espacio, esos se
  niegan y `npx eslint src/` sigue permitido.
- Para compartirla entre los bloques de un proyecto, va en
  `planificacion/comun/agy-permisos.json` y cada `ciclo.json` la apunta con
  `"permisosAgy": "../../../../comun/agy-permisos.json"`. Un bloque que
  necesita comandos que los demás no usan lleva su propio
  `agy-permisos.json` junto a `ciclo.json`.

```json
{
  "permissions": {
    "allow": [
      "command(regex:npm(\\.cmd)? (test|run (lint|build|test:unit))( [\\w ./:=,+'*-]*)?)",
      "command(regex:npx(\\.cmd)? (tsc|eslint|prettier|playwright test)( [\\w ./:=,+'*-]*)?)",
      "command(regex:git (status|diff|log|show|ls-files|rev-parse|grep)( [\\w ./:=,+'*-]*)?)",
      "command(regex:(rg|ls|cat|head|tail|wc|pwd)( [\\w ./:=,+'*-]*)?)",
      "command(regex:(Get-Content|Get-ChildItem|Select-String|Test-Path)( [\\w ./:=,+'*-]*)?)"
    ]
  }
}
```

La lista del bloque no necesita una regla para leer la carpeta del bloque
(`instruccion.md`, `criterios.md`, `verificacion.md`): con `permisosAgy` el
script agrega solo, al final de `permissions.allow` de `logs/agy-settings.json`,
la regla `read_file(<carpeta del bloque absoluta, con / y sin / final>)`, por
ejemplo `read_file(C:/Users/x/planificacion/etapas/6/bloques/B1)`. Sin ella,
agy en `-p` no puede leer un archivo de una carpeta fuera del repo. Es de solo
lectura (no deja escribir ahí), no lleva `/**` al final (con `/**` no
funciona) y el archivo de `permisosAgy` no se modifica.

Si agy niega algo, `consumo[].accionesNegadas` lo registra, el log de
progreso lo anota y el ciclo escala `PERMISO_NEGADO`: agy canceló el turno en
ese punto, aunque respondió `status: SUCCESS` sin texto. La lista es la de
`permisosAgy` o, sin ese campo, la del `settings.json` global de quien lanza,
si tiene `request-review` o `strict`. El `motivo` dice el rol, la ronda,
cuántas acciones y sus nombres; el log del turno en `logs/` muestra qué
intentaba. Si el comando es legítimo, agregarlo a la lista y relanzar con un
`retoma.md` (el trabajo hecho sigue en el árbol). Si no lo es, revisar la
instrucción.

### Permisos en vivo (`supervisor.permisosEnVivo`)

Con `"permisosEnVivo": true` dentro de `supervisor` en `ciclo.json`, el turno
del implementador `agy` (también en relanzamientos y al responder preguntas)
corre mediante el puente `agy acp` (`scripts/agy-acp.mjs`) en lugar de
`agy -p`. El verificador (`agy -p`) y los demás motores no cambian.

- `agy acp` no acepta `--settings`, así que la lista global de agy
  (`permissions.allow` y `permissions.deny`) sigue valiendo además de la lista
  del bloque (`permisosAgy`), y no se permite `toolPermission` en el archivo de
  `permisosAgy` (error de configuración; en una recarga del encargo cuenta el
  `supervisor` que ya corre).
- Solo se atiende un permiso mientras hay un `session/prompt` sin respuesta y
  agy sigue vivo. Fuera de eso (antes del prompt, después de su respuesta
  aunque venga en el mismo volcado, durante el cierre o con agy muerto,
  incluidas las que hacían cola) no se consulta al supervisor, no se anota en
  el registro ni cuenta como negación; si stdin sigue abierto se contesta
  `cancelled`.
- Cada petición `session/request_permission` la clasifica
  `clasificarPeticion` (`scripts/lib/permisos-vivo.mjs`) en este orden:
  0. **Antes de la lista del bloque**, para todo `run_command`:
     `BypassSandbox` con cualquier valor que no sea `false` o `null` se niega
     (`pide correr fuera del sandbox`), y un
     `Cwd` que sale del repositorio o no se entiende (no es texto, lleva `..`,
     es relativo a una unidad) se niega (`carpeta fuera del repositorio`).
  1. **Lista del bloque (`allow` de `permisosAgy`):** permite `command(...)`,
     `command(regex:...)` cubriendo el comando entero (`^(?:...)$`) y
     `read_file(...)` por ruta real que cuelga de ella (`allow_once`). La
     carpeta del bloque se puede leer siempre, aunque no haya `permisosAgy`.
  2. **Lista fija de lectura:** un `run_command` de una sola línea, separado
     por un espacio, con un programa y opciones de la tabla de abajo, consulta
     al supervisor (evento `permiso`). La forma sigue cómo parte los argumentos
     **PowerShell 5.1**, que es donde agy corre los comandos.
  3. **Todo lo demás:** se niega (`reject_once`).

  **Principio de la lista fija:** un comando o bien muestra solo nombres,
  conteos e identificadores del repositorio, o bien lee archivos nombrados uno
  por uno. Nunca recorre carpetas leyendo contenido ni muestra el contenido de
  una revisión.

  | Programa | Opciones | Argumentos |
  |---|---|---|
  | `git status` | `--short` `-s` `--branch` `-b` `--porcelain` `--long` | revisión o ruta |
  | `git log` | `--oneline` `--stat` `--shortstat` `--numstat` `--name-only` `--name-status` `--graph` `--decorate` `--all` `--merges` `--no-merges` `--first-parent` `--reverse`; con número: `-n` `--max-count` `--skip` | revisión o ruta |
  | `git ls-files` | `--cached` `-c` `--modified` `-m` `--deleted` `-d` `--others` `-o` `--exclude-standard` `--stage` `-s` | revisión o ruta |
  | `git ls-tree` | `-r` `-d` `-t` `-l` `--long` `--name-only` `--full-name` | revisión o ruta |
  | `git rev-parse` | `--short` `--abbrev-ref` `--verify` `--show-toplevel` `--is-inside-work-tree` | revisión o ruta |
  | `git rev-list` | `--count` `--all` `--merges` `--no-merges` `--first-parent` `--reverse`; con número: `-n` `--max-count` | revisión o ruta |
  | `git merge-base` | `--is-ancestor` `--all` | revisión o ruta |
  | `git describe` | `--tags` `--always` `--long` `--all`; con número: `--abbrev` | revisión o ruta |
  | `cat`, `nl`, `stat`, `sha256sum` | ninguna | archivos |
  | `file` | `-b` `--brief` | archivos |
  | `wc` | `-l` `-w` `-c` `-m` | archivos |
  | `head`, `tail` | con número: `-n` `-c`; y `-<número>` | archivos |
  | `pwd` | ninguna | ninguno |

  La lista fija **no cubre** lo que la lista global de agy ya deja correr: eso
  no llega como petición de permiso y no pasa por esta tabla.
- **La forma, en detalle** (lo que no la cumple se niega):
  - el valor de una opción con número es de 1 a 9 cifras (`-n 5`, `-n5`,
    `--max-count=5`, `--max-count 5`); sin valor, o una bandera con `=`, no
    cumple. `--` separa opciones de argumentos;
  - letras, números y `. _ / \ -` y `+`; `~ ^ @` solo en argumentos de `git`
    (nunca `~` ni `@` al comienzo). Ningún argumento lleva `:`, `,` ni `=`;
  - las comillas dobles encierran el argumento entero (`"dos palabras"`, no
    `"a".env`), y lo de dentro no termina en `\`;
  - nada que empiece con un solo guion puede llevar `.` (PowerShell parte
    `-x.y` en `-x` y `.y`);
  - el programa y el subcomando tienen que estar en la tabla (`constructor` no);
  - cada argumento queda dentro del repositorio y sin segmentos sensibles
    (`.git`, `.ssh`, `.aws`, `.credentials`, `secrets`, `.env`, `.env.*`,
    `*.pem`, `*.key`), en el texto y en la ruta real (un enlace interno o un
    nombre corto no los esconden), resuelto desde `args.Cwd` si viene (que
    tampoco puede ser sensible);
  - donde la tabla dice `archivos` va al menos uno, y cada uno existe y es un
    archivo normal en su ruta real, no una carpeta;
  - el comando entero no pasa de 4096 caracteres (cada argumento se resuelve
    en disco).
- **Revalidación:** después de que el supervisor permite, y al usar una
  decisión guardada, la petición se clasifica otra vez justo antes de
  contestar; si ya no pasa, se niega con `quien` `regla` y el motivo nuevo.
- **Topes y caché:** máximo **5** consultas al supervisor por turno (luego se
  niega sin llamar); un comando repetido en la misma carpeta (`Cwd` resuelto,
  o el repositorio) reutiliza la primera decisión sin volver a llamar al
  supervisor. Tras una negación sin texto posterior del agente, el puente
  continúa en la misma sesión hasta **5** veces por turno (`denied_actions` al
  agotarse). La continuación ofrece preguntar salvo en el turno de "sin más
  preguntas" (y sus relanzamientos).
- **Respaldo:** si falla cualquier paso previo al `session/prompt` (arranque,
  `initialize`, `session/new` / `session/resume`, `session/set_mode` o
  `session/set_model`), o uno no contesta en 60 s, el puente cierra ese agy,
  anota el motivo en el registro y corre `agy` con los argumentos de `agy -p`.
  Tras mandar el prompt nunca repite el turno: si agy muere (también al
  escribirle), el turno termina en `ERROR`.
- **Registro y resultado:** si una decisión no se puede escribir en el
  registro, se niega. Cada decisión se escribe al instante en
  `supervisor/permisos-<logBase>.jsonl` (`detalle` recortado a 500 caracteres)
  y pasa a `resultado.json` en `supervisor.permisos` (solo si hubo alguna),
  junto con `supervisor.llamadas` y `supervisor.fallas` (evento `permiso`;
  las fallas llevan `turno`). Las fotos se llaman según el turno real
  (`permiso-<logBase>-<n>/`), así un relanzamiento no pisa las del primer
  intento. Si ningún `session/prompt` devuelve `usage`, la salida no lo lleva.
  Un respaldo a `agy -p` también entra en `supervisor.permisos`, con `accion`
  `acp`, `decision` `respaldo` y `quien` `falla`, aunque no hubo ninguna
  decisión de permiso. Si se decide permitir y agy no ofrece `allow_once`, se
  contesta `cancelled` y queda anotado como `negar`.

## Auditoría de los turnos de agy

El ciclo audita los accesos de cada turno de agy leyendo la conversación que
agy deja en disco, como hace con el historial de Claude Code (el detalle de la
clasificación está en [script.md](script.md), "Auditoría de los turnos").

- La conversación es una base SQLite en
  `~/.gemini/antigravity-cli/conversations/<conversation_id>.db`. La carpeta
  se cambia con la variable `CICLO_AGY_CONVERSACIONES` (la usan las pruebas).
  El `conversation_id` es el de la salida de `agy -p --output-format json`.
- Se abre en solo lectura con `node:sqlite`. Con un Node que no lo trae, los
  turnos quedan sin auditar (`node:sqlite no disponible`) y el ciclo sigue.
- Al retomar una conversación, la misma base sigue creciendo: el script cuenta
  los pasos antes del turno y audita solo los que dejó ese turno. Si la salida
  trae otro `conversation_id`, esa base se lee entera.
- Se leen los pasos de herramienta (`step_type = 132`): `run_command`,
  `read_file`, `write_file`, `edit_file` y `search_web`. El estado del paso
  decide el resultado: 3 (terminó) y 6 (en segundo plano) cuentan como
  ejecutados, 7 (negado por la lista de permisos) sale como acceso `negado`, y
  cualquier otro deja el turno sin auditar (`llamada sin resultado:
  <herramienta>`).
- **Tipos de paso:** los de tipo 14, 15, 17 y 101 se aceptan solo si no traen
  llamada en `5.4`; si la traen, el turno queda sin auditar con `paso <idx>:
  llamada en un paso de tipo <t>`, y si no se pueden leer, con `paso <idx>:
  protobuf ilegible`. Cualquier otro tipo (distinto de 132) deja el turno sin
  auditar con `paso <idx>: tipo de paso desconocido <t>`.
- `update_steps` y `finish` se omiten: no tocan archivos ni la red.
  `manage_task` se omite solo con `Action` igual a `list`, `status` o `kill`;
  `send_input` le escribe al stdin de un proceso vivo. Sin `Action` el turno
  queda sin auditar con `paso <idx>: manage_task sin Action`, y con cualquier
  otro valor con `paso <idx>: manage_task con Action <valor>` (el valor en
  JSON, por ejemplo `"send_input"`).
- **Campo repetido:** si en una ruta que se lee (`5.4`, los campos 1, 2 y 3 de
  la llamada o `140.2.6.2.7`) el número de campo buscado aparece más de una
  vez en el mismo mensaje, el turno queda sin auditar con `paso <idx>: campo
  repetido en el protobuf`. El script no imita la regla de protobuf (vale el
  último) porque tomar uno u otro podría ocultar una llamada.
- **Lista blanca de Engram:** un `call_mcp_tool` cuyo `ServerName` es
  exactamente `engram` se omite, porque Engram solo lee y escribe su propia
  memoria. Cualquier otro servidor (también `engram-otro` o `Engram`) deja el
  turno sin auditar con `herramienta sin auditar: call_mcp_tool
  <servidor>/<herramienta>`, igual que cualquier herramienta desconocida.
- **Línea de `BypassSandbox`:** si el turno trae `run_command` con
  `BypassSandbox: true`, el log dice `r<n> <rol>: agy corrio <k> comandos fuera
  del sandbox`. Es solo un aviso para revisar el diff: no cambia
  `resultado.json`.
- **El formato interno puede cambiar con agy.** El `step_payload` es un
  protobuf sin esquema publicado y el script solo conoce los campos medidos en
  agy 1.5.28 (la llamada en el campo `5.4` con id, nombre y argumentos JSON, y
  la carpeta donde corrió un comando en `140.2.6.2.7`). Si una versión nueva
  mueve la llamada o cambia el nombre de un argumento que la auditoría
  necesita (`CommandLine`, `Path`, `query`), el turno queda sin auditar con
  su motivo en vez de dar un resultado falso. Si lo que se mueve es la
  carpeta del comando, el `run_command` se audita desde la carpeta del
  repositorio, que es donde agy arranca. Al ver `turnosSinAuditar` de agy en bloques que antes se
  auditaban, revisar primero la versión de agy.

## El agy de Juan

- Corre en turbo (`toolPermission: always-proceed`, en
  `~/.gemini/antigravity-cli/settings.json`) con una lista `deny` global que
  bloquea `git push`, `git reset --hard`, `git clean` y los borrados
  recursivos. Juan no usa agy sin Claude, así que no importa que también lo
  bloquee en la terminal.
- Hoy solo se usa para que Neon y Carbon revisen PR
  ([revision-pr.md](revision-pr.md)).
