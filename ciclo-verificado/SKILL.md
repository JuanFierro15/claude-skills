---
name: ciclo-verificado
description: "Usar en cualquier proyecto de Juan cada vez que se delega un bloque que escribe o corrige código, pruebas, docs o config del repositorio, a agy o (sin presupuesto de Gemini) a Claude Code: lo ejecuta como un par implementador + verificador independiente (Hydrogen o Neon con Sonnet de Claude Code; Sonnet con Opus si no hay presupuesto de Gemini) con criterios de aceptación, en un ciclo automático (implementar, verificar, corregir) que corre un script que elige el par según el presupuesto del día, y solo escala al orquestador lo que no converge."
---

# Ciclo verificado

Cada bloque delegado (a agy o a Claude Code) lo prueba otro agente,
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
  fuera del ciclo. El arreglo va como bloque del ciclo, salvo que sea un
  cambio trivial de una o dos líneas que hace Opus.

## Roles

| Rol | Quién | Qué hace |
|---|---|---|
| Orquestador | Opus (o la sesión interactiva de agy) | Plan, criterios, `ciclo.json`, lanzar, leer resultados, revisión dirigida, commits |
| Implementador | agy, con el modelo de la tabla de delegación; Sonnet de Claude Code sin presupuesto de Gemini | Implementa con `instruccion.md`; corrige con los hallazgos |
| Verificador | Sonnet de Claude Code, que el script lanza con `claude -p` (ver abajo); Opus cuando implementa Sonnet | Prueba contra los criterios intentando romperlo; solo escribe en su carpeta de pruebas; devuelve un veredicto JSON |
| Script | `scripts/ciclo.mjs` | Corre el ciclo, elige el par según el presupuesto de Gemini, controla git y archivos, confirma la prueba con el código de salida |

Modelos del par (desde el 02-12-2026, agy 1.5.22 y Claude Code 2.1; el
respaldo, desde el 03-12-2026):

| Bloque | Par principal: implementador (agy) | Par principal: verificador (Claude Code) | Respaldo, sin presupuesto de Gemini (Claude Code) |
|---|---|---|---|
| Mecánico: docs, CSS, textos, config, cambios con receta exacta | `gemini-4-hydrogen-medium` | Sonnet `medium` | Sonnet `medium` implementa, Opus `medium` verifica |
| Normal: implementar y escribir pruebas | `gemini-4-hydrogen-high` | Sonnet `high` | Sonnet `high` implementa, Opus `high` verifica |
| Delicado: alto riesgo o lógica enredada (ver el `CLAUDE.md` global) | `gemini-4-neon-high` | Sonnet `high` | Sonnet `high` implementa, Opus `high` verifica |

- En el par principal, el verificador es de otra familia que el
  implementador, para no compartir sus puntos ciegos. En el respaldo son
  dos modelos distintos de la misma familia, y Carbon sigue siendo la otra
  familia en la revisión del PR. El script rechaza un par con el mismo motor
  y modelo.
- **Presupuesto diario de Gemini** (ver "Reparto de cuota" en el `CLAUDE.md`
  global) = (lo que queda de la semanal − `reservaRevision`) ÷ días que
  faltan para que se renueve.
  - Con `respaldo` en `ciclo.json`, el script lo evalúa al empezar el
    bloque: suma lo gastado hoy, lo que reservaron los bloques en curso y el
    costo estimado de este bloque (`costoEstimadoBloque`). Si no alcanza,
    corre el bloque entero con el respaldo; si alcanza, deja su reserva hasta
    terminar, para que los bloques en paralelo no se pasen entre todos.
  - Todo bloque nuevo lleva `respaldo`. Sin él, el bloque no cuenta en el
    presupuesto del día (el log lo dice).
  - `node scripts/ciclo.mjs --presupuesto [--costo <fracción>]` muestra el
    presupuesto del día, lo reservado y los bloques en curso sin lanzar nada.
    Un hook lo corre al abrir cada sesión de Claude Code.
- Pendiente de medir (03-12-2026): en el primer bloque con el respaldo, Opus
  verificando costó 1,90 USD y Sonnet implementando 0,54 (3,5 veces). Con
  tres o cuatro bloques más con el respaldo, Opus compara los `consumo` de
  sus `resultado.json` y le propone a Juan si conviene cambiar ese par.
