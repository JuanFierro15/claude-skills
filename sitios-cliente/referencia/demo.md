# Publicar la demo en Cloudflare Pages

La demo es pública para quien tenga el enlace, pero no sale en los buscadores. Se
publica con el visto bueno de Juan, en su cuenta. Los inicios de sesión y los
permisos de GitHub los hace él.

## Pasos

1. Abrir <https://dash.cloudflare.com/?to=/:account/pages/new/provider/github>. El
   panel esconde Pages y lleva a Workers: con esta dirección se entra directo.
2. Si el repositorio no aparece, Juan le da acceso en la pantalla de GitHub: "Only
   select repositories" y solo ese repositorio.
3. "Begin setup":

| Campo | Valor |
|---|---|
| Project name | `<cliente>` |
| Production branch | `main` |
| Framework preset | `None` |
| Build command | `npm run build` |
| Build output directory | `dist` |
| Root directory | vacío |

4. En "Environment variables":

| Nombre | Valor |
|---|---|
| `NODE_VERSION` | `24` |
| `SITIO_DEMO` | `1` |
| `SITIO_URL` | `https://<cliente>.pages.dev`, sin barra al final |

   Nunca `SITIO_PRUEBAS` ni `SITIO_FINAL`.
5. "Save and Deploy".
6. Settings → Variables and Secrets: las tres tienen que estar en **Production** y
   en **Preview**.

Si el nombre estaba ocupado, Cloudflare da otra dirección. Se pone esa en
`SITIO_URL`, en los dos entornos, y se repite el despliegue ("Retry deployment").
Si no se cambia, la imagen al compartir no carga.

## Comprobar

En la dirección publicada, no en el PC:

- [ ] La portada y las páginas legales abren, y una dirección que no existe da la
      404 del sitio.
- [ ] Todas las páginas llevan `noindex`, y están los encabezados de
      `public/_headers`.
- [ ] La imagen al compartir y los íconos cargan desde la dirección de la demo, y son
      los finales, no los provisionales.
- [ ] A 360 y 1440 px: sin desborde, sin errores en la consola y sin fallas de
      accesibilidad. Los demás tamaños se midieron después de los últimos arreglos.
- [ ] Los textos legales corresponden al sitio: no hablan de un formulario que no
      tiene ni ofrecen un reembolso que no aplica.
- [ ] Cada enlace de WhatsApp abre el número del cliente con su mensaje.
- [ ] El formulario, si lo lleva, rechaza datos malos y no envía nada.
- [ ] No queda ningún dato de otro negocio ni de la plantilla: buscar el nombre de
      la agencia, teléfonos y marcas `PENDIENTE` o `EJEMPLO`. En los textos legales
      de la demo sí pueden quedar esas marcas, pero se le avisa a Juan.

Al final, la dirección va en la ficha del portafolio y en el reporte. La ficha
sigue "en diseño" hasta que salga el sitio final. Avisarle al cliente o a otra
persona es decisión de Juan.
