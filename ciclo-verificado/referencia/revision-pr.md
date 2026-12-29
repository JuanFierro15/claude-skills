# Revisión del PR por otro modelo

Anexo de [../SKILL.md](../SKILL.md) (sección 6, paso 4). Se lee antes de
revisar un PR, lanzar su revisor, atender los hallazgos o fusionar. Es la
única copia del procedimiento y se basta sola: no hace falta ningún archivo
de fuera de esta skill. De dónde salió cada regla está en
[../HISTORIAL.md](../HISTORIAL.md).

"Juan" es quien decide en sus sesiones. En la sesión de un compañero, quien
decide es el compañero. "Opus" es el orquestador de la sesión de Claude Code.

Todo PR pasa por esta revisión apenas está listo, sin esperar a que nadie lo
pida:

1. Opus revisa el diff y arregla lo que encuentre.
2. Elige quién revisa y mira la cuota (secciones 1 y 2).
3. Escribe el encargo y lanza al revisor (secciones 3 y 4).
4. Atiende los hallazgos, repite si hace falta y fusiona (secciones 5 y 6).

El revisor es de solo lectura: no edita, no comenta en el PR y no fusiona.

**La suite completa** corre una vez por versión del código. Lanzarla en el PC
a la vez que la revisión la duplica: cualquier arreglo obliga a repetirla.

- **Con CI en el repositorio** (un flujo de `.github/workflows` que corre en
  los PR), la corre GitHub en cada push, a la vez que la revisión. En el PC
  van solo las pruebas de lo que cambió. Se fusiona con el CI en verde sobre
  el último commit. Un gancho de Claude Code lo hace cumplir
  ([../../hooks/README.md](../../hooks/README.md)).
- **Sin CI,** el orden es: pruebas de lo que cambió, revisión, arreglos y una
  sola suite completa sobre el último commit, antes de fusionar.
- **En el PC va siempre con su turno,** para que dos sesiones no la corran a la vez:
  `con-limite.mjs --turno suite --minutos <n> --log <archivo> -- <comando>`, o
  `--turno suite,navegador` si abre navegadores. Si está ocupado, espera y arranca sola
  (sección 4, "El turno").
- **La suite va antes de la revisión** solo cuando es probable que algo esté
  roto y la revisión se desperdicie: se unieron varios bloques o ramas, el PR
  es de nivel alto, o cambia código que usan muchas partes. Con CI,
  eso es esperar su verde antes de lanzar al revisor.

**Excepción: los repos de planificación** (`<proyecto>-planificacion`, los
que guardan la carpeta `planificacion/` de la skill `planificacion-por-etapas`)
no llevan revisor (decisión de Juan): son planes y reportes, no código. Sus
cambios siguen yendo en rama y PR:

1. Después de `git add` y antes del commit, Opus mira `git status` y
   `git diff --cached --stat`, para que entre solo lo que se quería subir y
   ningún archivo que no debía (`.env`, `config.php`, volcados de datos).
2. En el mismo momento busca secretos dentro de lo que entra con
   `git grep --cached` (llaves, tokens, contraseñas, cadenas de conexión).
   Si encuentra algo, lo saca del commit y avisa.
3. Hace el commit, el push y el PR, y lo fusiona enseguida
   (`gh pr merge <n> -R <dueño>/<repo> --merge`, al principio de su comando), sin
   rondas y sin esperar a nadie.

Si el PR trae algo que no sea de planificación (un script nuevo que otros
corren, un cambio en `.gitignore` o `.gitattributes`), sí se revisa.

## 1. El nivel del PR y quién lo revisa

### El nivel

Opus lo pone en el plan de cada bloque, con una línea que dice por qué. El PR
toma el más alto de todo lo que cambia, también de lo que se hizo sin ciclo, y
va en el encargo del revisor.