- Por qué Sonnet de Claude Code: el verificador lee tanto como el
  implementador y se llevaba del 76 al 89 % del gasto de Gemini de cada
  bloque. Con Sonnet, Gemini solo paga al implementador; Sonnet gasta la
  cuota del plan de Claude de Juan, que es aparte. Sonnet *dentro de agy* no
  sirve: su cuota es unas diez veces menor.
- No se baja el effort del implementador para ahorrar: una ronda de corrección
  cuesta como la pasada inicial o más, y el razonamiento es apenas del 1 al
  15 % de los tokens de un turno. Nunca `xhigh`.

## 1. Escribir los criterios (`criterios.md`)

Los criterios son el contrato: el verificador revisa lo que dicen, así que un
caso que no esté ahí no lo prueba nadie con obligación de hacerlo.

- Uno por ítem, con id al inicio de la línea: `- C1: <qué debe pasar>`. Los
  ids no se repiten. Debajo, con sangría, `Cómo comprobarlo: <prueba, comando o
  revisión>` cuando no sea obvio.
- Comprobables: "con la clave equivocada devuelve 401 y no crea sesión", nunca
  "el login funciona".
- Incluyen los casos para romperlo: valor límite exacto, segundo y último
  elemento, repetir la acción, fallo de red, datos de otro usuario y otro rol.
