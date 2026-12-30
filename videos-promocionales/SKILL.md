---
name: videos-promocionales
description: "Usar al hacer, cambiar o revisar un video vertical de promoción de Pharos Dev o de un cliente (TikTok, Reels, Shorts, estados de WhatsApp): lleva del brief y el guion al video exportado, que cuenta una historia con el producto real en uso, escenas 3D que explican, subtítulos, voz y sonido, y mide que no quede lento, tapado ni bajo de volumen. No es para diseñar una página (eso es `impeccable`) ni para generar la voz."
---

# Videos promocionales

Videos verticales cortos, dinámicos y **profesionales**, hechos con código: un
`video.mjs` describe las escenas, el motor escribe `index.html` y HyperFrames lo
exporta. Repetir o cambiar un video es editar un archivo y volver a exportar.

Si el `CLAUDE.md`, el proyecto o Juan dicen otra cosa, mandan ellos. Anexos, que se
leen al llegar a ese paso:

- [referencia/ritmo.md](referencia/ritmo.md): el estilo aprobado, cómo se cuenta la
  historia y las recetas. **Se lee antes de escribir el guion y otra vez antes de armar.**
- [referencia/materiales.md](referencia/materiales.md): música, efectos,
  modelos y capturas, de dónde salen y con qué licencia. Se lee si falta un material.
- [HISTORIAL.md](HISTORIAL.md): de dónde salió cada regla. Se lee al cambiar una.

## El taller

El repositorio de esta skill es público, así que aquí solo están el método y el
motor. En el PC, fuera de cualquier repositorio, hay una carpeta de taller con:

| Qué | Para qué |
|---|---|
| `node_modules/` con `hyperframes`, `gsap`, `three` y `esbuild` | Exportar y armar las escenas 3D. La versión queda fija en su `package.json` |
| `.claude/skills/` de HyperFrames | Sus guías y su catálogo de unos 450 efectos. Solo se cargan al trabajar en el taller |
| `materiales/` | Música, efectos y modelos, con `sonidos.json` y `creditos.json` |
| Una carpeta por video | Creada con `nuevo.mjs` |

Dónde está y qué videos hay lo dice la memoria de la sesión. Hace falta `ffmpeg` en
el `PATH`; una terminal abierta antes de instalarlo no lo encuentra.

## El orden

| Paso | Qué | Quién decide |
|---|---|---|
| 1 | Brief y guion | Juan aprueba el guion, palabra por palabra |
| 2 | Voz, si lleva | Juan confirma el permiso de quien la prestó |
| 3 | Materiales | orquestador |
| 4 | Armar | orquestador |
| 5 | Revisar | el script y después el ojo |
| 6 | Entregar | Juan aprueba el video y decide si se publica |

### 1. Brief y guion

Lo que falte se pregunta en una sola ronda, cada pregunta con su respuesta
recomendada: qué se vende, a quién, qué tiene que hacer quien lo vea, dónde se
publica, si lleva voz y si dice el precio (en los videos de Pharos va el precio
vigente).

El guion es una tabla: segundo, lo que se oye, lo que se lee, lo que se ve y **qué
entiende la persona en esa escena que no sabía antes**. Una escena sin nada en esa
última columna se junta con otra o se quita. La estructura está en
[ritmo.md](referencia/ritmo.md), "El guion".

### 2. Voz

- Una voz hecha a partir de la grabación de una persona se usa solo con su permiso
  confirmado para ese uso. Si cambia de opinión, se deja de usar. Ni la voz ni sus
  muestras van a un repositorio ni a un servicio de internet.
- Cada frase va en su archivo, `assets/voz/<nombre>.wav`, y sus tiempos en
  `tiempos.json`: `[{ "nombre": "01", "dura": 2.18, "palabras": [["Hola", 0.0], …] }]`,
  con el segundo en que empieza cada palabra. Los da un transcriptor local.
- Las palabras se comprueban contra el guion: lo que dice y lo que se lee tienen que
  ser lo mismo. Una lista de frases que empiezan por «cuántos» o «quién» se genera de
  corrido y se parte después, porque sueltas suenan a pregunta.
- **Con voz, la voz manda el tiempo:** cada cosa entra en la palabra que la nombra
  (`W(frase, 'palabra')`). Sin voz, manda el pulso de la música.

### 3. Materiales

Se eligen de `materiales/` con el guion en la mano: un sonido discreto por acción y una
música con el ánimo del video. El protagonista es el producto: sus pantallas se graban
del producto real, con datos inventados, y van en `assets/` del video.

### 4. Armar

```bash
node ~/.claude/skills/videos-promocionales/scripts/nuevo.mjs <taller>/<video> --materiales <taller>/materiales
cd <taller>/<video>
node video.mjs                                          # escribe index.html y CREDITOS.md
../node_modules/.bin/hyperframes check --json > check.json
```