| Nivel | Cuándo |
|---|---|
| **Alto** | Es de contratos o seguridad (abajo); toca datos personales, dinero, datos guardados o su forma, concurrencia, despliegue, configuración del servidor o dependencias; borra, mueve, cierra o publica algo; es código de las herramientas de trabajo (skills, ganchos, `procesos`, CI); o es un texto legal (salvo lo de abajo) o una guía con comandos que alguien va a correr |
| **Normal** | El resto del código; las reglas, plantillas y encargos que sigue un modelo; y el texto legal donde solo cambia el contacto, la ortografía o el formato |
| **Ligero** | Solo textos, estilos o documentos que no están arriba |

- **Contrato:** el esquema de la base, las migraciones, las funciones RPC, una
  API, o la firma o el comportamiento de un servicio, una función, un script o
  una configuración que usan otros módulos o los compañeros.
- **Seguridad:** RLS y políticas, autenticación, permisos, claves y lo que
  decide qué datos ve cada usuario.
- **En un texto legal cuenta lo que cambia, no el archivo** (decisión de Juan). Es
  normal, y no delicado, si solo cambian los datos de contacto propios (teléfono,
  correo, enlace de WhatsApp), la ortografía o el formato. Es alto si cambia quién responde, qué datos se piden o
  para qué, un derecho, un plazo, un precio, una condición o una casilla, aunque sea
  una palabra. Quien orquesta lee línea por línea el diff de los textos legales antes de
  ponerlo en normal, y el encargo le pide al revisor comprobar que el dato nuevo quedó
  igual en todos. Si el cambio va en una versión nueva del documento, se compara con la
  anterior.
- En la duda, el nivel más alto. El verificador y el revisor lo pueden subir;
  nadie lo baja. Si lo suben a alto, antes de fusionar revisan los que pide alto,
  aunque el que lo subió ya haya aprobado.

### Qué bloquea

Se busca que funcione bien en el uso real y que nunca haga un daño grave, no que
resista cualquier cosa que se pueda imaginar (decisión de Juan). En los tres niveles,
un hallazgo que se reproduce bloquea solo si es una de estas:

- **Pasa en el uso normal.** También cuentan los valores límite, el segundo y el último
  elemento, repetir la acción, que falle la red, dos personas a la vez y los datos de
  otro usuario o de otro rol.
- **Hace un daño grave,** aunque sea raro: perder o dañar datos, mostrar datos
  personales o secretos, cobrar mal, cerrar lo que no es, publicar por error, dar por
  bueno algo que falló o abrirle la puerta a alguien con mala intención.
- **No cumple un criterio** o una regla del encargo (algo que el plan no pide, un commit
  mal hecho, un dato personal), o las pruebas dejan sin cubrir algo de los puntos
  anteriores. Una prueba floja de un caso raro es un detalle.

Lo demás es un **caso raro**, y es un detalle: una orden mal escrita que nadie usaría,
una falla que pide dos o más casualidades a la vez, un mensaje confuso en una situación
que no se va a dar. El revisor los anota aparte, bajo «Casos raros», y no frenan el PR.

**Quien orquesta evalúa cada caso raro** (la coordinadora, si hay) y decide una de tres,
según qué tan fácil es que pase, qué consecuencia tiene y cuánto cuesta:

- **Dejarlo.** Es lo normal. Si alguien se lo puede encontrar, se escribe como límite en
  una frase.
- **Abrir una issue,** si basta un descuido común para que pase, o si la consecuencia
  molesta de verdad, y el arreglo cuesta poco para lo que evita.
- **Corregirlo en el mismo PR,** solo si además son pocas líneas y no pide otra ronda, o
  si al mirarlo resulta que sí pasa en el uso normal o hace un daño grave: entonces era un
  bloqueante, se corrige y se vuelve a revisar.

A Juan se le cuenta en una línea lo que se decidió con cada uno.

**Cada bloqueante dice cuándo pasa en el uso normal, qué daño grave hace o qué criterio
o regla no cumple.** Si no lo dice, es un detalle. Lo clasifica quien revisa: si Opus no
está de acuerdo, se lo pregunta una sola vez a ese mismo revisor, con el caso concreto.
En la duda sobre si el daño es grave, bloquea.

