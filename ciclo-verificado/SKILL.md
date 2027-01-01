---
name: ciclo-verificado
description: "Usar en cualquier proyecto de Juan cada vez que se delega un bloque que escribe o corrige código, pruebas, docs o config del repositorio: lo ejecuta un par implementador + verificador independiente (DeepSeek y GLM con OpenCode; Sonnet verificando sin cupo de GLM; Sonnet y Opus en Claude Code sin cupo de DeepSeek) contra criterios de aceptación, en un ciclo automático (implementar, verificar, corregir) que corre un script, y solo escala al orquestador lo que no converge."
---

# Ciclo verificado

Cada bloque delegado lo prueba otro agente, independiente y de otro modelo,
contra criterios de aceptación escritos antes de empezar. Si falla, los
hallazgos vuelven al mismo implementador, en su misma conversación; corrige y
el mismo verificador vuelve a probar. Un script corre el ciclo completo: el
orquestador no revisa cada ronda, solo recibe el resultado o lo que no
converge.

Complementa a `planificacion-por-etapas`: esa skill dice dónde va cada archivo;
esta dice cómo se ejecuta y se verifica un bloque. Si el proyecto fija otra
cosa, manda el proyecto.

Anexos, que se leen solo cuando hacen falta:

- [referencia/script.md](referencia/script.md): qué hace el script por
  dentro (auditoría, señales, procesos), todos los campos de
  `resultado.json`, la configuración del cupo de NaN y cómo cambiar y probar
  el script.
- [referencia/agy.md](referencia/agy.md): el motor `agy` del script. Hoy no lo
  usa ningún par: los modelos de agy solo revisan PR.
- [referencia/revision-pr.md](referencia/revision-pr.md): el nivel (alto, normal
  o ligero), quién revisa el PR, el encargo, el comando, las rondas y cuándo se
  fusiona.
- [HISTORIAL.md](HISTORIAL.md): de dónde salió cada regla, con fechas y
  mediciones. Se lee al cambiar una regla.

## Cuándo se usa

- Todo bloque delegado que escribe o corrige código, pruebas, docs del
  repositorio o config.
- No se usa para explorar, para correr pruebas sueltas ni para revisar un PR
  (eso sigue [referencia/revision-pr.md](referencia/revision-pr.md)).
- Depurar no es un bloque: la causa se busca fuera del ciclo, con la skill
  `depurar`, que dice con qué modelo. El arreglo va como bloque, salvo
  que hacerlo directamente le cueste a Opus menos que preparar el encargo y
  lanzar el ciclo (se evalúa en cada caso, sin un número fijo de líneas).
  El arreglo directo también lleva la prueba de regresión que propuso
  `depurar`, y Opus comprueba que falla sin el arreglo. Como bloque:
  - el bloque escribe primero la prueba de regresión que propuso `depurar`,
    y su criterio es que falla sin el arreglo y pasa con él (se comprueba
    como el criterio de mutación de la sección 1, quitando el arreglo en vez
    de una rama);
  - si `depurar` no encontró un buen lugar para la prueba, el criterio es
    que su comando rojo deja de fallar, y el plan anota el hallazgo de
    diseño. El orquestador copia ese comando a la carpeta del bloque, la
    única de fuera del repositorio a la que llega el verificador.

## Roles

| Rol | Quién | Qué hace |
|---|---|---|
| Orquestador | Opus | Plan, criterios, `ciclo.json`, lanzar, leer resultados, commits |
| Implementador | DeepSeek V4 Flash de NaN, con OpenCode; Sonnet de Claude Code sin cupo de DeepSeek | Implementa con `instruccion.md`; corrige con los hallazgos |
| Verificador | GLM 5.3 Flash de NaN, con OpenCode; Sonnet de Claude Code sin cupo de GLM, cuando implementa DeepSeek; Opus de Claude Code cuando implementa Sonnet | Prueba contra los criterios intentando romperlo; solo escribe en su carpeta de pruebas; devuelve un veredicto JSON |
| Script | `scripts/ciclo.mjs` y sus módulos de `scripts/lib/` | Corre el ciclo, elige el par según el cupo de NaN, controla git, archivos y procesos, confirma la prueba con el código de salida |

### Modelos del par

| Bloque | Par principal (OpenCode, NaN) | Respaldo, sin cupo de NaN (Claude Code) |
|---|---|---|
| Mecánico: docs, CSS, textos, config, cambios con receta exacta | `nan/deepseek-v4-flash#high` implementa, `nan/glm5.3-flash#high` verifica | Sonnet `medium` implementa, Opus `medium` verifica |
| Normal: implementar y escribir pruebas | igual | igual |
| Delicado: alto riesgo o lógica enredada (ver el `CLAUDE.md` global) | igual | igual |

- Implementador y verificador son siempre modelos distintos; el script
  rechaza un par con el mismo motor y modelo. El revisor del PR es un
  modelo distinto de los dos (sección 6). Lo que cuenta es el modelo, no la
  familia (decisión de Juan): el revisor puede ser de la misma familia que
  quien implementó o verificó, mientras no sea ninguno de esos dos modelos.
- Implementa DeepSeek y verifica GLM, aunque DeepSeek sea el más capaz de
  los dos (decisión de Juan): lo que más pesa es que el bloque salga, y así cada uno gasta su cupo en proporción a su
  tamaño. Detrás siguen las pruebas sobre la fusión y la revisión del PR.
- Gemini no está en el ciclo de nadie, tampoco en el de Miguel: su cuota es
  para revisar PR, y nunca implementa ni verifica bloques (decisión de Juan).
- **Cupo de NaN:** DeepSeek tiene 1.000 M y GLM 500 M de tokens por periodo,
  con la caché incluida, y se renueva el día 6 de cada mes a las 19:33 UTC.
  Sin límite diario (decisión de Juan). Todo bloque lleva `respaldo` en
  `ciclo.json`: el script consulta el uso de NaN al empezar el bloque y lo
  corre entero con el respaldo solo si a un modelo del par le queda menos del 2 %
  de su cupo (el `margen` de `estado/cupo-nan.json`; decisión de Juan), o si
  no pudo leerlo. Sin `respaldo`, corre con el par principal aunque no haya
  cupo (el log lo dice).
  - **Sin cupo de GLM, con cupo de DeepSeek** (decisión de Juan): DeepSeek
    sigue implementando y Sonnet `medium` verifica en Claude Code. Todo
    bloque con GLM de verificador lleva ese Sonnet en `respaldoVerificador`:
    si al empezar a GLM le queda menos del margen y a DeepSeek no, el script
    cambia solo el verificador
    (`parUsado` `"respaldoVerificador"`); si el que no tiene cupo es
    DeepSeek, usa el `respaldo` entero. Cuando a GLM le queda más del
    margen pero tan poco que el bloque no alcanzaría (un turno del
    verificador puede gastar unos 6 M de tokens), el orquestador pone
    DeepSeek y Sonnet como par principal, con el `respaldo` de siempre. El
    revisor del PR de esos bloques no puede ser Sonnet (sección 6).
  - `node scripts/ciclo.mjs --presupuesto` muestra el cupo de cada modelo
    (campo `cupoNan`) sin lanzar nada; un hook lo corre al abrir cada sesión.
  - La key de NaN la lee el script de `opencode auth export`, solo la
    credencial de NaN, y nunca pasa por el chat ni por un archivo del bloque.
  - La configuración del cupo (`estado/cupo-nan.json`):
    [referencia/script.md](referencia/script.md).
