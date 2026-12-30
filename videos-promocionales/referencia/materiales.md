# Materiales: de dónde salen y con qué licencia

Anexo de [../SKILL.md](../SKILL.md). Los archivos viven en `materiales/` del taller,
no en este repositorio.

```
materiales/
├── sonidos/*.wav      recortados y nivelados; las tomas de una familia: carta-1, carta-2...
├── modelos/*.glb      objetos para la escena 3D
├── musica/*.mp3
├── sonidos.json       { "carta-1": { "golpe": 0.003, "dura": 0.45 }, ... }
└── creditos.json      una línea por archivo o por carpeta
```

`creditos.json` es una lista. Una `ruta` vale para ese archivo o, si termina en `/`, para
toda la carpeta; gana la más específica. El motor se detiene si no encuentra ninguna:

```json
[{ "ruta": "musica/tema.mp3", "texto": "«Tema», de Autor", "licencia": "CC BY 4.0",
   "enlace": "https://..." }]
```

Licencias que acepta: `CC0`, `MIT`, `OFL`, `Pixabay`, `Propio` y `CC BY` con su versión.
Con CC BY, el crédito sale en `CREDITOS.md` como obligatorio. Una carpeta agrupa solo
archivos de la misma fuente: lo que se guarde ahí hereda su licencia. La licencia se lee
en la página del archivo, no en el resultado de un buscador.

## Fuentes que sirvieron

| Qué | Dónde | Licencia |
|---|---|---|
| Música con ánimo | OpenGameArt, «Funk collection» de HoliznaCC0 (6 temas, unos 100 a 120 pulsos por minuto) | CC0 |
| Efectos de cartas, monedas, clics, logros y remates | Los paquetes de Kenney, en OpenGameArt | CC0 |
| Barridos, golpes, brillos | Los 19 que trae HyperFrames (`media-use/audio/assets/sfx`) | Pixabay |
| Escenas 3D | [three.js](https://threejs.org), con formas sencillas armadas en el código | MIT |
| Modelos 3D | Sketchfab, con filtro de licencia. Casi todos piden crédito, y se anota si se modificó | la de cada modelo |
| Efectos sueltos | Openverse, con `license=cc0` | la de cada archivo |

- Openverse sin cuenta tiene un tope diario: al pasarlo, no responde por casi un día.
  Se busca lo justo, con pausas, y no se rodea el tope.
- Kenney rechaza las descargas automáticas en su propia página; en OpenGameArt están
  los mismos paquetes.
- No sirven: música «sin copyright» de YouTube, bancos que piden suscripción para uso
  comercial, y todo lo marcado NC (no comercial), ND (sin modificar) o SA (obliga a
  publicar el video con esa misma licencia).

## Agregar un sonido

Se recorta el silencio del comienzo, se nivela a −3 dB y se anota su golpe, que es el
instante en que suena fuerte. Así `sonar('carta', P(4))` cae justo en el pulso.

```bash
ffmpeg -i entrada.ogg -af "silenceremove=start_periods=1:start_threshold=-38dB,volumedetect" -f null -
ffmpeg -i entrada.ogg -af "silenceremove=start_periods=1:start_threshold=-38dB,volume=<-3 menos max_volume>dB" -ar 48000 -ac 2 materiales/sonidos/<nombre>.wav
hyperframes audio materiales/sonidos/<nombre>.wav --json    # moments.onset es el golpe; duration, la duración
```

## Elegir la música

`hyperframes beats <tema> --json` da los pulsos por minuto y el segundo de cada pulso.
Sirve un tramo con el pulso parejo tan largo como el video; `musica(..., { desde })`
arranca en el primer pulso de ese tramo, nunca en una introducción suave. Al volver de
la pausa, la música entra donde iría si no hubiera parado: `desde` más el segundo del
video. Sin voz va cerca de 0,42 de volumen; debajo de la voz, entre 0,14 y 0,2.

## Dónde va un crédito obligatorio

En letra pequeña en la pantalla final, dentro de la zona segura: qué es, de quién, la
licencia y «modificado» si se cambió. Los enlaces van en el texto de la publicación.

## Imagen real

Lo más convincente es lo real, y es lo que más falta: el local, las manos trabajando,
el producto usándose. Se graba con el celular en vertical, con luz de día, en tomas
quietas de 3 a 5 s, y con el permiso de quien salga. Un video de banco no se presenta
como el negocio del cliente. Las pantallas se graban del producto real con datos
inventados.
