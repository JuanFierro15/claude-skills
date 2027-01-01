# Ciclo verificado: el script por dentro

Anexo de [../SKILL.md](../SKILL.md). Se lee para entender un resultado raro,
para configurar el cupo de NaN o para cambiar el script. Lo de agy está en
[agy.md](agy.md).

## Módulos

`ciclo.mjs` tiene solo `main` (el ciclo, turno por turno) y la prueba final;
lo demás está en `scripts/lib/`. Un bloque que cambia el script lee el módulo
que toca y la parte de `main` que lo usa, no todo:

| Módulo | Qué tiene |
|---|---|
| `comun.mjs` | Constantes, rutas de la skill y ayudas pequeñas |
| `preguntas.mjs` | Preguntas del implementador: formato, consulta, respuesta, espera, `aclaraciones.md` y los prompts con que sigue |
| `archivos.mjs` | Porcelain de git, globs, instantáneas del repo y `HEAD` |
| `senales.mjs` | Señales de pruebas debilitadas contra `HEAD` |
| `procesos.mjs` | Observador de procesos, cierre por turno, `ejecutarProcesoConLimite` |
| `veredicto.mjs` | JSON del veredicto, `verificacion.md`, hallazgos y criterios |
| `motores.mjs` | Comandos de agy, Claude Code y OpenCode, sus salidas y el consumo |
| `permisos-vivo.mjs` | Clasificación en vivo de peticiones de permiso para `agy acp` |
| `acp.mjs` | Cliente ACP (JSON-RPC 2.0) y puente de permisos en vivo |
| `config.mjs` | Lectura y validación de `ciclo.json`, roles, respaldo y permisos de agy |
| `revision-previa.mjs` | Revisión previa por código: rutas de los motores (importa solo de `motores.mjs`) |
| `material-previa.mjs` | Material de la revisión previa del supervisor: lo arma, lo borra y decide con las listas del veredicto, sin modelo (`supervisor.mjs` lo recibe de `ciclo.mjs`, no lo importa) |
| `cupo-nan.mjs` | Cupo de NaN |
| `presupuesto-gemini.mjs` | Cuota de Gemini, reservas, candado y `--presupuesto` |
| `auditoria.mjs` | Auditoría de los accesos de OpenCode, Claude Code y agy |
| `sesion-claude.mjs` | Historial de sesión de Claude Code: lo ubica y traduce sus llamadas para la auditoría |
| `sesion-agy.mjs` | Conversación de agy (base SQLite): la ubica, cuenta sus pasos y traduce sus llamadas para la auditoría |
| `metricas.mjs` | `--metricas`: junta los `resultado.json` de una carpeta |
| `supervisor.mjs` | Supervisor: foto, veredicto, plantilla y `--supervisar` |

Cada módulo importa solo de los anteriores de la tabla, y `ciclo.mjs`
reexporta los nombres que usan las pruebas.

## Cupo de NaN (`estado/cupo-nan.json`)

Un solo archivo para todos los bloques, en la carpeta `estado/` de la skill
(no se versiona). Si falta o es inválido, los bloques con `respaldo` corren
con el respaldo y el motivo queda en `resultado.json`.

```json
{
  "diaRenovacion": 6,
  "horaRenovacionUtc": "19:33",
  "margen": 0.02,
  "modelos": { "deepseek-v4-flash": 1000000000, "glm5.3-flash": 500000000 }
}
```

- `diaRenovacion`: día del mes (1 a 31) en que se renueva el cupo, en UTC. Un
  31 se toma como el último día de los meses más cortos.
- `horaRenovacionUtc` ("00:00" por defecto): hora de la renovación, en UTC
  y en formato "HH:MM". El panel de NaN dice 19:33. Antes de esa hora, el
  día de la renovación todavía cuenta como el periodo anterior.
- `margen` (0.05 si falta; el de Juan es 0.02): fracción de cada cupo que no
  se toca.
- `modelos`: límite por periodo de cada modelo, en tokens, con el id sin
  `nan/` ni variante.

La consulta de uso va por fechas: el día de la renovación cuenta también las
horas previas a la hora de renovación, y el error va hacia el lado de usar
Claude.

## Entorno de los turnos

Todo turno del implementador y del verificador, con cualquier motor, lleva
`CICLO_TURNO=1`. Con eso un gancho sabe que el comando es de un agente del
ciclo: `hooks/claude/suite-en-github.mjs` no le aplica la regla de la suite
completa, porque el agente necesita correr las pruebas del bloque.

## OpenCode (`motor: "opencode"`)

- El script lo lanza con `opencode run --standalone --archived --auto
  --format json -m <modelo>`, con `OPENCODE_DISABLE_CLAUDE_CODE=1`. En las
  correcciones retoma la misma sesión con `--session`. Lo busca en la
  instalación de npm (`%APPDATA%\npm\node_modules\@opencode\cli`) o en el
  `PATH`. Fuera del ciclo, OpenCode se lanza igual, con `con-limite`.
- Va con el `AGENTS.md` de ejecutor (`~/.config/opencode/AGENTS.md`). La
  lista `deny` global de `~/.config/opencode/opencode.jsonc` (push,
  `reset --hard`, `clean`, borrados recursivos, leer `.env`) sigue activa.
- Cada turno recibe además, en `OPENCODE_CONFIG_CONTENT`, permisos que
  niegan leer fuera del repositorio (salvo la carpeta del bloque) y la web.
  Eso no cubre la terminal (`git -C ../otro`, rutas absolutas): por eso el
  script audita cada turno.
- Al verificador le agrega al final del encargo el formato del veredicto, y
  valida la respuesta como con los otros motores.
- Se le acaba el cupo cuando el error de un evento de error del turno (su
  campo `error` o `part.error`, no el texto del agente) o la salida de
  errores nombra `429`, `too many requests`, `rate limit`, `usage limit`,
  `quota` o `insufficient balance`, `credits` o `funds`: el bloque escala
  `SIN_CUOTA`. Un agente que solo escribe "quota" en su respuesta no corta
  el bloque.

## Supervisor (`--supervisar`)

Un modelo de Claude Code que corre en solo lectura (`--tools Read,Glob,Grep`)
mira una **foto** de lo que pasa en un bloque y devuelve un veredicto en JSON.
El script decide qué hacer con el veredicto; el supervisor nunca actúa. El
ciclo normal lo llama en la revisión previa y en los eventos `tiempo`,
`negacion`, `veredicto-invalido`, `pregunta` y `permiso` (con `permisosEnVivo: true`)
si `ciclo.json` trae el campo `supervisor` (`{ modelo, effort, permisosEnVivo, revisionPrevia }` opcionales, por defecto `"sonnet"`,
`"medium"`, `false` y `true`; `{}` equivale a los de defecto, y ausente o `null` lo
desactiva). `"revisionPrevia": false` apaga solo la revisión previa; un valor que
no es booleano termina en `ERROR` con código 2. `effort` acepta los mismos valores que un rol de claude (`low`,
`medium`, `high`, `xhigh`, `max`) y `modelo` no puede empezar con `-` (sería
una opción de `claude`); si no, el bloque termina en `ERROR` con código 2. El
evento `revision-pr` no lo llama el ciclo: su foto la arma el orquestador
([revision-pr.md](revision-pr.md), sección 5) y la pasa a `--supervisar`.
También puede correrse a mano:

```
node ciclo-verificado/scripts/ciclo.mjs --supervisar <fotoDir> --modelo <modelo> [--effort <effort>] [--timeout <minutos>]
```

Imprime una vez el resultado de `ejecutarSupervisor` como JSON y sale con 0 si
`ok` es `true` y con 1 si es `false`. Los argumentos tienen esta forma exacta
(las opciones van en cualquier orden y la carpeta antes, en medio o al final):

- un solo argumento posicional, la carpeta: texto no vacío que no empieza
  con `-`;
- `--modelo <valor>`, obligatorio, una sola vez;
- `--effort <valor>`, opcional, una sola vez;
- `--timeout <minutos>`, opcional, una sola vez, un entero > 0 sin ceros a la
  izquierda; el valor debe dar un entero (`Number.isInteger`), así que uno de
  309 dígitos o más, que da `Infinity`, se rechaza;
- el valor de `--modelo` y de `--effort` es texto no vacío ni solo espacios
  que no empieza con `-` (`--modelo --effort` no toma `--effort` como valor:
  se rechaza). Un valor con espacios alrededor de texto se acepta sin
  recortarlo.

Cualquier otra entrada (opción repetida, desconocida o sin valor, carpeta
vacía o que empieza con `-`, una segunda carpeta) escribe el uso en stderr y
sale con 2 sin lanzar nada. No lee `ciclo.json`, no toca git y no escribe
`resultado.json`. El límite de tiempo sale de `ejecutarMotor`, igual que en
los turnos: `--timeout` (10 por defecto) más 10 minutos, o
`CICLO_TIMEOUT_AGY_MS`. `CICLO_CLAUDE` elige el ejecutable.