Las rondas, las mutaciones y la re-revisión son iguales en los tres niveles.

### Quién revisa

1. **Neon `medium` revisa todos los PR.** Opus no está en la lista: es quien orquesta y
   ya revisó el diff primero.
2. **Si el proyecto no es comercial, Neon es el único revisor en todos los niveles**
   (decisión de Juan): no entran Carbon ni DeepSeek, tampoco si el PR es delicado. No es
   comercial lo que no se vende ni se entrega a un cliente: los proyectos personales y las
   herramientas de trabajo (skills, ganchos, `procesos` y la configuración). Son
   comerciales los sitios de clientes y su plantilla, y los productos que se venden. En la
   duda, es comercial. Lo demás no cambia: el nivel, el ataque al diseño, qué bloquea y que
   los de nivel alto esperan cuando no hay cuota de Gemini.
3. **En un proyecto comercial, en nivel alto se suma un segundo revisor** (decisión de
   Juan):
   - **si el PR es delicado, Carbon `high`,** y solo ahí. Es delicado si un error suyo
     puede dañar, borrar o mostrar datos, cambiar un cobro, cerrar procesos, publicar
     algo o abrir un hueco de seguridad, o si es un texto legal de nivel alto o una guía
     con comandos que alguien va a correr. En la duda, es delicado. Hay tres casos en que no hace
     falta (abajo);
   - **si no es delicado, DeepSeek `high`,** cuando puede: no implementó ni verificó nada
     del PR en el ciclo, no propuso su diseño y le queda al menos el 4 % de su periodo
     (`ciclo.mjs --presupuesto`, su modelo en `cupoNan`). Si no puede, o la corrida se
     corta por cupo, **revisa Neon solo**. No entra Carbon ni cuenta como que falte un
     revisor.

   Los dos revisan por separado y con el mismo encargo: se juntan sus hallazgos, y el PR
   se aprueba solo si los dos aprueban. Se mira en cada ronda: un arreglo que agrega un
   borrado vuelve delicado el PR.
4. **Sonnet `high` reemplaza a Neon** en normal y ligero, cuando no hay cuota de Gemini.
   No puede si implementó o verificó algún bloque del PR, si propuso el diseño que se usó
   o, en la tercera ronda, si decidió como supervisor (sección 5). Entonces el PR espera.

**Cuándo un PR delicado no necesita a Carbon** (decisión de Juan). Basta Neon, y no
cuenta como que falte un revisor, si:

- **solo cambia pruebas:** ningún archivo del producto, de la configuración del CI o de
  una herramienta, tampoco una guía;
- **es gemelo** de un PR que revisa Carbon: el mismo cambio llevado a otro repositorio. El
  encargo de Neon trae la diferencia entre los dos. Lo que Carbon encuentre en el original
  se corrige en ambos, y el gemelo no se fusiona hasta que el original esté aprobado. Si
  suma algo propio que sea delicado, no es gemelo;
- **es una re-revisión:** Carbon ya revisó el PR una vez y se corrigió lo que pidió. Neon
  recibe su informe y comprueba cada punto. Carbon vuelve solo si, desde el último commit
  que revisó, cambió el diseño, cambió qué datos se ven, se modifican o se borran, o quién
  puede hacerlo, o se agregaron más de unas 100 líneas sin contar las pruebas.

En la duda, revisa Carbon. El encargo dice cuál de los tres casos es.

Lo que cuenta es el modelo, no la familia, y señalar fallas del plan no es proponer el
diseño. Sin cuota de Gemini, los de nivel alto esperan siempre. Si no queda quien revise
por otra causa, se le consulta a Juan.

DeepSeek encuentra menos que Carbon: 3 de 8 fallas conocidas contra 8, y ninguna de las
dos de guías (`HISTORIAL.md`, 27-12-2026). A veces bloquea por algo falso: cada hallazgo
se reproduce antes de corregir, como siempre.

