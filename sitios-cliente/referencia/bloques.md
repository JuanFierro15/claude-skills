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
- Van en fila, cada uno desde `main` con el anterior fusionado: todos usan
  Playwright y tocan `src/pages/index.astro`. Lo que sí avanza a la vez es el
  bloque `datos`, en su worktree, con las direcciones de diseño.
- Un PR por bloque. Los arreglos de la revisión de diseño van en otro.

### `datos`

- **No se escribe desde cero.** Mientras siga abierta la issue 43 de
  `plantilla-sitios`, el orquestador copia estos archivos de los pilotos, con sus
  pruebas, a `referencia/`, **dentro de la carpeta del bloque y nunca en el
  repositorio del sitio**. Los agentes no leen otros repositorios, pero sí esa
  carpeta. La tarea dice qué se toma de cada uno y qué cambia:
  - lo tomado se escribe en el sitio como código nuevo, con los datos del cliente
    también en las pruebas; así el verificador y el revisor del PR lo ven entero;
  - `negocio.ts` y `Base.astro` ya existen en la plantilla: se les agrega lo que
    falta, sin reemplazarlos. No pasan el valor de `SITIO_DE_MUESTRA`, las letras
    ni los colores del piloto.

  Los dos pilotos tienen que estar clonados en `sitios/`:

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
- Los íconos y la imagen al compartir tienen que existir antes de lanzar, porque
  las pruebas los piden: el orquestador deja en un commit unos provisionales, con
  el nombre y las medidas finales, y los reemplaza al hacer la portada. `public/`
  no va en `permitidos`.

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

Se hace antes de lanzar cada bloque y toma unos minutos. En los pilotos 2 y 3, 3 de
8 bloques se detuvieron con el trabajo hecho porque a `permitidos` le faltaba un
archivo, y otros llegaron con una prueba vieja que chocaba con la tarea.

1. **Quién usa lo que cambia.** Por cada función, propiedad o componente que la
   tarea modifica:

   ```sh
   git grep -nE '<nombre>'
   ```

   En todo el repositorio, no solo en `src/`: también cuentan `pruebas/` (sus
   páginas usan las propiedades de `Base.astro`), `public/`, `package.json`,
   `playwright.config.ts`, `.gitignore` y `.github/`. Todo archivo que tenga que
   cambiar va en `permitidos`.
2. **Dónde puede nacer un archivo.** Un ayudante nuevo también cuenta: se permiten
   `src/lib/**` y `tests/apoyo/**`, además de las pruebas propias del bloque. No se
   permite `tests/**`: de las pruebas viejas entran solo las ajustables del punto 3.
3. **Pruebas viejas que chocan.** Abrir, no suponer, cada prueba de
   `comandoPrueba` que nombre un texto, una etiqueta o una cantidad que la tarea
   cambia:

   ```sh
   git grep -nE '<texto o selector que cambia>' -- tests
   ```

   Las que casi siempre hay que ajustar:

   | Prueba | Qué espera | Cuándo choca |
   |---|---|---|
   | `tests/plantilla.spec.ts`, 5 | un solo enlace a `/` en la 404 | la 404 lleva encabezado |
   | `tests/plantilla.spec.ts`, 6 | portada sin imagen al compartir ni datos para buscadores | bloque `datos` |
   | `tests/plantilla.spec.ts`, 11 | los encabezados de seguridad exactos | se incrusta un mapa o un video |
   | `tests/formulario/formulario-plantilla.spec.ts`, P5 | el título y el párrafo de contacto de la plantilla | cambian esos textos |
   | `tests/formulario/formulario-sitio.spec.ts`, S2, y `formulario.e2e.ts` | que el primer servicio se envíe sin más datos | ese servicio pide otros campos |

   Cada una va en `permitidos` y en la tarea, con el cambio exacto que se permite.
   Un bloque que reemplaza la portada provisional nombra todas las pruebas que la
   miden. Para un mapa o un video, además, los archivos que pide el README de la
   plantilla ("Permitir un mapa o un video embebido").
4. **Los textos cumplen las reglas del build:** la descripción mide de 120 a 160
   caracteres; el título, 60 o menos, con el servicio y, si el negocio es local, la
   ciudad; y el `h1`, 10 palabras o menos con lo mismo. Se cuentan con un comando,
   no a ojo. Las reglas completas están en "Reglas de SEO" del README.
5. **Los criterios no se contradicen** entre sí ni con la tarea, y cada texto
   exacto está escrito igual en los dos.
6. **`comandoPrueba`** trae las pruebas de quien usa lo que cambia, y termina solo.

## Criterios que se repiten

Se copian y se adaptan. Los propios del bloque van antes.

```
- Cn: Los textos, precios y datos son los exactos de la tarea, y salen de
  `src/lib/`. Cómo comprobarlo: con una copia en `mutaciones/`, como en las
  mutaciones de tu plantilla, cambiar un precio y una hora en los datos,
  compilar, ver el cambio en la página y restaurar el archivo.
  No debe: haber un dato del negocio escrito en un componente.
- Cn: Cada enlace de WhatsApp lleva el número del negocio y, al decodificarlo,
  el mensaje exacto. Comprobar el primero, el segundo y el último.
- Cn: A 320, 360, 768, 1024, 1440 y 1920 px, a 844x390 y con la letra al doble no
  hay desborde horizontal ni texto cortado o montado sobre otro. Cómo
  comprobarlo: un solo script que mida las cajas en todos.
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
`ciclo-verificado`, sección 1. En un bloque a fondo se agregan los casos propios
de su lógica.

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
- Effort `medium` en `secciones`: solo en el rol verificador que corra en Claude
  Code (`verificador`, `respaldo.verificador` o `respaldoVerificador`, con `motor`
  `claude`). El campo `effort` no vale con OpenCode.
- `supervisor`: si se usa, sirve para las preguntas del implementador. Su revisión
  previa no reemplaza la revisión del encargo.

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
- En Windows, `con-limite` no encuentra `npm` directamente: se pasa entre comillas,
  como un solo comando (`con-limite.mjs -- "npm test"`).
- El commit se sube solo después de leer el resultado de las pruebas.