**La foto** es una carpeta. Obligatorio: `foto.json`. Opcionales, a su lado y
de texto: `instruccion.md`, `criterios.md`, `ciclo.json`,
`agy-settings.json`, `log-cola.txt`, `diff.txt`, `diff-desde-revision.txt`,
`salida-turno.txt`, `aclaraciones.md` y `hallazgos-r<ronda>.md`. En
`revision-previa`, el script la arma en
`<carpeta del bloque>/supervisor/revision-previa/` (vaciándola antes si
existía): `foto.json` (con `evento: "revision-previa"`, `turno: null`,
`llamadas: []` y `detalleEvento` con el prompt del primer turno del
implementador y el motor y modelo de los dos roles del par elegido), copias
de `instruccion.md`, `criterios.md` y `ciclo.json`, y `agy-settings.json`
solo si algún rol del par elegido es `agy` y hay `permisosAgy`; además,
`aclaraciones.md` si el bloque lo tiene, y el material (ver "Material de la
revisión previa"). En
`revision-pr` son además obligatorios `ronda-1.md`, `ronda-2.md`,
`propuesta.md` y `diff.patch`.

```json
{
  "version": 1,
  "evento": "tiempo",
  "bloque": "B4.1-sintaxis-rara",
  "turno": {
    "rol": "verificador", "motor": "claude", "modelo": "sonnet",
    "ronda": 0, "minutosTranscurridos": 80, "timeoutMinutos": 100, "extensiones": 0
  },
  "detalleEvento": "el turno llego al 80 % de timeoutMinutos",
  "llamadas": [
    { "herramienta": "bash", "detalle": "node --test ..." },
    { "herramienta": "read", "detalle": "C:/repo/x.mjs", "negado": true }
  ],
  "revisionAnterior": null
}
```

- `evento`: `revision-previa`, `negacion`, `tiempo`, `veredicto-invalido`,
  `pregunta`, `permiso` o `revision-pr`.
- `turno`: obligatorio (`rol` es `implementador` o `verificador`; `ronda`,
  `minutosTranscurridos`, `timeoutMinutos` y `extensiones` son enteros >= 0),
  salvo en `revision-previa` y `revision-pr`, donde es `null` o no está (si
  viene, se valida igual).
- `llamadas`: arreglo, puede ser vacío; cada una con `herramienta` y `detalle`
  de texto y, si está, `negado` booleano.
- `revisionAnterior`: `null`, ausente o `{ hora, accion, causa }` de texto no
  vacío (se revisan en ese orden; uno vacío da `foto invalida:
  revisionAnterior.<campo> no puede ser vacio`). Sin `causa` el supervisor no
  puede saber si un `relanzar` anterior fue por la misma causa.
- `revisionPr`: solo en `revision-pr`, `{ pr, rondas, modeloPropuesta,
  revisores }`. Se revisa después de lo anterior y en este orden, con el motivo
  que da cada falla:
  - `revisionPr` es un objeto: `foto invalida: revisionPr debe ser un objeto`;
  - `pr`, entero mayor que 0: `foto invalida: revisionPr.pr debe ser un entero
    mayor que 0`;
  - `rondas`, exactamente 2: `foto invalida: revisionPr.rondas debe ser 2`, y
    con un entero de 3 o más `foto invalida: revisionPr.rondas es <n>: desde la
    cuarta ronda decide una persona`;
  - `modeloPropuesta`, texto con algo más que blancos: `foto invalida:
    revisionPr.modeloPropuesta debe ser texto no vacio`;
  - `revisores`, arreglo con al menos un texto: `foto invalida:
    revisionPr.revisores debe ser un arreglo con al menos un texto`, o `foto
    invalida: revisionPr.revisores[<i>] debe ser texto no vacio`;
  - `ronda-1.md`, `ronda-2.md`, `propuesta.md` y `diff.patch`, cada uno un
    archivo normal (no un enlace) que se puede leer, en UTF-8, sin caracteres
    nulos y con algo más que blancos: `foto invalida: <nombre> debe ser un
    archivo con texto`. `>` de Windows PowerShell 5.1 guarda en UTF-16 y no
    vale. En `revision-pr`, `foto.json` cumple lo mismo que esos cuatro, se mira
    justo después de `evento` y su motivo es `foto invalida: foto.json debe ser
    un archivo con texto`.
- `validarFoto(fotoDir)` da `{ ok: true, foto }` o `{ ok: false, motivo }` con
  el campo que falló (`foto invalida: turno.ronda debe ser un entero >= 0`);
  nunca lanza.

**El veredicto** (`esquemas/supervisor.json`, sin campos de más):
`accion`, `tipoCausa`, `causa` (texto), `evidencia` (arreglo de al menos un
texto), `mensajeAgente` y `respuesta` (opcionales).
`validarVeredictoSupervisor(veredicto, evento)` aplica además esta tabla y
estas reglas:

| `evento` | Acciones permitidas |
|---|---|
| `revision-previa` | `continuar`, `avisar` |
| `tiempo` | `extender`, `cancelar`, `relanzar`, `avisar` |
| `negacion` | `relanzar`, `cancelar`, `avisar` |
| `veredicto-invalido` | `relanzar`, `avisar` |
| `pregunta` | `responder`, `consultar` |
| `permiso` | `permitir`, `negar` |
| `revision-pr` | `continuar`, `consultar` |

- `responder` exige `respuesta` (texto con algo más que blancos) y acepta
  cualquier `tipoCausa`; `respuesta` solo va con `responder`.
- `consultar` exige un `tipoCausa` distinto de `ninguna`.
- `continuar`, `extender` y `permitir` exigen `tipoCausa` `ninguna`; `avisar`,
  `cancelar` y `negar`, uno distinto de `ninguna`; `relanzar`,
  `infraestructura` o `agente`.
- `mensajeAgente` es obligatorio con `relanzar` y `agente`, y está prohibido
  en cualquier otro caso.
- Un evento desconocido no es válido.

**La ejecución.** `ejecutarSupervisor({ fotoDir, modelo, effort,
timeoutMinutos, env })` valida la foto, arma el prompt con
`plantillas/supervisor.md` (`{{EVENTO}}`, `{{FOTO}}` con la ruta absoluta y
`{{ACCIONES}}` con las del evento) y lanza `claude -p <prompt> --model
<modelo> [--effort <effort>] --strict-mcp-config --tools Read,Glob,Grep
--permission-mode dontAsk --output-format json --json-schema <esquema>
--append-system-prompt <modo supervisor>` con `cwd` en la carpeta de la foto.
El supervisor nunca corre con `vigia`.
Con `dontAsk`, claude niega toda lectura fuera de su `cwd`: el supervisor solo
lee la carpeta de la foto (con `auto` podía leer cualquier archivo de la
máquina). Con `material` (solo en `revision-previa`) usa la plantilla y el esquema
de "Material de la revisión previa", y el resultado trae además `decision`.
No escribe ni borra nada. Devuelve `{ ok: true, veredicto, consumo, segundos }`
(`consumo` con la forma de un turno de Claude Code), o `{ ok: false, motivo }`
(con `consumo` y `segundos` si llegó a lanzar el motor). Cuando llegó a leer la
salida, los dos casos traen además `sessionId` y `permissionDenials` (el
arreglo `permission_denials` de la salida, o `[]` si no es un arreglo). Da
`ok: false` cuando:

- la foto es inválida (no lanza el motor);
- la configuración es inválida (no lanza el motor): el motivo empieza con
  `configuracion: ` y nombra el campo. Se rechazan una llamada sin objeto
  (`ejecutarSupervisor()`, `null`, un texto), un `modelo` que no es texto, está
  vacío o solo tiene espacios, un `effort` presente que no es texto, está
  vacío o solo tiene espacios y un `timeoutMinutos` presente que no es un
  entero > 0 (`'10'`, `0`, `-1`, `1.5`, `1n`, `NaN`). La foto se valida antes
  que el modelo; sin `timeoutMinutos` se usa 10;
- en `revision-pr`, el supervisor es el mismo modelo que propuso el arreglo o
  que revisó, o no se puede saber (no lanza el motor; ver "El mismo modelo");
- la plantilla tiene un marcador desconocido, un `{{` que queda al quitar los
  tres marcadores conocidos en una sola pasada (`{{FO{{EVENTO}}TO}}`) o no se
  puede leer: el motivo empieza con `plantilla:` (no lanza el motor);
- falla algo inesperado: `error interno: <mensaje>`. `ejecutarSupervisor`
  nunca lanza;
- no se pudo lanzar claude, se pasó del tiempo o salió con código distinto
  de 0;
- la salida no es JSON, trae `is_error` o no trae el veredicto estructurado;
- el veredicto no cumple el esquema ni la tabla del evento.

**El mismo modelo (solo `revision-pr`).** Después de validar `modelo`, `effort`
y `timeoutMinutos` y antes de leer la plantilla, cada nombre de modelo se
compara por su familia de Claude: en minúsculas, `opus`, `sonnet`, `haiku` o
`fable` como palabra entera (a cada lado, el principio, el final o un carácter
que no es letra). `sonnet`, `claude-sonnet-5-6` y ` Sonnet ` son el mismo;
`opusplan` no nombra ninguno. No se lanza el motor y el motivo es:

- `configuracion: en revision-pr modelo debe nombrar opus, sonnet, haiku o
  fable`, si `modelo` no nombra exactamente una;
- `configuracion: modelo no es un nombre de modelo reconocido`, si nombra una
  pero no tiene la forma de Claude;
- `configuracion: <campo> no dice que modelo de Claude es`, si
  `revisionPr.modeloPropuesta` o `revisionPr.revisores[<i>]` contiene `claude` y
  no nombra exactamente una;
- `configuracion: el supervisor (<familia>) es el mismo modelo que propuso el
  arreglo`;
- `configuracion: el supervisor (<familia>) es el mismo modelo que reviso una de
  las rondas`;
- `configuracion: <campo> no es un nombre de modelo reconocido`, si ese nombre,
  que pasó los chequeos anteriores, no tiene una forma aceptada.

Las formas aceptadas son tres: un modelo de Claude (`claude-sonnet-5-6`), uno de
otra casa (`gemini-4-neon-medium`) y una persona (`una persona`). Es una lista
cerrada: un alias como `opusplan` o `default` no dice qué modelo trabajó. Cada
nombre se compara entero, sin los blancos de los lados y en minúsculas:

- Claude: `claude-` opcional; una familia (`opus`, `sonnet`, `haiku` o
  `fable`); una versión opcional, pegada o con un guion, de números separados
  por un solo punto o un solo guion (`5`, `-5-6`, `-4.5`, `-4-5-20250929`); y
  `[1m]` opcional al final.
- Gemini: `gemini-4-neon`, `gemini-4-carbon`, `gemini-4-hydrogen` o
  `gemini-helium`, siempre con su nivel: `-low`, `-medium`, `-high` o `-xhigh`.
- NaN: `deepseek-v4-flash` o `glm5.3-flash`, con `nan/` opcional antes y
  `#high` opcional al final.
- Una persona: el texto `una persona`.

Un prefijo de otro proveedor (`anthropic/`, el de Bedrock) no vale. Un modelo
que falte se agrega aquí y en el código.

### Material de la revisión previa

Para que la revisión previa vea lo que ya existe, el script agrega a la foto una
copia de las pruebas y de los archivos que nombra el encargo
(`lib/material-previa.mjs`, sin modelo). Con ella usa
`plantillas/revision-previa.md` y `esquemas/revision-previa.json`; los demás
eventos, `--supervisar` y una foto sin material siguen con
`plantillas/supervisor.md` y `esquemas/supervisor.json`.

**Qué entra.** Parte de `git ls-files --cached --others --exclude-standard`, sin
`pruebasVerificador`, la carpeta del bloque ni lo que cubre `ignorar`:

- las pruebas de `comandoPrueba`, por ruta, por carpeta (`.` es el repositorio
  entero) o por glob. Una ruta absoluta dentro de `repo` vale como la relativa. Si
  ningún argumento da con una prueba, o el comando es `npm test` sin argumentos,
  entra la suite entera;
- los archivos que nombran `instruccion.md` y `criterios.md`, por su ruta o por el
  final de ella si da con uno solo.

Si no todo cabe, primero va lo que nombra el encargo y después las pruebas de menor
a mayor. Un archivo entra completo o no entra: queda en `omitidos`, con su motivo,
si pasa de 150 KB, si no cabe en los 400 KB del total, si es binario, no es UTF-8,
no está en el disco o no se puede leer, si es un enlace o está en una carpeta
enlazada, o si su nombre es sensible (`.env*`, `*.env`, `.npmrc`, `.netrc`,
`.pypirc`, `credentials`, `credentials.json`, `.credentials*`, `id_rsa*` y las
demás llaves SSH, las extensiones `pem`, `key`, `pfx`, `p12`, `p8`, `jks` y
`keystore`, y lo que está en `secrets/`, `.ssh/`, `.aws/`, `.credentials/` o
`.gnupg/`).

**Los archivos.** `material/<ruta>.txt` son las copias, que se borran al volver la
llamada, también si falló. Se borra solo lo que creó el script, uno por uno y sin
seguir enlaces: un archivo ajeno se queda y su carpeta sale en el log. Una copia que
no se pudo leer o borrar es una falla. `material.json` se conserva:

- `suiteEntera`; `pruebas` y `otros`, las rutas que entraron;
- `archivos`: `{ ruta, bytes, sha256 }` de cada uno;
- `fueraDePermitidos`: los archivos y carpetas que nombra el encargo, o que se
  crearían en una carpeta que existe, sin cubrir por `permitidos`;
- `ambiguos`: `{ texto, candidatas }` de cada nombre que da con varios archivos;
- `pruebasSinMirar`: cuántas pruebas del repositorio no corre `comandoPrueba`;
- `omitidos`: `{ ruta, motivo, prueba }`, y `bytes` si se midió.

**El veredicto** trae tres listas más: `revisadas` (`{ archivo, cita, exige }`, una
por prueba), `rutas` (`{ ruta, seCambia, cita }`, una por cada una de
`fueraDePermitidos`) y `choques` (`{ archivo, cita, pide, porque }`). Una lista que
falta cuenta como vacía; una mal formada deja el veredicto no válido. Una cita se
comprueba si tiene 12 caracteres o más y está en su archivo, sin contar espacios ni
saltos de línea. El script decide en este orden:

1. `avisar`, diga lo que diga el modelo, si hay un choque comprobado (`cita` en el
   archivo que nombra y `pide` en la instrucción o los criterios), o una ruta con
   `seCambia: true`, sin cubrir por `permitidos` y con su cita en el encargo o en
   un archivo de la foto. No frena la ruta que `permitidos` no controla, porque el
   control de archivos no la mira: la que queda fuera del repositorio (absoluta, con
   `~/`, con `..` o de una unidad, como `D:x.txt`), la que está en
   `pruebasVerificador` o en la carpeta del bloque, la que cubre `ignorar` y la que git
   ignora (`git check-ignore`, que se consulta al final y solo para la que de otro modo
   frenaría; si falla, la ruta cuenta como controlada).
2. `avisar` si lo dijo el modelo, aunque falten entradas.
3. Veredicto no válido si falta una prueba o una ruta, o si una cita de `revisadas`
   no aparece: es una falla del supervisor, con lo que falta, y el ciclo sigue. A
   una prueba de menos de 12 caracteres le basta su entrada.
4. `continuar`.

Lo que el modelo señaló y no se pudo comprobar, o `permitidos` no controla, no
frena, pero queda en el log y en `sinComprobar` con su motivo. Las rutas del
encargo y las del veredicto las lee la misma función (`leerRuta`): `docs//x.md`,
`./docs/x.md` y la absoluta son la misma ruta, y la raíz y una carpeta valen igual con
barra final o sin ella. La de una copia (`material/src/a.js.txt`) no se traduce: se
confundiría con un archivo del repositorio que se llama así, y ese archivo cuenta como
no revisado.

**La caché.** La llamada con material lleva `CLAUDE_CODE_PROMPT_CACHE_TTL=5m`, salvo
que el entorno ya traiga un valor: es una sola y no se retoma, así que la caché de
una hora, más cara de escribir, no sirve. Los turnos y los demás eventos no la
llevan.

**Límites conocidos:**

- una ruta con espacios no se reconoce en el texto del encargo; tampoco una
  absoluta, con paréntesis, `+`, `$` o `~`, o escrita entre corchetes (`[src/a.js]`) o
  guiones bajos (`_src/a.js_`);
- una carpeta que aún no existe solo se reconoce si el encargo o el veredicto la
  escriben con barra final o si `permitidos` o `ignorar` traen `<carpeta>/**`;
- una ruta con una variable (`$HOME/x`, `%TEMP%\x`, `$REPO/x`) se toma como del
  repositorio, porque no se sabe a dónde apunta: si hay que cambiarla, frena;
- una prueba se reconoce por su nombre: `.test.`, `.spec.`, `.e2e.`, `test_*.py`,
  `*_test.py`, `*_test.go` y `*Test.php`;
- una prueba que `comandoPrueba` no corre no se mira, solo se cuenta, salvo que el
  encargo la nombre.

### Vigía del tiempo (`tiempo` al 80 %)

Cuando `ciclo.json` trae `supervisor`, cada turno del par (implementador y
verificador, incluidos los reintentos y los turnos relanzados) corre con la
opción `vigia: { avisoMs, alAviso }` de `ejecutarProcesoConLimite` (en
`lib/procesos.mjs`, reenviada por `ejecutarMotor`). Sin `vigia`, el resultado
de `ejecutarProcesoConLimite` no cambia ni trae `cortado`. Con `vigia`:

- `avisoMs` sale de `msAvisoTiempo(timeoutMinutos)` (`Math.floor(timeoutMinutos
  * 60000 * 0.8)`), reemplazada por `CICLO_AVISO_TIEMPO_MS` solo si trae un
  número finito mayor que `0`. Además, agy recibe `--print-timeout 0s` en vez
  de `<timeoutMinutos>m` para que el reloj lo maneje solo el script.
- A los `avisoMs`, si el proceso sigue vivo, se llama a `alAviso({ stdout,
  stderr, combinada, transcurridoMs, sigueActivo })`, nunca dos veces a la vez.
  Si el proceso termina o vence el límite duro mientras `alAviso` está
  pendiente, su decisión se ignora; si `alAviso` lanza o se rechaza, cuenta
  como `seguir`.
- `sigueActivo()` da `true` mientras esa decisión todavía se puede aplicar, y
  `false` en cuanto el proceso salió (aunque un descendiente retenga la salida y
  `close` no haya llegado), venció el límite duro o la ejecución ya resolvió.
  `alAviso` la consulta antes de anotar algo que dependa de que la decisión se
  aplique.
- `extender` reinicia el límite duro y programa el próximo aviso `avisoMs`
  después; `cortar` mata el árbol del proceso y devuelve `cortado: true` y
  `timedOut: false`; `seguir` deja correr el turno hasta su límite duro sin
  más avisos.

**Foto del evento `tiempo`.** En cada aviso, `armarFotoTiempo` arma la foto en
`<carpeta del bloque>/supervisor/tiempo-<turno>-<n>/` (vaciándola antes
si existía, con `<n>` empezando en `1` por turno lógico, incluido el turno
relanzado). `<turno>` es el nombre del log del turno lógico: en el implementador
y en el primer turno del verificador queda `tiempo-r<ronda>-<rol>-<n>/`; el
reintento del verificador y el pedido extra del supervisor tienen carpeta propia
(`tiempo-r<ronda>-verificador-reintento-<n>/` y
`tiempo-r<ronda>-verificador-supervisor-<n>/`):

- `foto.json`: `version: 1`, `evento: "tiempo"`, `bloque`, `turno` (`rol`,
  `motor`, `modelo`, `ronda`, `minutosTranscurridos` desde que arrancó el turno
  lógico, `timeoutMinutos` y `extensiones` de ese turno lógico), `llamadas`
  (las últimas 30 llamadas `{ herramienta, detalle, negado? }`, con `detalle`
  de hasta 600 caracteres y `negado: true` solo en las negadas, tolerando que la
  última no tenga resultado), `revisionAnterior` (`null` en la primera revisión
  y `{ hora, accion, causa }` con la acción aplicada en las siguientes) y
  `detalleEvento` (el prompt del turno; si las llamadas no se pudieron leer,
  agrega `Llamadas no disponibles: <motivo>`). Las llamadas se leen según el
  motor: en agy desde `pasosAntes` si continúa una conversación o del único
  `.db` nuevo en `CICLO_AGY_CONVERSACIONES`; en Claude Code desde `lineasAntes`
  si continúa una sesión o del único `.jsonl` nuevo en
  `<CLAUDE_CONFIG_DIR>/projects/<carpeta del repo>/` (ruta absoluta con todo
  carácter distinto de letra o dígito cambiado por `-`); en OpenCode de
  `parsearEventosOpencode` sobre la salida parcial.
- `diff.txt`: `git status --short` y `git diff HEAD` (cortado a los 200.000
  caracteres con una última línea `[diff cortado]`).
- `diff-desde-revision.txt` (solo desde la segunda revisión del turno lógico):
  `git diff HEAD --stat` bajo los títulos `## Revision anterior` y `## Ahora`.
- `log-cola.txt`: las últimas 200 líneas de la salida parcial combinada.

**Acciones, `avisos.md`, fallas y código `SUPERVISOR`.**

- `extender`: reinicia el reloj. Desde la segunda extensión del turno lógico,
  deja una entrada en `<carpeta del bloque>/avisos.md` y una línea `AVISO
  supervisor:` en el log.
- `avisar`: deja entrada en `avisos.md` y línea `AVISO supervisor:`, y deja
  seguir el turno hasta su límite duro sin otro aviso.
- `cancelar`: deja entrada en `avisos.md` y línea `AVISO supervisor:`, y corta
  el turno (`cortar`). El turno pasa por todos los controles (logs, auditoría,
  consumo, `HEAD`, `permitidos`, carpeta del verificador y negaciones de agy);
  si ninguno escala antes, el bloque termina `ESCALADO` con código `SUPERVISOR`,
  motivo `supervisor: <causa>` y código de salida `1`, sin correr
  `comandoPrueba` ni más turnos y sin escalar `TIEMPO_AGOTADO`. Si falla
  escribir `avisos.md`, anota la falla en `supervisor.fallas` y el log, pero
  igual corta el turno y termina en `SUPERVISOR` (como en `negacion`).
- `relanzar`: la primera vez en ese turno lógico corta el turno (`cortar`), pasa
  los controles y relanza el mismo turno con log `<logBase>-relanzado`,
  continuando la conversación conocida (por su salida o por el lector de
  llamadas) o iniciando una nueva, y con el prompt empezando por `[MODO
  EJECUTOR] El supervisor corto tu turno anterior y lo relanza: <causa>.`,
  seguido de `mensajeAgente` (si lo hay) y el prompt original. Un segundo
  `relanzar` en el mismo turno lógico se aplica como `avisar` con la nota
  `relanzar convertido en avisar: ya se relanzo una vez` en `avisos.md`.
- **Fallas del supervisor:** si la foto no se pudo armar, `ejecutarSupervisor`
  devuelve `ok: false` o lanza, el turno sigue (`seguir`), se registra `supervisor:
  fallo en tiempo r<k> <rol>: <motivo>` en el log y se guarda la falla en
  `supervisor.fallas` sin escalar.
- **Revisión tardía:** si el turno termina mientras el supervisor revisa el
  evento `tiempo` (o su proceso ya salió o venció el límite duro, según
  `sigueActivo()`, aunque el turno todavía no se haya cerrado), la decisión
  sigue sin aplicarse, pero si no falla queda en `supervisor.llamadas` con
  `accionAplicada: "ignorada"` (sin aviso, sin contar como extensión ni como el
  relanzamiento del turno lógico) y si falla queda en `supervisor.fallas`.
- **`avisos.md`:** se crea con el primer aviso con encabezados `## <hora ISO
  8601> · <evento> · <accion aplicada>`, líneas `- Turno: ...`, `- Causa
  (<tipoCausa>): <causa>`, `- Evidencia: <elementos separados por " | ">` y,
  si hubo conversión, `- Nota: relanzar convertido en avisar: ya se relanzo una vez`.

### Eventos `negacion` y `veredicto-invalido`

Con `supervisor` configurado, antes de escalar por una negación de agy o por
un veredicto inválido:

- **`negacion`:** después de los controles de `HEAD`, `permitidos` y la
  carpeta del verificador (si uno escala, gana ese escalado) y solo si el
  turno no fue cortado en `tiempo`, el script arma la foto en
  `<carpeta del bloque>/supervisor/negacion-<turno>-<n>/` (con `<n>`
  contando las negaciones del turno lógico y `<turno>` como en la foto `tiempo`:
  `negacion-r<ronda>-<rol>-<n>/` salvo en el reintento y en el pedido extra del
  verificador, que suman `-reintento` o `-supervisor` al rol; vacía antes si
  existía):
  `foto.json` (con `revisionAnterior`, las últimas 30 llamadas y
  `detalleEvento` con el motivo de `PERMISO_NEGADO`, la frase sobre `-p` y el
  prompt del turno), `diff.txt`, `log-cola.txt`, `agy-settings.json` (si el
  turno usó permisos) y copias de `ciclo.json` y `instruccion.md`.
  - `relanzar`: la primera vez en ese turno lógico (tope compartido con
    `tiempo`: un segundo `relanzar` en el mismo turno lógico se convierte en
    `avisar` con la nota en `avisos.md`) relanza el mismo turno (`<logBase>-relanzado`,
    continuando la conversación si se conoce) con `[MODO EJECUTOR] agy nego una
    accion de tu turno anterior y el supervisor lo relanza: <causa>.`,
    `mensajeAgente` si lo hay y el prompt original.
  - `cancelar`: deja aviso y termina `ESCALADO` con `SUPERVISOR` y motivo
    `supervisor: <causa>`. Si falla escribir `avisos.md`, anota la falla en
    `supervisor.fallas` pero igual escala `SUPERVISOR`.
  - `avisar` (o `relanzar` convertido): deja aviso y escala `PERMISO_NEGADO`.
  - Si el supervisor falla (armando la foto, `ok: false` o escribiendo
    `avisos.md`), guarda la falla en `supervisor.fallas` y escala
    `PERMISO_NEGADO`.
- **`veredicto-invalido`:** después de que el reintento automático
  (`r<k>-verificador-reintento`) también devuelve un veredicto inválido, arma
  la foto en `<carpeta del bloque>/supervisor/veredicto-invalido-r<ronda>/`
  (vaciándola antes): `foto.json` (`revisionAnterior: null`, últimas 30
  llamadas del reintento y `detalleEvento` con el motivo y el prompt del
  reintento), `diff.txt`, `log-cola.txt` y `salida-turno.txt` (salida
  estándar del reintento cortada a 200.000 caracteres con `[salida cortada]`
  si pasa).
  - `relanzar`: pide el veredicto una vez más en un turno lógico nuevo
    (`r<k>-verificador-supervisor`), continuando la conversación si se conoce
    con `[MODO EJECUTOR] El supervisor pide de nuevo tu veredicto: <causa>.`,
    `mensajeAgente` si lo hay y el prompt del reintento (o iniciando nueva
    con el prompt original de la ronda si no se conoce). Si vuelve a ser
    inválido, escala `VEREDICTO_INVALIDO` con el motivo seguido de
    ` (tambien tras el pedido del supervisor)` sin llamar otra vez al
    supervisor.
  - `avisar` o falla del supervisor: deja aviso (si `avisar`) y escala
    `VEREDICTO_INVALIDO` (en falla, anota en `supervisor.fallas`).

### Preguntas del implementador (`pregunta`)

Con `supervisor`, el implementador puede terminar un turno con una pregunta y
seguir en la **misma conversación** con la respuesta. Sin `supervisor`, y en
los turnos del verificador, nada de esto pasa.

**El encargo ofrece preguntar.** El prompt de cada turno del implementador (el
primero y los de corrección) termina con una línea vacía y `TEXTO_PREGUNTAR`
(en OpenCode, su texto de terminal va después), y la foto de `revision-previa`
lleva ese mismo prompt. Los prompts con que se relanza un turno cortado o
negado no cambian.

**El bucle** (`correrImplementador`, en `ciclo.mjs`):

1. Corre el turno. Si escaló o su `status` no es `SUCCESS`, sigue como siempre.
2. `leerPregunta` sobre la respuesta: sin pregunta, sigue; con una inválida, deja
   `r<k> implementador: pregunta ignorada (<motivo>)` en el log y sigue.
3. Con una pregunta, la contesta y corre otro turno en la conversación del que
   preguntó, con log `r<k>-implementador-respuesta-<n>`. Si no se conoce la
   conversación, empieza una nueva y el prompt lleva detrás el encargo.
4. Se contestan hasta **3 preguntas por ronda**. A la cuarta no se llama a
   nadie: el turno siguiente lleva el prompt de "sin más preguntas" y su salida
   ya no se lee como pregunta.
5. Los archivos cambiados en todos esos turnos se unen. Cada turno pasa por los
   controles de siempre (`HEAD`, `permitidos`, carpeta del verificador, cuota y
   tiempo): uno que pregunta y además falla un control escala sin llamar al
   supervisor.

**Quién contesta:**

- **El supervisor** (`responder`): su `respuesta` va al agente. Log
  `supervisor: pregunta r<k> implementador -> responder (<causa>)`.
- **El orquestador** (`consultar`, o si la foto o el supervisor fallan, con causa
  `el supervisor fallo: <motivo>` y evidencia `sin veredicto`): el script
  escribe `consulta-<n>.md` en la carpeta del bloque, imprime por stderr
  `AVISO supervisor: pregunta r<k> implementador (consultar): <causa>. Responde en <ruta de respuesta-<n>.json>`
  y espera. La espera no cuenta contra `timeoutMinutos`.
- **Nadie:** si vence el plazo, o si la consulta no se pudo escribir, deja en
  `avisos.md` una entrada `pregunta · consultar` con la nota `sin respuesta en
  <m> min` y el agente sigue sin ese punto. No escala.

| Variable | Qué es | Por defecto |
|---|---|---|
| `CICLO_ESPERA_CONSULTA_MS` | Plazo para que aparezca la respuesta | 1800000 (30 min) |
| `CICLO_ESPERA_CONSULTA_MAX_MS` | Plazo total tras una respuesta `espera` | 14400000 (4 h) |
| `CICLO_POLL_CONSULTA_MS` | Cada cuánto se relee la respuesta | 5000 (5 s) |

**La recarga del encargo.** Al llegar la respuesta del orquestador,
`recargarEncargo` (en `config.mjs`) vuelve a validar el bloque y aplica solo
`permitidos`, los criterios, `verificacion.md` y los permisos de agy, a partir de
los cambios en `instruccion.md`, `criterios.md`, `permitidos` y el archivo de
`permisosAgy`. El par, `repo`, `comandoPrueba`, `pruebasVerificador` y los
límites no se recargan. Si algo cambió, el prompt de la respuesta lo dice y pide
leer de nuevo `instruccion.md`, `verificacion.md` se vuelve a escribir antes del
turno del verificador y, en una ronda mayor que 0, los criterios nuevos o
cambiados entran en `reverificacion-r<k>.md`. Si la configuración nueva no es
válida, no se aplica nada: la respuesta se entrega igual y queda
`sin aplicar: <motivo>` en `avisos.md` y en `aclaraciones.md`.

**El verificador sabe lo aclarado.** Si existe `aclaraciones.md`,
`verificacion.md` y `reverificacion-r<k>.md` llevan antes de las señales la
sección `## Aclaraciones del bloque`: lo que contesta el orquestador vale como
parte de la instrucción; lo que contesta el supervisor la aclara, pero no puede
cambiar un criterio ni permitir que se debilite una prueba.

Si `consulta-<n>.md`, `avisos.md` o `aclaraciones.md` no se pueden escribir, se
anota en `supervisor.fallas` y el ciclo sigue; una respuesta ya obtenida se
entrega igual.

**Las piezas:**

- **Formato:** el agente termina su respuesta con una línea que es exactamente
  `PREGUNTA AL SUPERVISOR` (`MARCA_PREGUNTA`; se ignoran los espacios,
  tabuladores y `\r` del final, no los de delante) y, debajo, la pregunta.
  `TEXTO_PREGUNTAR` es el texto que lo pide en el encargo.
- `leerPregunta(texto)` da `{ tipo: 'ninguna' }` (sin línea marca o si no es
  texto), `{ tipo: 'invalida', motivo }` (marca repetida o pregunta vacía) o
  `{ tipo: 'pregunta', pregunta }`, recortada y de 4000 caracteres como mucho
  (`LIMITE_PREGUNTA`, contando el sufijo `[pregunta cortada]`).
- **Foto:** `armarFotoPregunta` la arma en
  `<carpeta del bloque>/supervisor/pregunta-<turno>-<n>/` (vaciándola antes):
  `foto.json` (`evento: "pregunta"`, `revisionAnterior: null` y `detalleEvento`
  con la pregunta y el prompt del turno), `diff.txt`, `log-cola.txt`, copias de
  `ciclo.json`, `instruccion.md` y `criterios.md`, `aclaraciones.md` si existe,
  `hallazgos-r<ronda>.md` si la ronda es mayor que 0 y existe, y
  `agy-settings.json` si se le pasan `ajustesAgy`.
- **`consulta-<n>.md`:** `escribirConsulta` la deja en la carpeta del bloque
  (escribe un `.tmp` y lo renombra) con la hora, el turno, la pregunta citada,
  la causa, la evidencia y cómo responder. `siguienteConsulta(bloqueDir)` da
  uno más que el número más alto entre los `consulta-<n>.md` y
  `respuesta-<n>.json`, así que una respuesta vieja nunca contesta una
  consulta nueva.
- **`respuesta-<n>.json`:** la escribe el orquestador, como
  `{ "tipo": "respuesta", "respuesta": "..." }` o
  `{ "tipo": "espera", "motivo": "..." }`. `leerRespuesta(ruta)` da `ausente`,
  `respuesta`, `espera` o `invalida` (con `motivo`) y nunca lanza.
- `esperarRespuesta` relee el archivo cada `pollMs` (5 s) hasta `limiteMs` (30
  min); una `espera` amplía el plazo, una sola vez, a `limiteEsperaMs` (4 h)
  contado desde el inicio. Al vencer lee una última vez. Devuelve
  `{ tipo: 'respuesta', respuesta, esperaMs }` o `{ tipo: 'vencida', esperaMs }`.
- **`aclaraciones.md`:** `agregarAclaracionMd` agrega al final una entrada
  `## <hora> · <turno> · <supervisor|orquestador|nadie>` con la pregunta y la
  respuesta citadas línea por línea (o `Sin respuesta.`) y, si las hay, las
  líneas `- Evidencia:` y `- Cambio:`.

### Auditoría de la sesión del supervisor

Tras cada llamada al supervisor (revisión previa y los cinco eventos), con o
sin éxito, el script audita su sesión de Claude Code (`sessionId` devuelto por
`ejecutarSupervisor`) con `rutaSesionClaude`, `eventosDesdeSesionClaude` y
`auditarAccesosOpencode` (las negadas salen del historial y de
`permissionDenials`), usando la carpeta de la foto como única zona
permitida (en lugar del `repo` y de la carpeta del bloque): los accesos de
clase `fuera` van en `supervisor.accesosFuera` (con `foto` y los campos del
acceso, y log `supervisor: auditoria <foto>: accesos fuera <n>` si hay
alguno) y los fallos de lectura van en `supervisor.sinAuditar` (`{ foto,
motivo }`). Nunca tumba el ciclo ni escala.

### Permisos en vivo con `agy acp` (`permisosEnVivo`)

Con `supervisor.permisosEnVivo: true`, los turnos del implementador `agy`
(incluidos relanzamientos y respuestas a preguntas) se lanzan con
`scripts/agy-acp.mjs <pedido.json>` en vez de `agy -p`. El verificador y los
demás motores no cambian.

- `agy acp` no acepta `--settings`: con `permisosEnVivo`, la lista global de
  agy sigue valiendo además de `permisosAgy`, y `permisosAgy` no puede traer
  `toolPermission` (en una recarga cuenta el `supervisor` que ya corre). La
  lista fija no cubre lo que la lista global de agy ya deja correr.
- **Fuera de turno:** solo se atiende un permiso mientras hay un
  `session/prompt` sin respuesta y agy sigue vivo. Antes del prompt, después de
  su respuesta (aunque venga en el mismo volcado), durante el cierre o con agy
  muerto, incluidas las que hacían cola, no se consulta, no se anota ni cuenta
  como negación; con stdin abierto se contesta `cancelled`.
- **Quién decide** (`clasificarPeticion` en `lib/permisos-vivo.mjs`): 0) antes
  de la lista del bloque, un `run_command` con `BypassSandbox` (salvo `false` o
  `null`) o con un
  `Cwd` que sale de `repo` o no se entiende se niega; 1) la lista `allow` de
  `permisosAgy` (`command(...)`, `command(regex:...)` entero con `^(?:...)$` y
  `read_file(...)` por ruta real); 2) la lista fija consulta al supervisor con
  `armarFotoPermiso` en `supervisor/permiso-<logBase>-<n>/`; 3) todo lo demás
  se niega.
