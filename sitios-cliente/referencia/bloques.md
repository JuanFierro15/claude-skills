# Los bloques de un sitio

Cada bloque sigue la skill `ciclo-verificado`: criterios, `ciclo.json`, par de
modelos y resultado. Aquí va lo que ya se sabe de los sitios.

## Cuáles son

| Bloque | Qué lleva | Depende de | Revisión |
|---|---|---|---|
| `datos` | datos del negocio, precios, horario, SEO, datos para buscadores, íconos e imagen al compartir en el `<head>`, opciones del formulario o su retiro | el repositorio | a fondo |
| `secciones` | las secciones que solo muestran: precios, horario, cómo llegar, menú, pie y 404 | la portada | más ligera |
| `pieza` | lo propio de ese sitio, con lógica: armar el turno, reservar para un grupo | la portada | a fondo |

- La portada no es un bloque: la hace el orquestador.
- Un sitio sencillo no lleva `pieza`. No se arma un bloque para completar.
- `secciones` y `pieza` pueden correr a la vez, cada uno en su worktree, si la
  memoria alcanza. Cada uno agrega solo su línea en `src/pages/index.astro`, y la
  unión la resuelve el orquestador, que vuelve a correr las pruebas de los dos.
- Un PR por bloque. Los arreglos de la revisión de diseño van en otro.

### `datos`

- **No se escribe desde cero.** Mientras siga abierta la issue 43 de
  `plantilla-sitios`, se copia de los pilotos con sus pruebas, y el bloque cambia
  solo los datos y lo que sea distinto:

  | Pieza | De dónde |
  |---|---|
  | datos, WhatsApp, precios y horario por día | `barberia-bahareque/src/lib/negocio.ts` y `tests/negocio.spec.ts` |
  | festivos de Colombia y "abierto ahora" | `lena-y-totumo/src/lib/horario.ts` y `tests/horario.spec.ts` |
  | lista de precios que edita el cliente | `lena-y-totumo/src/lib/carta.json`, `carta.ts` y `tests/carta.spec.ts` |
  | datos para buscadores | `src/lib/datos-estructurados.ts` del piloto más parecido, con su prueba |
  | imagen al compartir e íconos | `barberia-bahareque/src/layouts/Base.astro` y `tests/datos.spec.ts` |

- Los datos para buscadores llevan solo lo que el sitio muestra: sin
  calificaciones, coordenadas ni fechas que nadie dio.
- La portada queda provisional, sin estilos, para que haya qué probar.
- Las rutas de los íconos y de la imagen se fijan aquí; los archivos definitivos
  los pone el orquestador con la portada.

### `secciones`

- Sin lógica: todo cálculo o formato ya viene de `src/lib/`.
- La tarea lleva la composición: qué va a cada lado en computador y en celular,
  tamaños de letra, recorte de cada foto y textos exactos. Apunta al boceto
  elegido y a sus capturas, y dice que si no coinciden manda la tarea.
- Si se va a construir igual a la página de muestra, la tarea lo dice: "igual, no
  parecido".

### `pieza`

- La tarea dice qué no se puede armar (un día cerrado, 7 personas si el mínimo es
  8, una fecha pasada), qué pasa sin JavaScript y con teclado, y qué se guarda o
  se envía. Si no guarda nada, también lo dice.
- Si usa el formulario, los datos nuevos van dentro del mensaje: así no cambian el
  servidor, la base de datos ni el registro de autorizaciones. Si eso no alcanza,
  es un cambio de contrato y se consulta.

## Revisión del encargo

Se hace antes de lanzar cada bloque y toma unos minutos. En los pilotos, 3 de 8
bloques se detuvieron con el trabajo hecho porque a `permitidos` le faltaba un
archivo, y otros llegaron con una prueba vieja que chocaba con la tarea.

1. **Quién usa lo que cambia.** Por cada función, propiedad o componente que la
   tarea modifica:

   ```sh
   grep -rnE '<nombre>' src tests pruebas scripts
   ```

   Todo archivo que tenga que cambiar va en `permitidos`. `pruebas/` se olvida:
   sus páginas usan las propiedades de `Base.astro`.
2. **Dónde puede nacer un archivo.** Un ayudante nuevo en `src/lib/` o en
   `tests/apoyo/` también cuenta. Se permite la carpeta (`src/lib/**`,
   `tests/**`) y lo que no se puede tocar lo protege el criterio de frontera.