- Se parte del ejemplo de `video.mjs` y se cambia escena por escena. Las piezas:
  `mundo`, `subtitulo`, `aparato` (un celular o una tableta con grosor), `escena3d`,
  `encima`, `hito`, `sonar`, `musica`, `voz`, `material` y `anima`; los comentarios de
  `motor.mjs` y de `efectos.js` dicen qué recibe cada una.
- **La escena 3D** se escribe en `escena3d.mjs` del video, con three.js, y se ve en los
  mundos de fondo `transparent`. Cada cuadro sale solo del segundo que se pide: nada de
  `requestAnimationFrame`, `Math.random` ni sumarle algo al cuadro anterior, porque los
  cuadros se exportan en desorden y entre varios procesos. Todo modelo o textura pasa
  por `material()` y le llega en los `datos`: así sale su crédito.
- Antes de dibujar a mano un efecto con nombre (un chat, un contador, un mapa), se busca en el catálogo: `hyperframes catalog --query "<en inglés>" --json`.
- `index.html` no se edita: `video.mjs` lo vuelve a escribir.
- El motor se detiene si algo no cuadra (un material sin licencia, un archivo que
  falta, dos subtítulos montados, más de 6 s sin que entre nada nuevo, un segundo fuera del
  video). Se corrige el video, no se quita el control.
- En `check.json` se arregla todo `error` y todo `outside_safe_zone` de algo que haya
  que leer. `nested_structure_needs_subcomposition` se ignora: es sobre su editor. Con escena 3D salen
  tres errores más que son de three.js y también se ignoran (`Math.random`,
  `performance.now` y `requestAnimationFrame`): en la escena propia los frena el motor.

### 5. Revisar

```bash
../node_modules/.bin/hyperframes render --quality draft --output salida/borrador.mp4
node ~/.claude/skills/videos-promocionales/scripts/revisar.mjs salida/borrador.mp4 salida/hoja.jpg
```

`revisar.mjs` mide tamaño, duración, rachas quietas, cuadros negros, silencios y
volumen. Sale con 0 si cumple, 1 si no y 2 si no pudo medir. **No ve si el video es
bueno.** Después se mira la hoja de cuadros, completa, con esta lista:

1. El primer cuadro se entiende solo y sin sonido: es la portada.
2. Cada texto se lee completo, contrasta y nada lo tapa, tampoco el celular al acercarse.
3. Lo que hay que leer está en la zona segura (abajo).
4. Ninguna escena se ve igual a la anterior: cambia el fondo, el tamaño o el lado.
5. Una cámara que solo deriva no cuenta como acción. En el segundo de cada `hito` (los
   imprime `video.mjs`) se ve entrar lo que dice.
6. Nada se asoma por un borde antes de entrar, y ningún cuadro sale negro con el texto
   «Falló la escena 3D».
7. Ortografía, tildes y signos de apertura; los precios y datos, contra su fuente.

Con los arreglos hechos se exporta con `--quality looks` y se mide otra vez. Un
modelo no oye el video: se dice que el sonido se midió, no que suena bien.

### 6. Entregar

- El video queda en `salida/<video>-<versión>.mp4`. Una versión aprobada no se pisa.
- A Juan se le dice dónde está, cuánto dura, qué música lleva, los créditos
  obligatorios y qué falta para publicarlo. **Aprobar el video no es publicarlo.**
- Lo que Juan corrija y sirva para otros videos entra en esta skill, no solo en ese.

## Reglas de todos los videos

- **Zona segura:** lo que se lee va entre 288 y 1248 de alto y entre 192 y 888 de
  ancho (hasta 780 si está debajo de 840), de 1080 × 1920. Fuera de ahí, los botones y
  el texto de TikTok, Reels o Shorts lo tapan. También el aviso de «datos inventados».
- **Nada inventado como real:** ni cifras, ni clientes, ni reseñas. Los negocios y
  datos de muestra llevan el aviso. No se promete lo que el producto no hace.
- **Licencias:** cada material tiene su línea en `creditos.json`. Con CC BY, el
  crédito se ve en la pantalla final o en el texto de la publicación, con el enlace y
  la palabra «modificado» si se cambió. Nada con derechos ni «libre para uso personal»,
  tampoco una canción de moda: un negocio no la puede usar aunque la aplicación la ofrezca.
- **Personas:** ni la cara, ni la voz, ni el chat de alguien sin su permiso. Los
  teléfonos y los nombres de una captura se cambian antes de grabarla.
- **Referencias:** de un video ajeno se toma la técnica (ritmo, tipo de corte), nunca
  sus textos, su diseño ni su música.