- **La lista fija** sigue un principio: un comando muestra solo nombres,
  conteos e identificadores del repositorio, o lee archivos nombrados uno por
  uno; nunca recorre carpetas leyendo contenido ni muestra el contenido de una
  revisión. Son `git` con `status`, `log`, `ls-files`, `ls-tree`, `rev-parse`,
  `rev-list`, `merge-base` y `describe` (argumentos: revisiones o rutas);
  `cat`, `nl`, `stat`, `sha256sum`, `file`, `wc`, `head` y `tail` (al menos un
  archivo que exista, nunca una carpeta); y `pwd`. La tabla de opciones y la
  forma están en [agy.md](agy.md).
- **Topes, respaldo y registro:** máximo 5 consultas al supervisor por turno
  (sin repetir el mismo comando en la misma carpeta; tras el permiso del
  supervisor, o con uno guardado, se clasifica otra vez antes de contestar) y
  máximo 5 continuaciones automáticas en la misma sesión tras una negación sin
  texto posterior; si falla algo antes de
  `session/prompt`, o un paso previo no contesta en 60 s (`CICLO_ACP_PASO_MS`
  en las pruebas), cierra ese `agy acp`, anota el fallo en el registro y
  corre `agy` con `argsRespaldo`. Un error al escribirle a un agy muerto
  cuenta como muerte de agy, y una decisión que no se puede escribir en el
  registro pasa a negar. Cada decisión se escribe en el momento en
  `supervisor/permisos-<logBase>.jsonl` (`detalle` hasta 500 caracteres) con
  `quien` `lista`, `supervisor`, `regla`, `limite` o `falla`. Al terminar el
  turno (también si se cortó), el ciclo lee el registro y suma cada entrada a
  `supervisor.permisos`, `supervisor.llamadas` o `supervisor.fallas`.