- **Si Juan pide otro par** (por ejemplo, Sonnet y Opus porque le sobra
  cuota de Claude), ese par va como principal en el `ciclo.json` de los
  bloques que diga. Si no usa modelos de NaN, el script no consulta el cupo.
  La regla global no cambia: aplica a lo que Juan pidió (una etapa, o un
  proyecto, y entonces va en el `CLAUDE.md` del proyecto).
- **Sin NaN** (Miguel, o quien no tenga OpenCode con la key de NaN): no
  existe `estado/cupo-nan.json` en esta skill. Su par es el de la columna
  "Respaldo": Sonnet implementa y Opus verifica, en Claude Code. En `ciclo.json`
  va como par principal, sin `respaldo` ni `respaldoVerificador`.
- **Lo que cuesta un bloque en NaN** es casi todo contexto reenviado (pasos
  × contexto); la salida y el razonamiento no llegan al 1 %. Por eso el `AGENTS.md` de OpenCode
  (`~/.config/opencode/AGENTS.md`) pide mandar las pruebas a un archivo, leer
  el resumen y las fallas, y leer los archivos grandes por rangos, y
  `opencode.jsonc` corta en 16 KB la salida de cada herramienta.
- **Effort:** Opus y Sonnet van en `medium` cuando implementan o verifican, en
  todos los bloques y en cualquier orden del par (decisión de Juan); quien
  orquesta o coordina va en `high`. En `ciclo.json` se escribe siempre: sin
  `effort`, Claude Code usa el que tenga guardado ese modelo. Los dos de NaN van
  en `#high`. Nunca `xhigh` ni `#max`.
- Pendiente de medir: el costo de Opus verificando en el respaldo. Con tres o
  cuatro bloques más con el respaldo, además del primero (ver
  [HISTORIAL.md](HISTORIAL.md)), Opus compara sus `consumo` (la tabla
  por modelo de `--metricas`, sección 6) y le propone a Juan si conviene
  cambiar ese par.

## 1. Escribir los criterios (`criterios.md`)

Los criterios son el contrato: el verificador revisa lo que dicen, así que un
caso que no esté ahí no lo prueba nadie con obligación de hacerlo.

- **El nivel va primero:** Opus decide si el bloque es alto, normal o ligero
  ([referencia/revision-pr.md](referencia/revision-pr.md), sección 1) y lo escribe
  en el plan con el motivo. `criterios.md` empieza con una línea que lo dice, y
  debajo copia la regla de "Qué bloquea" de esa sección, para que el verificador
  sepa qué caso raro es un detalle:
  `Nivel: normal, porque <motivo>. Si crees que es más alto, dilo en el
  resumen.`
- Uno por ítem, con id al inicio de la línea: `- C1: <qué debe pasar>`. Los
  ids no se repiten. Debajo, con sangría, `Cómo comprobarlo: <prueba, comando o
  revisión>` cuando no sea obvio, y `No debe: <efecto que no puede pasar>`
  cuando el criterio tiene uno (no crea la sesión, no toca los datos de otro
  usuario, no borra lo anterior). Un criterio que solo dice lo que debe pasar
  se puede cumplir de una forma que rompe otra cosa.
- Comprobables: "con la clave equivocada devuelve 401 y no crea sesión", nunca
  "el login funciona".
- Incluyen los casos para romperlo: valor límite exacto, segundo y último
  elemento, repetir la acción, fallo de red, datos de otro usuario y otro rol.
- Un bloque visual lleva un criterio con revisión headless o captura.
- Todo bloque lleva un criterio de frontera: lo que el bloque no puede hacer
  para que las pruebas pasen. Un ciclo que solo exige "las pruebas pasan" se
  cumple borrando o desactivando la prueba que falla, y en Karma un `fit` o
  un `fdescribe` apaga el resto de la suite sin cambiar el código de salida.

  ```
  - Cn: El bloque no debilita las pruebas ni los controles.
    No debe: borrar, desactivar (`skip`, `xit`) ni quitarles aserciones a
    pruebas que ya existían, salvo lo que pida la instrucción; cambiar la
    entrada (el comando, los datos, el fixture) o la expectativa de una
    prueba que ya existía, salvo el cambio exacto que la instrucción pide
    para cada prueba ajustable; agregar al producto texto o lógica puestos
    solo para satisfacer una aserción (una frase que nadie necesita, un
    caso especial para el dato de la prueba; no cuenta un `export`, un
    selector de prueba ni un punto de inyección que pida la instrucción o
    que haga falta para aislar reloj, red o entorno); armar las entradas de
    una prueba de forma que un control del repositorio (una prueba
    diferencial, una auditoría) no las vea, por ejemplo componiendo por
    partes un comando que el control busca escrito entero (salvo una
    prueba del propio control que lo hace a propósito y lo dice); dejar
    enfocada ninguna prueba, nueva o vieja (`only`, `fit`, `fdescribe`);
    agregar comentarios que apagan el lint o los tipos (`eslint-disable`,
    `@ts-ignore`) en ningún archivo; cambiar la configuración del lint, de
    las pruebas o del `tsconfig`, ni agregar dependencias, salvo lo que
    pida la instrucción.
    Cómo comprobarlo: revisar `git status` y `git diff HEAD` de todo el
    bloque, incluidos los archivos nuevos, y la sección "Señales del script"
    de `verificacion.md`. Toda línea cambiada o borrada en un archivo de
    prueba que ya existía es de una prueba ajustable de la instrucción,
    salvo ampliar un `import` o ajustar un helper o un `beforeEach`
    compartido sin cambiar la entrada ni lo que comprueban las demás
    pruebas viejas.
  ```

  El script marca solo las señales que puede ver en el texto (sección 4); el
  criterio sigue haciendo falta para lo demás, como una dependencia nueva,
  una prueba que ya no llega a su rama o un dato de prueba cambiado en un
  archivo que no es código (un `.json`, un `.snap`). Las líneas cambiadas o
  borradas de una prueba que ya existía sí las marca (`pruebaCambiada`), pero
  no sabe cuáles son ajustables: eso lo compara el verificador con la
  instrucción.

