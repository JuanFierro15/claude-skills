---
name: ciclo-verificado
description: "Usar en cualquier proyecto de Juan cada vez que se delega un bloque que escribe o corrige código, pruebas, docs o config del repositorio, a OpenCode con los modelos de NaN o (sin cupo de NaN) a Claude Code: lo ejecuta como un par implementador + verificador independiente (DeepSeek implementa y GLM verifica; Sonnet con Opus si no hay cupo de NaN) con criterios de aceptación, en un ciclo automático (implementar, verificar, corregir) que corre un script que elige el par según el cupo de NaN, y solo escala al orquestador lo que no converge."
---

# Ciclo verificado

Cada bloque delegado (a OpenCode o a Claude Code) lo prueba otro agente,
independiente y de otro modelo, contra criterios de aceptación escritos antes
de empezar. Si falla, los
hallazgos vuelven al mismo implementador, en su misma conversación; corrige y
el mismo verificador vuelve a probar. Un script corre el ciclo completo: el
orquestador no revisa cada ronda, solo recibe el resultado o lo que no
converge. Así deja de ser el cuello de botella.

Complementa a `planificacion-por-etapas`: esa skill dice dónde va cada archivo;
esta dice cómo se ejecuta y se verifica un bloque. Si el proyecto fija otra
cosa, manda el proyecto.

## Cuándo se usa

- Todo bloque delegado que escribe o corrige código, pruebas, docs del
  repositorio o config.
- No se usa para explorar, para correr pruebas sueltas ni para revisar un PR
  (eso sigue la regla de revisión del PR del `CLAUDE.md`).
- Depurar no es un bloque: Sonnet (u Opus, si se resiste) busca la causa
  fuera del ciclo, con la skill `depurar`. El arreglo va como bloque del
  ciclo, salvo que sea un cambio trivial de una o dos líneas que hace Opus.
  El bloque escribe primero la prueba de regresión que propuso `depurar`, y
  su criterio es que falla sin el arreglo y pasa con él. Se comprueba como el
  criterio de mutación (sección 1), quitando el arreglo en vez de una rama.
  Si `depurar` no encontró un buen lugar para la prueba, el criterio es que
  su comando rojo deja de fallar, y el plan anota el hallazgo de diseño. El
  orquestador copia ese comando a la carpeta del bloque, que es la única de
  fuera del repositorio a la que llega el verificador.

## Roles

| Rol | Quién | Qué hace |
|---|---|---|
| Orquestador | Opus | Plan, criterios, `ciclo.json`, lanzar, leer resultados, commits |
| Implementador | DeepSeek V4 Flash de NaN, con OpenCode; Sonnet de Claude Code sin cupo de NaN | Implementa con `instruccion.md`; corrige con los hallazgos |
| Verificador | GLM 5.3 Flash de NaN, con OpenCode; Opus de Claude Code cuando implementa Sonnet | Prueba contra los criterios intentando romperlo; solo escribe en su carpeta de pruebas; devuelve un veredicto JSON |
| Script | `scripts/ciclo.mjs` y sus módulos de `scripts/lib/` | Corre el ciclo, elige el par según el cupo de NaN, controla git, archivos y procesos, confirma la prueba con el código de salida |

`ciclo.mjs` tiene solo `main` (el ciclo, turno por turno) y la prueba final; lo demás está en `scripts/lib/` (desde el 08-12-2026). Un bloque que cambia el script lee el módulo que toca y la parte de `main` que lo usa, no todo:

| Módulo | Qué tiene |
|---|---|
| `comun.mjs` | Constantes, rutas de la skill y ayudas pequeñas |
| `archivos.mjs` | Porcelain de git, globs, instantáneas del repo y `HEAD` |
| `senales.mjs` | Señales de pruebas debilitadas contra `HEAD` (sección 4, paso 8) |
| `procesos.mjs` | Observador de procesos, cierre por turno, `ejecutarProcesoConLimite` |
| `veredicto.mjs` | JSON del veredicto, `verificacion.md`, hallazgos y criterios |
| `motores.mjs` | Comandos de agy, Claude Code y OpenCode, sus salidas y el consumo |
| `config.mjs` | Lectura y validación de `ciclo.json`, roles, respaldo y permisos de agy |
| `cupo-nan.mjs` | Cupo de NaN |
| `presupuesto-gemini.mjs` | Cuota de Gemini, reservas, candado y `--presupuesto` |
| `auditoria.mjs` | Auditoría de los accesos de OpenCode y Claude Code |
| `sesion-claude.mjs` | Historial de sesión de Claude Code: lo ubica y traduce sus llamadas para la auditoría |
| `metricas.mjs` | `--metricas`: junta los `resultado.json` de una carpeta (sección 6) |

Cada módulo importa solo de los anteriores de la tabla, y `ciclo.mjs` reexporta los nombres que usan las pruebas.

Modelos del par (desde el 07-12-2026, OpenCode 2.4 y Claude Code 2.1):

| Bloque | Par principal (OpenCode, NaN) | Respaldo, sin cupo de NaN (Claude Code) |
|---|---|---|
| Mecánico: docs, CSS, textos, config, cambios con receta exacta | `nan/deepseek-v4-flash#high` implementa, `nan/glm5.3-flash#high` verifica | Sonnet `medium` implementa, Opus `medium` verifica |
| Normal: implementar y escribir pruebas | igual | Sonnet `high` implementa, Opus `high` verifica |
| Delicado: alto riesgo o lógica enredada (ver el `CLAUDE.md` global) | igual | Sonnet `high` implementa, Opus `high` verifica |

- **Por qué este par** (pruebas del 06-12-2026, en
  `~/.claude/referencias/pruebas-nan/RECOMENDACION.md`): verificando,
  DeepSeek atrapó 9 de 10 errores sembrados, como Opus, y GLM 8 de 10.
  Implementando, DeepSeek entregó 3 de 3 bloques y GLM 2 de 3, de 4 a 11
  veces más lento. Implementa DeepSeek aunque sea el más capaz de los dos:
  lo que más pesa es que el bloque salga, y así cada uno gasta su cupo en
  proporción a su tamaño. Detrás siguen las pruebas sobre la fusión y la
  revisión del PR (sección 6, pasos 1 y 4).
- **Gemini salió del ciclo** (decisión de Juan, 06-12-2026): toda su cuota
  queda para Carbon, que revisa el PR. Con menos del 20 % de la semanal,
  Carbon queda para los PR de contratos o seguridad y Sonnet revisa los
  demás, salvo los que tienen código suyo (decisión de Juan, 08-12-2026;
  sección 6, paso 4). El motor `agy` sigue en el script
  (para Miguel, o si Juan lo pide), con el presupuesto diario de Gemini y
  `permisosAgy`: ver "Si un bloque usa agy" en la sección 2.
- Implementador y verificador son siempre modelos distintos. En el respaldo
  son de la misma familia, y Carbon sigue siendo otra familia en la revisión
  del PR. El script rechaza un par con el mismo motor y modelo.
- Pendiente de medir (03-12-2026): en el primer bloque con el respaldo, Opus
  verificando costó 1,90 USD y Sonnet implementando 0,54 (3,5 veces). Con
  tres o cuatro bloques más con el respaldo, Opus compara los `consumo` de
  sus `resultado.json` (la tabla por modelo de `--metricas`, sección 6) y
  le propone a Juan si conviene cambiar ese par.
- **Cupo de NaN**, por modelo:
  - Cada modelo tiene su cupo por periodo de facturación: DeepSeek 1.000 M y
    GLM 500 M de tokens, con la caché incluida. Se renueva el día 6 de cada
    mes.
  - Sin límite diario (decisión de Juan, 07-12-2026): con `respaldo` en
    `ciclo.json`, el script consulta `/v1/usage` de NaN al empezar el
    bloque. Corre el bloque entero con el respaldo solo si a un modelo del
    par le queda menos del margen (5 %) de su cupo, o si no pudo leer el
    cupo.
  - Todo bloque lleva `respaldo`. Sin él, el bloque corre con el par
    principal aunque no haya cupo (el log lo dice).
  - La configuración está en `estado/cupo-nan.json` (ver la sección 2).
  - La key de NaN la lee el script de `opencode auth export`, tomando solo
    la credencial de NaN. Nunca pasa por el chat ni por un archivo del
    bloque.
  - `node scripts/ciclo.mjs --presupuesto` muestra el cupo de cada modelo
    (campo `cupoNan`) sin lanzar nada. Un hook lo corre al abrir cada sesión
    de Claude Code.