## Paso a paso

1. Valida la configuración (sin lanzar nada si algo falta). También rechaza a
   Sonnet implementando con Opus verificando, en el par principal, en `respaldo` y
   en el que daría `respaldoVerificador`, y un rol de `claude` cuyo `modelo` no
   nombre una sola familia (`opus`, `sonnet`, `haiku` o `fable`).
2. Si el par principal usa modelos de NaN, lee `estado/cupo-nan.json`, la key
   (`opencode auth export`) y `/v1/usage` desde el inicio del periodo. Si la
   lectura es válida, el bloque trae `respaldoVerificador`, el verificador
   principal es de NaN y le queda menos que `margen`, y el implementador
   principal no está bajo `margen` (no es de NaN, o es de NaN y le queda al
   menos `margen`), solo el verificador pasa a `respaldoVerificador` y el
   implementador sigue siendo el principal; el cupo se lee una sola vez por
   bloque. Si falta el límite de algún modelo de NaN del par, o el
   implementador principal también está bajo `margen`, se decide como sin
   `respaldoVerificador`: con `respaldo`, lo usa entero si a un modelo le queda menos que `margen` o
   si la lectura falla; sin `respaldo`, sigue el par principal. Si el par
   principal usa agy, elige el par con el presupuesto de Gemini
   ([agy.md](agy.md)); si ese presupuesto lo manda al `respaldo` entero
   después de haber cambiado el verificador, `parUsado` queda en
   `"respaldo"` y `cupoNan` conserva lo que decidió el cupo de NaN. El par
   elegido no cambia dentro del bloque.
   Con el par ya elegido (después del cupo de NaN y del presupuesto de
   Gemini) y antes del primer turno hace la revisión previa, sin lanzar
   ningún proceso ni modelo:
   - Para cada motor del par resuelve su comando como lo hace al lanzar el
     turno. Si la ruta de `CICLO_AGY`, `CICLO_CLAUDE` o `CICLO_OPENCODE` no
     existe, escala `<MOTOR>_NO_DISPONIBLE` con el mismo motivo que daría el
     turno (`no se pudo ejecutar <motor>: <VARIABLE> apunta a un archivo
     inexistente: <ruta>`), también si la ruta mala es solo la del
     verificador. Una ruta que existe pero es una carpeta escala igual, con
     `<VARIABLE> apunta a una carpeta, no a un archivo: <ruta>`. Un motor que no está en el par elegido no se revisa. Un
     bloque sano arranca igual y su `resultado.json` no cambia.
   - Si `ciclo.json` trae `supervisor` (y la revisión de rutas no escaló),
     arma la foto en `<carpeta del bloque>/supervisor/revision-previa/`
     (vaciándola primero si existía) y llama a `ejecutarSupervisor` una sola
     vez con el modelo, el effort y el mismo `env` de los turnos. Antes arma el
     material, y al volver la llamada borra la copia ("Material de la revisión
     previa"). Con `"revisionPrevia": false` no hace nada de esto y lo dice en el
     log:
     - `continuar`: el ciclo sigue.
     - `avisar`, del modelo o del script: escala `REVISION_PREVIA` con código de
       salida 1, sin lanzar ningún turno. El motivo es `revision previa: `, la causa
       del veredicto si avisó el modelo, y `<archivo>: <porqué>` de cada choque
       comprobado.
     - Si el material no se puede armar (falla git), se anota en `fallas`
       (`no se pudo armar el material: <error>`) y la revisión previa se hace sin
       él, con la plantilla y el esquema de siempre. Si la copia no se puede
       borrar, también se anota y el ciclo sigue.
     - Si la foto no se puede armar (por ejemplo `<carpeta del bloque>/supervisor`
       es un archivo), no se llama al supervisor: se anota en `fallas` (con
       `segundos` 0 y motivo `no se pudo armar la foto: <error>`) y el ciclo
       sigue al primer turno.
     - Si el supervisor falla (`ok: false`), anota `supervisor: fallo en
       revision-previa: <motivo>` en el log y guarda la falla en
       `resultado.json`; nunca escala por una falla del supervisor.
3. Lanza al implementador con `instruccion.md` (con agy, antes de cada turno
   revisa la cuota: [agy.md](agy.md)). Con OpenCode y Claude Code no hay
   lectura previa: la cuota agotada se detecta en la salida del turno. Con
   `supervisor`, contesta sus preguntas (ver "Preguntas del implementador").
4. Al terminar cada turno, y la prueba final, cierra lo que quedó vivo:
   - Un observador (un solo PowerShell por turno) anota los procesos que
     nacen durante el turno y la hora (`vistoMs`) en que los vio vivos.
   - Al terminar, cierra con su árbol los descendientes del agente y los
     huérfanos de ese repositorio: los que nombran una ruta del repo o son
     navegadores headless. Nunca el script ni sus ancestros.
   - El turno cuenta desde `lanzadoMs`, la hora tomada justo antes de lanzar
     la raíz: lo que nació antes no es suyo (issue #120). Si la raíz no llegó
     a arrancar, no se cierra nada.
   - Un padre solo enlaza con su hijo si se vio vivo cuando el hijo nació
     (`vistoMs` mayor o igual que el inicio del hijo) o si está en la foto
     final. Si no se sabe, no se enlaza y la cadena se corta, para no cerrar
     un PID reutilizado por otra tarea. El hijo directo de la raíz cuenta
     solo si nació antes o a la misma hora en que la raíz terminó
     (`hastaMs`, la hora del evento `exit`, no la de `close`); si no hay una
     hora válida, no se enlaza. Si las listas muestran una instancia más
     nueva de la raíz que no es la del script, el hijo no es de la raíz.
     Tampoco lo es si nació antes que la raíz verdadera.
   - Justo antes de cerrar, `cerrarElegidos` comprueba que el PID siga siendo
     del proceso de la foto (issue #120). En Windows, un PowerShell abre todos
     los elegidos, compara la hora de inicio exacta en ms y corre
     `taskkill /T` sin soltarlos: mientras están abiertos, su PID no pasa a
     otro. En Linux se comparan los `ticks` de `/proc/<pid>/stat`, que vienen
     en la foto final, y otra vez con el proceso ya congelado. En macOS, la
     hora de `ps`, con 3 s de tolerancia.
   - Cada cierre queda en `procesosCerrados` y en el log. Un elegido que no
     se cerró deja una línea en el log: `ya termino` (no existe, o su PID es
     de otro) o que no se pudo comprobar o cerrar y puede seguir vivo. Lo
     segundo va también en `avisosProcesos`.

   Huérfanos en Linux (issue #107): al morir un proceso, sus hijos pasan a
   colgar de otro vivo, el PID 1 o un subrecolector, y su `ppid` ya no dice
   de quién eran. Por eso la foto final trae hasta tres datos más por proceso:
   - `inicioExacto`: `true` si la hora salió de `/proc`. Solo entonces la
     cadena parte de la primera vez que se vio el proceso, con el padre que
     tenía. Sin él (con `etimes`, o en Windows) decide el padre de la foto
     final.
   - `huerfano`: `true` solo si su entorno trae la marca de este ciclo
     (`CICLO_MARCA_<id>=1`, que `ejecutarProcesoConLimite` pone fuera de
     Windows) **y** su padre es el que recoge a los huérfanos. Ese lo averigua
     el observador al arrancar, con un `sh` cuyo padre termina enseguida. Si
     no lo consigue, o si es el propio ciclo, ningún proceso cuenta como
     huérfano. Aun con `true`, tiene que haber nacido en el turno y nombrar
     el repo o ser un navegador headless.
   - `sinRecolector`: `true` si no se averiguó quién recoge a los huérfanos. Si
     se sabe, no viene, y en macOS tampoco. Solo sirve para el aviso del turno.

   Hora de inicio en Unix (issue #40): el observador lista con `ps` y, en
   Linux, toma la hora de cada proceso del campo 22 de `/proc/<pid>/stat`
   (`starttime`, en ticks desde el arranque):
   `inicioMs = bootMs + (starttime + 1) * tickMs`, con
   `tickMs = 1000 / CLK_TCK` (`getconf CLK_TCK`) y
   `bootMs = ahoraMs - uptimeMs`, calculado una sola vez por observador
   leyendo `/proc/uptime` (primer campo, en segundos con dos decimales) y
   tomando `ahoraMs = Date.now()` después de leer el archivo. El `+ 1` en
   `inicioMs` y el truncado de `/proc/uptime` dejan la hora con hasta 2
   ticks de error (unos 20 ms con `CLK_TCK` 100) y siempre en o después del
   nacimiento real, así que un padre no queda "visto vivo" cuando nació el
   hijo si no lo estaba, y el mismo proceso tiene el mismo `inicioMs` en
   todas las pasadas. Si al arrancar falta `/proc/uptime` (o no se puede
   leer) o `getconf` falla, ese observador usa `ps -o etimes` (segundos
   enteros) en todas sus pasadas, y si el `stat` de un PID no se puede leer
   en una pasada, ese proceso no entra en esa lista: un observador nunca
   mezcla las dos fuentes.

   Límites del cierre:
   - En Windows, un hijo que nace mientras `taskkill /T` cierra el árbol (unos
     100 ms) puede escaparse. En un turno lo cierra el observador: en 55
     intentos escaparon 7 hijos, y eligió a los 7 (26-12-2026, issue #106). Las
     consultas sin observador (cuota de Gemini, llave de NaN, supervisor) solo
     usan `taskkill` si vencen por tiempo, y en lo medido lo que lanzan termina
     solo.
   - Entre `lanzadoMs` y el nacimiento de la raíz pasan unos ms (de 4 a 7,
     medido en Windows). Un proceso ajeno que nazca ahí, de un padre cuyo PID
     recibe la raíz enseguida, todavía cuenta como suyo.
   - Si después de nacer un hijo directo de la raíz aparece en las listas otro
     proceso del script con el PID de la raíz, el hijo queda vivo. Pasa si el
     PID se reutiliza, o si la hora sale de `etimes`, que varía entre pasadas.
   - En Unix, un nombre de proceso con espacios se corta en el primero y el
     resto pasa al comando. No cambia qué se cierra: el nombre solo sirve para
     reconocer navegadores headless, y ninguno de los que se buscan los lleva.
   - En macOS el cierre solo se probó con un `ps` falso.
   - En Linux, un proceso que borra su entorno (`env -i`) pierde la marca, y
     queda vivo si tampoco se le vio con su padre.
   - Si no se averigua quién recoge a los huérfanos, ninguno se cierra por esa
     regla. La foto final lo dice (`sinRecolector`) y queda un aviso por turno
     en el log y en `avisosProcesos` (issue #123). Si quien los recoge es el
     propio ciclo, por ejemplo como PID 1 de un contenedor, tampoco se cierran,
     pero es lo esperado y no se avisa. En macOS, sin `/proc`, esa regla nunca
     cierra nada, y tampoco se avisa.

   Límites de la hora: en macOS, sin `/proc`, sigue `etimes`, así que un PID
   reutilizado dentro del mismo segundo todavía puede enlazar un proceso
   ajeno, y siguen abiertos los casos de la revisión del PR #36 (copiados en
   la issue #40). En Linux, el `ppid`, el nombre y el comando salen de `ps`
   y la hora de `/proc`: si un PID muere y se reutiliza entre las dos
   lecturas (milisegundos), el proceso nuevo podría quedar con el `ppid` del
   viejo, y sus `ticks` pasarían la comprobación del cierre. Linux asigna los PID en orden, así que no se controla. El reloj se
   calcula una sola vez, así que si el reloj de pared salta durante el turno
   (NTP, suspensión), las horas de inicio quedan corridas en ese salto
   respecto de `Date.now()`.

   Además audita los turnos de OpenCode (por sus eventos), los de Claude
   Code (por su historial de sesión en
   `~/.claude/projects/<carpeta>/<session_id>.jsonl`, o bajo
   `CLAUDE_CONFIG_DIR`, leyendo solo las líneas nuevas de ese turno) y los de
   agy (por su conversación en
   `~/.gemini/antigravity-cli/conversations/<conversation_id>.db`, o bajo
   `CICLO_AGY_CONVERSACIONES`, leyendo solo los pasos nuevos de ese turno):
   ver "Auditoría de los turnos".
5. Controla que `HEAD` y la rama no cambiaron y que el implementador solo tocó
   archivos de `permitidos`, fuera de `pruebasVerificador`. Si un turno de
   cualquier rol termina con código distinto de 0, sin salida (ni JSON ni
   eventos de OpenCode) y sin cambios, escala `<MOTOR>_NO_DISPONIBLE` ahí
   mismo, sin pasar al turno siguiente. Un turno de agy (implementador o
   verificador) que termina con `status` `ERROR` y un `error` que empieza con
   `invalid model selection` (el modelo no existe: agy termina al instante,
   sin gastar tokens) escala `AGY_NO_DISPONIBLE` con el motivo `agy no
   reconoce el modelo <modelo> en el turno del <rol> (r<ronda>)`, sin
   reintentos ni más turnos. Se mira después del control de cuota.
6. Genera `verificacion.md` desde `plantillas/verificador.md` y lanza al
   verificador con el esquema `esquemas/veredicto.json`. Con motor `claude`
   usa `claude -p --model <modelo> --effort <effort> --strict-mcp-config
   --tools <lista> --permission-mode auto --output-format json
   --append-system-prompt <modo ejecutor> --json-schema <esquema>`. En Opus y
   Sonnet, `<effort>` es siempre `medium`: otro valor en `ciclo.json` termina en
   `CONFIGURACION`, y sin él se usa ese. El turno lleva además
   `--settings` con `CLAUDE_CODE_EFFORT_LEVEL` en el mismo valor: esa variable le
   gana a `--effort`, venga del entorno o del `env` de un `settings.json`. El modo
   ejecutor le dice que no delegue, que no use git para escribir y que no
   pregunte. `--strict-mcp-config` evita que arranque los servidores MCP de
   Juan. `--tools` deja solo las herramientas que la auditoría lee (`Bash`,
   `Read`, `Write`, `Edit`, `Glob`, `Grep`, `NotebookEdit` y `WebSearch`):
   sin `Task` no hay subagentes, sin `Skill` no carga skills.
7. Controla que el verificador solo tocó su carpeta. Si lo único que tocó
   fuera de su carpeta son logs nuevos de la raíz, los mueve. Cuenta como
   log nuevo solo lo que cumple todo esto (la lógica está en
   `scripts/lib/salidas.mjs`):
   - todos los archivos de fuera empiezan exactamente por `salidas/`;
   - `git status --porcelain=v1 -z -uall -- salidas/` responde, y todas sus
     entradas son `??`: nada en `salidas/` está modificado, borrado,
     agregado al índice, sacado de él ni renombrado;
   - toda entrada de esa consulta, tal como la escribe git (sin cambiar `\`
     por `/`), es `salidas/` seguido de partes hechas solo de letras sin
     tilde, números, `.`, `_` y `-`, que no empiezan con `.` ni con `-` y no
     terminan en `.` (Windows quita el punto final).
     Así no pasan `..`, `\`, espacios ni tildes; un log con un nombre así
     escala, y el motivo nombra las entradas que no cumplen;
   - cada archivo es una de esas entradas, no estaba en la instantánea
     previa y es un archivo normal, y cada carpeta entre `salidas/` y él es
     una carpeta de verdad (no un enlace simbólico ni un junction).

   Los mueve a
   `<carpeta del bloque>/salidas/raiz-<turno>/<ruta debajo de salidas/>`
   (copia y borra el original, crea las carpetas y luego borra las carpetas
   de esos archivos que quedaron vacías, incluida `salidas/` si quedó
   vacía; ninguna otra). Quita esos archivos de los archivos del verificador y de los
   cambios del turno, los anota en `salidasMovidas`, escribe
   `r<ronda> verificador: movi <n> archivos de salidas/ a <carpeta>` en el log
   y sigue con el veredicto. Antes de copiar vuelve a comprobar, con la ruta
   resuelta, que cada origen queda dentro de `salidas/` y cada destino
   dentro de la carpeta del turno. Si alguno sale, si algún destino ya
   existe (aunque sea un enlace roto), si alguna carpeta entre `salidas/`
   del bloque y la del archivo existe y no es una carpeta de verdad (un
   enlace o un junction llevaría la copia fuera del bloque), o si falla una
   copia o un
   borrado, escala `VERIFICADOR_FUERA_DE_CARPETA` con el motivo de siempre más
   `no se pudieron mover a la carpeta del bloque: <causa>` (y, si alguno ya se
   había movido, cuáles), sin sobrescribir nada. Si algo no cumple la lista,
   escala como antes y no mueve nada; si fue `git status` el que falló, el
   motivo lo dice.
8. Después de cada turno del implementador y del verificador busca las
   señales de pruebas debilitadas (ver "Señales"). Decide `CAMBIOS` si el
   veredicto es `CAMBIOS`, si algún criterio no se cumple o si hay un
   hallazgo bloqueante. Si aprueba, corre `comandoPrueba`: el "pasó" lo
   confirma el código de salida, no el modelo. Si la prueba falla o no
   termina en `timeoutMinutos`, vuelve como hallazgo. Al leer cada bloque, si
   no se puede leer tal cual, repite la lectura con las barras invertidas que
   no inician un escape válido duplicadas, solo dentro de las cadenas; el
   último objeto legible gana y se acepta solo si es un veredicto completo
   (issue #67).
9. Con `CAMBIOS` escribe `hallazgos-r<n>.md`, retoma al mismo implementador
   (`--session` en OpenCode, `--conversation` en agy) y después al mismo
   verificador (`--session` en OpenCode, `--resume` en Claude Code) con
   `reverificacion-r<n>.md`: vuelve a comprobar solo los criterios que
   fallaron (y los de los hallazgos bloqueantes), revisa el diff de los
   archivos que cambió la ronda y corre `comandoPrueba`. Si la corrección
   rompió otro criterio, lo reporta. Los criterios que no revisó conservan el
   resultado de la ronda anterior. Hasta `maxCorrecciones`.
10. Escribe `resultado.json` e imprime el resumen.

## Auditoría de los turnos

Audita cada turno de OpenCode, de Claude Code y de agy: acceso a la web, rutas fuera del
repositorio y de la carpeta del bloque, comandos de terminal que salen y
permisos negados. En la terminal mira el `workdir` de la herramienta y cada
parte de un comando compuesto (`;`, `&&`, `||`, `|`, `&` y el salto de
línea): `cd`, `git -C` (también pegado, `-C../otro`), `--prefix=` y las
rutas, también las de una redirección.

- Las rutas se leen desde el `workdir` o el repositorio. Un `cd` o `pushd` a
  una carpeta permitida no cambia esa base: suma su carpeta como otra base, y
  las rutas que siguen se revisan desde todas. Así, un `cd` puede agregar
  marcas pero nunca quitarlas.
- Cada palabra se lee también como la leería bash: sin barras de escape
  (`.\.` es `..`), con las llaves expandidas, y con el valor de un
  `NOMBRE=valor`.
- Se marcan los destinos que no se pueden saber: un `cd` sin carpeta (va a la
  carpeta personal), un `cd` a una carpeta con `$` o acento grave, y una
  palabra con `~-`, `~1` o `~usuario`.
- Las opciones de Windows con `//` (`tasklist //FI`) no cuentan como rutas.
- Para que `cd` no llene la auditoría de falsas alarmas, el script les pide a
  los agentes de OpenCode que usen el `workdir` de la terminal.

Cada acceso se clasifica sin cambiar el análisis:

- El análisis es una copia literal de la versión anterior
  (`scripts/pruebas/auditoria-main.mjs`); una prueba comprueba que el texto
  de cada función sea el mismo. Solo cambia `rutaPermitida`, que acepta
  carpetas extra. Ese análisis decide qué accesos se informan, y ninguna
  regla esconde uno. Una prueba diferencial lo comprueba con un corpus de
  comandos.
- **Temporal:** si con las carpetas temporales permitidas el acceso ya no
  sale, se informa como `temporal`. Son temporales `os.tmpdir()` y, solo en
  los turnos de OpenCode, su carpeta (`~/.local/share/opencode`); o la lista
  de `CICLO_TEMPORALES` para los tres motores (separada por `path.delimiter`;
  vacía, ninguna). Como lo resuelve el mismo análisis,
  `cd <temporal> && cat ../x` sale `fuera`. Sin `repo`, esta regla no se
  aplica.
- **Variables:** un comando de terminal que el análisis no informa, pero cuyo
  texto tiene una variable (`$` seguido de una letra, `_`, `{` o `(`;
  `%NOMBRE%`; o un acento grave), se informa como `variable`: no se puede
  saber a qué ruta va. Se mira el texto crudo, con comillas y comentarios,
  sin interpretar bash, así que ninguna construcción esconde una variable.
  `$?`, `$1` y `50%` no cuentan.
- Una ruta del repositorio con espacios y sin comillas
  (`cat C:/Users/ana/Mis Proyectos/app/x`) sale `fuera`: bash la parte en el
  espacio y de verdad lee `C:/Users/ana/Mis`. Entre comillas no se informa.

Las clases son, en este orden:

- `fuera`: la web, o algo que sale aun con los temporales permitidos;
- `temporal`: solo sale por carpetas temporales;
- `negado`: un permiso negado dentro del alcance;
- `variable`: el análisis no lo informa y el comando tiene una variable.

Cada acceso dice además si la llamada contiene una escritura (`escritura`),
sin importar a dónde:

- siempre, con las herramientas `write`, `edit`, `patch` y `multiedit`;
- en la terminal, si el texto del comando tiene una orden de escritura como
  palabra (`mkdir`, `touch`, `rm`, `rmdir`, `tee`, `truncate`, `mv`, `cp`,
  `ln`, `install`, `del`, `erase`, `copy`, `move`, `xcopy`, `robocopy`, `md`,
  `rd` o los cmdlets `New-Item`, `Remove-Item`, `Copy-Item`, `Move-Item`,
  `Set-Content`, `Add-Content` y `Out-File`), también con su ruta
  (`/usr/bin/mv`); un `sed` con `-i` o `--in-place`, con o sin sufijo
  (`-i.bak`), en la misma orden; o una redirección de salida que no sea
  `2>&1`, `=>`, `->` ni vaya a `/dev/null` o `nul`.

La marca no decide si el acceso se informa, solo lo resalta. Como mira el
texto, puede marcar de más: en `mkdir sub && cat ../../x` la escritura queda
dentro, pero el acceso fuera sale marcado, y `cat ../x/rm` sale marcado por el
nombre del archivo. Un comando de escritura que no está en la lista
(`curl -o`) sale sin la marca. Lo que va dentro de un heredoc se informa como
en cualquier otra parte del comando.

Límites:

- un turno de agy queda sin auditar, con su motivo, si la salida no trae
  `conversation_id`, si no existe la base de la conversación o `node:sqlite`
  no carga (hace falta un Node con ese módulo), si falta la tabla `steps` o
  el turno no dejó pasos, si un paso no se puede leer, si una llamada quedó
  sin resultado o si usa una herramienta que la auditoría no traduce; los
  detalles, la lista blanca de Engram y la línea de `BypassSandbox` están en
  [agy.md](agy.md);
- un turno de Claude Code queda sin auditar, con su motivo, si no se
  encuentra el historial, si una línea no se puede leer, si una llamada
  quedó sin resultado o si usa una herramienta que la auditoría no traduce;
  por eso el turno corre con `--tools` y solo esas herramientas;
- en Claude Code, la carpeta de cada llamada sale del `cwd` del resultado
  anterior, y las rutas relativas de `Read`, `Write`, `Edit`, `Glob` y `Grep`
  se resuelven contra el repositorio (`Glob` y `Grep` sin `path` no se
  informan: buscan en la carpeta actual). Es suficiente porque Claude Code
  devuelve la terminal al proyecto si un `cd` sale de él ("Shell cwd was
  reset"; comprobado con `claude -p` 2.1.345): la carpeta actual nunca queda
  fuera, y una ruta que sale desde una subcarpeta también sale desde la
  raíz. Si se agrega `--add-dir` a los turnos, hay que revisar esto;
- lo que hagan los subagentes no se audita (sin `Task` no debería haberlos);
- lo que va como texto a otra terminal (`bash`, `sh`, `zsh`, `dash`,
  `powershell`, `pwsh` o `cmd`, por ejemplo `bash -c "..."`) se analiza como
  si fuera un comando suelto con la misma base, también en varios niveles
  (`sh -c '...'` dentro de `bash -c`). Se lee cada dialecto con sus comillas,
  escapes, separadores, redirecciones y heredocs: en bash-family la cadena es
  el valor de la siguiente palabra que no es destino de redirección tras una
  opción corta con `c` (`-c`, `-lc`, `-ec`); en PowerShell, tras `-c` o
  `-command` (también con `/` y con `:valor` pegado) se prueban los valores que
  no son destinos unidos con espacios y la línea de Windows; en `cmd`, tras
  `/c`, `//c`, `/k` o `//k` se prueban la línea de Windows y esa línea sin sus
  comillas extremas, sin los destinos de redirección. Las redirecciones se
  reconocen con descriptor numérico opcional delante: `>`, `>>`, `>|`, `<`,
  `<>`, `<<<`, `<<`, `<<-`, `>&`, `<&`, `&>` y `&>>`; `>&N`, `<&N`, `>&-` y
  `<&-` no llevan destino aparte (tras ellas no se lee ninguna palabra: lo que
  sigue se lee como cualquier otro texto) y el delimitador de `<<` y `<<-` es
  su destino, no la cadena de `-c`. Antes de leer, el lector de bash quita cada
  `\` seguida de salto de línea como bash (también dentro de comillas dobles;
  no dentro de comillas simples ni de un comentario); con un heredoc, dentro
  de `$'...'` o con `\` y `\r` el texto no se lee, y una `\` al final es
  literal. `$'...'` es una comilla (una `\` escapa el carácter siguiente); `<(`
  y `>(` al principio de una palabra, o como destino de una redirección, abren
  un comando aparte, como `$(`. Una redirección sin destino tampoco se lee. Un `#`
  abre comentario solo al principio del texto o después de espacio, tabulador,
  salto de línea, `;`, `&`, `|`, `(` o `)`; después de `{` o `}` es parte de la
  palabra. Las cadenas de `cmd` y de PowerShell se leen además como POSIX: un
  `bash` de Git Bash lanzado desde `cmd` o PowerShell recibe su línea de
  comando con las comillas simples intactas, así que `cmd /c "bash -c 'cat
  ../../x'"` se analiza también con el lector de bash (basta con que una
  lectura salga); una opción de cadena de bash-family se abre en las dos
  lecturas, también en la de `cmd` o PowerShell, donde sus comillas simples no
  son comillas y el valor se parte en pedazos: por eso `cmd //c "bash -c 'cat
  ./a.txt'"` da `fuera` aunque la ruta quede dentro (aviso de más aceptado:
  ante la duda, se informa). Ante la duda, se informa un
  nombre de terminal de bash-family o un `-c` escritos con el escape de su
  dialecto (`^` en `cmd`, el acento grave en PowerShell): `cmd //c b^ash -c
  "..."` y `cmd //c bash ^-c "..."` salen `fuera`. Una
  terminal en cualquier posición del segmento abre sus cadenas, aunque sea un
  argumento o una ruta (`timeout 5 bash -c`, `.\tools\bash.exe -c`): puede
  haber avisos de más. Una palabra que es a la vez opción de cadena y nombre
  de terminal (`-c:"... tools/bash"`) se evalúa como opción y después habilita
  su familia. Las opciones de cadena se abren una sola vez por segmento,
  aunque haya varias terminales de la misma familia antes. En POSIX, una
  terminal en un segmento cortado por `<(`, `>(`, `$(` o un acento grave se
  informa ante la duda;
- cada cadena interna se revisa contra todas las carpetas que juntaron los
  `cd` anteriores del comando de afuera, además de la base de siempre, se
  revisa palabra por palabra con los valores del lector (los destinos de
  redirección incluidos; una palabra con comillas simples y dobles a la vez
  que parece ruta se informa) y se vuelve a analizar en busca de otras
  terminales. Una cadena interna con sintaxis que el tokenizador de `main` no
  modela —una `\` seguida de `"` o de `'`, un comentario `#` con la regla de
  arriba o un heredoc (`<<` o `<<-`)— informa `fuera` sin intentar seguir sus
  `cd` ni sus opciones: es la parte "ante la duda, informa". Una cadena que el
  lector no puede leer también informa, nombre o no una terminal;
- el análisis siempre termina y, ante la duda, informa: guarda lo ya
  analizado y las cadenas ya revisadas en la misma llamada, corta a los 6
  niveles y a las 64 cadenas distintas, y si el lector no puede leer el texto
  (comillas sin cerrar, heredoc sin su delimitador, una redirección sin
  destino) informa siempre, en cualquier nivel, nombre o no una terminal. Por
  eso hay avisos de más en comandos raros pero legítimos. El nombre de una
  terminal se busca en el valor de la palabra, en su texto crudo y en la forma
  de Windows (el crudo sin `"`, `'`, `^` ni prefijo de unidad: `c^md`,
  `C:ba"s"h.exe`); una palabra con `$'` o `$"` cuenta como terminal POSIX.
  `{nombre}>` y `{nombre[indice]}>` (un índice con otro `[` no se lee) cuentan
  como descriptor (`bash -c {fd}>/dev/null "..."`) y `>&archivo` cuando el archivo
  empieza con dígito o `-` (`>&1.log`); en `>&`, solo `-`, dígitos o dígitos
  con `-` son una duplicación (issue #44);
- el lector de bash traduce los escapes de `$'...'` (`\x63` es `c`); `\c`,
  `\x{`, un código 0 o mayor que U+10FFFF y cualquier `\r` en el texto lo dejan
  sin leer. `{` y `}` solo cortan como palabra suelta, y una palabra con
  expansión de llaves sin comillas (`-{l,c}`, `{ba,}sh`) que no es destino de
  redirección cuenta como terminal POSIX y como `-c`. Las llaves anidadas
  cuentan (`-{c,{l}}`), y una expansión con espacios o separadores dentro
  (`{-c,"cp a b"}`) deja el texto sin leer. En POSIX, las llaves con coma que no
  son destino se arman como bash (`{cp,a,b}` es `cp a b`) y el resultado también
  se revisa; más de 64 palabras informan y una secuencia (`{1..3}`) queda literal.
  Entre los `cd` de estas lecturas, más de 16 carpetas informan. Por los bloques de
  PowerShell (`&{bash`), un texto POSIX con llaves o con `$'` se lee de dos
  formas, como bash y cortando en toda `{` o `}` sin comillas sin traducir los
  escapes de `$'...'`, y se informa lo que informe cualquiera de las dos;
- las opciones de `cmd` con una barra y una sola letra (`/c`, `/k`, `/d`,
  `/q`...) se leen como la raíz de su unidad, igual que en `main`, sin
  exención que lo tape; las que llevan más (`/e:on`) se leen como una ruta en
  la raíz de la unidad actual y también salen `fuera`. Es correcto en Git
  Bash, que convierte esas palabras en rutas antes de lanzar `cmd.exe`
  (medido en la issue #42, Git Bash 5.3 con MSYS 3.6):
  `cmd /d /c dir` le llega como `D:/ C:/ dir` (`cmd` no ve el `/c` y abre
  una consola interactiva) y `cmd /e:on /c dir` como `e:on C:/ dir`. Escritas
  con `//` (`cmd //d //c dir`) llegan como `/d /c dir` y no se informan si
  son solo letras: `//e:on` sí se informa. Con
  `MSYS_NO_PATHCONV=1`, o desde una terminal que no convierte rutas (como
  PowerShell), `/d` llega como opción y el aviso sobra: se acepta como aviso
  de más, porque eximirlo pediría saber qué terminal corrió el comando;
- lo que la versión anterior no veía, tampoco lo ve esta, salvo las
  variables y las cadenas internas de esas terminales;
- sigue sin analizarse `-EncodedCommand` de PowerShell, el código de un
  intérprete (`node -e`, `python -c`) y un script por archivo
  (`bash script.sh`);
- es de mejor esfuerzo: un agente que corre código (`node script.js`,
  `$(...)`) puede leer cualquier cosa sin que se vea. La auditoría no es un
  aislamiento, es un aviso para revisar.

Nada de esto escala: lo revisa el orquestador. El log de cada turno que tuvo
accesos dice `accesos fuera <n> (<e> escrituras), temporal <t>, negados
dentro <k>, con variable <v>`, y al final `auditoria: ...` con el total y una
línea `fuera con escritura` por cada acceso fuera marcado. Un turno de Claude
Code que no se pudo auditar deja `r<n> <rol>: auditoria no disponible
(<motivo>)` (por ejemplo `la salida no trae session_id`, `no se encontro el
historial de la sesion`, `el turno no dejo lineas en el historial`, `linea
ilegible en el historial`, `herramienta sin auditar: <nombre>` o `error al
leer el historial: <error>`), y uno de agy deja la misma línea con sus
motivos (por ejemplo `la salida no trae conversation_id`, `no se encontro la
conversacion de agy`, `el turno no dejo pasos en la conversacion`, `llamada
sin resultado: <herramienta>`, `herramienta sin auditar: <nombre>`,
`node:sqlite no disponible`, `no se pudo leer la conversacion de agy:
<error>`, `no se pudo leer la tabla steps: <error>`, `error al leer la
conversacion de agy: <error>` o, de un paso, `paso <idx>: ...`: `protobuf
ilegible`, `campo repetido en el protobuf`, `tipo de paso desconocido <t>`,
`llamada en un paso de tipo <t>`, `manage_task con Action <valor>` o
`<herramienta> sin <argumento>`); además, un turno de
agy con comandos `run_command` que pidieron `BypassSandbox` deja `r<n> <rol>:
agy corrio <k> comandos fuera del sandbox`. Las líneas del final, `auditoria: <n> turnos sin
auditar` y una `auditoria: sin auditar <turno> (<motor>): <motivo>` por cada
uno, salen junto con la línea final `auditoria:` solo si al menos un turno se
auditó; si ninguno se auditó, no sale ninguna.

## Señales de pruebas debilitadas

Después de cada turno del implementador y del verificador, el script compara
los archivos cambiados con `HEAD` (sin la carpeta del bloque ni `ignorar`) y
busca, en las líneas agregadas (`pruebaCambiada` mira las cambiadas y las
borradas):

- `foco`: una prueba enfocada (`fdescribe(`, `fit(`, `ftest(` o
  `<algo>.only(` al empezar la línea);
- `omitida`: `xit`, `xdescribe`, `.skip(`, `.todo(`, `@pytest.mark.skip`,
  `xfail`, `{ skip: true }` y parecidos;
- `silenciador`, en cualquier archivo: `eslint-disable`, `@ts-ignore`,
  `@ts-nocheck`, `@ts-expect-error`, `istanbul ignore` y parecidos,
  `# noqa`, `# type: ignore`, `# pragma: no cover`;
- `pruebaBorrada`: un archivo de prueba que estaba en `HEAD` y ya no;
- `menosAserciones`: un archivo de prueba con menos `expect` o `assert` que
  en `HEAD`;
- `pruebaCambiada`: un grupo de líneas seguidas, cambiadas o borradas, en un
  archivo de prueba que ya existía en `HEAD`. El detalle trae las líneas de
  `HEAD`, el texto de antes y el de ahora, recortados a 200 caracteres cada
  uno. Agregar una prueba nueva al archivo no la produce; mover una prueba o
  cambiarle la sangría, sí. No sabe qué pruebas son ajustables: eso está en
  la instrucción y lo compara el verificador. Usa `git diff --no-index` sobre
  dos copias temporales sin BOM ni CRLF, con un entorno limpio: sin las
  variables `GIT_*` ni la configuración de git de quien corre el script, y
  con `GIT_DIR` en una ruta que no existe, para que git no busque ningún
  repositorio y el resultado no dependa de ellos. `git ls-tree` dice si el
  archivo existía: si git falla, no se toma por nuevo. Toda prueba que existía y cambió se
  compara o avisa: si no se puede comparar (git falla, o el archivo de
  `HEAD` o el de hoy no se puede leer, pasa de 2 MB, es binario o no es
  UTF-8), la señal sale con `linea` en `null` y el motivo, y las demás
  señales siguen;
- `configuracion`: un archivo de configuración de lint, pruebas, tipos o
  paquetes nuevo, cambiado o borrado.

Se saltan los archivos de más de 2 MB y los que tienen un byte `\0` en sus
primeros 8000 bytes (en una prueba que ya existía, con el aviso de
`pruebaCambiada`). Lo que hace con ellas:

- La lista va al final de `verificacion.md` y de cada
  `reverificacion-r<n>.md`, en `## Señales del script`, para que el
  verificador justifique cada una contra la instrucción o la marque como
  hallazgo.
- Un `foco` en un archivo del implementador pasa a `CAMBIOS` con un hallazgo
  bloqueante del script, sin correr `comandoPrueba`.
- Un `foco` en `pruebasVerificador` escala `PRUEBAS_ENFOCADAS`.
- Las demás señales no cambian la decisión: las pesa el verificador.
- El log de cada turno con señales dice `senales <n> (foco ..., omitidas
  ..., silenciadores ..., pruebas borradas ..., menos aserciones ...,
  configuracion ..., pruebas cambiadas ...)`. Si el detector falla, dice
  `senales: no se pudo revisar` y el ciclo sigue.

## Campos de `resultado.json`

Además de `estado`, `codigo`, `motivo`, `correcciones`, `criterios`,
`detalles`, `hallazgosPendientes`, los archivos que cambió cada agente, la
prueba final y los ids de conversación:

- `modelos`: `{ implementador, verificador }` como `opencode:<modelo>`,
  `agy:<modelo>` o `claude:<modelo>@<effort>`.
- `consumo`: un elemento por turno con `turno`, `motor`, `modelo`, `effort`,
  `estado`, `tokensEntrada`, `tokensCache`, `tokensSalida`, `costoUsd` (solo
  Claude Code: lo de ese turno, aunque retome la sesión), `duracionSegundos`
  y `accionesNegadas` (en turnos de agy, la lista `denied_actions` de su
  salida, `[]` si no la trae; en los demás, `null`). En OpenCode,
  `tokensSalida` suma la salida y el razonamiento. Lo que descuenta el cupo
  de NaN es todo junto: entrada, caché y salida.
- `parUsado`: `"principal"`, `"respaldo"` o `"respaldoVerificador"` (`null` si
  terminó en error de configuración). `"respaldoVerificador"` es cuando el
  implementador sigue siendo el principal y solo el verificador pasó a
  `respaldoVerificador`.
- `cupoNan`: `{ periodoDesde, margen, modelos, usarRespaldo, motivo }` con lo
  que decidió el par. Cada modelo trae `usados`, `limite` y `restante`. Si
  solo el verificador pasa a `respaldoVerificador`, `usarRespaldo` es `false`
  y `motivo` es el motivo de la evaluación seguido de
  `; solo el verificador pasa a Claude Code`, aunque después el presupuesto
  de Gemini mande al `respaldo` entero (entonces `parUsado` es
  `"respaldo"`). Si la lectura falló,
  `{ error, usarRespaldo }`. `null` si el par principal no usa NaN.
- `cuotaGemini`, `presupuestoGemini` y `permisosAgy`: solo con agy
  ([agy.md](agy.md)).
- `accesosFuera`, `accesosTemporal`, `accesosNegados` y `accesosVariable`:
  lo que encontró la auditoría de OpenCode, Claude Code y agy, por clase, uno por
  acceso, con
  `turno`, `herramienta`, `detalle`, `negado` y `escritura`.
- `turnosSinAuditar`: los turnos cuyos accesos no se pudieron revisar, con
  `turno`, `motor` y `motivo`; lista vacía si todos se auditaron. Un turno
  aquí no quiere decir que hubo un problema, sino que sus accesos no se
  vieron.
- `procesosCerrados`: lo que el script cerró al terminar cada turno, con
  `turno`, `pid`, `nombre`, `comando` y `regla` (`descendiente` o
  `huerfano`). Un descendiente enlaza con su padre solo si el observador lo
  vio vivo cuando nació (o está en la foto final); con un PID reutilizado la
  cadena se corta y el proceso ajeno no se cierra.
- `avisosProcesos`: solo si hay algo que avisar. Una línea por aviso, con el
  turno delante: no se pudo obtener la lista de procesos y no se cerró ninguno,
  no se supo cuáles eran huérfanos (Linux), o uno elegido no se pudo comprobar
  o cerrar y puede seguir vivo.
- `salidasMovidas`: los logs nuevos del verificador que el script movió de
  `salidas/` de la raíz a la carpeta del bloque, uno por archivo con
  `turno` (por ejemplo `r0-verificador`), `desde` (la ruta relativa, como
  `salidas/a.log`) y `hacia` (la ruta absoluta con `/` de su destino). Lista
  vacía si no se movió ninguno.
- `senalesDebilitamiento`: las señales de la última revisión, cada una con
  `tipo`, `archivo`, `linea` (`null` si es del archivo entero) y `detalle`.
- `horaInicio` y `horaEscalado`: `horaInicio` va en todos los `resultado.json`
  justo después de `duracionSegundos` con la hora ISO 8601 de arranque del
  ciclo; `horaEscalado` va justo después de `horaInicio` solo cuando
  `estado` es `ESCALADO`, con la hora ISO 8601 en que se decidió el escalado.
- `supervisor`: presente solo si `ciclo.json` trae `supervisor`. Objeto
  `{ modelo, effort, llamadas, fallas, accesosFuera, sinAuditar }` y, solo si el
  implementador preguntó algo, `preguntas`: `supervisor.preguntas` trae un
  `{ turno, respondio, pregunta, esperaSegundos, cambios }` por pregunta
  (`respondio` es `supervisor`, `orquestador` o `nadie`); y solo si hubo
  decisiones de permisos en vivo, `permisos` con
  `{ turno, accion, detalle, decision, quien, causa }`. Trae `revisionPrevia: false`
  si el bloque la apagó, y `sinRevisar` (`{ omitidos, ambiguos }`, como en
  `material.json`) si algo del material no se pudo mirar. En `revision-previa`, la
  llamada agrega `accionAplicada` si el script decidió otra cosa que el modelo,
  `choques` (los comprobados) y `sinComprobar` (los choques y las rutas cuya cita no
  apareció, y las rutas que `permitidos` no controla), estos dos solo si
  traen algo; una falla también puede traer `sinComprobar`. `llamadas`
  guarda las llamadas válidas (`evento`, `accion`, `tipoCausa`, `causa`,
  `evidencia`, `segundos`, `consumo`; en `tiempo`, `negacion`, `pregunta`,
  `permiso` y `veredicto-invalido` agrega `turno` como `r<k>-<rol>` y, si difirió de
  `accion`, `accionAplicada`, incluyendo `"ignorada"` cuando una revisión de
  `tiempo` llega tras terminar el turno), `fallas` guarda las llamadas que
  fallaron y también los fallos al armar una foto o al escribir un archivo del
  bloque (`evento`, `motivo`, `segundos`, `consumo` si lo hubo y, en `tiempo`,
  `negacion`, `pregunta`, `permiso` y `veredicto-invalido`, `turno` como
  `r<k>-<rol>`),
  `accesosFuera` guarda los accesos de clase `fuera` del supervisor (con
  `foto`) y `sinAuditar` guarda `{ foto, motivo }` cuando no se pudo auditar
  su sesión. El consumo del supervisor no se suma a `consumo`.

## Métricas (`--metricas`)

`lib/metricas.mjs` junta los `resultado.json` y `resultado-intento<N>.json` de
una carpeta:

- **Supervisor:** si algún resultado tiene `supervisor`, los consumos de
  `supervisor.llamadas` y `supervisor.fallas` suman a los tokens y al USD del
  bloque y de los totales, y aparecen en la tabla por modelo en una fila
  aparte `supervisor <motor>:<modelo>`. Cada bloque con supervisor y los
  totales incluyen `supervisor` (`{ llamadas, fallas, extensiones,
  cancelaciones, relanzamientos, avisos, costoUsd }`, contando cada llamada
  por su acción aplicada); en Markdown sale `### Supervisor` después de
  `### Por modelo`.
- **Tiempo hasta relanzar:** en bloques con intentos, para cada intento
  escalado con `horaEscalado` y un intento siguiente con `horaInicio` (con
  diferencia >= 0 y fechas válidas), calcula los minutos redondeados a un
  decimal. Solo cuentan intentos consecutivos: `N` y `N + 1`, o `N` y
  `resultado.json` cuando `N` es el número más alto entre todos los
  `resultado-intento<N>.json` de la carpeta, se puedan leer o no. Si falta un
  intento o está roto, ese par no cuenta. Si hay al menos uno, cada bloque
  incluye `relanzamientos: [{ intento, minutos }]` y en Markdown sale
  `### Tiempo hasta relanzar` con el detalle y el promedio.

## Cambiar el script

- Se trabaja en un worktree (`~/.claude/skills-worktrees/<nombre>`, con su
  rama), nunca sobre la carpeta viva. El bloque pasa por el ciclo
  verificado, con el `repo` en el worktree, y se fusiona cuando pasan las
  pruebas.
- Las pruebas están en `scripts/ciclo.test.mjs`,
  `scripts/metricas.test.mjs`, `scripts/senales.test.mjs`, `scripts/supervisor.test.mjs`,
  `scripts/supervisor-revision-previa.test.mjs`,
  `scripts/material-previa.test.mjs`,
  `scripts/supervisor-tiempo.test.mjs`, `scripts/supervisor-eventos.test.mjs`,
  `scripts/preguntas.test.mjs`, `scripts/supervisor-preguntas.test.mjs`,
  `scripts/permisos-vivo.test.mjs`,
  `scripts/revision-previa.test.mjs`, `scripts/par-claude.test.mjs`,
  `scripts/veredicto.test.mjs` y `scripts/salidas.test.mjs`, y las de los
  verificadores que aprobaron cambios en `scripts/pruebas-verificador*/` (una
  carpeta por bloque). La suite completa corre en GitHub en cada PR
  (`.github/workflows/ci.yml`): todos los `*.test.mjs` del repositorio, en
  Windows y repartidos por `.github/suite.mjs`, sin lista a mano. En el PC van
  solo las pruebas de lo que cambió. Si hace falta correrla entera en el PC
  (unos 40 minutos; 37 el 14-12-2026), es desde la raíz del repositorio de
  skills, con `con-limite` y la salida a un log:

  ```
  SUITE_TAP=<carpeta-de-logs>/suite.tap npm test
  ```

  La salida de siempre sigue en pantalla, y el `.tap` guarda además el código
  de salida de cada archivo. Si un archivo falla sin ninguna prueba, su
  `exitCode` dice si al proceso lo cerraron (`1`, sin señal) o si se cayó solo
  (un código grande, como `3221225477`).

- Usan agentes falsos (`scripts/pruebas/agy-falso.mjs`, `claude-falso.mjs` y
  `opencode-falso.mjs`, elegidos con `CICLO_AGY`, `CICLO_CLAUDE` y
  `CICLO_OPENCODE`). El agy falso arma la conversación de un turno en
  `<CICLO_AGY_CONVERSACIONES>/<id>.db` con `scripts/pruebas/agy-sqlite.mjs`
  (el paso del escenario trae `conversacionAgy: { id, pasos }`), y toda
  prueba que lance el script apunta `CICLO_AGY_CONVERSACIONES` a una carpeta
  temporal, nunca al `~/.gemini` real (`ejecutarCiclo` ya lo pone). `CICLO_POLL_CUOTA_MS` acorta la espera entre lecturas
  de cuota. Para el presupuesto, `CICLO_ESTADO_CUOTA` apunta a un archivo de
  estado temporal y `CICLO_AHORA_MS` fija la hora: ninguna prueba escribe en
  `estado/`. `CICLO_CANDADO_ESPERA_MS` y `CICLO_CANDADO_EXPIRA_MS` acortan
  las esperas del candado.
- **Toda prueba que lance el script aísla dos cosas:**
  - `CICLO_CUPO_NAN` apunta a un archivo del directorio temporal de la
    prueba. Si no, con un par de NaN el script lee el `estado/cupo-nan.json`
    real, saca la key de Juan y consulta NaN de verdad. Las pruebas del cupo
    usan además `CICLO_NAN_URL` (un servidor falso) y
    `CICLO_TIMEOUT_CUPO_NAN_MS`.
  - `CICLO_PROCESOS_CMD: 'ninguno'` apaga el observador de procesos. Con él
    encendido, cada turno arranca un PowerShell que consulta los procesos
    cada segundo, y una suite entera agota la memoria. Las pruebas del
    cierre de procesos lo piden explícitamente, con un observador falso
    (`CICLO_PROCESOS_CMD` apuntando a un `.mjs`) y `CICLO_POLL_PROCESOS_MS`.
  - El observador de Unix se prueba en Windows con
    `CICLO_OBSERVADOR_UNIX_PRUEBA`: la ruta a un JSON con `procRaiz` (un
    `/proc` falso con `uptime`), `ps` (un `.mjs` que hace de `ps`, como
    `scripts/pruebas/ps-falso.mjs`), `clkTck` (la salida de `getconf`, o
    `null` para que falle), `ahoraMs` (opcional) y `recolector` (el PID que
    recoge a los huérfanos; sin él, ninguno cuenta). Sin la variable, el
    script usa `/proc`, `ps`, `getconf` y `sh` reales.

  El ayudante `ejecutarCiclo` de `ciclo.test.mjs` ya pone los dos; una
  carpeta `pruebas-verificador-*` nueva los pone en su propio lanzamiento.
- Ninguna línea de un archivo de prueba del script empieza con `fit(`,
  `fdescribe(`, `ftest(` ni `<algo>.only(`: un bloque que cambie ese archivo
  sacaría una señal `foco` y volvería con un hallazgo bloqueante. Las
  pruebas de las señales arman esos textos dentro de comillas.
- Una prueba cuyo agy falso toca git corre el script con `cwd` fuera de todo
  repositorio: el script también llama a agy desde su carpeta actual (para
  `agy usage`), y así una prueba puede cambiar la rama del repositorio desde
  donde se corren las pruebas.