GLM no revisa PR: verifica el código en el ciclo. Y los modelos de Gemini, con agy,
solo revisan PR, nunca implementan ni verifican bloques, tampoco con Miguel (decisión
de Juan).

**Lo que da en los casos comunes:**

| PR | Normal o ligero | Alto, no delicado | Alto y delicado | Normal o ligero, sin cuota de Gemini |
|---|---|---|---|---|
| Con bloques de DeepSeek y GLM | Neon | Neon | Neon y Carbon | Sonnet |
| Con bloques de DeepSeek verificados por Sonnet | Neon | Neon | Neon y Carbon | Espera |
| Con bloques de Sonnet y Opus (el par sin NaN, que usa Miguel, y el respaldo) | Neon | Neon y DeepSeek | Neon y Carbon | Espera |
| Hecho por Opus, sin bloques | Neon | Neon y DeepSeek | Neon y Carbon | Sonnet |

La tabla es para proyectos comerciales: en los demás, donde dice «Neon y DeepSeek» o «Neon
y Carbon» se lee «Neon». Quien no tiene NaN, como Miguel, o no tiene cupo de DeepSeek,
también lee «Neon» donde dice «Neon y DeepSeek». Si un PR mezcla bloques de varias filas,
o es uno de los tres casos sin Carbon, se aplica el procedimiento, no la tabla.

## 2. Cuota de Gemini

Todos los Gemini comparten un límite semanal y uno de 5 h. Se miran con
`agy usage --output-format json` antes y después de cada corrida, y se anotan
los dos valores para saber lo que gastó. Una corrida que se corta a medias
pierde lo gastado, así que antes de lanzar debe quedar al menos:

| Revisor | Límite de 5 h | Semanal |
|---|---|---|
| Neon `medium` | 10 % | sin mínimo |
| Carbon `high`, revisión completa | 50 % | 12 % |
| Carbon `high`, encargo acotado | 25 % | 8 % |
| Carbon `high`, re-revisión | 25 % | 4 % |

Neon se lanza mientras quede algo de la semanal (decisión de Juan): gasta muy
poco, y lo que sobra se pierde al renovarse. Si se corta por falta de cupo,
cuenta como sin cuota y se vuelve a la sección 1. Los demás mínimos semanales
son para Carbon.

## 3. El encargo

Va en un archivo UTF-8 que no se agrega a git. Plantilla, para completar lo
que está entre `<>`:

```markdown
[MODO EJECUTOR]

# Revisión del PR #<n> de <dueño/repo> (solo lectura)

Eres revisor de solo lectura: no edites archivos, no comentes en GitHub, no
hagas commits ni fusiones, no delegues y no te quedes esperando respuestas.

Rama `<rama>`, commit `<sha>`, sobre `main` `<sha>`. Checkout: `<ruta>`.
Diff de código y pruebas: `<ruta del .patch>`. Lee primero el `CLAUDE.md`
del proyecto.

Pruebas: <el resultado que ya hay, y "no corras pruebas", o el comando>.

Nivel: <alto, normal o ligero>, porque <motivo>. <delicado sin Carbon: cuál de
los tres casos de la sección 1 es> Si crees que es más alto, dilo:
lo puedes subir.

## Qué cambia

<qué hace el PR y por qué, en pocas líneas>

## Qué revisar

1. Que el código haga lo que dice el PR.
2. Casos límite y de error: valores límite, el segundo y el último elemento,
   repetir la acción, fallos de red, datos de otro usuario y otro rol.
3. Seguridad: RLS y políticas, claves, datos de otro usuario.
4. Las pruebas, con esta lista: <copiar el punto 4 de las reglas de
   verificador.md>
5. Que no agregue abstracciones, parámetros ni opciones que el plan no pide.
6. Commits convencionales, sin datos reales ni menciones a IA.
7. <los puntos de riesgo que Opus encontró en su revisión>
8. <si junta varios bloques: los puntos donde se conectan (contratos
   front/back, tipos compartidos, migraciones), los errores que se tragan en
   silencio en esas uniones y los llamadores sin pruebas que anotó el plan>

## Respuesta

`APROBADO` o `CAMBIOS NECESARIOS` en la primera línea. Después, los hallazgos
con `archivo:línea` y un caso concreto cada uno, separando bloqueantes, detalles
y casos raros. <copiar "Qué bloquea" completo, en los tres niveles>
```