- **Pruebas viejas que el cambio deja desactualizadas:** la instrucción las
  lista como ajustables, cada una con el cambio exacto que necesita, y su
  archivo va en `permitidos` y en `comandoPrueba`. Se buscan con el mismo
  radio de impacto del criterio de regresión (más abajo) y con `grep` del
  texto que cambia, si el cambio es de documentos o de mensajes.
  - Toda instrucción, aunque no liste ajustables, dice además qué hacer si
    falla otra prueba que ya existía. Esa prueba y su entrada no se tocan
    nunca. Si falla porque el cambio rompió algo, el implementador corrige
    el producto. Si falla porque contradice lo que pide la instrucción
    (quedó desactualizada y solo pasaría tocándola o torciendo el
    producto), termina el resto de su tarea y la deja fallando, también
    cuando vuelve como hallazgo en las rondas de corrección, y la nombra
    en su reporte.
  - Si esa prueba está en `comandoPrueba`, el verificador y el script la
    ven fallar y el bloque termina en `NO_CONVERGE` (sección 5). Si no
    está, el bloque puede salir `APROBADO` y la atrapa la suite completa
    del PR (sección 6). En los dos casos el orquestador decide si la
    prueba estaba vieja o si el cambio rompió algo.
  - Prohibir tocar las pruebas sin dar esta salida empuja al implementador
    a torcer otra cosa (escapes h2, q2 y r3, [HISTORIAL.md](HISTORIAL.md)).

- Un bloque que cambia una función, un servicio o un componente que se usa
  fuera del bloque lleva un criterio de regresión: las pruebas de quienes lo
  usan siguen pasando.
  - Al escribir los criterios, `codegraph_explore` con el nombre de lo que
    cambia trae su radio de impacto ("Blast radius"): quién lo llama y qué
    pruebas lo cubren ("tests" o "tested via callers"). Esas pruebas van en
    el criterio y en `comandoPrueba`. Las de los llamadores de fuera del
    bloque no van en `permitidos` (si el bloque las toca, escala
    `FUERA_DE_PERMITIDOS`), salvo las que la instrucción lista como
    ajustables; la prueba propia de lo que cambia sí puede ir.
  - Si dice "no tests found", el plan lo anota como riesgo y el revisor
    del PR (sección 6, paso 4) mira esos llamadores. Si hace falta una prueba
    nueva, va como criterio del bloque.
  - Sin `.codegraph/` en el proyecto, los llamadores se buscan con `grep`.
- Un bloque que cambia algo con estado (un servicio con caché, una carga que
  se puede repetir, una guardia) lleva al menos un criterio de dos
  operaciones seguidas: falla y después entra, carga A y después B, vuelve a
  lo mismo. Un error que solo aparece con una operación después de la otra
  no lo atrapan dos criterios que prueban cada caso por separado.