- Un bloque visual lleva un criterio con revisión headless o captura.
- Un bloque que cambia archivos de interfaz (HTML, CSS o SCSS, plantillas de
  componentes) lleva además un criterio con el detector de impeccable
  (`~/.claude/skills/impeccable/scripts/impeccable`). No usa modelo: cuesta
  casi nada y atrapa lo que las pruebas no ven (contraste, texto gris sobre
  color, tamaños). Desde el 07-12-2026.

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
- C2: Con la clave equivocada devuelve 401 y no crea sesión.
- C3: Un correo de 255 caracteres se acepta y uno de 256 devuelve 422.
- C4: El quinto intento fallido seguido devuelve 401 y el sexto devuelve 429.
- C5: Con la sesión de otro usuario, GET /perfil/<id> devuelve 403.
```

Los mismos criterios van en el `PLAN.md` (verificación del bloque) y dentro de
`instruccion.md`, para que el implementador sepa qué se le va a exigir.

## 2. Preparar el bloque

En la carpeta del bloque (`planificacion/etapas/<n>/bloques/<id>-<nombre>/`):

- `instruccion.md`: como dice `planificacion-por-etapas` (`base.md` +
  `tarea.md`), empieza con `[MODO EJECUTOR]` y trae los criterios.
- `criterios.md`.
- `ciclo.json`:

```json
{
  "repo": "C:/ruta/al/checkout-o-worktree",
  "implementador": "gemini-4-hydrogen-high",
  "verificador": { "motor": "claude", "modelo": "sonnet", "effort": "high" },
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
| `implementador` | sí | Modelo de agy según la tabla "Modelos del par". Un texto es un modelo de agy |
| `verificador` | sí | `{ "motor": "claude", "modelo": "sonnet", "effort": "high" }` (`"medium"` en bloques mecánicos), salvo que el proyecto diga otra cosa. Cualquier rol acepta un texto (agy) o un objeto `{ motor, modelo, effort }` con `motor` `agy` o `claude`; `effort` solo vale con `claude`. Nunca el mismo motor y modelo que el implementador |
| `respaldo` | no (sin respaldo) | Par de Claude Code para cuando no hay presupuesto de Gemini: `{ "implementador": <rol>, "verificador": <rol> }`, los dos con `motor` `claude` y modelos distintos (ver "Modelos del par"). Sin él, el script se comporta como antes del 03-12-2026 |
| `reservaRevision` | no (0.15) | Fracción de la semanal de Gemini (mayor que 0 y menor que 1) reservada para revisar PR: el presupuesto diario no la toca |
| `costoEstimadoBloque` | no (0.02) | Fracción de la semanal de Gemini (mayor que 0 y menor que 1) que se estima que gasta el bloque. Se suma al decidir el par y queda reservada mientras corre. Subirla en bloques grandes con Neon: el de las reservas gastó 0,037 (03-12-2026) |
| `permitidos` | sí | Globs relativos al repo (`*` dentro de una carpeta, `**` a cualquier profundidad). Incluye todo archivo que un criterio obliga a tocar, como una prueba existente que hay que ajustar: si falta, el bloque escala `FUERA_DE_PERMITIDOS` después de hacer todo el trabajo, y la pasada se paga dos veces (le pasó al primer bloque del presupuesto, el 03-12-2026) |
| `pruebasVerificador` | no (`null`) | Carpeta del verificador. El implementador no la puede tocar y el verificador no puede tocar nada fuera de ella |
| `comandoPrueba` | sí | Lo corre el script cuando el verificador aprueba. Debe incluir las pruebas del verificador y terminar solo (nada de modo watch) |
| `ignorar` | no (`[]`) | Globs que los controles de archivos no miran: artefactos que generan las pruebas y que el proyecto no tiene en `.gitignore` (`coverage/**`, `test-results/**`) |
| `maxCorrecciones` | no (2) | Rondas de corrección antes de escalar |
| `timeoutMinutos` | no (60) | Límite por turno de agente y para `comandoPrueba` |
| `cuotaMinima` | no (0.1) | Fracción de cuota de agy (mayor que 0 y menor que 1) por debajo de la cual el script no lanza un turno de agy |
| `esperaCuotaMaxMinutos` | no (300) | Cuánto espera, como máximo, a que se renueve la cuota de 5 h antes de escalar `SIN_CUOTA` |
| `permisosAgy` | no (sin lista) | Ruta al JSON con los comandos que agy puede correr en el bloque. Relativa a la carpeta del bloque, o absoluta. Ver "Permisos de agy" |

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
node "$HOME/.claude/skills/ciclo-verificado/scripts/ciclo.mjs" <carpeta-del-bloque>
```

- En segundo plano, un proceso por bloque. Termina con código 0 (`APROBADO`),
  1 (`ESCALADO`) o 2 (`ERROR` de configuración: no lanzó ningún agente).
- Implementador y verificador se turnan, así que cada ciclo ocupa la memoria de
  un solo agente: lanzar tantos ciclos como permita la regla de memoria
  (500 MB por agente).
- Dos ciclos nunca comparten checkout: si corren en paralelo sobre el mismo
  repositorio, cada uno va en su worktree. Si compartieran, los controles de
  archivos atribuirían los cambios de uno al otro.
- El script controla `HEAD` en cada turno; no hace falta anotarlo a mano.

## 4. Qué hace el script

1. Valida la configuración (sin lanzar nada si algo falta).
2. Si hay `respaldo` y el par principal usa agy, elige el par con la primera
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
   de cada turno. `agy usage` nunca lo lleva.
4. Controla que `HEAD` y la rama no cambiaron y que el implementador solo tocó
   archivos de `permitidos`, fuera de `pruebasVerificador`.
5. Genera `verificacion.md` desde `plantillas/verificador.md` y lanza al
   verificador con el esquema `esquemas/veredicto.json`. Con motor `claude`
   usa `claude -p --model <modelo> --effort <effort> --permission-mode auto
   --output-format json --append-system-prompt <modo ejecutor> --json-schema
   <esquema>`. El modo ejecutor le dice que no delegue, que no use git para
   escribir y que no pregunte.
6. Controla que el verificador solo tocó su carpeta.
7. Decide `CAMBIOS` si el veredicto es `CAMBIOS`, si algún criterio no se
   cumple o si hay un hallazgo bloqueante. Si aprueba, corre `comandoPrueba`:
   el "pasó" lo confirma el código de salida, no el modelo. Si la prueba falla
   o no termina en `timeoutMinutos`, vuelve como hallazgo.
8. Con `CAMBIOS` escribe `hallazgos-r<n>.md`, retoma al mismo implementador
   (`--conversation`) y después al mismo verificador (`--resume` en Claude
   Code) con `reverificacion-r<n>.md`: vuelve a comprobar solo los criterios
   que fallaron (y los de los hallazgos bloqueantes), revisa el diff de los
   archivos que cambió la ronda y corre `comandoPrueba`. Si la corrección
   rompió otro criterio, lo reporta. Los criterios que no revisó conservan el
   resultado de la ronda anterior. Hasta `maxCorrecciones`.
9. Escribe `resultado.json` e imprime el resumen.

Escala de inmediato, sin gastar rondas, si `HEAD` cambia, si un agente toca
archivos que no le tocan, si se acaba la cuota, si agy niega una acción
(`denied_actions` no vacío), o si el verificador no devuelve un veredicto
válido tras un reintento.

## 5. Leer el resultado

`resultado.json` trae `estado`, `codigo`, `motivo`, `correcciones`,
`criterios` (con evidencia), `detalles` (hallazgos no bloqueantes),
`hallazgosPendientes`, los archivos que cambió cada agente, la prueba final,
los ids de conversación y, al final, cinco campos para medir el gasto por
bloque, más `permisosAgy` (la ruta resuelta del archivo, o `null` sin él):

- `modelos`: `{ implementador, verificador }` como `agy:<modelo>` o
  `claude:<modelo>@<effort>`.
- `consumo`: un elemento por turno con `turno`, `motor`, `modelo`,
  `effort`, `estado`, `tokensEntrada`, `tokensCache`, `tokensSalida`,
  `costoUsd` (solo Claude Code: lo de ese turno, aunque retome la sesión),
  `duracionSegundos` y `accionesNegadas`: en turnos de agy, la lista
  `denied_actions` de su salida (`[]` si no la trae), y en turnos de Claude
  Code, `null`. En la prueba de humo del 02-12-2026, Sonnet `medium`
  verificó un bloque mínimo por unos 0,33 USD de precio de lista: 0,28 en
  r0 (61k tokens de contexto base) y 0,05 en la reverificación.
- `cuotaGemini`: `{ inicio, fin }`, cada uno `{ semanal, cincoHoras }` con la
  fracción que quedaba (`null` si no se pudo leer o si el par principal no
  usa agy; con el respaldo se sigue leyendo, aunque no corra ningún turno de
  agy).
- `parUsado`: `"principal"` o `"respaldo"` (`null` si terminó en error de
  configuración).
- `presupuestoGemini`: `{ presupuestoDia, gastadoHoy, reservado, costoEstimado, disponible, motivo }`
  con lo que decidió el par, o `null` si no se evaluó (sin `respaldo`, o el
  par principal no usa agy).

- **`APROBADO`:** anotar en `INDICE-BLOQUES.md` (veredicto y correcciones). Los
  `detalles` baratos se arreglan en la misma entrega.
- **`ESCALADO`**, según `codigo`:
  - `NO_CONVERGE`: leer los hallazgos pendientes. Si el criterio exigía algo
    equivocado, corregirlo y relanzar. Si es una decisión de Juan,
    consultarle. Si no, subir un escalón y relanzar el bloque con un
    `retoma.md`:

    | Implementaba | Siguiente par |
    |---|---|
    | Hydrogen `medium` | Hydrogen `high` con Sonnet `high` |
    | Hydrogen `high` | Neon `high` con Sonnet `high` |
    | Sonnet `medium` (respaldo) | Sonnet `high` con Opus `high` |
    | Neon `high` o Sonnet `high` | Opus `high` implementa y Sonnet `high` verifica, los dos en Claude Code |
    | Opus `high` | Lo toma el orquestador o se consulta a Juan |

    Al relanzar, el escalón del par principal vuelve a pasar por el
    presupuesto. Si no alcanza, el script usa el respaldo, que es el escalón
    de Claude Code equivalente.
  - `HEAD_CAMBIO`, `FUERA_DE_PERMITIDOS`, `TOCO_PRUEBAS_VERIFICADOR`,
    `VERIFICADOR_FUERA_DE_CARPETA`: parar, revisar el diff y, si hubo commit,
    avisar a Juan.
  - `SIN_CUOTA`: el `motivo` dice qué cuota se acabó y, si es de agy,
    cuándo se renueva. Todos los Gemini comparten cuota, así que pasar a
    otro Gemini no sirve.
    - Si se acabó la de agy, relanzar con el respaldo de Claude Code. El
      trabajo hecho sigue en el árbol: anteponer un `retoma.md` a la
      instrucción que lo diga.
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
  - `VEREDICTO_INVALIDO`, `TIEMPO_AGOTADO`, `AGY_NO_DISPONIBLE`,
    `CLAUDE_NO_DISPONIBLE`, `SIN_CONVERSACION`: relanzar una vez; si se
    repite, verificar a mano o avisar a Juan.
  - `ERROR_INTERNO`: el script falló (por ejemplo, git dejó de responder).
    Revisar `git status` y el diff antes de relanzar.

## 6. Antes del PR

1. Fusionar los worktrees (`--no-ff`) y correr todas las pruebas, lint y build
   sobre el resultado. Es casi gratis y atrapa lo que ningún verificador ve: la
   integración entre bloques y las regresiones fuera de ellos.
2. Revisión dirigida del orquestador, no línea por línea:
   - los `resultado.json` de cada bloque;
   - los puntos donde se conectan los bloques (contratos front/back, tipos
     compartidos, migraciones);
   - lo de alto riesgo, a fondo (datos persistidos, seguridad, RLS,
     concurrencia, despliegue);
   - lo que ningún criterio cubría.
3. Decidir si las pruebas del verificador se quedan en el repositorio (van en
   el commit del bloque) o se borran.
4. Para fusionar, la revisión del PR por Carbon sigue igual: un modelo
   distinto del que implementó (Hydrogen, Neon o Sonnet) y del que verificó
   (Sonnet u Opus).
   - Va con encargo acotado (ver la regla de revisión del PR en el
     `CLAUDE.md` global).
   - Sale de la reserva de Gemini (`reservaRevision`), así que se puede
     revisar aunque el presupuesto del día esté agotado.

"Todo el código se revisa antes del PR" se cumple así: el verificador lee y
prueba cada bloque, y el orquestador revisa lo que el verificador no ve.

## Límites conocidos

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
- El script tiene sus pruebas en `scripts/ciclo.test.mjs`, y las de los
  verificadores que aprobaron sus cambios en las carpetas
  `scripts/pruebas-verificador*/` (una por bloque). Si se cambia el script,
  correr todas desde la raíz del repositorio de skills (unos 5 minutos):

  ```
  node --test ciclo-verificado/scripts/ciclo.test.mjs "ciclo-verificado/scripts/pruebas-verificador*/**/*.test.mjs"
  ```

  Usan agentes falsos
  (`scripts/pruebas/agy-falso.mjs` y `claude-falso.mjs`, elegidos con
  `CICLO_AGY` y `CICLO_CLAUDE`); `CICLO_POLL_CUOTA_MS` acorta la espera
  entre lecturas de cuota. Para el presupuesto, `CICLO_ESTADO_CUOTA` apunta a
  un archivo de estado temporal y `CICLO_AHORA_MS` fija la hora: ninguna
  prueba escribe en `estado/`. `CICLO_CANDADO_ESPERA_MS` y
  `CICLO_CANDADO_EXPIRA_MS` acortan las esperas del candado.
- Una prueba cuyo agy falso toca git corre el script con `cwd` fuera de todo
  repositorio: el script también llama a agy desde su carpeta actual (para
  `agy usage`), y la prueba C8 llegó a cambiar la rama del repositorio
  desde donde se corrían las pruebas.
- El presupuesto se decide una vez por bloque, con un costo estimado: un
  bloque que gasta más que `costoEstimadoBloque` puede pasar el presupuesto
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
- Un ciclo interrumpido no se retoma: se relanza el bloque.
- Las pruebas del verificador solo cuentan en la prueba final si
  `comandoPrueba` las incluye.
- `criterios.md` no puede llevar llaves dobles (`{{`): el script lo copia en
  la plantilla del verificador y lo toma por un marcador sin reemplazar
  (termina en `ERROR` de configuración sin lanzar agentes). Para nombrar un
  marcador, describirlo ("CYTOSCAPE_JS entre llaves dobles").
  `instruccion.md` sí puede, porque va por ruta.