El punto 4 sale de
[../plantillas/verificador.md](../plantillas/verificador.md): se copia el texto,
porque el revisor puede no tener ese archivo.

**Encargo acotado** (gasta cerca de la mitad que la revisión completa):

- Da los commits exactos y el diff de código y pruebas, no el de
  `planificacion/`.
- Marca los puntos de riesgo que Opus encontró.
- Dice que no corra pruebas: las corre el CI, o el orquestador al final.

**En una re-revisión**, el encargo lista los puntos de la ronda anterior y pide
dos cosas: si cada uno quedó resuelto, y si la corrección rompió algo. Un defecto
que ya estaba y no se vio en la primera ronda bloquea solo si hace un daño grave o
falla en el uso normal; el encargo lo dice así, y copia también "Qué bloquea".

## 4. Cómo se lanza

Desde el checkout de la rama del PR. El texto de `-p` va sin tildes ni
comillas internas y solo apunta al archivo del encargo: PowerShell 5.1 parte
el argumento en las comillas y daña las tildes.

**Qué PR se revisa** va delante de la orden, con `REVISA_PR`. Con el gancho del
tablero activo ([../../hooks/README.md](../../hooks/README.md), "Quién revisa un
PR"), eso pone la revisión a nombre de quien la lanza, y si otra persona ya la tiene
en curso el comando no corre: así no se gasta cupo dos veces en el mismo PR. Sin ese
dato, el gancho tampoco lo deja correr.

- Se escribe tal cual, sin variables, pegado a la orden que lanza al revisor
  (delante de `node`, si va con `con-limite`; dentro de la función, si va en una).
- Varios PR van separados por comas. Una rama que todavía no tiene PR lleva
  `REVISA_PR=ninguno`.
- Se lanza desde Bash: en PowerShell esa forma no existe.

**Neon o Carbon:**

```bash
REVISA_PR=<dueño>/<repo>#<n> agy -p "[MODO EJECUTOR] Lee el archivo <ruta absoluta del encargo> (UTF-8) y cumple al pie de la letra el encargo completo que contiene. Ese archivo es tu unica tarea." --model gemini-4-neon-medium --mode plan --output-format json > <salida.json>
```

- Para Carbon cambia el modelo: `--model gemini-4-carbon-high`.
- `--model` va siempre, porque el modelo por defecto de agy es otro.
- `--mode plan` lo deja en solo lectura. Nunca
  `--dangerously-skip-permissions`.
- El veredicto está en el campo `response` del JSON, y los tokens en `usage`.

**DeepSeek**, con OpenCode de solo lectura: niega editar, la terminal, la web y las
carpetas de fuera, así que el diff, el texto del PR y los mensajes de commit van en
archivos junto al encargo. El guion y el cupo que gasta están en
`~/.claude/referencias/lanzar-agentes.md`, y el guion ya usa `con-limite`. No lleva
`REVISA_PR`, porque el gancho del tablero no ve OpenCode: en el tablero no sale quién
revisa, solo el resultado que se anota al terminar.

**Sonnet**, con el encargo dentro del checkout:

```bash
REVISA_PR=<dueño>/<repo>#<n> claude -p "Lee el archivo <ruta del encargo> (UTF-8) y cumple al pie de la letra el encargo completo que contiene. Ese archivo es tu unica tarea." --model sonnet --effort high --strict-mcp-config --permission-mode default --allowedTools "Read" "Grep" "Glob" "Bash(git diff:*)" "Bash(git log:*)" "Bash(git show:*)" --disallowedTools "Edit" "Write" "NotebookEdit" --output-format json > <salida.json>
```

- No corren pruebas: el encargo les pasa el resultado de las pruebas, el lint
  y el build que ya haya, de Opus o del CI, y dice cuáles faltan.
- El veredicto está en `result` y el costo en `total_cost_usd`, que se anota.

**Al terminar,** con el veredicto ya leído (y el de los dos, si había dos revisores a
la vez), se anota cómo quedó:

```bash
node ~/.claude/skills/hooks/claude/tablero.mjs --revision <falta-otro|correcciones|aprobado> <dueño>/<repo>#<n>
```

Si la revisión se cortó y no se va a repetir enseguida, se anota `falta-otro`: si no,
el tablero la sigue mostrando en curso. Sin `personas` en `~/.claude/tablero.json`
este paso no se hace.

Si está instalado el repo `procesos`
(<https://github.com/JuanFierro15/procesos>), los comandos de agy y de Claude van con
`con-limite`, que al terminar cierra los procesos que queden vivos. En ese
caso `--log` reemplaza a `> <salida.json>`, y al archivo se le suma una línea
final de `con-limite` que no es parte del JSON:

```bash
REVISA_PR=<dueño>/<repo>#<n> node ~/.claude/herramientas/procesos/con-limite.mjs --turno gemini --minutos 30 --log <salida.json> -- <comando>
```

**El turno.** `--turno gemini` va en los comandos de agy, no en los de Claude: así dos
sesiones del mismo PC no gastan la cuota a la vez.

- Si está ocupado, espera hasta 60 minutos (`--espera <min>` lo cambia) y arranca solo.
  `--minutos` cuenta desde que arranca. Se lanza en segundo plano.
- Si sale con 75, no corrió nada: el mensaje dice por qué (casi siempre, quién tiene el
  turno) y qué hacer. No se lanza sin turno para saltarse la fila.
- `node ~/.claude/herramientas/procesos/turnos.mjs` muestra quién tiene cada turno y
  quién sigue.
- No reserva cuota ni vale entre dos PC: la cuota se mira justo antes de lanzar (sección 2)
  y, si hubo que esperar, el que la gastó pudo ser el anterior.
- Si `turnos.mjs` no existe en esa carpeta, la versión de `procesos` es anterior a los
  turnos: se lanza igual, sin `--turno`.

## 5. Los hallazgos y las rondas

- **Se verifican en el código** antes de pasarlos. Los que no se reproducen se
  descartan, con el motivo.
- **Con bloqueantes,** se corrigen y se pide una re-revisión. Si siguen tras
  dos rondas, se sigue "Antes de la tercera ronda". Tres rondas es el tope: antes
  de una cuarta, siempre se para y se consulta a Juan.
- **Re-revisión:** se repite el procedimiento de la sección 1 con el PR como
  quedó. Si los revisores de la ronda anterior todavía pueden, revisan ellos, menos
  Carbon, que vuelve solo en los casos de la sección 1, y se suma el que falte si el
  PR pasó a nivel alto, se volvió delicado o dejó de ser uno de los tres casos sin Carbon.
  Un revisor nuevo recibe los puntos de la ronda anterior y, si es de Claude, el resultado
  de las pruebas.
- **Bloqueante repetido:** si en la segunda ronda el revisor trae el mismo
  bloqueante con casos nuevos, no se parcha más. Opus busca un diseño que lo
  cierre por construcción (una propiedad que se pueda comprobar, no una lista
  de casos) y lo lleva a la propuesta de la tercera ronda.
- **Hallazgo aplazado a una issue:** el veredicto queda solo en el PC de quien
  lanzó la revisión. Además del motivo, la issue copia la parte que la sustenta
  (el hallazgo con sus casos concretos y dónde está hoy el código que cita),
  sin nombres de modelos ni herramientas. No basta con citar "detalle 2 de la
  revisión del PR #N": quien la tome puede no tener ese archivo.

### Antes de la tercera ronda

El supervisor decide si el arreglo que propone Opus se corrige y se revisa sin
esperar a Juan. No fusiona ni reemplaza al revisor: la tercera ronda tiene que
aprobar igual.

1. **Se consulta a Juan sin llamar al supervisor** si el arreglo toca contratos o
   seguridad (las dos definiciones de la sección 1, no todo el nivel alto; se mira
   lo que cambia el arreglo, no el PR entero), si
   deja un bloqueante sin corregir (una excepción, una issue, o uno que se
   descartó porque no se reproduce), o si Sonnet propuso el arreglo o revisó
   alguna de las dos rondas: el supervisor no puede ser el mismo modelo. Que
   Sonnet haya implementado o verificado bloques del PR no lo impide.
2. **La foto** va en `revision/supervisor/pr<n>-r3`, en la carpeta de la etapa
   (en `planificacion/`, si el PR no es de una etapa):
   - `ronda-1.md` y `ronda-2.md`: la respuesta entera de cada revisor;
   - `diff.patch`: el diff del PR contra su base, en UTF-8;
   - `propuesta.md`: por cada bloqueante de la ronda 2, la causa, el arreglo, por
     qué lo cierra y sus pruebas. Al final, los archivos que cambian, si toca
     contratos o seguridad, los bloqueantes que quedan sin corregir y los detalles
     de los revisores que también se corrigen. No lleva cambios que nadie pidió;
   - `foto.json`, con los modelos que revisaron cualquiera de las dos rondas. Cada
     modelo se escribe con el nombre con que se lanzó, o `una persona`:

     ```json
     {
       "version": 1,
       "evento": "revision-pr",
       "bloque": "PR #<n>",
       "turno": null,
       "llamadas": [],
       "detalleEvento": "El PR #<n> sigue con bloqueantes tras dos rondas.",
       "revisionPr": {
         "pr": <n>,
         "rondas": 2,
         "modeloPropuesta": "opus",
         "revisores": ["gemini-4-neon-medium"]
       }
     }
     ```

3. **Se lanza** (cerca de medio minuto):

   ```bash
   node ~/.claude/skills/ciclo-verificado/scripts/ciclo.mjs --supervisar <carpeta de la foto> --modelo sonnet --effort medium > <carpeta de la foto>.json
   ```

4. **Con `continuar`,** se corrige lo que dice la propuesta y se lanza la tercera
   ronda, que no puede revisar el supervisor (sección 1). Con `consultar`, o si
   `ok` es `false`, se consulta a Juan con la causa (o el `motivo`, si `ok` es
   `false`) y la propuesta. No se retoca la foto para volver a preguntar.
5. **Se anota** en `revision/avisos.md`, en la misma carpeta que la foto del paso
   2 (la de la etapa o, sin etapa, `planificacion/`): la fecha, el PR, la
   decisión, su causa y lo que se hizo. A Juan se le cuenta lo que se siguió sin
   él.

## 6. Cuándo se fusiona

Solo con `APROBADO`, sin bloqueantes y con la suite completa en verde sobre el
último commit. Un gemelo espera además a que el original esté aprobado (sección 1). Opus arregla los detalles baratos, evalúa los casos raros
(sección 1), hace push, espera ese verde y fusiona a `main` (`gh pr merge <n> -R <dueño>/<repo> --merge`, al principio de su
comando), según quién revisó:

- **Todos los revisores de Gemini, o Neon y DeepSeek,** y sin que falte ninguno: la
  fusión depende de su veredicto, no de Juan (decisión de Juan). Opus fusiona sin preguntar y
  le cuenta lo que se fusionó.
- **Algún revisor de Claude** (Sonnet), o faltó un revisor: la fusión
  espera a que Juan la pida.