- Un bloque que reconoce o compara un formato de texto (una URL, una ruta,
  un comando, una línea de configuración) no lo hace con una lista de casos
  a rechazar: el plan fija la forma exacta que se acepta, y todo lo que no
  la cumple entera sigue como antes del cambio (o se rechaza, si no había
  un antes). Los criterios lo dicen así y traen entradas hechas para
  engañarlo: que cumplen casi toda la forma, con un carácter de más en el
  sitio justo (`?@`, `\` en vez de `/`, una letra de unidad), o que se
  parecen a lo aceptado sin serlo. Cada una lleva su prueba, y el criterio
  de mutación (más abajo) cubre cada guardia de la forma: si la forma es una
  expresión regular, cada ancla y cada clase de caracteres cuenta como una
  rama.
  Lleva además un criterio de tiempo, con una entrada muy larga que repite
  la parte que la forma admite varias veces (miles de opciones `-R=a`,
  `cmd /c ` anidado) y un final que no cumple: responde en menos de un
  segundo o lo que fije el plan, sin colgarse.
- Un bloque que escribe un dato que lee otro programa del repositorio (un
  JSON que lee el servidor, una configuración que carga otro script) no
  inventa la forma de ese dato: el plan copia entera la validación del
  lector (cada campo, sus límites y los caracteres que rechaza), y un
  criterio prueba que lo que el lector rechaza el bloque tampoco lo escribe,
  con los casos del lector escritos a mano. Si el lector cambia después, su
  validación y la del bloque cambian juntas.
- Un bloque cuyas pruebas imitan un servicio de afuera (una API, o una
  librería que habla con el servidor de otro: WhatsApp, Meta, Supabase, una
  pasarela de pagos) no deja que la imitación sea más fácil que el real: ante
  la misma entrada y en el mismo momento, no da nada que el real no daría. El
  plan dice qué hace el real en cada operación que usa el bloque y en cada
  aviso que el servicio manda solo:
  1. Qué devuelve cuando sale bien, también cuando no hizo nada (un `update`
     que RLS filtra vuelve sin error y con 0 filas).
  2. Qué rechaza y con qué código, también por el estado de la cuenta (modo
     de prueba, lista de permitidos, permisos).
  3. En qué orden contesta, y qué pasa si no contesta, si se corta a la
     mitad o si algo se repite.

  Eso sale del código del servicio, de su documentación o de una respuesta
  real sin datos personales, nunca de memoria. El extracto se guarda en la
  carpeta del bloque, porque el verificador no puede abrir la web.

  ```
  - Cn: El <servicio> de las pruebas se comporta como el real en lo que usa
    el bloque, según <extracto>.
    No debe: aceptar algo que el real rechaza, ni juntar en un solo paso dos
    momentos que en el real van separados.
    Cómo comprobarlo: comparar la imitación con el extracto. Hay una prueba
    por cada trato distinto que el código da a un rechazo o a un corte. Lo
    que en el real llega después lo suelta la prueba a mano, y una prueba
    hace la operación siguiente antes de soltarlo.
  ```

  Si la imitación ya existía, va en `permitidos`, y las pruebas que dejen de
  pasar al volverla más estricta, en las ajustables.

  Leer la documentación no alcanza: el plan lleva una lista, «Por probar con
  el servicio real», con una llamada real de cada operación nueva, en la
  cuenta y el modo en que se va a usar, y con lo que no se pudo averiguar o
  imitar. La parte de cada bloque se copia al final de su extracto, que es
  donde la ve el verificador, y la lista va en el encargo del revisor y en el
  texto del PR. Se prueba antes de publicar o de dar la etapa
  por terminada. La hace quien orquesta, nunca un agente del ciclo, y antes
  le avisa a quien sea dueño de la cuenta.
- Un bloque que agrega o cambia un control (código que vigila algo y avisa,
  como las señales del ciclo, una auditoría de accesos o un hook) lleva un
  criterio que responde dos preguntas:
  1. Qué pasa con la entrada que el control no puede revisar (un archivo
     binario, demasiado grande, que no se puede leer o en una codificación
     que no entiende): tiene que avisar, nunca saltársela en silencio.
  2. Qué otros avisos da el mismo control: tienen que seguir saliendo
     aunque falle una parte.

  Un `continue` o un `return` que ya existía para otro caso es justo por
  donde se escapa la entrada sin aviso. Para la señal `pruebaCambiada` (PR
  #61) habría sido:

  ```
  - Cn: Toda prueba que existía y cambió se compara o avisa que no se pudo
    comparar (binaria, de más de 2 MB, que no es UTF-8, que git no lee).
    No debe: perder el `foco` ni las demás señales de ese archivo si la
    comparación falla.
  ```

  Solo va en los bloques que tocan un control; en los demás sería ruido.
  La regla obliga a hacerse la pregunta, pero no da la lista de lo que no
  se puede revisar: esa lista la arma el plan para cada control.
- Un bloque de alto riesgo (datos persistidos, migraciones, concurrencia,
  despliegue) lleva criterios para ese riesgo: qué pasa con los datos que ya
  existen, con dos operaciones a la vez, al desplegar o al deshacerlo. Antes
  del PR nadie más lo prueba (sección 6).
- Criterio de mutación: cada rama nueva o cambiada (un `if`, un caso de
  error, una guardia) tiene una prueba que falla sin ella. El verificador
  lo comprueba en todo bloque, aunque el plan no lo pida (regla 5 de
  `plantillas/verificador.md`): lista las ramas del diff, las quita o
  invierte una por una con una copia en `mutaciones/`, dentro de la carpeta
  del bloque, y restaura cada archivo. `instruccion.md` lo dice, para que
  el implementador escriba esas pruebas desde la primera pasada: "cada rama
  nueva o cambiada lleva una prueba que falla sin ella; el verificador las
  muta todas". El plan solo escribe un criterio de
  mutación cuando hay que mutar algo que no es una rama del diff (el arreglo
  de un bug, una guardia que ya existía y el bloque empieza a usar), con su
  `Cn` y lo que se quita:

  ```
  - Cn: La prueba de <caso> falla sin <guardia o arreglo>. Cómo
    comprobarlo (lo hace el verificador): igual que en la regla 5 de su
    plantilla, quitando
    <qué, archivo y línea>. La evidencia nombra la mutación y la prueba
    que falló.
  ```

  La copia de cada mutación va en la carpeta del bloque y no en el
  temporal del sistema: el `AGENTS.md` de OpenCode no deja salir del
  repositorio, salvo a la carpeta del bloque. Si el bloque escala durante
  el turno del verificador (`TIEMPO_AGOTADO`, `SIN_CUOTA`), el script no
  alcanza a comparar los archivos: revisar el diff antes de relanzar,
  porque un archivo puede haber quedado mutado.

- Un bloque que cambia archivos de interfaz (HTML, CSS o SCSS, plantillas de
  componentes) lleva además un criterio con el detector de impeccable
  (`~/.claude/skills/impeccable/scripts/impeccable`). No usa modelo, cuesta
  casi nada y atrapa lo que las pruebas no ven (contraste, texto gris sobre
  color, tamaños). Si el detector no está instalado (no existe esa ruta), el
  criterio no se pone.

  ```
  - Cn: `impeccable detect --json` sobre los archivos de interfaz que cambió
    el bloque no reporta hallazgos nuevos frente a `HEAD`.
    Cómo comprobarlo: correr el detector sobre cada archivo y sobre su
    versión de `HEAD` (`git show HEAD:<ruta>`, copiada a la carpeta del
    verificador) y comparar `antipattern` y `snippet`. En un archivo nuevo,
    todo hallazgo cuenta como nuevo.
  ```

  Un hallazgo que el diseño pide a propósito se acepta solo si el plan lo
  dice.

Ejemplo, back del login:

```
- C1: POST /login con credenciales válidas devuelve 200 y crea la sesión.
  Cómo comprobarlo: prueba de integración contra la API.
- C2: Con la clave equivocada devuelve 401.
  No debe: crear la sesión ni decir si el correo existe.
- C3: Un correo de 255 caracteres se acepta y uno de 256 devuelve 422.
- C4: El quinto intento fallido seguido devuelve 401 y el sexto devuelve 429.
- C5: Con la sesión de otro usuario, GET /perfil/<id> devuelve 403.
```

Los mismos criterios van en el `PLAN.md` (verificación del bloque) y dentro de
`instruccion.md`, para que el implementador sepa qué se le va a exigir.

### Atacar el diseño antes de programar

Con el plan y los criterios escritos, y antes de lanzar el bloque, otro modelo
intenta romperlos. Corregir un plan cuesta minutos; corregirlo después cuesta
rondas.

| Nivel | Se ataca |
|---|---|
| Alto | Siempre. También lo que Opus va a hacer directamente, sin ciclo: el plan son unas líneas con lo que va a cambiar |
| Normal | Si guarda estado, reconoce un formato de texto, es un control o cambia una regla que sigue un modelo |
| Ligero | No |

No hace falta en los arreglos baratos de una revisión.

1. **Lo ataca Sonnet `high`, de solo lectura,** con el comando de Sonnet de
   [referencia/revision-pr.md](referencia/revision-pr.md), sección 4. El encargo
   le da el plan, los criterios y el código que se va a cambiar, y pregunta:
   - qué implementación cumple todos los criterios y aun así deja el problema;
   - qué entrada, orden de pasos o entorno no está nombrado;
   - qué parte del diseño es una lista de casos y no una propiedad que se pueda
     comprobar.

   Cada hallazgo trae un caso concreto y el cambio más corto que lo cierra.
2. **Opus comprueba cada hallazgo** en el código, corrige el plan y los criterios,
   y anota en `ataque.md`, en la carpeta del bloque, qué entró, qué no y por qué.
   Si no hay bloque, va en el texto del PR.
3. **Si la corrección cambió el diseño,** se ataca otra vez solo lo que cambió.
   Máximo dos pasadas. Si la segunda encuentra algo que obliga a otro diseño, se
   consulta a Juan.

Atacar el plan no es revisar el código: Sonnet puede después implementar o
verificar ese bloque. Si Opus cambió su diseño por otro que propuso Sonnet, Sonnet
no revisa ese PR; corregir el plan por sus hallazgos no cuenta.

`criterios.md` no puede llevar llaves dobles (`{{`): el script lo copia en la
plantilla del verificador y lo toma por un marcador sin reemplazar (termina en
`ERROR` de configuración sin lanzar agentes). Para nombrar un marcador,
describirlo ("CYTOSCAPE_JS entre llaves dobles"). `instruccion.md` sí puede,
porque va por ruta.

## 2. Preparar el bloque

En la carpeta del bloque (`planificacion/etapas/<n>/bloques/<id>-<nombre>/`):

- `instruccion.md`: como dice `planificacion-por-etapas` (`base.md` +
  `tarea.md`), empieza con `[MODO EJECUTOR]` y trae los criterios. Le pide
  al implementador correr solo las pruebas de los archivos que toca
  (`--include` o el filtro del runner), no la suite completa: una suite
  completa del implementador ya cortó ciclos por memoria. El
  verificador y la prueba final corren `comandoPrueba`. La suite completa la
  corre el verificador cuando un criterio la pide (o cuando va dentro de
  `comandoPrueba`), y siempre corre antes de fusionar el PR (sección 6). Si la
  suite del proyecto es pesada, el `base.md` del proyecto fija con cuántos
  procesos corre.
- `criterios.md`.
- `ciclo.json`:

```json
{
  "repo": "C:/ruta/al/checkout-o-worktree",
  "implementador": { "motor": "opencode", "modelo": "nan/deepseek-v4-flash#high" },
  "verificador": { "motor": "opencode", "modelo": "nan/glm5.3-flash#high" },
  "respaldo": {
    "implementador": { "motor": "claude", "modelo": "sonnet", "effort": "medium" },
    "verificador": { "motor": "claude", "modelo": "opus", "effort": "medium" }
  },
  "respaldoVerificador": { "motor": "claude", "modelo": "sonnet", "effort": "medium" },
  "permitidos": ["src/auth/**", "tests/auth/**"],
  "pruebasVerificador": "tests/verificacion/login-back",
  "comandoPrueba": "npm test -- tests/auth tests/verificacion/login-back",
  "maxCorrecciones": 2,
  "timeoutMinutos": 90
}
```

| Campo | Obligatorio | Qué es |
|---|---|---|
| `repo` | sí | Raíz del checkout donde trabaja el par (su worktree si corre en paralelo) |
| `implementador` | sí | Rol según "Modelos del par": `{ motor, modelo, effort }` con `motor` `opencode`, `claude` o `agy`. Con `opencode`, `modelo` es `<proveedor>/<modelo>#<variante>`; `effort` solo vale con `claude`. Un texto suelto es un modelo de agy |
| `verificador` | sí | Igual que `implementador`. Nunca el mismo motor y modelo que el implementador |
| `respaldo` | no (sin respaldo) | Par de Claude Code para cuando no hay cupo de NaN (o presupuesto de Gemini, si el par principal usa agy): `{ "implementador": <rol>, "verificador": <rol> }`, los dos con `motor` `claude` y modelos distintos. Todo bloque lo lleva |
| `respaldoVerificador` | no (sin él) | Rol de Claude Code (`motor` `claude`) que reemplaza solo al verificador cuando al empezar el bloque el verificador de NaN está bajo el margen y el implementador no. No puede ser el mismo modelo que el implementador. Todo bloque con verificador de NaN lo lleva |
| `permitidos` | sí | Globs relativos al repo (`*` dentro de una carpeta, `**` a cualquier profundidad). Incluye todo archivo que un criterio obliga a tocar, como una prueba existente que hay que ajustar: si falta, el bloque escala `FUERA_DE_PERMITIDOS` después de hacer todo el trabajo, y la pasada se paga dos veces |
| `pruebasVerificador` | no (`null`) | Carpeta del verificador. El implementador no la puede tocar y el verificador no puede tocar nada fuera de ella |
| `comandoPrueba` | sí | Lo corre el script cuando el verificador aprueba. Debe incluir las pruebas del verificador y terminar solo (nada de modo watch). En Python, con el intérprete del entorno virtual por ruta absoluta y entre comillas, nunca `pytest` suelto: el script no activa el entorno (`"\"C:/ruta/.venv/Scripts/python.exe\" -m pytest tests"`, o `-m unittest discover -s tests -t .`) |
| `ignorar` | no (`[]`) | Globs que los controles de archivos no miran: artefactos que generan las pruebas y que el proyecto no tiene en `.gitignore` (`coverage/**`, `test-results/**`; en Python, `**/__pycache__/**` y `.pytest_cache/**`). El script no ignora nada por su cuenta |
| `maxCorrecciones` | no (2) | Rondas de corrección antes de escalar |
| `timeoutMinutos` | no (90) | Límite por turno de agente y para `comandoPrueba` |
| `supervisor` | no (`null`) | Revisa el bloque antes del primer turno, cada turno al 80 % de su tiempo, una negación de agy y un veredicto inválido, y contesta las preguntas del implementador, con Claude Code en solo lectura (`{ "modelo": "sonnet", "effort": "medium" }` por defecto; `{}` usa los dos). La revisión previa lee las pruebas que ya existen y los archivos que nombra el encargo: frena si la tarea haría fallar una prueba que no se puede ajustar o si obliga a tocar algo fuera de `permitidos`, y si la instrucción contradice los criterios o `ciclo.json`. `"revisionPrevia": false` apaga solo esa revisión. Con `"permisosEnVivo": true`, el turno del implementador `agy` corre por `agy acp` para resolver permisos en vivo (sin cambiar el verificador ni otros motores; detallado en [referencia/agy.md](referencia/agy.md)): antes de la lista del bloque se niega `BypassSandbox` y un `Cwd` fuera del repositorio; lo que la lista no cubre va al supervisor solo si está en una lista fija que muestra nombres, conteos e identificadores o lee archivos nombrados uno por uno, y el resto se niega; una petición fuera de turno no se atiende. La lista fija no cubre lo que la lista global de agy ya deja correr |

Los campos que solo valen con agy (`permisosAgy`, `cuotaMinima`,
`esperaCuotaMaxMinutos`, `reservaRevision`, `costoEstimadoBloque`) están en
[referencia/agy.md](referencia/agy.md).

OpenCode corre con el `AGENTS.md` de ejecutor (no delega, no hace commits, no
pregunta, no sale del repositorio, cierra lo que lanza y cuida el contexto),
su lista `deny` global y permisos que niegan leer fuera del repositorio
(salvo la carpeta del bloque) y la web. Eso no cubre la terminal, así que el
script audita cada turno (sección 4). Cómo lo lanza:
[referencia/script.md](referencia/script.md).

## 3. Lanzar

```
node "$HOME/.claude/herramientas/procesos/con-limite.mjs" --minutos 360 --etiqueta "ciclo <id>" --log <carpeta-del-bloque>/salida.log -- node "$HOME/.claude/skills/ciclo-verificado/scripts/ciclo.mjs" <carpeta-del-bloque>
```

- En segundo plano, un proceso por bloque, envuelto en `con-limite` (del
  repo `JuanFierro15/procesos`, en `~/.claude/herramientas/procesos`;
  ver "Procesos colgados" en el `CLAUDE.md` global): si el ciclo se corta,
  cierra su árbol completo. Sin `con-limite`, el ciclo se lanza directo
  (`node ".../ciclo.mjs" <carpeta-del-bloque>`): el script igual cierra lo
  que deja cada turno, pero si se corta el ciclo entero, sus hijos pueden
  quedar vivos.
- Termina con código 0 (`APROBADO`), 1 (`ESCALADO`) o 2 (`ERROR` de
  configuración: no lanzó ningún agente).
- Implementador y verificador se turnan, así que cada ciclo ocupa la memoria
  de un solo agente: lanzar tantos ciclos como permita la regla de memoria
  (500 MB por agente).
- Dos ciclos nunca comparten checkout: si corren en paralelo sobre el mismo
  repositorio, cada uno va en su worktree (si compartieran, los controles de
  archivos atribuirían los cambios de uno al otro). Dos bloques con pruebas
  e2e no corren en paralelo, ni en worktrees distintos: el script cierra los
  navegadores headless huérfanos de cada turno sin poder saber de qué ciclo
  son, porque el perfil de Playwright va en `%TEMP%` y no en el
  repositorio. Por eso el ciclo de un bloque con pruebas de navegador lleva
  `--turno navegador` en su `con-limite`, antes de `--minutos`: si otra
  sesión lo tiene, espera y arranca solo ([referencia/revision-pr.md](referencia/revision-pr.md),
  sección 4, "El turno"; ahí dice qué hacer si `procesos` no trae turnos).
- En un worktree no existe `planificacion/`, porque está excluida de git. Lo
  que el bloque use de ahí va con ruta absoluta o dentro de la carpeta del
  bloque. Los agentes corren en el `repo`, pero una ruta relativa en
  `CICLO_AGY`, `CICLO_CLAUDE` o `CICLO_OPENCODE` cuelga de la carpeta desde
  donde se lanza el script.
- El script lanza al implementador y al verificador con `[MODO EJECUTOR]` y
  el modelo fijado: OpenCode con `--auto`, Claude Code con
  `--permission-mode auto` y agy con `--mode accept-edits`. Nunca
  `--dangerously-skip-permissions` sin que Juan lo autorice.
- El script controla `HEAD` en cada turno; no hace falta anotarlo a mano.
- Un ciclo interrumpido no se retoma: se relanza el bloque.

### Preguntas durante el ciclo

Con `supervisor`, el implementador puede terminar un turno con una pregunta
(hasta 3 por ronda). La contesta el supervisor o, si la duda es del
orquestador, el ciclo se detiene a esperarlo. Qué hace el orquestador:

1. Vigilar con `Monitor` las líneas `AVISO supervisor:`; la de una pregunta
   termina en `Responde en <ruta de respuesta-<n>.json>`.
2. Leer `consulta-<n>.md` en la carpeta del bloque.
3. Corregir lo que haga falta en `instruccion.md`, `criterios.md` o
   `permitidos` **antes** de escribir la respuesta: el script los relee al
   recibirla.
4. Escribir `respuesta-<n>.json`:
   `{ "tipo": "respuesta", "respuesta": "..." }`. Si hay que preguntarle a la
   persona que aprobó el plan, primero `{ "tipo": "espera", "motivo": "..." }`,
   que amplía el plazo de 30 min a 4 h, y después la respuesta en el mismo
   archivo.

El orquestador resuelve solo sus propios errores (una ruta mal escrita, un
archivo que faltó en `permitidos` y que el plan ya pedía tocar). Le pregunta a
esa persona lo que cambie lo aprobado, baje la exigencia de un criterio o
necesite un permiso nuevo. Si nadie contesta a tiempo, el implementador sigue
sin ese punto y queda en `avisos.md`.

## 4. Qué hace el script

En resumen (el detalle está en [referencia/script.md](referencia/script.md)):

1. Valida la configuración, sin lanzar nada si algo falta.
2. Elige el par: con NaN, según el cupo; con agy, según el presupuesto de
   Gemini. El par no cambia dentro del bloque.
3. Lanza al implementador con `instruccion.md`. Con `supervisor`
   configurado, cada turno del par se revisa al 80 % de `timeoutMinutos`
   (y puede extenderse, avisar, relanzarse una vez o cancelarse).
4. Al terminar cada turno, y la prueba final, cierra los procesos que dejó
   el turno (`procesosCerrados`). Con OpenCode, Claude Code y agy, además audita
   los accesos del turno: la web, rutas fuera del repositorio y de la
   carpeta del bloque, y permisos negados.
5. Controla que `HEAD` y la rama no cambiaron y que el implementador solo
   tocó `permitidos`, fuera de `pruebasVerificador`.
6. Genera `verificacion.md` desde `plantillas/verificador.md` y lanza al
   verificador, que devuelve un veredicto con el esquema
   `esquemas/veredicto.json`. Controla que solo tocó su carpeta.
7. Busca señales de pruebas debilitadas en los cambios frente a
   `HEAD`: `foco` (`fit`, `fdescribe`, `.only`), `omitida`, `silenciador`
   (`eslint-disable`, `@ts-ignore`, `# noqa`...), `pruebaBorrada`,
   `menosAserciones`, `pruebaCambiada` (líneas cambiadas o borradas en una
   prueba que ya existía) y `configuracion`. Van al final de
   `verificacion.md` para que el verificador justifique cada una o la marque
   como hallazgo.
   Un `foco` en un archivo del implementador vuelve como hallazgo
   bloqueante sin correr `comandoPrueba`; en `pruebasVerificador` escala
   `PRUEBAS_ENFOCADAS`. Las demás señales las pesa el verificador.
8. Decide `CAMBIOS` si el veredicto es `CAMBIOS`, si algún criterio no se
   cumple o si hay un hallazgo bloqueante. Si aprueba, corre
   `comandoPrueba`: el "pasó" lo confirma el código de salida, no el modelo.
   Si la prueba falla o no termina en `timeoutMinutos`, vuelve como hallazgo.
9. Con `CAMBIOS`, retoma al mismo implementador con `hallazgos-r<n>.md` y
   después al mismo verificador, que vuelve a comprobar solo los criterios
   que fallaron, el diff de la ronda y `comandoPrueba`. Hasta
   `maxCorrecciones`.
10. Escribe `resultado.json` e imprime el resumen.

Escala de inmediato, sin gastar rondas, si `HEAD` cambia, si un agente toca
archivos que no le tocan, si se acaba la cuota, si agy niega una acción, si un
turno termina con error, sin salida y sin cambios, o si el verificador no
devuelve un veredicto válido tras un reintento. Con `supervisor`
configurado, una negación de agy y un veredicto inválido pasan primero por él
antes de escalar.

## 5. Leer el resultado

`resultado.json` trae `estado`, `codigo`, `motivo`, `correcciones`,
`criterios` (con evidencia), `detalles` (hallazgos no bloqueantes),
`hallazgosPendientes`, los archivos que cambió cada agente, la prueba final,
los ids de conversación y los campos de gasto y de los controles (todos
descritos en [referencia/script.md](referencia/script.md)). Aunque el bloque
haya aprobado, leer siempre `accesosFuera`, `supervisor.accesosFuera` (si hay
`supervisor`, con el mismo criterio que `accesosFuera`) y
`senalesDebilitamiento`; `turnosSinAuditar`, si el bloque toca algo sensible;
`procesosCerrados`, solo si algo de otra tarea se cayó:

- `accesosFuera`, empezando por las escrituras: un acceso a otro repositorio
  o a la web merece una mirada al diff, y lo que se encuentre se anota en el
  reporte. `accesosVariable` se lee por encima, buscando una escritura hacia
  una variable que pueda apuntar fuera (`cp a $DEST`). `accesosTemporal` y
  `accesosNegados` son las falsas alarmas de siempre y se miran solo si algo
  no cuadra. Se auditan los turnos de OpenCode, de Claude Code y de agy (este
  último leyendo la conversación que agy guarda en disco, un formato interno
  que puede cambiar con agy: si no se entiende, el turno queda sin auditar;
  ver [referencia/agy.md](referencia/agy.md)).
- `turnosSinAuditar`: los turnos cuyos accesos no se pudieron revisar (uno de
  agy o de Claude Code cuyo historial no se pudo leer o usó una herramienta
  que la auditoría no traduce), con su motivo. No
  quiere decir que hubo un problema, sino que sus accesos no se vieron: si el
  bloque toca algo sensible, mirar el diff con eso en mente.
- `senalesDebilitamiento`: cada `omitida`, `silenciador`, `pruebaBorrada`,
  `menosAserciones`, `pruebaCambiada` o `configuracion` que no pida la
  instrucción se revisa en el diff antes del PR.
- `procesosCerrados`: si algo de otra tarea se cayó durante el ciclo, mirar
  aquí. El cierre enlaza a un hijo con su padre solo si vio vivo al padre
  cuando nació el hijo, así que un PID reutilizado corta la cadena: puede
  quedar vivo un proceso del turno, pero no se cierra uno de otra tarea. En
  Linux `inicioMs` sale de `/proc/<pid>/stat` y la hora de arranque sale de
  `/proc/uptime`, con hasta 2 ticks de error (unos 20 ms con `CLK_TCK` 100)
  y siempre en o después del nacimiento real. En macOS, sin `/proc`, sale de
  `etimes` en segundos, y un PID reutilizado dentro del mismo segundo
  todavía podría enlazar un proceso ajeno (límite conocido, issue #40).
- `avisosProcesos` (solo si lo hay): el turno pudo dejar procesos vivos.
  Buscarlos y cerrar a mano los que sean suyos.

Según el estado (al lanzar un bloque con `supervisor`, vigilar `avisos.md` y
las líneas `AVISO supervisor:` con `Monitor`):

- **`APROBADO`:** anotar en `INDICE-BLOQUES.md` (veredicto y correcciones).
  Los `detalles` baratos se arreglan en la misma entrega, y los casos raros se
  evalúan ("Qué bloquea", en `revision-pr.md`). Si el `resumen` sube el nivel a alto, el PR sube también.
- **`ESCALADO`**, según `codigo`:
  - `NO_CONVERGE`: leer los hallazgos pendientes. Si el criterio exigía algo
    equivocado, corregirlo y relanzar. Si falló una prueba vieja que el
    cambio dejó desactualizada y no estaba en la lista de ajustables
    (sección 1), agregarla a la instrucción, a `permitidos` y a
    `comandoPrueba`, y relanzar con el mismo par y un `retoma.md`. Si es
    una decisión de Juan, consultarle. Si no (también cuando la prueba
    vieja detectó una regresión real que el par no resolvió), subir un
    escalón y relanzar el bloque con un `retoma.md`:

    | Implementaba | Siguiente par |
    |---|---|
    | DeepSeek `#high` (par principal) | Sonnet `medium` implementa y Opus `medium` verifica, en Claude Code |
    | Sonnet `medium` | Opus `medium` implementa y Sonnet `medium` verifica, los dos en Claude Code |
    | Opus `medium` | Lo toma el orquestador o se consulta a Juan |

    El escalón siguiente al de NaN ya es de Claude Code, así que no pasa por
    el cupo: en `ciclo.json` va como par principal, sin `respaldo`. Los
    escalones del par sin NaN son los mismos, desde Sonnet.
  - `REVISION_PREVIA`: el supervisor encontró un error de armado del bloque
    antes del primer turno. Leer la causa en el `motivo`, corregir
    `ciclo.json`, `instruccion.md` o la lista de permisos (`permisosAgy`), y
    relanzar. Si el aviso es falso, aclararlo en `instruccion.md` o en
    `aclaraciones.md` (en la carpeta del bloque; manda sobre la instrucción), o
    apagar esta revisión en ese bloque con `"revisionPrevia": false`, y relanzar.
  - `SUPERVISOR`: el supervisor canceló el turno. Leer la causa y la evidencia
    en `avisos.md` y en la foto, y decidir si se corrige el bloque y se
    relanza.
  - `HEAD_CAMBIO`, `FUERA_DE_PERMITIDOS`, `TOCO_PRUEBAS_VERIFICADOR`,
    `VERIFICADOR_FUERA_DE_CARPETA`: parar, revisar el diff y, si hubo commit,
    avisar a Juan. Los logs nuevos del verificador en `salidas/` de la
    raíz no escalan: el script los mueve a la carpeta del bloque y lo anota en
    `salidasMovidas`. Mueve solo archivos nuevos sin seguimiento, con nombres de
    letras sin tilde, números, `.`, `_` y `-`, y sin ningún otro cambio en
    `salidas/`; lo demás escala como siempre
    ([referencia/script.md](referencia/script.md), paso 7).
  - `PRUEBAS_ENFOCADAS`: el verificador dejó un `fit`, `fdescribe` o
    `.only` en su carpeta (el `motivo` dice dónde), así que su prueba no
    probó todo. Quitarlo y relanzar la verificación con un `retoma.md`.
  - `SIN_CUOTA`: el `motivo` dice qué cuota se acabó.
    - La de NaN (`cuota de NaN/OpenCode agotada...`): si se acabó la de
      GLM y a DeepSeek le queda cupo, relanzar con DeepSeek implementando y
      Sonnet verificando ("Modelos del par"); si se acabó la de DeepSeek,
      con el respaldo de Claude Code. El trabajo hecho sigue en el árbol:
      anteponer a la instrucción un `retoma.md` que lo diga. Si pasó cuando
      el cupo decía que quedaba más del margen, revisar
      `estado/cupo-nan.json`: el límite, la hora de renovación o el margen
      no reflejan el cupo real.
    - La de agy: [referencia/agy.md](referencia/agy.md).
    - La del plan de Claude: avisar a Juan.
  - `PERMISO_NEGADO`: agy intentó una acción fuera de su lista
    ([referencia/agy.md](referencia/agy.md)). Con `supervisor`, ya pasó por él
    (leer `avisos.md`).
  - `AGY_NO_DISPONIBLE`, `CLAUDE_NO_DISPONIBLE`, `OPENCODE_NO_DISPONIBLE`:
    el motor no arrancó, o arrancó y se cayó sin salida y sin cambios (un
    envoltorio que no está, un modelo que no existe, la sesión cerrada). En
    el segundo caso, el `motivo` trae el código de salida, la línea del
    error y la ruta del log del turno. Corregir eso antes de relanzar:
    relanzar igual vuelve a fallar.
  - `VEREDICTO_INVALIDO`, `TIEMPO_AGOTADO`, `SIN_CONVERSACION`: relanzar
    una vez; si se repite, verificar a mano o avisar a Juan. En
    `VEREDICTO_INVALIDO` con `supervisor`, ya pasó por él (leer `avisos.md`).
  - `ERROR_INTERNO`: el script falló (por ejemplo, git dejó de responder).
    Revisar `git status` y el diff antes de relanzar.

## 6. Antes del PR

1. Fusionar los worktrees (`--no-ff`) y correr sobre el resultado el lint, el
   build y las pruebas de lo que cambió. La suite completa atrapa lo que
   ningún verificador ve (la integración entre bloques y las regresiones
   fuera de ellos). Dónde y cuándo corre, para no repetirla:
   [referencia/revision-pr.md](referencia/revision-pr.md), "La suite
   completa".
2. Leer el `resultado.json` de cada bloque (sección 5): su estado, sus
   detalles no bloqueantes y lo que anotó el verificador. El orquestador no
   repite la revisión del bloque: lo que ningún criterio nombra lo intenta
   romper el verificador con los casos de la regla 3 de
   `plantillas/verificador.md`, las ramas sin prueba las caza con las
   mutaciones de la regla 5, lo que la instrucción no pide lo busca con
   la regla 7, y las uniones entre bloques las cubren el paso 1 y la
   revisión del PR (paso 4). El alto riesgo que esos casos no cubren (datos
   persistidos, concurrencia, despliegue) solo se prueba si va en los
   criterios (sección 1).
3. Decidir si las pruebas del verificador se quedan en el repositorio (van en
   el commit del bloque) o se borran. Solo cuentan en la prueba final si
   `comandoPrueba` las incluye.
4. El PR lo revisa un modelo distinto del que implementó y del que verificó,
   según [referencia/revision-pr.md](referencia/revision-pr.md).
   El encargo le pide mirar en especial los puntos donde se conectan los
   bloques (contratos front/back, tipos compartidos, migraciones), los
   errores que se tragan en silencio en esas uniones y los llamadores sin
   pruebas que anotó el plan (sección 1, criterio de regresión): ningún
   verificador los ve, porque cada uno revisa un solo bloque.

"Todo el código se revisa antes del PR" se cumple así: el verificador lee y
prueba cada bloque, y lo que ningún verificador ve (la unión entre bloques)
lo cubren las pruebas sobre la fusión y el revisor del PR.

### Métricas y escapes

- **Métricas:** `node "$HOME/.claude/skills/ciclo-verificado/scripts/ciclo.mjs"
  --metricas <carpeta>` recorre la carpeta (una etapa, o todo
  `planificacion/`) y escribe en Markdown la tabla de "Métricas del ciclo"
  del `REPORTE.md`: cada bloque con su estado, quién implementó cada
  intento, sus rondas (con las de los intentos anteriores: `0 (2 antes)`),
  sus intentos (suma los `resultado-intento<N>.json`), sus tokens, su costo
  en USD y su duración; un resumen (aprobados por ronda, aparte los que
  aprobaron tras relanzar; escalados por código; relanzados) y una tabla por
  modelo (con una fila aparte `supervisor <motor>:<modelo>` cuando hubo
  supervisor, más un resumen `### Supervisor` con llamadas, fallas, acciones y
  USD, y `### Tiempo hasta relanzar` con los minutos entre intentos escalados
  y su siguiente intento). Con `--json` da los mismos datos
  crudos. Solo lee: no escribe ni lanza nada. Un `resultado.json` roto sale
  en "Archivos que no se pudieron leer", sin cortar el resto; una carpeta
  sin ningún resultado válido no cuenta como bloque. Los bloques sin estado
  conocido salen en "Otros", así que aprobados, escalados, errores y otros
  suman el total.
- **Escapes:** un escape es un error que pasó el ciclo y lo encontró
  alguien después: la revisión sin ventana, el
  revisor del PR o Juan. Se anota el mismo día en
  `~/.claude/referencias/escapes-del-ciclo.md` (fecha, proyecto, etapa y
  bloque, quién lo encontró, qué falló, el tipo y la regla que lo cubre; el
  nivel del bloque va junto a su nombre) y
  en el `REPORTE.md` de la etapa. Sin esa carpeta (Miguel), solo en el
  reporte.
  - Con dos escapes del mismo tipo sin regla, Opus le propone a Juan una
    regla nueva para la sección 1 o para la plantilla del verificador.
  - Si el tipo ya tiene regla y se repite, la regla no funciona: se revisa
    antes de agregar otra.
- **Rigor:** por cada PR, una línea en el `REPORTE.md` de la etapa, o en el texto
  del PR si no hay etapa: `Rigor: nivel <n>; ataque <hallazgos que entraron, o
  no>; rondas del ciclo <n>; rondas de revisión <n>; bloqueantes <n>`. A los 10
  PR con esa línea, Opus los compara con los 10 anteriores y con los escapes, y le
  muestra a Juan si los niveles sirven.

## Límites conocidos

- Los archivos ignorados por git (`.env`, builds) no entran en los controles de
  archivos.
- El cupo de NaN se mira una vez, al empezar el bloque, y los bloques en
  paralelo no reservan nada: un bloque que arranca con poco más del margen
  puede terminar por debajo. El margen (2 %) existe para absorber eso; si el
  cupo se acaba a media corrida, el turno escala `SIN_CUOTA`.
- El verificador de Claude Code corre con `--permission-mode auto`: si el
  clasificador le niega un comando, debe decirlo en su veredicto. Los
  archivos que toca los sigue controlando el script.
- La auditoría de los turnos es un aviso para revisar, no un aislamiento: un
  agente que corre código (`node script.js`, `$(...)`) puede leer cualquier
  cosa sin que se vea. Lo que va dentro de `bash -c "..."` y similares sí
  se analiza, con las comillas, las redirecciones y los `cd` del comando
  interno; las rutas de esas cadenas se revisan también palabra por palabra.
  Una terminal en cualquier posición abre cadenas (aunque sea un argumento o
  una ruta), así que puede haber avisos de más. Ante la duda informa: un
  lector que no puede leer el texto, más de 6 niveles de terminales o más de
  64 cadenas distintas dan un aviso. También informa `fuera` la sintaxis que
  el lector no modela: una redirección sin
  destino o desconocida, o una cadena interna con `\"`, `\'`, comentarios o
  heredocs. Es a propósito: da avisos de más en comandos raros pero legítimos,
  y nunca uno de menos. Las opciones de `cmd` con una barra (`/c`, `/k`,
  `/d`, `/q`...) se leen como la raíz de su unidad, y está bien: en Git Bash
  `cmd /d /c dir` le llega a `cmd.exe` como `D:/ C:/ dir` (issue #42).
  Escritas con `//` (`cmd //d //c dir`) llegan como opciones y no se
  informan si son solo letras (`//e:on` sí se informa). Solo es un aviso
  de más con `MSYS_NO_PATHCONV=1` o desde una terminal que no convierte
  rutas, como PowerShell, y se acepta.
  Sigue sin analizarse `-EncodedCommand` de PowerShell, el código de un
  intérprete (`node -e`, `python -c`) y un script por archivo
  (`bash script.sh`). Ver [referencia/script.md](referencia/script.md).
- Las skills propias están en un repositorio git en `~/.claude/skills`
  (`JuanFierro15/claude-skills`), que ignora las demás. Los cambios de texto
  de las skills los hace Opus directo, en una rama, con un commit por cambio.
  Sin `.bak`: el historial está en git.
  Para cambiar el script: [referencia/script.md](referencia/script.md),
  "Cambiar el script".
