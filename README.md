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

## Por qué

- **Quien escribe no se revisa a sí mismo.** El bloque lo escribe un modelo,
  lo verifica otro y el PR lo revisa un tercero, para que ninguna revisión
  comparta los puntos ciegos de quien escribió.
- **Los verificadores se midieron antes de elegirlos.** En una prueba con
  errores sembrados (06-12-2026), DeepSeek atrapó 9 de 10, como Opus, y GLM
  8 de 10.
- **El orquestador no revisa cada ronda.** Escribe los criterios, lanza el
  ciclo y lee el resultado; solo atiende lo que escala.

## In English

These are Juan Fierro's own skills for Claude Code: they organize how a code
change is carried out, from the issue to the merged pull request, with one
agent implementing a block of work and another one, running a different model,
testing it against acceptance criteria written beforehand. `ciclo-verificado`
runs that loop with a script, `planificacion-por-etapas` keeps the plans and
the reports in a `planificacion/` folder outside the repository, `depurar`
finds the cause of a bug, `interrogar` interviews you before a plan, and the
git hooks in `hooks/` keep `main` and `master` from being changed or pushed
directly.

The docs are in Spanish, for a personal workflow, and cite a global `CLAUDE.md`
and `~/.claude/referencias/` files not in this repository: read and adapt them.

## Las skills

| Skill | Para qué sirve |
|---|---|
| [ciclo-verificado](ciclo-verificado/SKILL.md) | Un bloque de trabajo lo implementa un agente y lo prueba otro, de otro modelo, contra criterios de aceptación; un script corre el ciclo completo. |
| [planificacion-por-etapas](planificacion-por-etapas/SKILL.md) | Organiza cada pedido como una etapa con su plan, sus bloques, sus logs y su reporte en `planificacion/`, fuera del repositorio. |
| [depurar](depurar/SKILL.md) | Busca la causa de un bug, de una prueba que falla o de algo que se volvió lento, con un comando que falla con ese bug, en un worktree temporal. |
| [interrogar](interrogar/SKILL.md) | Entrevista por rondas, cada pregunta con su respuesta recomendada, hasta que no quede nada asumido antes de planear. |
| Ganchos de git ([hooks/](hooks/README.md)) | Impiden que `main` y `master` se muevan o reciban empujes desde una sesión de Claude Code: todo cambio va en una rama y llega por un PR. |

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
  el bloque intentando romperlo, solo escribe en su carpeta de pruebas y
  devuelve un veredicto en JSON.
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
  corrección sigue habiendo cambios, y de inmediato, sin gastar rondas, si
  cambió `HEAD` o si un agente tocó archivos que no le tocaban. El bloque
  termina con código 0 (`APROBADO`), 1 (`ESCALADO`) o 2 (`ERROR` de
  configuración).
- **Antes del PR**: se fusionan los worktrees, se corren todas las pruebas,
  el lint y el build, y el PR lo revisa un modelo distinto del que implementó
  y del que verificó.

## Instalación

Clona el repositorio en la carpeta de skills de Claude Code:

```sh
git clone https://github.com/JuanFierro15/claude-skills.git ~/.claude/skills
```

Activa los ganchos de git como `core.hooksPath` global:

```sh
git config --global core.hooksPath "$HOME/.claude/skills/hooks/git"
```

Para desactivarlos: `git config --global --unset core.hooksPath`.

Requisitos de `ciclo-verificado`:

- Node.js (probado con la versión 24).
- El repositorio [procesos](https://github.com/JuanFierro15/procesos) clonado
  en `~/.claude/herramientas/procesos`: de ahí sale `con-limite.mjs`, con el
  que se lanzan los ciclos y los comandos largos.
- OpenCode o Claude Code como motores de los agentes. agy es opcional: sirve
  para quien no tiene cupo en OpenCode.

## Antes de usarlas

Están escritas en español y para un flujo de trabajo personal, no como un
producto. Citan un `CLAUDE.md` global y archivos de `~/.claude/referencias/`
que no están en este repositorio, y dan por hechas carpetas y herramientas de
ese entorno. Lo razonable es leerlas, entender la idea y adaptarlas a tu propio
flujo antes de usarlas.

## Pruebas

Las pruebas del script del ciclo se corren desde la raíz del repositorio de
skills, y tardan unos 40 minutos (37 el 14-12-2026):

```sh
node --test ciclo-verificado/scripts/ciclo.test.mjs ciclo-verificado/scripts/metricas.test.mjs "ciclo-verificado/scripts/pruebas-verificador*/**/*.test.mjs"
```

## Estructura del repositorio

```
claude-skills/
├── ciclo-verificado/          el ciclo verificado, sus plantillas y su script
├── planificacion-por-etapas/  la estructura de planificación
├── depurar/                   buscar la causa de un bug
├── interrogar/                la entrevista antes de planear
└── hooks/                     los ganchos de git
```

## Licencia

MIT. Ver [LICENSE](LICENSE).
