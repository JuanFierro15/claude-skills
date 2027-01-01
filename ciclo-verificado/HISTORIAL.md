# Ciclo verificado: de dónde salió cada regla

Se lee al cambiar una regla, no al usar la skill. Las reglas están en
[SKILL.md](SKILL.md) y en `referencia/`; aquí, por qué son así. Al cambiar
una regla, anotar aquí la fecha, el motivo y la medición. El historial de las
reglas de delegación y de cuotas está en
`~/.claude/referencias/delegacion-y-cuotas.md` (fuera del repositorio).

## Cuándo se usa

- **Lo que no va como bloque se decide por costo** (19-12-2026, decisión de
  Juan): Opus hace directamente el cambio cuando cuesta menos que preparar el
  encargo y lanzar el ciclo, sin el tope de "una o dos líneas" que había.
  Medición: los cuatro detalles de la revisión del PR #8 de `procesos`
  sumaban unas 10 líneas en 3 archivos. Opus los arregló directamente y dos
  mutaciones hicieron fallar las pruebas.

## Modelos del par

- **Desde el 07-12-2026** (OpenCode 2.4 y Claude Code 2.1): DeepSeek
  implementa y GLM verifica, con OpenCode. Pruebas del 06-12-2026 en
  `~/.claude/referencias/pruebas-nan/RECOMENDACION.md`: verificando,
  DeepSeek atrapó 9 de 10 errores sembrados, como Opus, y GLM 8 de 10.
  Implementando, DeepSeek entregó 3 de 3 bloques y GLM 2 de 3, de 4 a 11
  veces más lento.
- **Gemini salió del ciclo** (decisión de Juan, 06-12-2026): toda su cuota
  queda para Carbon. Con menos del 20 % de la semanal, Carbon queda para los
  PR de contratos o seguridad y Sonnet revisa los demás (08-12-2026).
- **Margen del cupo de NaN al 2 %** (19-12-2026, decisión de Juan; antes
  5 %): a GLM le quedaba el 9,9 % de su cupo (unos 50 M de tokens) y se
  dejaba de usar con cerca de 25 M sin gastar. Un turno del verificador de
  F1b (sitios) gastó unos 5,5 M con la caché, así que un bloque que arranca
  justo encima del 2 % (10 M en GLM) puede escalar `SIN_CUOTA` a media
  corrida.
- **DeepSeek con Sonnet verificando, sin cupo de GLM** (19-12-2026,
  decisión de Juan): DeepSeek tenía el 40 % de su cupo cuando GLM se
  acercaba al margen, y pasar el bloque entero a Sonnet y Opus gastaba
  cuota de Claude en la implementación sin necesidad.
- **El par sin NaN** es el que había antes del 07-12-2026: agy implementa y
  Sonnet verifica.
- **Respaldo:** en el primer bloque con el respaldo (03-12-2026), Opus
  verificando costó 1,90 USD y Sonnet implementando 0,54 (3,5 veces). De ahí
  el "pendiente de medir".
- **Costo en NaN:** con la dieta de contexto del `AGENTS.md` de OpenCode, el
  implementador del bloque o5 gastó 5,2 M de tokens, contra los 20,2 M de o2,
  que tocó el mismo archivo (07-12-2026).
- **Effort:** el razonamiento es apenas del 1 al 15 % de los tokens de un
  turno. Con `#high`, GLM atrapó 4 de 5 errores, contra 3 de 5 con la
  variante por defecto.
- **Opus y Sonnet en `medium` dentro del ciclo** (01-01-2027, decisión de
  Juan): implementando y verificando, en todos los bloques; antes, `high` salvo
  en los mecánicos. Con eso sale el escalón de Sonnet `medium` a Sonnet `high`.
  Quien orquesta o coordina, el ataque al diseño, depurar y la revisión de PR
  no cambian. En
  la prueba del 01-01-2027, Opus implementó un bloque de servidor con 95,1 de
  100, y verificando tres bloques con fallas conocidas Sonnet vio 7 y Opus 5, de
  21 ocasiones. Una señal en contra: atacando planes, Sonnet bajó de 16 fallas a
  12 al pasar de `high` a `medium` (26-12-2026); Opus no bajó. Si suben los
  escapes, lo primero que se revisa es el effort de quien verifica.
- **`medium` obligatorio, también en el script** (01-01-2027, decisión de Juan, después
  de medir `high` en los mismos casos: 21 corridas nuevas, 21 de `medium` juzgadas otra
  vez y 18 juicios a ciegas). Opus implementando: 96,3 contra 95,8. Sonnet verificando:
  64,9 contra 58,3; vio 7 fallas conocidas de 21 con los dos, aprobó 0 de 9 bloques con
  fallas contra 2, y tardó un 45 % más. Opus verificando, que ya no es un puesto: 63,4
  contra 54,6, y 9 fallas contra 5. Con los criterios fijados antes de medir, `high` no
  alcanzó en ninguno. El script rechaza otro `effort` en Opus y Sonnet, pone
  `medium` si falta y fija `CLAUDE_CODE_EFFORT_LEVEL` con `--settings`: probado con
  Claude Code, esa variable en el `settings.json` del proyecto le ganaba a `--effort` y
  a la heredada, y con `--settings` manda la del turno. Haiku, Fable y el `supervisor` no cambian. Límite: con motor `opencode` o
  `agy`, donde Opus y Sonnet no se usan, no lo mira.