3. **Pruebas viejas que chocan.** Abrir, no suponer, cada prueba de
   `comandoPrueba` que nombre un texto, una etiqueta o una cantidad que la tarea
   cambia:

   ```sh
   grep -rnE '<texto o selector que cambia>' tests
   ```

   Las que casi siempre hay que ajustar:

   | Prueba | Qué espera | Cuándo choca |
   |---|---|---|
   | `tests/plantilla.spec.ts`, 5 | un solo enlace a `/` en la 404 | la 404 lleva encabezado |
   | `tests/plantilla.spec.ts`, 6 | portada sin imagen al compartir ni datos para buscadores | bloque `datos` |
   | `tests/plantilla.spec.ts`, 11 | los encabezados de seguridad exactos | se incrusta un mapa o un video |
   | `tests/formulario/formulario-plantilla.spec.ts`, P5 | el título y el párrafo de contacto de la plantilla | cambian esos textos |
   | `tests/formulario/formulario-sitio.spec.ts`, S2, y `formulario.e2e.ts` | que el primer servicio se envíe sin más datos | ese servicio pide otros campos |

   Cada una va en la tarea con el cambio exacto que se permite.
4. **Los textos cumplen las reglas del build:** la descripción mide de 120 a 160
   caracteres, el título 60 o menos y el `h1` 10 palabras o menos. Se cuentan con
   un comando, no a ojo.
5. **Los criterios no se contradicen** entre sí ni con la tarea, y cada texto
   exacto está escrito igual en los dos.
6. **`comandoPrueba`** trae las pruebas de quien usa lo que cambia, y termina solo.

## Criterios que se repiten

Se copian y se adaptan. Los propios del bloque van antes.

```
- Cn: Los textos, precios y datos son los exactos de la tarea, y salen de
  `src/lib/`. Cómo comprobarlo: cambiar un precio y una hora en los datos,
  compilar, ver el cambio en la página y deshacerlo.
  No debe: haber un dato del negocio escrito en un componente.
- Cn: A 360, 768 y 1440 px y a 844x390 no hay desborde horizontal ni texto
  cortado o montado sobre otro. Cómo comprobarlo: medir las cajas.
- Cn: Contraste AA en textos, enlaces y foco; donde el texto va sobre una foto,
  medido con los píxeles que tiene detrás. axe sin violaciones `serious` ni
  `critical`.
- Cn: Un solo `h1`, encabezados sin saltos, `alt` en las fotos, foco visible y
  objetivos táctiles de 44 px o más.
- Cn: Las fotos son WebP o AVIF, con varios anchos, `width` y `height`, y
  diferidas salvo la primera. Pesan menos de <límite> a 390 px y de <límite> a
  1440 px.
- Cn: Con movimiento reducido no hay animaciones. Sin JavaScript se lee toda la
  página.
- Cn: No hay reseñas, cifras, promesas ni datos que no estén en la tarea.
```

Más el criterio de frontera y el del detector de `impeccable`, que están en
`ciclo-verificado`, sección 1. En un bloque a fondo se agregan los tamaños límite
(320, 1024 y 1920 px) y los casos propios de su lógica.

## `ciclo.json`: lo propio de un sitio

- `ignorar`:

  ```json
  ["node_modules/**", "dist/**", "dist-demo/**", "dist-seo*/**", "dist-pruebas/**",
   "dist-formulario/**", ".astro/**", "test-results/**", "playwright-report/**",
   ".codegraph/**", ".cliente-simulado/**", ".impeccable/review/**",
   "tests/formulario/.generado/**"]
  ```

- `comandoPrueba`: `npm run check && npm test -- <pruebas de lo que cambia>
  <carpeta del verificador>`. La suite completa la corre el CI.
- `verificador`: en `secciones`, effort `medium` si corre en Claude Code.

## Trampas conocidas

Van en la instrucción cuando apliquen:

- El minificador de CSS de Astro borra `rotate` dentro de `@keyframes`, y también
  `translate` si el mismo elemento anima `transform`. Se usa `transform` completo.
- Astro deja en línea los scripts chicos y la política de seguridad los bloquea:
  la plantilla ya fija `vite.build.assetsInlineLimit: 0`. No se quita.
- `clip-path` recorta después de `filter`: el desenfoque va en el padre y el
  recorte en un hijo.
- `document.fonts.ready` puede no terminar nunca: siempre con un tope de tiempo.
  Las capturas esperan además a que cada imagen cargue.
- Astro permite un solo `astro preview` por proyecto.
- Una prueba que falla "por casualidad" se investiga: en un piloto, la causa
  estaba en la plantilla y ya la habían arreglado allá.
- Con Docker y dos navegadores a la vez, un PC de 16 GB se queda sin memoria: una
  suite a la vez.
- El commit se sube solo después de leer el resultado de las pruebas.