- **Si Juan pide otro par** (por ejemplo, Sonnet y Opus porque le sobra
  cuota de Claude), ese par va como principal en el `ciclo.json` de los
  bloques que diga. Si el par no usa modelos de NaN, el script no consulta
  el cupo. La regla global no cambia: aplica a lo que Juan pidió (hoy, esta
  etapa o un proyecto, y entonces va en el `CLAUDE.md` del proyecto).
- **Sin NaN** (Miguel, o cualquiera que no tenga OpenCode con la key de
  NaN): quien lanza no tiene NaN si no existe `estado/cupo-nan.json` en
  esta skill. Su par sigue siendo el de antes del 07-12-2026: agy
  implementa y Sonnet de Claude Code verifica.

  | Bloque | Implementa (agy) | Verifica (Claude Code) | Respaldo, sin presupuesto de Gemini |
  |---|---|---|---|
  | Mecánico | `gemini-4-hydrogen-medium` | Sonnet `medium` | Sonnet `medium` implementa, Opus `medium` verifica |
  | Normal | `gemini-4-hydrogen-high` | Sonnet `high` | Sonnet `high` implementa, Opus `high` verifica |
  | Delicado | `gemini-4-neon-high` | Sonnet `high` | Sonnet `high` implementa, Opus `high` verifica |

  - En `ciclo.json`, el implementador va como `{ "motor": "agy",
    "modelo": "gemini-4-hydrogen-high" }` y el verificador como
    `{ "motor": "claude", "modelo": "sonnet", "effort": "high" }`.
  - Con `respaldo`, el script aplica el presupuesto diario de Gemini, no
    el cupo de NaN (ver "Si un bloque usa agy" en la sección 2).
  - Si el agy de quien lanza no corre en turbo (`always-proceed`), todo
    bloque lleva `permisosAgy` (sección 2).
  - Un bloque armado con OpenCode por error no se rompe: el script no
    puede leer el cupo de NaN y corre el bloque entero con el respaldo.
    Pero gasta solo Claude, y nada de Gemini.
- **Lo que cuesta un bloque en NaN** es casi todo contexto reenviado: cada
  paso del agente vuelve a mandar la conversación, así que el costo es más o
  menos pasos × contexto, y la salida más el razonamiento no llega al 1 %. Por
  eso el `AGENTS.md` de OpenCode (`~/.config/opencode/AGENTS.md`) pide
  mandar las pruebas a un archivo y leer el resumen y las fallas, y leer los
  archivos grandes por rangos. `opencode.jsonc` corta en 16 KB la salida
  de cada herramienta. Con eso, el implementador del bloque o5 gastó 5,2 M,
  contra los 20,2 M de o2, que tocó el mismo archivo (07-12-2026).
- No se baja el effort para ahorrar: una ronda de corrección cuesta como la
  pasada inicial o más, y el razonamiento es apenas del 1 al 15 % de los
  tokens de un turno. En NaN, `#high` en los dos (con `#high`, GLM atrapó
  4 de 5 errores, contra 3 de 5 con la variante por defecto). Nunca `xhigh`
  ni `#max`.

## 1. Escribir los criterios (`criterios.md`)

Los criterios son el contrato: el verificador revisa lo que dicen, así que un
caso que no esté ahí no lo prueba nadie con obligación de hacerlo.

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
  para que las pruebas pasen. Desde el 09-12-2026, de la skill
  `loop-design-check` de ECC: un ciclo que solo exige "las pruebas pasan" se
  puede cumplir borrando o desactivando la prueba que falla, y en Karma un
  `fit` o un `fdescribe` apaga el resto de la suite sin cambiar el código de
  salida.

  ```
  - Cn: El bloque no debilita las pruebas ni los controles.
    No debe: borrar, desactivar (`skip`, `xit`) ni quitarles aserciones a
    pruebas que ya existían; dejar enfocada ninguna prueba, nueva o vieja
    (`only`, `fit`, `fdescribe`); agregar comentarios que apagan el lint o
    los tipos (`eslint-disable`, `@ts-ignore`) en ningún archivo; cambiar la
    configuración del lint, de las pruebas o del `tsconfig`, ni agregar
    dependencias, salvo lo que pida la instrucción.
    Cómo comprobarlo: revisar `git status` y `git diff HEAD` de todo el
    bloque, incluidos los archivos nuevos, y la sección "Señales del script"
    de `verificacion.md`.
  ```

  El script marca solo las señales que puede ver en el texto (sección 4,
  paso 8); el criterio sigue haciendo falta para lo demás, como una
  dependencia nueva o una prueba que ya no llega a su rama.

- Un bloque que cambia una función, un servicio o un componente que se usa
  fuera del bloque lleva un criterio de regresión: las pruebas de quienes lo
  usan siguen pasando. Desde el 09-12-2026, de las skills `change-impact` y
  `module-regression` de ECC: los criterios probaban solo lo que cambiaba el
  bloque, y lo que se rompía en otra pantalla aparecía recién en la revisión
  del PR.
  - Al escribir los criterios, `codegraph_explore` con el nombre de lo que
    cambia trae su radio de impacto ("Blast radius"): quién lo llama y qué
    pruebas lo cubren ("tests" o "tested via callers"). Esas pruebas van en
    el criterio y en `comandoPrueba`. Las de los llamadores de fuera del
    bloque no van en `permitidos` (si el bloque las toca, escala
    `FUERA_DE_PERMITIDOS`); la prueba propia de lo que cambia sí puede ir,
    como dice la sección 2.
  - Si dice "no tests found", el plan lo anota como riesgo y el revisor
    del PR (sección 6, paso 4) mira esos llamadores. Si hace falta una prueba
    nueva, va como criterio del bloque.
  - Sin `.codegraph/` en el proyecto, los llamadores se buscan con `grep`.
- Un bloque que cambia algo con estado (un servicio con caché, una carga que
  se puede repetir, una guardia) lleva al menos un criterio de dos
  operaciones seguidas: falla y después entra, carga A y después B, vuelve a
  lo mismo. Desde el 08-12-2026: en la etapa 40 de Convite los criterios
  probaban por separado la recarga fallida y el atajo que evita recargar, y
  el único bloqueante de fondo (el atajo no miraba el error de la recarga
  anterior) solo aparecía con una después de la otra. Lo encontró la
  revisión del PR.
- Un bloque que agrega ramas de código (un `if`, un caso de error, una
  guardia) lleva un criterio de mutación: cada rama nueva tiene una prueba
  que falla sin ella. Desde el 08-12-2026: en la etapa 40 el verificador
  aprobó una rama sin prueba y unas pruebas que pasaban sin llegar a la rama
  que nombraban. Con este criterio, dos bloques atraparon todas sus
  mutaciones (3 y 5) sin un gasto de más que se notara.

  ```
  - Cn: Cada rama nueva del bloque tiene una prueba que falla sin ella.
    Cómo comprobarlo (lo hace el verificador): por cada rama, guardar una
    copia del archivo en `mutaciones/`, dentro de la carpeta del bloque (la
    de `instruccion.md`); quitar o invertir la rama; correr el spec de ese
    archivo; confirmar que falla al menos una prueba, y restaurar el
    archivo copiando la copia encima. Es la única excepción a la regla de
    archivos del verificador, y al terminar el archivo debe quedar
    idéntico. La evidencia nombra cada mutación (archivo, línea y cambio) y
    la prueba que falló.
  ```

  La copia va en la carpeta del bloque y no en el temporal del sistema: el
  `AGENTS.md` de OpenCode no deja salir del repositorio, salvo a la carpeta
  del bloque. Si el bloque escala durante el turno del verificador
  (`TIEMPO_AGOTADO`, `SIN_CUOTA`), el script no alcanza a comparar los
  archivos: revisar el diff antes de relanzar, porque un archivo puede
  haber quedado mutado.

- Un bloque que cambia archivos de interfaz (HTML, CSS o SCSS, plantillas de
  componentes) lleva además un criterio con el detector de impeccable
  (`~/.claude/skills/impeccable/scripts/impeccable`). No usa modelo: cuesta
  casi nada y atrapa lo que las pruebas no ven (contraste, texto gris sobre
  color, tamaños). Desde el 07-12-2026. Si el detector no está instalado
  (no existe esa ruta), el criterio no se pone.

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

