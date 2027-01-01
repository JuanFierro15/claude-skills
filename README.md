# Skills para Claude Code

Skills propias para Claude Code que organizan cómo se trabaja un cambio de
código, de la issue al PR fusionado: un agente implementa el bloque y otro, de
otro modelo, lo prueba contra criterios escritos antes de empezar. Son las
skills con las que Juan Fierro trabaja sus proyectos.

El flujo completo se ve en el
[recorrido animado](https://claude.ai/artifact/2VPsShMSL8hGT7t1PvMtp7):
un mapa, al estilo de una línea de metro, que sigue una issue de ejemplo por
nueve escenarios (todo a la primera, el verificador pide cambios, el bloque no
converge, etc.) y explica cada paso.

Dos palabras que se repiten: un **bloque** es una unidad de trabajo chica
(una función, sus pruebas, un documento) con sus criterios de aceptación, y el
**orquestador** es la sesión principal de Claude Code, que planea, lanza los
bloques y lee sus resultados.

## Por qué

- **Quien escribe no se revisa a sí mismo.** El bloque lo escribe un modelo y
  lo verifica otro distinto, y el PR lo revisa un tercero. Con el par
  principal (DeepSeek y GLM) y el revisor del PR son tres familias de modelos,
  para que ninguna revisión comparta los puntos ciegos de quien escribió; con
  el respaldo de Claude Code, implementador y verificador son de la misma
  familia.
- **Los modelos se midieron antes de elegirlos.** En una prueba con errores
  sembrados (06-12-2026), verificando, DeepSeek atrapó 9 de 10, como Opus, y
  GLM 8 de 10. Aun así, DeepSeek implementa y GLM verifica: implementando,
  DeepSeek entregó 3 de 3 bloques y GLM 2 de 3.
- **El orquestador no revisa cada ronda.** Escribe los criterios, lanza el
  ciclo y lee el resultado; solo atiende lo que escala.

## In English

These are Juan Fierro's own skills for Claude Code: they organize how a code
change is carried out, from the issue to the merged pull request, with one
agent implementing a block of work and another one, running a different model,
testing it against acceptance criteria written beforehand. `ciclo-verificado`
runs that loop with a script, `planificacion-por-etapas` keeps the plans and
the reports in a `planificacion/` folder outside the repository, `depurar`
finds the cause of a bug, `interrogar` interviews you before a plan,
`sitios-cliente` takes a client's website from the brief to a published demo,
`videos-promocionales` builds short vertical promo videos from code, and the
git hooks in `hooks/` keep a Claude Code session from changing or pushing
`main` and `master` directly.

The docs are in Spanish, for a personal workflow, and cite a global `CLAUDE.md`
and `~/.claude/referencias/` files not in this repository: read and adapt them.

## Las skills

| Skill | Para qué sirve |
|---|---|
| [ciclo-verificado](ciclo-verificado/SKILL.md) | Un bloque de trabajo lo implementa un agente y lo prueba otro, de otro modelo, contra criterios de aceptación; un script corre el ciclo completo. |
| [planificacion-por-etapas](planificacion-por-etapas/SKILL.md) | Organiza cada pedido como una etapa con su plan, sus bloques, sus logs y su reporte en `planificacion/`, fuera del repositorio. |
| [depurar](depurar/SKILL.md) | Busca la causa de un bug, de una prueba que falla o de algo que se volvió lento, con un comando que falla con ese bug, en un worktree temporal. |
| [interrogar](interrogar/SKILL.md) | Entrevista por rondas, cada pregunta con su respuesta recomendada, hasta que no quede nada asumido antes de planear. |
| [sitios-cliente](sitios-cliente/SKILL.md) | Lleva el sitio de un cliente del brief a la demo publicada: orden de los pasos, bloques ya definidos y revisión del encargo. Usa una plantilla y un portafolio privados, así que fuera de este equipo sirve como ejemplo. |
| [videos-promocionales](videos-promocionales/SKILL.md) | Hace videos verticales de promoción con código, del guion al archivo exportado: historia con el producto en uso, escenas 3D, subtítulos, voz y sonido, los créditos de cada material y una medición del ritmo y del volumen. |
| Ganchos de git ([hooks/](hooks/README.md)) | Impiden que una sesión de Claude Code mueva `main` o `master` a un commit que no está en el remoto o los empuje: todo cambio va en una rama y llega por un PR. Sus límites están en su README. |

## Cómo funciona el ciclo verificado

Cada bloque delegado (código, pruebas, documentos del repositorio o
configuración) lleva sus criterios de aceptación escritos antes de empezar, y
cada criterio dice qué debe pasar y, cuando hace falta, qué no puede pasar.

```
criterios.md + instruccion.md
        |
        v
  implementador  ------>  verificador de otro modelo
        ^                        |
        |  hallazgos-r<n>.md     | CAMBIOS
        +------------------------+
                    | aprueba
                    v
        comandoPrueba (el código de salida decide)
```

- **Implementador y verificador son modelos distintos**: el verificador prueba
  el bloque intentando romperlo, devuelve un veredicto en JSON y solo deja
  cambios en su carpeta de pruebas (para comprobar que cada rama nueva o
  cambiada tiene una prueba, la quita por un momento y después restaura el
  archivo).
- **El script corre el ciclo**: valida la configuración, lanza al
  implementador con `instruccion.md`, controla que `HEAD` y la rama no cambien
  y que solo se toquen los archivos permitidos, genera `verificacion.md`,
  lanza al verificador y revisa las señales de pruebas debilitadas.
- **Las correcciones vuelven al mismo implementador**, en su misma conversación,
  con los hallazgos; después el mismo verificador comprueba solo los criterios
  que fallaron, el diff de la ronda y la prueba final. Hay un número máximo de
  rondas de corrección.
- **La prueba final no la decide un modelo**: el script corre `comandoPrueba` y
  el "pasó" lo confirma el código de salida. Si la prueba falla o no termina en
  el tiempo límite, vuelve como hallazgo.
- **Escala al orquestador lo que no converge**: si tras las rondas de
  corrección sigue habiendo cambios, y de inmediato, sin gastar rondas, en
  casos como estos: cambió `HEAD`, un agente tocó archivos que no le
  tocaban, se acabó una cuota, un motor no arrancó o el verificador no
  devolvió un veredicto válido. La lista completa, con qué hacer en cada
  caso, está en la sección 5 de su `SKILL.md`. El bloque
  termina con código 0 (`APROBADO`), 1 (`ESCALADO`) o 2 (`ERROR` de
  configuración).
- **Antes de fusionar el PR**: se fusionan los worktrees, se corren el lint,
  el build y la suite completa (en el CI, si el repositorio tiene), y el PR lo
  revisa un modelo distinto del que implementó y del que verificó (quién
  revisa, cuándo corre la suite y cómo se lanza está en
  [revision-pr.md](ciclo-verificado/referencia/revision-pr.md)).

## Instalación

Los comandos son para una terminal tipo Unix (en Windows, Git Bash). Clona el
repositorio en la carpeta de skills de Claude Code:

```sh
git clone https://github.com/JuanFierro15/claude-skills.git ~/.claude/skills
```

Si ya tienes skills en `~/.claude/skills`, `git clone` no escribe en una
carpeta con contenido: clónalo en otra carpeta y copia las skills que quieras,
y `hooks/` si vas a activar los ganchos.

Activa los ganchos de git como `core.hooksPath` global:

```sh
git config --global core.hooksPath "$HOME/.claude/skills/hooks/git"
```

Ese comando reemplaza el `core.hooksPath` global que tengas (revísalo antes
con `git config --global core.hooksPath`). Para desactivarlos:
`git config --global --unset core.hooksPath`, que no restaura el valor
anterior.

El gancho de Claude Code que exige el CI en verde antes de fusionar se activa
aparte, en `~/.claude/settings.json`: ver
[hooks/README.md](hooks/README.md#gancho-de-claude-code-la-suite-completa-en-github).

Requisitos de `ciclo-verificado`:

- Node.js (probado con la versión 24).
- Los motores de los agentes. El par principal corre en OpenCode, con
  DeepSeek y GLM del proveedor NaN; necesita la key de NaN guardada en
  OpenCode y el archivo `ciclo-verificado/estado/cupo-nan.json`, que no viene
  en el repositorio (su formato está en
  [referencia/script.md](ciclo-verificado/referencia/script.md)). Sin ese
  archivo, sin cupo o si no se puede leer el uso de NaN, los bloques con
  `respaldo` corren en Claude Code (Opus implementa y Sonnet verifica). Ese es
  también el par de quien no tiene NaN. agy solo se usa para revisar PR
  ([referencia/revision-pr.md](ciclo-verificado/referencia/revision-pr.md)).
- Recomendado: el repositorio
  [procesos](https://github.com/JuanFierro15/procesos), clonado en
  `~/.claude/herramientas/procesos`. Su `con-limite.mjs` lanza el ciclo y, si
  se corta, cierra todos los procesos que dejó. Sin él, el ciclo se lanza
  directo, pero sus procesos hijos pueden quedar vivos.

Lo que **no** viene en este repositorio: el `AGENTS.md` de ejecutor de
OpenCode (no delegar, no hacer commits, no salir del repositorio) y la lista
`deny` de su `opencode.jsonc` (push, `reset --hard`, `clean`, borrados
recursivos, leer `.env`), los dos en `~/.config/opencode/`. El script igual
niega la web y la lectura fuera del repositorio, salvo la carpeta del bloque,
pero eso no cubre la terminal y OpenCode corre con `--auto`: escribe los
tuyos antes de lanzar un ciclo.

## Antes de usarlas

Están escritas en español y para un flujo de trabajo personal, no como un
producto. Citan un `CLAUDE.md` global y archivos de `~/.claude/referencias/`
que no están en este repositorio, y dan por hechas carpetas y herramientas de
ese entorno. Lo razonable es leerlas, entender la idea y adaptarlas a tu propio
flujo antes de usarlas.

## Pruebas

La suite completa corre en GitHub, en cada PR y en cada push a `main`
([ci.yml](.github/workflows/ci.yml)): todos los `*.test.mjs` del repositorio, en
Windows, repartidos en varios trabajos a la vez. Un archivo de pruebas nuevo
entra solo. El reparto lo hace [suite.mjs](.github/suite.mjs), y una parte en la
que no corre ninguna prueba falla.

En el PC van solo las pruebas de lo que cambió:

```sh
node --test ciclo-verificado/scripts/veredicto.test.mjs
```

La suite completa también se puede correr en el PC, desde la raíz del
repositorio (solo las del ciclo tardan unos 40 minutos; 37 el 14-12-2026):

```sh
SUITE_TAP=<carpeta-de-logs>/suite.tap npm test
```

La salida sigue en pantalla, y el `.tap` guarda además el código de salida de
cada archivo. Si un archivo falla sin ninguna prueba, su `exitCode` dice si al
proceso lo cerraron (`1`, sin señal) o si se cayó solo (un código grande, como
`3221225477`). En GitHub, el `.tap` de una parte que falla queda como artefacto
de la corrida.

En Linux varias pruebas fallan, porque suponen Windows. En GitHub corren ahí solo
las que cierran un árbol de procesos.

## Estructura del repositorio

```
claude-skills/
├── ciclo-verificado/          el ciclo verificado, sus plantillas y su script
├── planificacion-por-etapas/  la estructura de planificación
├── depurar/                   buscar la causa de un bug
├── interrogar/                la entrevista antes de planear
├── hooks/                     los ganchos de git y el de Claude Code
└── .github/                   el CI y el reparto de la suite
```

## Licencia

MIT. Ver [LICENSE](LICENSE).