- **En Claude Code, Opus implementa y Sonnet verifica, nunca al revés**
  (01-01-2027, decisión de Juan: «ni que por error caiga»). Antes, el respaldo, el
  par sin NaN y el primer escalón eran Sonnet implementando y Opus verificando. En la
  prueba a ciegas de ese día, Opus implementó un bloque con 95,1 de 100; verificando
  nueve veces bloques con fallas conocidas, aprobó 4 y Sonnet 2. Sonnet no se midió
  implementando. El script lo hace cumplir en los tres lugares de donde sale un
  par, y pide que el nombre del modelo de Claude Code diga su familia: con
  `opusplan` o `default` no se sabe qué modelo corre. Límite: no ve si una
  variable del entorno (`ANTHROPIC_DEFAULT_OPUS_MODEL`) cambia a qué modelo apunta
  un alias.
- **Sin límite diario de NaN** (decisión de Juan, 07-12-2026). El
  presupuesto diario se agregó y se quitó ese mismo día (`1d9fe03`).

## Script

- `ciclo.mjs` se partió en los módulos de `scripts/lib/` el 08-12-2026 (PR
  #12), con el código idéntico.
- **Rutas relativas de `CICLO_AGY`, `CICLO_CLAUDE` y `CICLO_OPENCODE`**
  (08-12-2026, issue #2): antes, el script revisaba la ruta desde la carpeta
  de lanzamiento y el agente la buscaba en el `repo`. Dos bloques de Miguel,
  con un envoltorio de agy en `planificacion/`, cayeron en 2 s con
  `VEREDICTO_INVALIDO`.
- **Observador de procesos apagado en las pruebas** (07-12-2026): con él
  encendido, una suite entera agotó la memoria.
- **Pruebas con agy falso fuera de todo repositorio:** la prueba C8 llegó a
  cambiar la rama del repositorio desde donde se corrían las pruebas.
- **`timeoutMinutos` de 60 a 90 por defecto** (13-12-2026, issue #37,
  decisión de Juan del 11-12-2026): el 60 venía de la primera versión del
  script, sin medición. Los turnos de bloques grandes ya rondaban ese tiempo
  (un implementador de 72 min y otro de 51), en 6 bloques se subió a mano a
  75 o 90, y el límite cuenta tiempo de reloj: una suspensión del equipo se
  comió el del verificador de h1 el 11-12-2026 (issue #29). Un corte pierde
  el turno; un límite más alto solo hace esperar más a que escale un agente
  colgado, que no gasta tokens. El tope de `con-limite` al lanzar el ciclo
  subió en la misma proporción, de 240 a 360 minutos: la peor ronda
  completa pasó de 200 minutos (70 + 70 + 60 de la prueba) a 290 (100 +
  100 + 90), y con 240 `con-limite` mataría el ciclo antes del corte por
  turno, sin `resultado.json`.

## Supervisor (issue #60)

- **Por qué existe** (15-12-2026): los escalados operativos obligaban a
  relanzar a mano. Los 6 reales que se revisaron (bloques de Miguel) y los 3
  arranques fallidos del primer bloque del supervisor con agy fueron de
  configuración o de comandos, no del razonamiento del modelo: un modelo que
  no existe en agy, `CICLO_AGY` que no existe desde el worktree, permisos de
  agy sin lectura del `repo`, comandos con comillas o pipes.
- **Sonnet `medium`** (decisión de Miguel, 16-12-2026): 14 fotos congeladas
  de casos reales e inyectados, 3 repeticiones, Haiku y Sonnet con effort
  `low` a `xhigh` (336 llamadas, unos USD 8,7). Ninguna configuración dio un
  `cancelar` falso. Sonnet `medium`, `high` y `xhigh` dieron 95 % de acciones
  aceptables y 90-93 % de causas correctas; Haiku `low` y `high`, 93 % y
  83-86 %, con menos consistencia entre repeticiones, a una décima parte del
  costo. Más effort no mejoró a ninguno de los dos. Sonnet `medium` fue el
  más barato de Sonnet (unos 4 centavos por llamada) y el más rápido (18 s).
- **Bucle del agente: `relanzar` una vez** (decisión de Miguel,
  16-12-2026): en el caso de un verificador que repetía seis veces la misma
  prueba fallida, casi todos los modelos eligieron `relanzar` con un mensaje
  ("no la repitas, entrega tu veredicto"), no `cancelar`. Es un error del
  agente que se le puede decir, así que la plantilla lo acepta la primera
  vez; si la revisión anterior ya fue un `relanzar` por la misma causa,
  `avisar`. Con esa plantilla, Sonnet `medium` acertó la acción en 45 de 45
  llamadas (15 casos x 3, con el bucle después de un relanzamiento).
- **La foto lleva el prompt del turno:** el script le pasa al agente la ruta
  de `instruccion.md`, no su contenido; sin ese dato, Haiku creyó que la
  tarea iba en el prompt.
- **La revisión previa ve las pruebas que ya existen** (25-12-2026, issue #101).
  En los 8 bloques reales con supervisor no halló ninguno de los 5 choques entre
  la tarea y una prueba vieja: la foto no traía las pruebas. Comparar a secas las
  rutas del encargo con `permitidos` no servía de freno: marcaba 147 de 182
  bloques sanos.
  - **Medida, fijada antes de programar,** con un prototipo sobre encargos reales:
    8 con choque y 10 sanos, 3 de los choques para ajustar la plantilla y 5
    reservados. En dos repeticiones halló 16 de 16 choques, frenó 0 de 20 sanos y
    no dio veredictos inválidos. Sin el material halló 1 de 8.
  - **Costo:** 0,36 USD y 56 s de mediana por bloque (0,72 USD y 94 s el peor);
    antes, 0,13 USD y 20 s. Los reservados, con más pruebas, 0,52 USD.
  - **Caché de 5 minutos:** con la de una hora la mediana era de 0,54 USD, y el
    86 % era escribir en la caché un material que nadie vuelve a leer.
  - **Decide el script, no el modelo:** el modelo entrega listas con citas
    literales y el script las comprueba. Así un `continuar` que no miró una prueba
    no cuenta como revisión, y una cita inventada no frena un bloque.
  - **Solo frena lo que el control de archivos mira:** las rutas ignoradas por git o
    por `ignorar`, las de `pruebasVerificador`, las de la carpeta del bloque y las de
    fuera del repositorio frenaban bloques sanos en las pruebas del cambio.
  - **Las rutas del veredicto se toman tal cual** (26-12-2026, revisión del PR #117).
    Traducir la de una copia (quitar `material/` y `.txt`) confundía archivos del
    repositorio que se llaman así: frenaba bloques sanos y dejaba pasar otros. No hacía
    falta: en las 44 respuestas de la medida, las 832 rutas vinieron exactas.
  - **Una sola función lee las rutas** (26-12-2026, revisión del PR #117). Tres rondas
    seguidas encontraron la misma falla: el encargo, el veredicto y el control de
    archivos normalizaban cada uno a su manera, y una ruta escrita de dos formas
    frenaba un bloque sano o invalidaba el veredicto.

## Criterios (sección 1)

- **Criterio de frontera** (09-12-2026, de la skill `loop-design-check` de
  ECC): un ciclo que solo exige "las pruebas pasan" se puede cumplir
  borrando o desactivando la prueba que falla.
- **Criterio de regresión** (09-12-2026, de las skills `change-impact` y
  `module-regression` de ECC): los criterios probaban solo lo que cambiaba
  el bloque, y lo que se rompía en otra pantalla aparecía recién en la
  revisión del PR.
- **Dos operaciones seguidas** (08-12-2026): en la etapa 40 de Convite los
  criterios probaban por separado la recarga fallida y el atajo que evita
  recargar, y el único bloqueante de fondo (el atajo no miraba el error de
  la recarga anterior) solo aparecía con una después de la otra. Lo
  encontró la revisión del PR.
- **Criterio de mutación** (08-12-2026): en la etapa 40 el verificador
  aprobó una rama sin prueba y unas pruebas que pasaban sin llegar a la rama
  que nombraban. Con este criterio, dos bloques atraparon todas sus
  mutaciones (3 y 5) sin un gasto de más que se notara.
- **Mutaciones en la plantilla del verificador** (13-12-2026, decisión de
  Juan): el criterio dependía de que Opus lo copiara en el plan, y el
  verificador mutaba solo las ramas que se le ocurrían. El 13-12 hubo
  cuatro escapes `mutacion` con el criterio vigente (PR #35 y #36 de
  skills, #10 y #13 de `claude-config`). En el #13 el criterio estaba en
  el plan y no se mutó la guardia de C1. Desde ahora la regla 5 de
  `plantillas/verificador.md` lo hace en todo bloque: primero lista todas
  las ramas nuevas o cambiadas del diff y después las muta todas. El plan
  solo escribe un criterio para lo que no es una rama del diff (el arreglo
  de un bug). Medición pendiente: los próximos bloques dirán si bajan los
  escapes `mutacion` y cuánto sube el turno del verificador.
- **Formatos de texto con una forma exacta** (13-12-2026, decisión de
  Juan): dos escapes del mismo día del tipo "formato reconocido por casos".
  En el PR #38 el hook de commits a `main` no reconocía siete formas de
  escribir el comando; en el PR #10 de `claude-config` la comparación de
  origins aceptaba como propio `https://otro?@github.com/...`, una ruta UNC
  y rutas de Windows con `@`. Los dos pasaron el ciclo y los encontró
  Carbon. El PR #10 se cerró con una gramática anclada y una forma canónica
  que ninguna ruta puede tener, y Carbon aprobó esa corrección en la
  segunda ronda sin bloqueantes.
- **Bloques que tocan un control** (19-12-2026, issue #62, decisiones de
  Juan): en el PR #61 (señal `pruebaCambiada`, issue #45) pasaron el ciclo,
  con las pruebas en verde y el verificador aprobando, tres errores del
  mismo tipo. Una prueba vieja con un byte `\0` o de más de 2 MB no se
  comparaba ni se informaba, porque el código reusó un `continue` que ya
  existía para las otras señales (lo encontró la primera ronda de revisión
  del PR). Un archivo que no es UTF-8 podía cambiar sin aviso, porque al
  decodificarlo los bytes inválidos se vuelven el mismo carácter (segunda
  ronda). Y si git no podía leer el archivo de `HEAD`, el código avisaba y
  pasaba al siguiente, y se perdía el `foco` de ese archivo, la única señal
  que bloquea el ciclo (se vio al leer el diff, antes del commit). La regla
  6 del verificador hablaba de resultados de una API y de `catch` vacíos,
  no de un control que se salta su entrada, y el criterio de regresión
  cubre a quienes llaman la función, no a las otras salidas de la misma
  función. Solo aplica a los bloques que tocan un control: exigirlo en
  todos sería ruido. Costo aceptado: un criterio y unas pruebas más en esos
  bloques, y más avisos de "no se pudo revisar" que alguien tiene que leer.
  Límite conocido: obliga a hacerse la pregunta, pero no da la lista de lo
  que no se puede revisar. Medición pendiente: los próximos bloques que
  toquen un control dirán si la revisión del PR deja de encontrar estos
  casos.
- **Detector de impeccable** (07-12-2026).
- **Pruebas viejas ajustables** (13-12-2026, decisión de Juan): tres
  escapes de satisfacer una prueba vieja torciendo otra cosa, que el
  criterio de frontera no nombraba. En h2 (11-12, issue #29) la instrucción
  prohibía tocar las pruebas existentes y el implementador metió en el
  README una frase sin sentido para que una aserción vieja siguiera
  pasando. En q2 (PR #35) las pruebas armaban los comandos por partes y la
  prueba diferencial contra `main` no los veía. En r3 (PR #35) el
  implementador cambió el comando de dos pruebas que detectaban una
  regresión real. Los tres los aprobó el verificador; q2 lo aceptaron dos.
  Desde ahí la instrucción lista las pruebas ajustables, el criterio de
  frontera y el punto 4 del verificador prohíben cambiar la entrada de una
  prueba vieja, torcer el producto o esconderle entradas a un control, y
  una prueba vieja que falla fuera de la lista se reporta. Costo conocido:
  ese reporte termina en `NO_CONVERGE` después de las rondas de corrección,
  o, si la prueba no está en `comandoPrueba`, el bloque sale `APROBADO` y la
  atrapa la suite completa antes del PR: el reporte del implementador no le
  llega al verificador ni a `resultado.json`.
  Desde el 15-12-2026 el script marca esas líneas (señal `pruebaCambiada`,
  más abajo).
- **`permitidos` completo:** al primer bloque del presupuesto (03-12-2026)
  le faltó un archivo en `permitidos`, escaló `FUERA_DE_PERMITIDOS` después
  de hacer todo el trabajo y la pasada se pagó dos veces.
- **El que escribe valida como el que lee** (21-12-2026, decisión de Juan):
  dos escapes del mismo tipo en la etapa 1 de los sitios. En A3a
  la etiqueta de un servicio aceptaba controles C1
  y U+2028 que el servidor ya rechazaba; en A3b `vigentes.mjs`
  aceptaba una casilla con un sustituto UTF-16 suelto, `version: 0` y
  versiones que no caben en un entero seguro, que `leerVigentes` del
  servidor rechaza: cada envío del formulario habría dado 500. En los dos,
  el plan fijó una forma propia del dato, más débil que la del lector, y el
  verificador probó contra esa forma.
- **Entrada larga y repetida, con tiempo** (22-12-2026, decisión de Juan):
  segundo escape del mismo tipo. En el PR #35 el lector de comandos se
  colgaba con `cmd /c ` repetido 30 veces; en el PR #81 la expresión regular
  del gancho de la suite aceptaba `-R=a` por tres caminos y con 25
  repeticiones agotaba su tiempo. Los criterios traían entradas para
  engañar la forma, pero ninguna larga, y las pruebas pasaban.
- **La imitación de un servicio se comporta como el real** (30-12-2026,
  decisión de Juan): dos escapes del mismo tipo, los dos de nivel alto. En
  K4 de Kairós (28-12), el Meta de las pruebas aceptaba cualquier
  destinatario y el real rechaza los que no están en su lista (error
  131030): nadie recibía respuesta, y lo encontró Juan con su celular. En B2
  de `avisos-whatsapp` (30-12), el socket falso cerraba al instante; el real
  avisa el cierre después, y ahí se perdían mensajes ya confirmados: lo
  encontró la revisión del PR. Se descartó probar siempre con el servicio
  real (es lento y en WhatsApp sube el riesgo de bloqueo) y dejarlo solo al
  revisor, que lo encuentra tarde. El ataque al diseño mostró que la primera
  versión dejaba pasar los dos casos: una imitación con `setTimeout(0)` «llegaba
  después» sin nada en medio, y un plan que cree saberlo todo no probaba
  nunca con el real. Costo aceptado: más trabajo al preparar
  los bloques que usan servicios de afuera. Medición pendiente: si la
  revisión del PR deja de encontrar este tipo.

## Preparar y lanzar (secciones 2 y 3)

- **El implementador corre solo las pruebas de sus archivos** (08-12-2026):
  en la etapa 40 de Convite, dos de los tres cortes por memoria cayeron en
  una suite completa del implementador, y la retoma de ese bloque, sin ella
  y con la suite en 2 procesos, aprobó en la ronda 0 sin cortes.

## Qué hace el script (sección 4)

- **Señales de pruebas debilitadas** (09-12-2026, de la skill
  `loop-design-check` de ECC). En Karma un `fit` apaga el resto de la suite
  sin cambiar el código de salida: por eso un `foco` es bloqueante.
- **Señal `pruebaCambiada`** (15-12-2026, issue #45, decisiones de Juan):
  marca las líneas cambiadas o borradas en pruebas que ya existían, por el
  escape r3. Solo las muestra y las pesa el verificador: un campo de
  ajustables en `ciclo.json` repetiría la lista de la instrucción y no diría
  si el cambio fue el exacto, y un bloqueo automático devolvería cambios
  legítimos. Compara por posición (`git diff --minimal`) y no por conteo de
  líneas repetidas, como las demás señales, porque al conteo se le escapa
  una línea borrada de una prueba vieja que aparece igual en una nueva.
  Medido en las fusiones a `main` de este repositorio: 13 cambiaron pruebas
  viejas, con entre 1 y 20 grupos de líneas cada una (37 líneas la mayor).
  En 150 archivos al azar con solo líneas agregadas, ningún aviso.
  La revisión del PR encontró ajustes de git que cambiaban el resultado
  (`GIT_DIFF_OPTS`, `diff.indentHeuristic`). Taparlos uno por uno dejaba
  abierta la puerta al siguiente, así que esa comparación corre con un
  entorno limpio (decisión de Juan). El techo de búsqueda
  (`GIT_CEILING_DIRECTORIES`) tampoco alcanzaba: git lo ignora si la carpeta
  temporal es una ruta relativa, y lo parte si la ruta lleva el separador de
  listas. Desde el 16-12-2026 va `GIT_DIR` a una ruta que no existe, que
  apaga la búsqueda. El mismo día, la lectura de `HEAD` pasó de `git show` a
  `git ls-tree` y `git cat-file`: un fallo de `git show` se tomaba por
  "archivo nuevo" y la prueba cambiaba sin aviso.
- **Auditoría de OpenCode:** un seguimiento de `cd` que movía la base dejaba
  esconder salidas, y se quitó (PR #4 de las skills, 08-12-2026): un `cd`
  solo suma bases. La clasificación en `fuera`, `temporal`, `negado` y
  `variable`, con la marca de escritura, es del PR #15 (09-12-2026): en la
  etapa 40 de Convite, un `mv` del verificador a `../../planificacion/...`
  creó una carpeta fuera del repositorio y se perdió entre 55 avisos.
- **Auditoría de los turnos de Claude Code** (PR #28, 10-12-2026, issue
  #20): se lee el historial de sesión de cada turno. Los turnos corren con
  `--tools` para que no haya herramientas que la auditoría no traduzca ni
  subagentes. Llegó a `main` durante la poda y se pasó a
  `referencia/script.md` al fusionarla.
- **Auditoría de los turnos de agy** (11-12-2026, issue #21):
  la salida de `agy -p` no trae las llamadas, pero cada conversación queda en
  una base SQLite (`~/.gemini/antigravity-cli/conversations/<id>.db`, tabla
  `steps`) cuyos pasos de herramienta se leen con `node:sqlite`. Medido en
  agy 1.5.28 con 84 conversaciones reales: los pasos `step_type = 132` son
  las llamadas, su `status` dice si corrieron (3), se negaron (7), siguen en
  segundo plano (6) o no terminaron (2), y el `step_payload` es un protobuf
  sin esquema publicado. Se traduce a los mismos eventos que ya lee
  `auditarAccesosOpencode`, con la estrategia del historial de Claude Code.
  Una herramienta que no se conoce deja el turno sin auditar en vez de
  adivinar; la excepción es Engram (`call_mcp_tool` con servidor `engram`),
  que solo lee y escribe su propia memoria. Los `run_command` con
  `BypassSandbox: true` no cambian `resultado.json`: solo dejan una línea en
  el log. La revisión de Juan del PR #39 agregó cuatro reglas contra la lista
  vacía falsa: lista blanca de tipos de paso (D1), `manage_task` solo con
  `list`, `status` o `kill` (D2), campo repetido deja el turno sin auditar
  (D3) y un `run_command` negado no cuenta como corrido sin sandbox (D5).
- **Hora de inicio de `/proc` en Linux** (14-12-2026, issue #40): con
  `ps -o etimes`, en segundos enteros, la revisión de Juan del PR #36 mostró
  un hijo ajeno cerrado porque parecía nacido antes de que terminara la
  raíz, dos instancias del mismo PID fundidas en una y un proceso vivo
  partido en dos entre pasadas. Se eligió leer `/proc/<pid>/stat` y no un
  margen en las comparaciones: corrige los tres casos en la fuente y no
  toca las reglas de enlace que comparte Windows. Un margen tampoco
  separaba dos instancias del mismo segundo. macOS sigue con `etimes`.
- **Huérfanos en Linux: marca y recolector** (26-12-2026, issue #107): el
  ciclo no cerraba en Linux lo que dejaba un turno, porque el `ppid` de un
  huérfano es el de un proceso vivo. Tomar por huérfano a todo hijo del PID 1
  no servía: también lo son los servicios, y en un contenedor el PID 1 puede
  ser el supervisor de otros. Tampoco bastaba la marca heredada en el entorno:
  un servicio ajeno arrancado desde el turno la hereda y se la pasa a hijos
  que siguen teniendo padre. Por eso se piden las dos. Con Chromium real, el
  proceso principal conserva la marca.
- **El primer padre, solo con la hora exacta** (26-12-2026, issue #107): con
  `etimes`, dos procesos con el mismo PID pueden traer la misma hora, y usar
  el primer padre cerraba uno ajeno más. En la duda se deja vivo.
- **Sin segunda pasada de `taskkill` en Windows** (26-12-2026, issue #106): en
  55 intentos escaparon 7 hijos y el observador eligió a los 7. De las
  consultas que corren sin él, el único hijo largo es el `opencode` que lee la
  llave de NaN: sin su padre terminó solo en menos de 1,2 s, dos de dos.
- **Cerrar comprobando la identidad** (27-12-2026, issue #120): el ciclo cerraba
  por PID, uno por uno, y si un elegido terminaba antes de su turno podía cerrar a
  quien recibiera su PID. Se conservó `taskkill /T`: con la reutilización
  forzada, una vez, no cerró al hijo del dueño anterior. Cuesta entre 0,2 y 0,6 s
  más por turno, solo si hay algo que cerrar (medido con 1, 3 y 8 procesos).
- **El turno cuenta desde que se lanza la raíz** (27-12-2026, issue #120): antes
  contaba desde unos 70 ms antes, y en ese hueco cabía un hijo ajeno. No se restó
  un margen a esa hora: la raíz nació después en 72 de 72 lanzamientos, y si
  fallara, quedaría vivo uno propio.
- **Aviso si no se sabe qué quedó vivo** (27-12-2026, issue #123): en Linux, si
  no se averiguaba quién recoge a los huérfanos, el ciclo los dejaba vivos sin
  decirlo. `avisosProcesos` va en `resultado.json` solo si hay algo que avisar.
  También avisa si falló la lista de procesos del turno y si un elegido pudo quedar
  vivo, que antes solo iban al log.

## agy (`referencia/agy.md`)

- **Neon `medium` revisa los PR** (14-12-2026, decisión de Juan, issue
  #53): en una medición con 23 bloqueantes de Carbon `high` como
  referencia, Neon `medium` encontró ~72 % a ~0,75 % de la semanal por
  ronda (Carbon gasta 5–7 %), y Carbon `high` repetido aprobó una ronda
  que la primera vez había rechazado. Carbon se suma solo en los PR de
  contratos o seguridad, y reemplaza a Neon cuando Neon implementó. En el
  par sin NaN, sin cuota de Gemini, revisa Opus. Detalle en la issue #53.
- **El procedimiento de revisión vive en la skill** (14-12-2026): el PR #57
  mandaba a un archivo del `CLAUDE.md` global, que es privado, y Miguel avisó
  que no tenía ni el procedimiento ni el comando. Ahora la única copia es
  `referencia/revision-pr.md`. Lección: lo que una skill manda a hacer debe
  poder hacerse sin archivos de fuera del repositorio.
- **La re-revisión busca defectos del mismo tipo** (14-12-2026): en el PR #39,
  una ronda 2 acotada aprobó y después aparecieron cuatro defectos del mismo
  tipo que el corregido.

- **Revisor de la misma familia** (14-12-2026, aclaración de Juan al tomar
  la issue #53): Carbon puede revisar un PR que implementó Hydrogen o Neon.
  Son modelos distintos y no comparten los sesgos de quien escribió; lo que
  se descarta es que un modelo revise código que él implementó o verificó.

- **Reglas `deny`** (07-12-2026): con `command(regex:whoami...)`, agy
  bloqueó `whoami` pero corrió `hostname; whoami`. Con
  `command(regex:.*whoami.*)` bloqueó los dos y también `echo $(whoami)`.
  Con `(?i)` solo, corrió `echo uno\nwhoami`, porque `.` no cruza el salto
  de línea; con `(?is)` lo bloqueó. Con `command(git push origin main)` en
  `allow`, ese comando igual quedó bloqueado por la `deny`.
- **`--settings` por sesión:** comprobado con agy real por Miguel, con 1.5.23
  el 04-12-2026 (el `allow` se reemplaza y la `deny` global sigue), y por
  Juan, con 1.5.24 el 05-12-2026 (`request-review` en la sesión le gana a
  `always-proceed`).
- **Cola segura de las regex** (05-12-2026): con `command(regex:hostname.*)`,
  agy corrió `hostname; whoami`; con `[^;&|]*` bloqueó el `;` pero corrió
  `echo $(whoami)`.

## Métricas y escapes (sección 6)

- Desde el 09-12-2026, de las métricas de la skill `santa-method` de ECC:
  las reglas de la sección 1 nacieron de errores que se escaparon del ciclo,
  pero se anotaban a mano y sin números.

- **Sin revisión dirigida** (10-12-2026, issue #32): se quitó la revisión
  dirigida que Opus hacía antes del PR. Casi todo lo que miraba ya lo
  cubrían el verificador (regla 3, regla 5 y el alto riesgo que va en los
  criterios, sección 1), las pruebas sobre
  la fusión y el revisor del PR. Lo único que solo miraba Opus, lo que el
  plan no pide, pasó a la regla 6 del verificador, y las uniones entre
  bloques quedaron en el encargo del revisor del PR. Medición en las
  transcripciones de tres cierres: 15 a 18 turnos de Opus, 1,5 a 3,2 M
  tokens releídos de caché y 4 a 15 k de salida por cierre; en las dos
  etapas completas, del 10 al 20 % de lo que gastó Opus (es un techo: el
  tramo incluye fusionar y correr pruebas).

## Revisión del PR (`referencia/revision-pr.md`)

- **El comando dice qué PR se revisa** (24-12-2026, decisión de Miguel, issue #109):
  todos los PR decían «Revisa: Miguel» y Juan ya revisaba varios. Ese campo lo llena
  solo la sincronización del tablero, así que no distingue a quien le toca de quien ya
  empezó. El número no se saca del encargo: en 41 de 82 revisiones reales no se podía
  leer antes de lanzar (la ruta iba en una variable o el archivo se creaba en el mismo
  comando).
- **Repos de planificación sin revisor** (decisión de Juan, 21-12-2026): los
  PR de `<proyecto>-planificacion` son planes y reportes, y cada
  actualización habría costado una revisión de minutos con cuota de Gemini.
  Siguen en rama y PR (los ganchos de git no dejan empujar a `main`), con
  una búsqueda de secretos antes del commit. La carga inicial de
  `sitios-planificacion` sí se revisó: dos rondas, por la falta de
  `*.jpeg binary` en `.gitattributes`.

- **La suite completa, una vez por versión del código** (decisión de Juan,
  22-12-2026): en el PR #22 de pharos-dev, la suite (casi 7 minutos en el PC)
  se lanzó a la vez que la revisión, y los detalles que salieron obligaron a
  empezarla de nuevo. Como regla escrita dependía de acordarse, así que va en
  dos piezas: el CI corre la suite en cada push (4 min 17 s en la primera
  corrida de pharos-dev, contra casi 7 en el PC) y el gancho
  `hooks/claude/suite-en-github.mjs` no deja fusionar sin ese verde ni
  repetirla en el PC. Por eso los turnos del ciclo llevan `CICLO_TURNO=1`.

- **La tercera ronda la decide el supervisor** (decisión de Miguel, 23-12-2026,
  issue #63): 4 de 9 PR siguieron con bloqueantes tras dos rondas, y en uno la
  propuesta esperó 20 horas una respuesta que fue "de acuerdo". Los límites miran
  lo que cambia el arreglo y no el PR entero, porque casi todos los PR de esta
  skill son de contratos. Decide Sonnet: importa que no sea el mismo modelo que
  propuso o revisó, no la casa (Claude, Gemini). Medido con nueve casos (cinco de
  rondas reales y cuatro variantes) por tres repeticiones: la primera plantilla no
  pasó, porque prohibía corregir de paso un detalle anotado por el revisor; con la
  segunda, 27 de 27. En las dos, ninguna aprobación indebida, tampoco cuando la
  propuesta decía que no tocaba seguridad y sí la tocaba. Los nombres de modelo
  van en una lista cerrada: la primera versión tomaba por ajeno todo nombre que no
  conocía, y `opusplan` o `default` dejaban que un modelo juzgara su propio
  arreglo. La segunda dejaba partes libres y aceptaba `gemini-4` u
  `opus.anthropic.haiku`, que no dicen un solo modelo: quedaron los nombres que
  se usan, sin más parte libre que los números de versión de Claude, y
  `--modelo` cumple la misma forma. Quien decide como supervisor tampoco revisa
  la tercera ronda (decisión de Miguel, 24-12-2026): sin cuota de Gemini, la
  lista de revisores podía elegir al mismo Sonnet que había autorizado el
  arreglo.

- **El tablero lo mueve un gancho** (issue #94, 23-12-2026): etiquetar, asignar
  y mover la tarjeta al tomar una issue era una regla escrita y se olvidaba.
  `hooks/claude/tablero.mjs` lo hace al crear la rama, y pasa la tarjeta a «En
  revisión» al abrir el PR. Los turnos del ciclo no lo usan (`CICLO_TURNO=1`).

- **Neon sin mínimo semanal** (23-12-2026, decisión de Juan; antes 3 %): cinco
  revisiones de PR gastaron cerca del 2 % de la semanal, unos 0,4 % cada una.
  Ese día varios PR quedaron esperando con el 9,9 % disponible, porque se leyó
  el 10 % del límite de 5 h como si fuera el semanal.

- **Tres niveles de rigor y atacar el diseño** (25-12-2026, decisión de Juan,
  issues #113 y #114): 20 de los 40 escapes anotados hasta ese día nacieron, al
  menos en parte, en el criterio, la instrucción o el diseño, y un caso rarísimo
  frenaba un PR igual que uno grave. Ese día, atacar el diseño antes de programar
  encontró 6 fallas en un plan y 11 en otro. La primera versión de estas reglas
  aligeraba también las rondas y las mutaciones: el ataque encontró 14 fallas,
  entre ellas que dejaba de bloquear una prueba que no puede fallar y que Opus
  podía dar por bueno su propio arreglo. Por eso solo cambian cuándo se ataca el
  plan, cuántos revisan y qué se hace con el caso raro, que se define por lo que
  no es. Para el supervisor de la tercera ronda siguen contando solo contratos y
  seguridad: con todo el nivel alto, no decidiría nunca en esta skill.
- **Los modelos de agy solo revisan PR, también con Miguel** (25-12-2026, decisión
  de Juan): el par sin NaN pasa de agy y Sonnet a Sonnet y Opus, el mismo del
  respaldo. Opus sale de la lista de revisores (antes podía revisar los PR de ese
  par, issue #53), porque ahora verifica sus bloques.
- **DeepSeek revisa algunos PR de nivel alto en lugar de Carbon** (decisión de Juan,
  27-12-2026). La cuota de Gemini alcanzaba para tres revisiones de Carbon hasta el
  2 de enero y había seis en cola. Se midió con PR ya revisados, en el commit de
  entonces y con el mismo encargo. DeepSeek dio dos vueltas a cada uno; los demás, una:

  | Quién | `claude-skills` #126 (5 fallas) | `procesos` #24 (3) | Total de 8 |
  |---|---|---|---|
  | Carbon | 5 | 3 | 8 |
  | Neon | 3 | 0 | 3 |
  | Fable | 2 | 1 | 3 |
  | DeepSeek, por vuelta | 3 y 2 | 0 y 0 | 3 y 2 |
  | Opus | 2 | 0 | 2 |
  | Sonnet | 1 | 0 | 1 |

  La lista salió de Neon y Carbon, y eso los favorece. En dos guías que borran datos
  (`plantilla-sitios` #60 y #62) no vio, en ninguna vuelta, el bloqueante de Carbon.
  Por eso Carbon se queda con lo que borra datos o cierra procesos. A favor: halló fallas
  ciertas que nadie había visto, como que repetir una migración dejaba la base sin su
  candado de borrado. Los hallazgos nuevos que se comprobaron eran ciertos, aunque
  uno ya era un límite escrito. Ya en uso, en la tercera ronda de un PR, dos de sus tres
  bloqueantes eran falsos. En la prueba gastó de 1 a 9 M de tokens por revisión (0,5 % del
  cupo en promedio) y tardó de 10 a 23 minutos; un encargo acotado tarda menos.
- **Un caso raro no frena un PR en ningún nivel** (decisión de Juan, 27-12-2026). En
  nivel alto bloqueaba todo lo que se reprodujera. El #132, que cambia los avisos del
  tablero, llegó así a cinco rondas, y lo que señalaron las dos últimas ya no cambió el
  código: comandos con varias creaciones de rama en los que una falla. El guion de
  `claude-config` #51 también llevó cinco, y las últimas solo arreglaron avisos ante
  órdenes mal puestas. Ahora bloquea lo
  que falla en el uso normal o hace un daño grave, y cada bloqueante dice cuál de las dos.
  La regla vale también para el verificador del ciclo, para no tener dos definiciones.
  Los casos raros los evalúa quien orquesta, uno por uno, para no
  perder el que sí valga una issue. Costo: puede quedar un error que casi nadie verá. Si uno molesta de verdad, se anota en
  `escapes-del-ciclo.md` y se revisa la lista.
- **Carbon solo en lo delicado** (decisión de Juan, 27-12-2026, horas después de la
  anterior sobre DeepSeek): si en un PR de nivel alto que no es delicado DeepSeek no puede
  revisar, revisa Neon solo y se fusiona. Antes entraba Carbon, y su cuota no alcanza.
- **En un texto legal cuenta lo que cambia, no el archivo** (decisión de Juan,
  28-12-2026). El PR #71 de `pharos-dev` puso el teléfono y el correo del negocio en
  cinco borradores legales, unas 15 líneas y ninguna condición, y la regla lo mandaba a
  nivel alto con Carbon, que no tenía cuota semanal hasta seis días después. Neon lo
  aprobó sin bloqueantes. Queda en normal solo una lista cerrada (contacto, ortografía y
  formato), porque «redacción» es justo donde una palabra cambia una obligación.
- **Tres casos delicados sin Carbon** (decisión de Juan, 26-12-2026; escrita el 27-12).
  Medidas sus 22 revisiones del 24 al 26-12, casi todas después de un `APROBADO` de Neon:

  | | Revisiones | Pidió cambios | Gasto de la semanal |
  |---|---|---|---|
  | Primera en el PR | 11 | 9 | 70 puntos |
  | Re-revisión | 11 | 5 | 61 puntos |

  Cuatro de esos cinco eran huecos en pruebas (`plantilla-sitios` #29 y `claude-skills`
  #108). El quinto era quién puede ver datos (`plantilla-sitios` #28), y por eso es una
  excepción. Costo: deja pasar huecos como esos cuatro. Si se escapa algo que Carbon habría
  visto, se anota en `escapes-del-ciclo.md` y se revisa la regla.
- **Neon es el único revisor en lo que no es comercial** (decisión de Juan, 28-12-2026), en
  todos los niveles y también en las herramientas. Carbon queda para lo que se vende o se
  entrega a un cliente. Cada revisión suya gasta de 20 a 36 puntos del límite de 5 h y de 6
  a 8 de la semanal, y los PR de herramientas esperaban días por ella. Lo que se pierde: en
  la medición del 27-12, Neon encontró 3 de 8 fallas conocidas y Carbon, 8. Si se escapa
  algo que Carbon habría visto, se anota en `escapes-del-ciclo.md` y se revisa la regla.
- **Comparación de la línea `Rigor`** (27-12-2026, 41 PR desde el 25-12). Los de nivel
  normal de `plantilla-sitios` tuvieron de 0 a 2 rondas y ningún bloqueante. Los de nivel
  alto con el diseño atacado antes (#59, #62, #63 y #64) tampoco pasaron de 2. Los largos
  fueron herramientas o guías con comandos: `claude-skills` #117 (7 rondas) y #108 (5),
  `pharos-dev` #42 (5) y `procesos` #23 (4). Son pocos y de tamaños distintos: apoya el
  tope de tres rondas, no lo prueba.

- **Turnos de `procesos`** (decisión de Juan, 27-12-2026): dos sesiones que coordinan
  proyectos distintos en el mismo PC se pedían por mensaje el turno de agy, de la suite y
  de los navegadores. Si la otra estaba ocupada tardaba, si se cerró el turno quedaba
  tomado, y si alguien olvidaba preguntar se cruzaban. Ahora lo toma `con-limite`
  (`procesos` #37).

## Poda del 10-12-2026

El `SKILL.md` pasó de 982 líneas a un cuerpo con lo de cada bloque y dos
anexos (`referencia/script.md` y `referencia/agy.md`). Las fechas y los
porqués pasaron a este archivo. No cambió ninguna regla. La lista de calidad
de las pruebas quedó solo en `plantillas/verificador.md`, punto 4: el
`CLAUDE.md` y el `GEMINI.md` globales apuntan ahí.