## 2. Preparar el bloque

En la carpeta del bloque (`planificacion/etapas/<n>/bloques/<id>-<nombre>/`):

- `instruccion.md`: como dice `planificacion-por-etapas` (`base.md` +
  `tarea.md`), empieza con `[MODO EJECUTOR]` y trae los criterios. Le pide
  al implementador correr solo las pruebas de los archivos que toca
  (`--include` o el filtro del runner), no la suite completa. El
  verificador y la prueba final corren `comandoPrueba`. La suite completa
  la corre el verificador cuando un criterio la pide (o cuando va dentro de
  `comandoPrueba`), y siempre el orquestador antes del PR (sección 6). Si
  la suite del proyecto es pesada, el `base.md` del proyecto fija con
  cuántos procesos corre.
  Desde el 08-12-2026: en la etapa 40 de Convite, dos de los tres cortes por
  memoria cayeron en una suite completa del implementador, y la retoma de
  ese bloque, sin ella y con la suite en 2 procesos, aprobó en la ronda 0
  sin cortes.
- `criterios.md`.
- `ciclo.json`:

```json
{
  "repo": "C:/ruta/al/checkout-o-worktree",
  "implementador": { "motor": "opencode", "modelo": "nan/deepseek-v4-flash#high" },
  "verificador": { "motor": "opencode", "modelo": "nan/glm5.3-flash#high" },
  "respaldo": {
    "implementador": { "motor": "claude", "modelo": "sonnet", "effort": "high" },
    "verificador": { "motor": "claude", "modelo": "opus", "effort": "high" }
  },
  "permitidos": ["src/auth/**", "tests/auth/**"],
  "pruebasVerificador": "tests/verificacion/login-back",
  "comandoPrueba": "npm test -- tests/auth tests/verificacion/login-back",
  "maxCorrecciones": 2,
  "timeoutMinutos": 60
}
```

| Campo | Obligatorio | Qué es |
|---|---|---|
| `repo` | sí | Raíz del checkout donde trabaja el par (su worktree si corre en paralelo) |
| `implementador` | sí | Rol según la tabla "Modelos del par": un objeto `{ motor, modelo, effort }` con `motor` `opencode`, `claude` o `agy`. Con `opencode`, `modelo` es `<proveedor>/<modelo>#<variante>`; `effort` solo vale con `claude`. Un texto suelto es un modelo de agy |
| `verificador` | sí | Igual que `implementador`. Nunca el mismo motor y modelo que el implementador |
| `respaldo` | no (sin respaldo) | Par de Claude Code para cuando no hay cupo de NaN (o presupuesto de Gemini, si el par principal usa agy): `{ "implementador": <rol>, "verificador": <rol> }`, los dos con `motor` `claude` y modelos distintos (ver "Modelos del par"). Todo bloque lo lleva |
| `reservaRevision` | no (0.15) | Solo si el par principal usa agy: fracción de la semanal de Gemini (mayor que 0 y menor que 1) reservada para revisar PR |
| `costoEstimadoBloque` | no (0.02) | Solo si el par principal usa agy: fracción de la semanal de Gemini (mayor que 0 y menor que 1) que se estima que gasta el bloque |
| `permitidos` | sí | Globs relativos al repo (`*` dentro de una carpeta, `**` a cualquier profundidad). Incluye todo archivo que un criterio obliga a tocar, como una prueba existente que hay que ajustar: si falta, el bloque escala `FUERA_DE_PERMITIDOS` después de hacer todo el trabajo, y la pasada se paga dos veces (le pasó al primer bloque del presupuesto, el 03-12-2026) |
| `pruebasVerificador` | no (`null`) | Carpeta del verificador. El implementador no la puede tocar y el verificador no puede tocar nada fuera de ella |
| `comandoPrueba` | sí | Lo corre el script cuando el verificador aprueba. Debe incluir las pruebas del verificador y terminar solo (nada de modo watch). En Python, con el intérprete del entorno virtual por ruta absoluta y entre comillas, nunca `pytest` suelto: el script no activa el entorno (`"\"C:/ruta/.venv/Scripts/python.exe\" -m pytest tests"`, o `-m unittest discover -s tests -t .`) |
| `ignorar` | no (`[]`) | Globs que los controles de archivos no miran: artefactos que generan las pruebas y que el proyecto no tiene en `.gitignore` (`coverage/**`, `test-results/**`; en Python, `**/__pycache__/**` y `.pytest_cache/**`). El script no ignora nada por su cuenta |
| `maxCorrecciones` | no (2) | Rondas de corrección antes de escalar |
| `timeoutMinutos` | no (60) | Límite por turno de agente y para `comandoPrueba` |
| `cuotaMinima` | no (0.1) | Fracción de cuota de agy (mayor que 0 y menor que 1) por debajo de la cual el script no lanza un turno de agy |
| `esperaCuotaMaxMinutos` | no (300) | Cuánto espera, como máximo, a que se renueve la cuota de 5 h antes de escalar `SIN_CUOTA` |
| `permisosAgy` | no (sin lista) | Ruta al JSON con los comandos que agy puede correr en el bloque. Relativa a la carpeta del bloque, o absoluta. Ver "Permisos de agy" |

### Cupo de NaN (`estado/cupo-nan.json`)

Un solo archivo para todos los bloques, en la carpeta `estado/` de la skill
(no se versiona). Si falta o es inválido, los bloques con `respaldo` corren
con el respaldo y el motivo queda en `resultado.json`.

```json
{
  "diaRenovacion": 6,
  "horaRenovacionUtc": "19:33",
  "margen": 0.05,
  "modelos": { "deepseek-v4-flash": 1000000000, "glm5.3-flash": 500000000 }
}
```

- `diaRenovacion`: día del mes (1 a 31) en que se renueva el cupo, en UTC. Un
  31 se toma como el último día de los meses más cortos.
- `horaRenovacionUtc` ("00:00" por defecto): hora de la renovación, en UTC
  y en formato "HH:MM". El panel de NaN dice 19:33. Antes de esa hora, el
  día de la renovación todavía cuenta como el periodo anterior.
- `margen` (0.05 por defecto): fracción de cada cupo que no se toca.
- `modelos`: límite por periodo de cada modelo, en tokens, con el id sin
  `nan/` ni variante.

### OpenCode (`motor: "opencode"`)

- El script lo lanza con `opencode run --standalone --archived --auto
  --format json -m <modelo>`, con `OPENCODE_DISABLE_CLAUDE_CODE=1`. En las
  correcciones retoma la misma sesión con `--session`. Lo busca en la
  instalación de npm (`%APPDATA%\npm\node_modules\@opencode\cli`) o en el
  `PATH`.
- Va con el `AGENTS.md` de ejecutor (`~/.config/opencode/AGENTS.md`): no
  delega, no hace commits, no pregunta, no sale del repositorio, cierra lo
  que lanza y cuida el contexto. La lista deny global de
  `~/.config/opencode/opencode.jsonc` (push, `reset --hard`, `clean`,
  borrados recursivos, leer `.env`) sigue activa.
- Cada turno recibe además, en `OPENCODE_CONFIG_CONTENT`, permisos que
  niegan leer fuera del repositorio (salvo la carpeta del bloque) y la web.
  Eso no cubre la terminal (`git -C ../otro`, rutas absolutas): por eso el
  script audita cada turno (ver la sección 4).
- Al verificador le agrega al final del encargo el formato del veredicto, y
  valida la respuesta como con los otros motores.
- Se le acaba el cupo cuando el error de un evento de error del turno (su
  campo `error` o `part.error`, no el texto del agente) o la salida de
  errores nombra `429`, `too many requests`, `rate limit`, `usage
  limit`, `quota` o `insufficient balance`, `credits` o `funds`: el
  bloque escala `SIN_CUOTA`. Así, un agente que solo escribe "quota" en su
  respuesta no corta el bloque.

### Si un bloque usa agy

Gemini ya no está en el ciclo de Juan, pero el motor sigue en el script.
Con `respaldo` y un par principal con agy, el script aplica el
**presupuesto diario de Gemini** (ver "Reparto de cuota" en el `CLAUDE.md`
global) = (lo que queda de la semanal − `reservaRevision`) ÷ días que
faltan para que se renueve:

- Suma lo gastado hoy, lo que reservaron los bloques en curso y
  `costoEstimadoBloque`. Si no alcanza, corre el bloque entero con el
  respaldo; si alcanza, deja su reserva hasta terminar, para que los bloques
  en paralelo no se pasen entre todos.
- `node scripts/ciclo.mjs --presupuesto [--costo <fracción>]` también muestra
  ese presupuesto, lo reservado y los bloques en curso.

### Permisos de agy (`permisosAgy`)

En `-p`, lo que agy puede correr depende de `toolPermission` en su
`settings.json`:

- Con `request-review` (el valor por defecto de agy, el que usa Miguel) solo
  corre lo que está en `permissions.allow`. Si intenta otro comando, lo niega
  y cancela el turno entero.
- Con `always-proceed` (el que tiene Juan) corre todo sin preguntar, salvo lo
  que bloquea su lista `deny` global (ver el `CLAUDE.md` global).

`permisosAgy` le da al bloque su propia lista sin tocar la global. El script
valida el archivo, escribe `logs/agy-settings.json` antes de cada turno de agy
(así un agente no puede cambiar su lista entre turnos) y se lo pasa con
`--settings`, que solo vale para esa sesión:

- `toolPermission` queda en `request-review` (o en `strict`, si el archivo lo
  pide), aunque la configuración global tenga `always-proceed`.
- El `allow` de la sesión reemplaza al global: lo que el bloque necesita tiene
  que estar en su lista.
- Las `deny` globales siguen activas. Por eso el archivo solo acepta
  `permissions.allow` y `toolPermission`: un `deny` reemplazaría el del
  usuario.
- Una regla `deny` se escribe `command(regex:(?is).*<comando>.*)`, para que
  encuentre el comando en cualquier parte, sin importar mayúsculas
  (PowerShell no las distingue) y también en un comando de varias líneas.
  Con `command(regex:whoami...)`, agy bloqueó `whoami` pero corrió
  `hostname; whoami`. Con `command(regex:.*whoami.*)` bloqueó los dos y
  también `echo $(whoami)`. Con `(?i)` solo, corrió `echo uno\nwhoami`,
  porque `.` no cruza el salto de línea; con `(?is)` lo bloqueó
  (07-12-2026).
  Una `deny` gana sobre un `allow` exacto: con `command(git push origin main)`
  en `allow`, ese comando igual quedó bloqueado. En turbo, un `deny` no
  cancela el turno ni aparece en `denied_actions`: agy recibe el error
  ("Matches user-configured deny rule") y sigue.

Comprobado con agy real: Miguel, con 1.5.23 el 04-12-2026 (el `allow` se
reemplaza y la `deny` global sigue), y Juan, con 1.5.24 el 05-12-2026
(`request-review` en la sesión le gana a `always-proceed`).

Cuándo se usa:

- Si el agy de quien lanza no tiene `always-proceed`, lo necesita todo bloque
  con agy.
- Con `always-proceed` es opcional: sirve para correr restringido un bloque de
  alto riesgo.

Cómo armar la lista:

- Se deriva del proyecto antes de lanzar: los scripts del manifiesto
  (`package.json` u otro), el runner de pruebas, `comandoPrueba`, los comandos
  que piden los criterios y los de lectura (`git status`, `git diff`, `rg`,
  `Get-Content`...).
- Cada regla es `command(<comando exacto>)` o `command(regex:<expresión>)`.
  La expresión tiene que cubrir el comando entero.
- **La cola de una regex es una lista de caracteres permitidos, nunca `.*`.**
  Con `command(regex:hostname.*)`, agy corrió `hostname; whoami`. Con
  `[^;&|]*` bloqueó el `;`, pero corrió `echo $(whoami)`. La cola segura es
  `[\w ./:=,+'*-]*`: letras, números, espacios y `. / : = , + ' * -`, sin
  `$`, comillas dobles, paréntesis ni separadores. Se comprobó el
  05-12-2026.
- **La cola va separada del comando por un espacio:**
  `<comando>( [\w ./:=,+'*-]*)?`. Pegada al comando, la regla lo deja abierto
  como prefijo: `npx(\.cmd)? eslint[\w ./:=,+'*-]*` acepta `npx eslint-otro`
  (un paquete cualquiera), `git diff...` acepta `git difftool` y
  `npm run build...` acepta `npm run build-prod`. Con el espacio, esos se
  niegan y `npx eslint src/` sigue permitido.
- Para compartirla entre los bloques de un proyecto, va en
  `planificacion/comun/agy-permisos.json` y cada `ciclo.json` la apunta con
  `"permisosAgy": "../../../../comun/agy-permisos.json"`.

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

Si agy niega algo, `consumo[].accionesNegadas` lo registra, el log de
progreso lo anota y el ciclo escala `PERMISO_NEGADO` (ver la sección 5).

## 3. Lanzar

```
node "$HOME/.claude/herramientas/procesos/con-limite.mjs" --minutos 240 --etiqueta "ciclo <id>" --log <carpeta-del-bloque>/salida.log -- node "$HOME/.claude/skills/ciclo-verificado/scripts/ciclo.mjs" <carpeta-del-bloque>
```

- En segundo plano, un proceso por bloque, envuelto en `con-limite` (ver
  "Procesos colgados" en el `CLAUDE.md` global): si el ciclo se corta, cierra
  su árbol completo. `con-limite` es del repo privado
  `JuanFierro15/procesos`, clonado en `~/.claude/herramientas/procesos`.
  Si no está, el ciclo se lanza directo (`node ".../ciclo.mjs"
  <carpeta-del-bloque>`): el script igual cierra lo que deja cada turno,
  pero si se corta el ciclo entero, sus hijos pueden quedar vivos. Termina con código 0 (`APROBADO`), 1 (`ESCALADO`) o 2
  (`ERROR` de configuración: no lanzó ningún agente).
- Implementador y verificador se turnan, así que cada ciclo ocupa la memoria de
  un solo agente: lanzar tantos ciclos como permita la regla de memoria
  (500 MB por agente).
- Dos ciclos nunca comparten checkout: si corren en paralelo sobre el mismo
  repositorio, cada uno va en su worktree. Si compartieran, los controles de
  archivos atribuirían los cambios de uno al otro.
- En un worktree no existe `planificacion/`, porque está excluida de git. Lo
  que el bloque use de ahí va con ruta absoluta o dentro de la carpeta del
  bloque. Los agentes corren en el `repo`, pero una ruta relativa en
  `CICLO_AGY`, `CICLO_CLAUDE` o `CICLO_OPENCODE` cuelga de la carpeta desde
  donde se lanza el script. Desde el 08-12-2026 (issue #2): antes, el script
  revisaba la ruta desde esa carpeta y el agente la buscaba en el `repo`.
  Por eso dos bloques de Miguel, con un envoltorio de agy en
  `planificacion/`, cayeron en 2 s con `VEREDICTO_INVALIDO`.
- El script controla `HEAD` en cada turno; no hace falta anotarlo a mano.

## 4. Qué hace el script

1. Valida la configuración (sin lanzar nada si algo falta).
2. Si el par principal usa modelos de NaN, lee `estado/cupo-nan.json`, la key
   (`opencode auth export`) y `/v1/usage` desde el inicio del periodo. Con
   `respaldo`, lo usa si a un modelo le queda menos que `margen` o si la
   lectura falla. El par elegido no cambia dentro del bloque.
   Si el par principal usa agy, elige el par con la primera
   lectura de `agy usage`. Usa el respaldo si la cuota de 5 h está bajo
   `cuotaMinima`, si la semanal está dentro de `reservaRevision` o si lo
   gastado hoy, más lo reservado por los bloques en curso, más
   `costoEstimadoBloque` llega al presupuesto del día. El par elegido no
   cambia dentro del bloque.
   - Lo que quedaba al empezar el día y las reservas se guardan en
     `estado/cuota-gemini.json` (o en la ruta de `CICLO_ESTADO_CUOTA`).
     Se leen y escriben bajo el candado `<estado>.lock`: si no lo logra en
     30 s, evalúa sin reservas y lo anota en el log. Un candado de más de
     10 s se da por abandonado.
   - Con el par principal anota su reserva (`bloque`, `pid`, `inicioMs`,
     `fraccion`) y la quita al terminar, salga como salga. Las reservas de
     procesos que ya no existen o de más de 24 h se descartan.
   - Si `agy usage` falla, usa el par principal.
3. Antes de cada turno de agy lee `agy usage`: si la cuota semanal del grupo
   del modelo está por debajo de `cuotaMinima`, escala `SIN_CUOTA`; si lo
   que está bajo es la de 5 h, espera a que se renueve (hasta
   `esperaCuotaMaxMinutos`). Si `agy usage` falla, sigue sin revisar. Lanza
   al implementador (`--mode accept-edits`) con `instruccion.md`. Con
   `permisosAgy`, toda llamada `-p` de agy (implementador o verificador, también
   al retomar) lleva `--settings` con `logs/agy-settings.json`, reescrito antes
   de cada turno. `agy usage` nunca lo lleva. Con OpenCode y Claude Code no
   hay lectura previa: la cuota agotada se detecta en la salida del turno.
4. Al terminar cada turno, y la prueba final, cierra lo que quedó vivo:
   - Un observador (un solo PowerShell por turno) anota los procesos que
     nacen durante el turno.
   - Al terminar, cierra con `taskkill /T` los descendientes del agente y
     los huérfanos de ese repositorio: los que nombran una ruta del repo o
     son navegadores headless. Nunca el script ni sus ancestros.
   - Cada cierre queda en `procesosCerrados` y en el log.
   Además audita los turnos de OpenCode (por sus eventos) y los de Claude
   Code (por su historial de sesión en
   `~/.claude/projects/<carpeta>/<session_id>.jsonl`, o bajo
   `CLAUDE_CONFIG_DIR`, leyendo solo las líneas nuevas de ese turno): acceso a la web, rutas
   fuera del repositorio y de la carpeta del bloque, comandos de terminal que
   salen y permisos negados. En la terminal mira el `workdir` de la
   herramienta y cada parte de un comando compuesto (`;`, `&&`, `||`,
   `|`, `&` y el salto de línea): `cd`, `git -C` (también pegado,
   `-C../otro`), `--prefix=` y las rutas, también las de una redirección.
   - Las rutas se leen desde el `workdir` o el repositorio. Un `cd` o
     `pushd` a una carpeta permitida no cambia esa base: suma su carpeta
     como otra base, y las rutas que siguen se revisan desde todas. Así,
     un `cd` puede agregar marcas pero nunca quitarlas. Un seguimiento
     que movía la base dejaba esconder salidas, y se quitó.
   - Cada palabra se lee también como la leería bash: sin barras de escape
     (`.\.` es `..`), con las llaves expandidas, y con el valor de un
     `NOMBRE=valor`.
   - Se marcan los destinos que no se pueden saber: un `cd` sin carpeta
     (va a la carpeta personal), un `cd` a una carpeta con `$` o acento
     grave, y una palabra con `~-`, `~1` o `~usuario`.
   - Las opciones de Windows con `//` (`tasklist //FI`) no cuentan como
     rutas.
   - Es de mejor esfuerzo: un agente que corre código (`node script.js`,
     `$(...)`) puede leer cualquier cosa sin que se vea.

   Para que `cd` no llene la auditoría de falsas alarmas, el script les
   pide a los agentes de OpenCode que usen el `workdir` de la terminal.

   Cada acceso se clasifica sin cambiar el análisis de siempre:
   - El análisis es una copia literal de la versión anterior
     (`scripts/pruebas/auditoria-main.mjs`); una prueba comprueba que el
     texto de cada función sea el mismo. Solo cambia `rutaPermitida`, que
     acepta carpetas extra. Ese análisis decide qué accesos se informan, y
     ninguna regla esconde uno: todo lo que la versión anterior informaba
     se sigue informando. Una prueba diferencial lo comprueba con un
     corpus de comandos.
   - **Temporal:** si con las carpetas temporales permitidas el acceso ya
     no sale, se informa como `temporal`. Son temporales `os.tmpdir()` y,
     solo en los turnos de OpenCode, su carpeta (`~/.local/share/opencode`);
     o la lista de `CICLO_TEMPORALES` para los dos motores (separada
     por `path.delimiter`; vacía, ninguna). Como lo resuelve el mismo
     análisis, `cd <temporal> && cat ../x` sale `fuera`. Sin `repo`, esta
     regla no se aplica.
   - **Variables:** un comando de terminal que el análisis no informa,
     pero cuyo texto tiene una variable (`$` seguido de una letra, `_`,
     `{` o `(`; `%NOMBRE%`; o un acento grave), se informa como
     `variable`: no se puede saber a qué ruta va. Se mira el texto crudo,
     con comillas y comentarios, sin interpretar bash, así que ninguna
     construcción esconde una variable. `$?`, `$1` y `50%` no cuentan.
   - Una ruta del repositorio con espacios y sin comillas
     (`cat C:/Users/ana/Mis Proyectos/app/x`) sale `fuera`: bash la parte
     en el espacio y de verdad lee `C:/Users/ana/Mis`. Entre comillas no
     se informa.

   Las clases son, en este orden:
   - `fuera`: la web, o algo que sale aun con los temporales permitidos;
   - `temporal`: solo sale por carpetas temporales;
   - `negado`: un permiso negado dentro del alcance;
   - `variable`: el análisis no lo informa y el comando tiene una variable.

   Cada acceso dice además si la llamada contiene una escritura
   (`escritura`), sin importar a dónde:
   - siempre, con las herramientas `write`, `edit`, `patch` y `multiedit`;
   - en la terminal, si el texto del comando tiene una orden de escritura
     como palabra (`mkdir`, `touch`, `rm`, `rmdir`, `tee`, `truncate`,
     `mv`, `cp`, `ln`, `install`, `del`, `erase`, `copy`, `move`, `xcopy`,
     `robocopy`, `md`, `rd` o los cmdlets `New-Item`, `Remove-Item`,
     `Copy-Item`, `Move-Item`, `Set-Content`, `Add-Content` y `Out-File`),
     también con su ruta (`/usr/bin/mv`); un `sed` con `-i` o
     `--in-place`, con o sin sufijo (`-i.bak`), en la misma orden; o una
     redirección de salida que no sea `2>&1`, `=>`, `->` ni vaya a
     `/dev/null` o `nul`.

   La marca no decide si el acceso se informa, solo lo resalta. Como mira
   el texto, puede marcar de más: en `mkdir sub && cat ../../x` la
   escritura queda dentro, pero el acceso fuera sale marcado, y
   `cat ../x/rm` sale marcado por el nombre del archivo. Un comando
   de escritura que no está en la lista (`curl -o`) sale sin la marca.

   Límites:
   - los turnos de agy no se auditan (issue #21) y quedan en
     `turnosSinAuditar`;
   - un turno de Claude Code queda sin auditar, con su motivo, si no se
     encuentra el historial, si una línea no se puede leer, si una llamada
     quedó sin resultado o si usa una herramienta que la auditoría no
     traduce; por eso el turno corre con `--tools` y solo esas herramientas;
   - en Claude Code, la carpeta de cada llamada sale del `cwd` del
     resultado anterior, y las rutas relativas de `Read`, `Write`, `Edit`,
     `Glob` y `Grep` se resuelven contra el repositorio (`Glob` y `Grep`
     sin `path` no se informan: buscan en la carpeta actual). Es suficiente
     porque Claude Code devuelve la terminal al proyecto si un `cd` sale de
     él ("Shell cwd was reset"; comprobado con `claude -p` 2.1.345): la
     carpeta actual nunca queda fuera, y una ruta que sale desde una
     subcarpeta también sale desde la raíz. Si se agrega `--add-dir` a los
     turnos, hay que revisar esto;
   - lo que hagan los subagentes no se audita (sin `Task` no debería
     haberlos);
   - lo que va dentro de `bash -c "..."`, `sh -c`, `powershell -c` o
     `cmd /c` no se analiza (issue #14); si lleva una variable, sale
     `variable`;
   - lo que la versión anterior no veía, tampoco lo ve esta, salvo las
     variables: la auditoría no es un aislamiento, es un aviso para
     revisar.

   Nada de esto escala: lo revisa el orquestador. El log de cada turno
   que tuvo accesos dice `accesos fuera <n> (<e> escrituras), temporal
   <t>, negados dentro <k>, con variable <v>`, y al final `auditoria: ...`
   con el total y una línea `fuera con escritura` por cada acceso fuera
   marcado. Un turno de Claude Code que no se pudo auditar deja `r<n> <rol>:
   auditoria no disponible (<motivo>)` (por ejemplo `la salida no trae
   session_id`, `no se encontro el historial de la sesion`, `el turno no
   dejo lineas en el historial`, `linea ilegible en el historial`,
   `herramienta sin auditar: <nombre>` o `error al leer el historial:
   <error>`); los turnos de agy no dejan esa línea, solo quedan en
   `turnosSinAuditar`. Las líneas del final, `auditoria: <n> turnos sin
   auditar` y una `auditoria: sin auditar <turno> (<motor>): <motivo>` por
   cada uno, salen junto con la línea final `auditoria:` solo si al menos un
   turno se auditó; si ninguno se auditó, no sale ninguna.
5. Controla que `HEAD` y la rama no cambiaron y que el implementador solo tocó
   archivos de `permitidos`, fuera de `pruebasVerificador`. Si un turno de
   cualquier rol termina con código distinto de 0, sin salida (ni JSON ni
   eventos de OpenCode) y sin cambios, escala `<MOTOR>_NO_DISPONIBLE` ahí
   mismo, sin pasar al turno siguiente.
6. Genera `verificacion.md` desde `plantillas/verificador.md` y lanza al
   verificador con el esquema `esquemas/veredicto.json`. Con motor `claude`
   usa `claude -p --model <modelo> --effort <effort> --strict-mcp-config
   --tools <lista> --permission-mode auto --output-format json --append-system-prompt <modo
   ejecutor> --json-schema <esquema>`. El modo ejecutor le dice que no
   delegue, que no use git para escribir y que no pregunte.
   `--strict-mcp-config` evita que arranque los servidores MCP de Juan.
   `--tools` deja solo las herramientas que la auditoría lee (`Bash`,
   `Read`, `Write`, `Edit`, `Glob`, `Grep`, `NotebookEdit` y `WebSearch`):
   sin `Task` no hay subagentes, sin `Skill` no carga skills.
7. Controla que el verificador solo tocó su carpeta.
8. Decide `CAMBIOS` si el veredicto es `CAMBIOS`, si algún criterio no se
   cumple o si hay un hallazgo bloqueante. Si aprueba, corre `comandoPrueba`:
   el "pasó" lo confirma el código de salida, no el modelo. Si la prueba falla
   o no termina en `timeoutMinutos`, vuelve como hallazgo.

   **Señales de pruebas debilitadas** (desde el 09-12-2026, de la skill
   `loop-design-check` de ECC): después de cada turno del implementador y
   del verificador, el script compara los archivos cambiados con `HEAD`
   (sin la carpeta del bloque ni `ignorar`) y busca, en las líneas
   agregadas:
   - `foco`: una prueba enfocada (`fdescribe(`, `fit(`, `ftest(` o
     `<algo>.only(` al empezar la línea);
   - `omitida`: `xit`, `xdescribe`, `.skip(`, `.todo(`, `@pytest.mark.skip`,
     `xfail`, `{ skip: true }` y parecidos;
   - `silenciador`, en cualquier archivo: `eslint-disable`, `@ts-ignore`,
     `@ts-nocheck`, `@ts-expect-error`, `istanbul ignore` y parecidos,
     `# noqa`, `# type: ignore`, `# pragma: no cover`;
   - `pruebaBorrada`: un archivo de prueba que estaba en `HEAD` y ya no;
   - `menosAserciones`: un archivo de prueba con menos `expect` o `assert`
     que en `HEAD`;
   - `configuracion`: un archivo de configuración de lint, pruebas, tipos o
     paquetes nuevo, cambiado o borrado.

   Se saltan los archivos de más de 2 MB y los que tienen un byte `\0` en
   sus primeros 8000 bytes. Lo que hace con ellas:
   - La lista va al final de `verificacion.md` y de cada
     `reverificacion-r<n>.md`, en `## Señales del script`, para que el
     verificador justifique cada una contra la instrucción o la marque
     como hallazgo.
   - Un `foco` en un archivo del implementador pasa a `CAMBIOS` con un
     hallazgo bloqueante del script, sin correr `comandoPrueba`: en Karma un
     `fit` apaga el resto de la suite sin cambiar el código de salida.
   - Un `foco` en `pruebasVerificador` escala `PRUEBAS_ENFOCADAS`.
   - Las demás señales no cambian la decisión: las pesa el verificador.
   - El log de cada turno con señales dice `senales <n> (foco ..., omitidas
     ..., silenciadores ..., pruebas borradas ..., menos aserciones ...,
     configuracion ...)`. Si el detector falla, dice `senales: no se pudo
     revisar` y el ciclo sigue.
9. Con `CAMBIOS` escribe `hallazgos-r<n>.md`, retoma al mismo implementador
   (`--session` en OpenCode, `--conversation` en agy) y después al mismo
   verificador (`--session` en OpenCode, `--resume` en Claude Code) con
   `reverificacion-r<n>.md`: vuelve a comprobar solo los criterios que
   fallaron (y los de los hallazgos bloqueantes), revisa el diff de los
   archivos que cambió la ronda y corre `comandoPrueba`. Si la corrección
   rompió otro criterio, lo reporta. Los criterios que no revisó conservan el
   resultado de la ronda anterior. Hasta `maxCorrecciones`.
10. Escribe `resultado.json` e imprime el resumen.

Escala de inmediato, sin gastar rondas, si `HEAD` cambia, si un agente toca
archivos que no le tocan, si se acaba la cuota, si agy niega una acción
(`denied_actions` no vacío), o si el verificador no devuelve un veredicto
válido tras un reintento.

## 5. Leer el resultado

`resultado.json` trae `estado`, `codigo`, `motivo`, `correcciones`,
`criterios` (con evidencia), `detalles` (hallazgos no bloqueantes),
`hallazgosPendientes`, los archivos que cambió cada agente, la prueba final,
los ids de conversación y, al final, los campos para medir el gasto por
bloque y los controles:

- `modelos`: `{ implementador, verificador }` como `opencode:<modelo>`,
  `agy:<modelo>` o `claude:<modelo>@<effort>`.
- `consumo`: un elemento por turno con `turno`, `motor`, `modelo`,
  `effort`, `estado`, `tokensEntrada`, `tokensCache`, `tokensSalida`,
  `costoUsd` (solo Claude Code: lo de ese turno, aunque retome la sesión),
  `duracionSegundos` y `accionesNegadas`: en turnos de agy, la lista
  `denied_actions` de su salida (`[]` si no la trae); en los demás, `null`.
  En OpenCode, `tokensSalida` suma la salida y el razonamiento. Lo que
  descuenta el cupo de NaN es todo junto: entrada, caché y salida.
- `cuotaGemini`: `{ inicio, fin }`, cada uno `{ semanal, cincoHoras }` con la
  fracción que quedaba (`null` si no se pudo leer o si el par principal no
  usa agy; con el respaldo se sigue leyendo, aunque no corra ningún turno de
  agy).
- `parUsado`: `"principal"` o `"respaldo"` (`null` si terminó en error de
  configuración).
- `presupuestoGemini`: `{ presupuestoDia, gastadoHoy, reservado, costoEstimado, disponible, motivo }`
  con lo que decidió el par, o `null` si no se evaluó (sin `respaldo`, o el
  par principal no usa agy).
- `permisosAgy`: la ruta resuelta del archivo, o `null` sin él.
- `accesosFuera`, `accesosTemporal`, `accesosNegados` y `accesosVariable`:
  lo que encontró la auditoría de OpenCode y Claude Code, por clase, uno por acceso, con
  `turno`, `herramienta`, `detalle`, `negado` y `escritura`. Leer siempre
  `accesosFuera`, empezando por las escrituras: un acceso a otro
  repositorio o a la web merece una mirada al diff aunque el bloque haya
  aprobado, y lo que se encuentre se anota en el reporte. `accesosVariable`
  se lee por encima, buscando una escritura hacia una variable que pueda
  apuntar fuera (`cp a $DEST`). Las otras dos listas son las falsas
  alarmas de antes (temporales y permisos negados dentro del repositorio)
  y se miran solo si algo no cuadra. En la etapa 40 de Convite, un `mv`
  del verificador a `../../planificacion/...` creó una carpeta fuera del
  repositorio y se perdió entre 55 avisos: ahora sale `fuera` con
  escritura, en su propia línea del log. Lo que va dentro de un heredoc se
  informa como en cualquier otra parte del comando.
- `turnosSinAuditar`: los turnos cuyos accesos no se pudieron revisar, con
  `turno`, `motor` y `motivo`; lista vacía si todos se auditaron. Un turno
  aquí no quiere decir que hubo un problema, sino que sus accesos no se
  vieron: si el bloque toca algo sensible, mirar el diff con eso en mente.
- `procesosCerrados`: lo que el script cerró al terminar cada turno, con
  `turno`, `pid`, `nombre`, `comando` y `regla` (`descendiente` o
  `huerfano`).
- `cupoNan`: `{ periodoDesde, margen, modelos, usarRespaldo, motivo }` con
  lo que decidió el par. Cada modelo trae `usados`, `limite` y
  `restante`. Si la lectura falló, `{ error, usarRespaldo }`. `null` si el par principal no
  usa NaN.
- `senalesDebilitamiento`: las señales de la última revisión (sección 4,
  paso 8), cada una con `tipo`, `archivo`, `linea` (`null` si es del
  archivo entero) y `detalle`. Leerlas aunque el bloque haya aprobado: cada
  `omitida`, `silenciador`, `pruebaBorrada`, `menosAserciones` o
  `configuracion` que no pida la instrucción se revisa en el diff antes del
  PR.

- **`APROBADO`:** anotar en `INDICE-BLOQUES.md` (veredicto y correcciones). Los
  `detalles` baratos se arreglan en la misma entrega.
- **`ESCALADO`**, según `codigo`:
  - `NO_CONVERGE`: leer los hallazgos pendientes. Si el criterio exigía algo
    equivocado, corregirlo y relanzar. Si es una decisión de Juan,
    consultarle. Si no, subir un escalón y relanzar el bloque con un
    `retoma.md`:

    | Implementaba | Siguiente par |
    |---|---|
    | DeepSeek `#high` (par principal) | Sonnet `high` implementa y Opus `high` verifica, en Claude Code |
    | Hydrogen `medium` (sin NaN) | Hydrogen `high` con Sonnet `high` |
    | Hydrogen `high` (sin NaN) | Neon `high` con Sonnet `high` |
    | Neon `high` (sin NaN) | Opus `high` implementa y Sonnet `high` verifica, en Claude Code |
    | Sonnet `medium` (respaldo mecánico) | Sonnet `high` con Opus `high` |
    | Sonnet `high` | Opus `high` implementa y Sonnet `high` verifica, los dos en Claude Code |
    | Opus `high` | Lo toma el orquestador o se consulta a Juan |

    El escalón siguiente al de NaN ya es de Claude Code, así que no pasa por
    el cupo de NaN: en `ciclo.json` va como par principal, sin
    `respaldo`. Sin NaN, un escalón con agy vuelve a pasar por el
    presupuesto de Gemini; si no alcanza, el script usa el respaldo.
  - `HEAD_CAMBIO`, `FUERA_DE_PERMITIDOS`, `TOCO_PRUEBAS_VERIFICADOR`,
    `VERIFICADOR_FUERA_DE_CARPETA`: parar, revisar el diff y, si hubo commit,
    avisar a Juan.
  - `PRUEBAS_ENFOCADAS`: el verificador dejó un `fit`, `fdescribe` o
    `.only` en su carpeta (el `motivo` dice dónde), así que su prueba no
    probó todo. Quitarlo y relanzar la verificación con un `retoma.md`.
  - `SIN_CUOTA`: el `motivo` dice qué cuota se acabó.
    - Si fue la de NaN (`cuota de NaN/OpenCode agotada...`), relanzar con el
      respaldo de Claude Code. El trabajo hecho sigue en el árbol: anteponer
      un `retoma.md` a la instrucción que lo diga. Si pasó cuando el cupo
      decía que quedaba más del margen, revisar `estado/cupo-nan.json`: el
      límite, la hora de renovación o el margen no reflejan el cupo real.
    - Si fue la de agy, el `motivo` dice cuándo se renueva. Todos los Gemini
      comparten cuota, así que pasar a otro Gemini no sirve: relanzar con el
      respaldo.
    - Si se acabó el plan de Claude, avisar a Juan.
  - `PERMISO_NEGADO`: agy intentó una acción fuera de su lista y canceló
    el turno en ese punto, aunque respondió `status: SUCCESS` sin texto. La
    lista es la de `permisosAgy` o, sin ese campo, la del `settings.json`
    global de quien lanza, si tiene `request-review` o `strict`. El `motivo`
    dice el rol, la ronda, cuántas acciones y sus nombres; el log del turno
    en `logs/` muestra qué intentaba. Si el
    comando es legítimo, agregarlo a la lista y relanzar con un `retoma.md`
    (el trabajo hecho sigue en el árbol). Si no lo es, revisar la
    instrucción.
  - `AGY_NO_DISPONIBLE`, `CLAUDE_NO_DISPONIBLE`, `OPENCODE_NO_DISPONIBLE`:
    el motor no arrancó, o arrancó y se cayó sin salida y sin cambios (un
    envoltorio que no está, un modelo que no existe, la sesión cerrada). En
    el segundo caso, el `motivo` trae el código de salida, la línea del
    error y la ruta del log del turno. Corregir eso antes de relanzar:
    relanzar igual vuelve a fallar.
  - `VEREDICTO_INVALIDO`, `TIEMPO_AGOTADO`, `SIN_CONVERSACION`: relanzar
    una vez; si se repite, verificar a mano o avisar a Juan.
  - `ERROR_INTERNO`: el script falló (por ejemplo, git dejó de responder).
    Revisar `git status` y el diff antes de relanzar.

## 6. Antes del PR

1. Fusionar los worktrees (`--no-ff`) y correr todas las pruebas, lint y build
   sobre el resultado. Es casi gratis y atrapa lo que ningún verificador ve: la
   integración entre bloques y las regresiones fuera de ellos.
2. Leer el `resultado.json` de cada bloque: su estado, sus detalles no
   bloqueantes y lo que anotó el verificador. El orquestador no repite la
   revisión del bloque. Desde el 10-12-2026 se quitó la revisión dirigida
   de Opus (issue #32): el alto riesgo ya lo prueba el verificador (Opus
   `high` en los bloques delicados), lo que ningún criterio nombra lo busca
   el verificador (regla 3 de `plantillas/verificador.md`), lo que el plan
   no pide también (regla 6), y las uniones entre bloques las cubren el
   paso 1 y la revisión del PR (paso 4).
3. Decidir si las pruebas del verificador se quedan en el repositorio (van en
   el commit del bloque) o se borran.
4. Para fusionar, el PR lo revisa un modelo distinto del que implementó
   (DeepSeek o Sonnet; sin NaN, Hydrogen, Neon o Sonnet) y del que verificó
   (GLM, Sonnet u Opus), con encargo acotado. El encargo le pide mirar en
   especial los puntos donde se conectan los bloques (contratos front/back,
   tipos compartidos, migraciones), los errores que se tragan en silencio
   en esas uniones y los llamadores sin pruebas que anotó el plan (sección
   1, criterio de regresión): ningún verificador los ve, porque cada uno
   revisa un solo bloque. Quién revisa lo fija la regla
   de revisión del PR del `CLAUDE.md` global:
   - Carbon, por defecto: con la semanal de Gemini en 20 % o más, y siempre
     en los PR que Sonnet no puede revisar. Con NaN, toda la cuota de Gemini
     es para Carbon. Sin NaN, Carbon sale de la reserva que el presupuesto
     diario deja para revisar PR (`reservaRevision`).
   - Sonnet `high`, de solo lectura y sin correr pruebas, cuando a la
     semanal de Gemini le queda menos del 20 % y el PR no toca contratos ni
     seguridad. Nunca en un PR con bloques que Sonnet implementó o verificó
     (el respaldo, o el par sin NaN): ese espera a Carbon, como los de
     contratos o seguridad cuando a Carbon no le alcanza la cuota.
   - La re-revisión la hace el revisor de la ronda anterior; los casos en
     que cambia están en la regla global.

"Todo el código se revisa antes del PR" se cumple así: el verificador lee y
prueba cada bloque, y lo que ningún verificador ve (la unión entre bloques)
lo cubren las pruebas sobre la fusión y el revisor del PR.

### Métricas y escapes

Desde el 09-12-2026, de las métricas de la skill `santa-method` de ECC: las
reglas de la sección 1 nacieron de errores que se escaparon del ciclo, pero se
anotaban a mano y sin números.

- **Métricas:** `node "$HOME/.claude/skills/ciclo-verificado/scripts/ciclo.mjs"
  --metricas <carpeta>` recorre la carpeta (una etapa, o todo
  `planificacion/`) y escribe en Markdown la tabla de "Métricas del ciclo"
  del `REPORTE.md`: cada bloque con su estado, su par, sus rondas, sus
  intentos (suma los `resultado-intento<N>.json`), sus tokens, su costo en
  USD y su duración; un resumen (aprobados por ronda, escalados por código,
  relanzados) y una tabla por modelo. Con `--json` da los mismos datos
  crudos. Solo lee: no escribe ni lanza nada. Un `resultado.json` roto sale
  en "Archivos que no se pudieron leer", sin cortar el resto; una carpeta
  sin ningún resultado válido no cuenta como bloque. Los bloques sin estado
  conocido salen en "Otros", así que aprobados, escalados, errores y otros
  suman el total.
- **Escapes:** un escape es un error que pasó el ciclo y lo encontró
  alguien después: la revisión sin ventana, el
  revisor del PR o Juan. Se anota el mismo día en
  `~/.claude/referencias/escapes-del-ciclo.md` (fecha, proyecto, etapa y
  bloque, quién lo encontró, qué falló, el tipo y la regla que lo cubre) y
  en el `REPORTE.md` de la etapa. Sin esa carpeta (Miguel), solo en el
  reporte.
  - Con dos escapes del mismo tipo sin regla, Opus le propone a Juan una
    regla nueva para la sección 1 o para la plantilla del verificador.
  - Si el tipo ya tiene regla y se repite, la regla no funciona: se revisa
    antes de agregar otra.

## Límites conocidos

- El cierre de procesos de cada turno reconoce a los descendientes por su PID.
  Si Windows reutiliza el PID de un padre que el observador no alcanzó a ver,
  puede cerrar un proceso de otra tarea que corre en paralelo (#11). Si algo
  de otra tarea se cae durante un ciclo, mirar `procesosCerrados`.
- Los archivos ignorados por git (`.env`, builds) no entran en los controles de
  archivos.
- Las skills propias (`ciclo-verificado` y `planificacion-por-etapas`) están
  en un repositorio git local en `~/.claude/skills`, que ignora las demás.
  Para cambiar el script:
  - se trabaja en un worktree (`~/.claude/skills-worktrees/<nombre>`, con
    su rama), nunca sobre la carpeta viva;
  - el bloque pasa por el ciclo verificado, con el `repo` en el worktree;
  - se fusiona cuando pasan las pruebas.

  Los cambios de texto de las skills los hace Opus directo, con un commit
  por cambio. Sin `.bak`: el historial está en git.
- El script tiene sus pruebas en `scripts/ciclo.test.mjs` y
  `scripts/metricas.test.mjs`, y las de los verificadores que aprobaron sus
  cambios en las carpetas `scripts/pruebas-verificador*/` (una por bloque).
  Si se cambia el script, correr todas desde la raíz del repositorio de
  skills (unos 8 minutos):

  ```
  node --test ciclo-verificado/scripts/ciclo.test.mjs ciclo-verificado/scripts/metricas.test.mjs "ciclo-verificado/scripts/pruebas-verificador*/**/*.test.mjs"
  ```

  Lanzarlas con `con-limite` y la salida a un log: son una suite completa.
  Usan agentes falsos
  (`scripts/pruebas/agy-falso.mjs`, `claude-falso.mjs` y
  `opencode-falso.mjs`, elegidos con `CICLO_AGY`, `CICLO_CLAUDE` y
  `CICLO_OPENCODE`); `CICLO_POLL_CUOTA_MS` acorta la espera
  entre lecturas de cuota. Para el presupuesto, `CICLO_ESTADO_CUOTA` apunta a
  un archivo de estado temporal y `CICLO_AHORA_MS` fija la hora: ninguna
  prueba escribe en `estado/`. `CICLO_CANDADO_ESPERA_MS` y
  `CICLO_CANDADO_EXPIRA_MS` acortan las esperas del candado.
- Ninguna línea de un archivo de prueba del script empieza con `fit(`,
  `fdescribe(`, `ftest(` ni `<algo>.only(`: un bloque que cambie ese archivo
  sacaría una señal `foco` y volvería con un hallazgo bloqueante. Las
  pruebas de las señales arman esos textos dentro de comillas.
- **Toda prueba que lance el script debe aislar dos cosas:**
  - `CICLO_CUPO_NAN` apunta a un archivo del directorio temporal de la
    prueba. Si no, con un par de NaN el script lee el `estado/cupo-nan.json`
    real, saca la key de Juan y consulta NaN de verdad. Las pruebas del cupo
    usan además `CICLO_NAN_URL` (un servidor falso) y
    `CICLO_TIMEOUT_CUPO_NAN_MS`.
  - `CICLO_PROCESOS_CMD: 'ninguno'` apaga el observador de procesos. Con él
    encendido, cada turno arranca un PowerShell que consulta los procesos
    cada segundo, y una suite entera agotó la memoria (07-12-2026). Las
    pruebas del cierre de procesos lo piden explícitamente, con un
    observador falso (`CICLO_PROCESOS_CMD` apuntando a un `.mjs`) y
    `CICLO_POLL_PROCESOS_MS`.
  El ayudante `ejecutarCiclo` de `ciclo.test.mjs` ya pone los dos; una
  carpeta `pruebas-verificador-*` nueva los tiene que poner en su propio
  lanzamiento.
- Una prueba cuyo agy falso toca git corre el script con `cwd` fuera de todo
  repositorio: el script también llama a agy desde su carpeta actual (para
  `agy usage`), y la prueba C8 llegó a cambiar la rama del repositorio
  desde donde se corrían las pruebas.
- El cupo de NaN se mira una vez, al empezar el bloque, y los bloques en
  paralelo no reservan nada: un bloque que arranca con poco más del margen
  puede terminar por debajo. El margen (5 %) existe para absorber eso; si el
  cupo se acaba a media corrida, el turno escala `SIN_CUOTA`. La consulta
  de uso va por fechas: el día de la renovación cuenta también las horas
  previas a la hora de renovación, y el error va hacia el lado de usar
  Claude.
- Con agy, el presupuesto de Gemini se decide una vez por bloque, con un
  costo estimado: un bloque que gasta más que `costoEstimadoBloque` puede pasar el presupuesto
  del día. Mientras un bloque corre, lo que ya gastó cuenta dos veces (en lo
  gastado hoy y en su reserva); el error va hacia el lado de usar Claude. Si
  Gemini se usa fuera del ciclo (Carbon, agy a mano) antes de la primera
  lectura del día, ese gasto no cuenta para el día; por eso un hook corre
  `--presupuesto` al abrir cada sesión.
- Si un proceso muere con el candado tomado y dos ciclos lo encuentran
  abandonado en el mismo instante, los dos pueden entrar a la vez. Es muy
  improbable y lo peor que pasa es una reserva que no se cuenta.
- El verificador de Claude Code corre con `--permission-mode auto`: si el
  clasificador le niega un comando, debe decirlo en su veredicto. Los
  archivos que toca los sigue controlando el script.
- Al terminar un turno, el script cierra todo navegador headless huérfano que
  nació durante el turno, sin poder saber de qué ciclo es: el perfil de
  Playwright va en `%TEMP%`, no en el repositorio. Por eso dos bloques con
  pruebas e2e no corren en paralelo, aunque vayan en worktrees distintos.
- Un ciclo interrumpido no se retoma: se relanza el bloque.
- Las pruebas del verificador solo cuentan en la prueba final si
  `comandoPrueba` las incluye.
- `criterios.md` no puede llevar llaves dobles (`{{`): el script lo copia en
  la plantilla del verificador y lo toma por un marcador sin reemplazar
  (termina en `ERROR` de configuración sin lanzar agentes). Para nombrar un
  marcador, describirlo ("CYTOSCAPE_JS entre llaves dobles").
  `instruccion.md` sí puede, porque va por ruta.
