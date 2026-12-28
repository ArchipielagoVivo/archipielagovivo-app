# Compartir una ficha

Cada ficha **verificada** tiene una página propia, `ficha/<ID>/`, con las
etiquetas Open Graph que leen WhatsApp, Telegram, Mastodon, Facebook y
demás para la vista previa, y una imagen de 1200 × 630 (`tarjeta.jpg`).
Quien abre el enlace llega a la ficha en el mapa. Los enlaces
`map/?item=<ID>` siguen funcionando igual.

## Qué enseña la imagen

| La ficha | El mapa |
| --- | --- |
| Tiene municipio o punto | Su imagen, clavada en ese punto de la isla |
| Solo dice la isla | Su imagen sobre la isla, sin señalar ningún punto |
| Es de toda Canarias o tiene la ubicación privada | El archipiélago entero |
| No tiene imagen o la tiene privada | La inicial de su nombre |

La costa sale de `scripts/fichas/islas.json` (© colaboradores de
OpenStreetMap, ODbL). No se piden teselas a los servidores de
OpenStreetMap, cuyas normas no permiten descargas en bloque. La atribución
va escrita en la imagen: no la quiten al cambiar el diseño.

El diseño está en `scripts/fichas/tarjeta.mjs`.

## Cómo se actualiza

El workflow *Publicar la web* se ejecuta al cambiar `main` y cada 15
minutos. Si algo ha cambiado, lo rehace todo desde la vista
`public_items`, que ya excluye lo privado, lo oculto y lo que no tiene
permiso de publicación, y lo publica en GitHub Pages. GitHub puede retrasar
unos minutos las tareas programadas.

Las imágenes no se guardan en el repositorio, así que no quedan en su
historial: al retirar una ficha, su página y su imagen desaparecen en la
siguiente publicación. Lo que una red social ya haya copiado depende de esa
red.

## Direcciones

- `shareUrl` y `mapUrl` en `config/site.js`.
- Las redes usan `SHARE_URL`, que el workflow *Desplegar Supabase* calcula a
  partir de la variable `SITE_BASE_URL`.
- La imagen general de `map/index.html` lleva la dirección completa.

## Probarlo en local

```sh
npm ci --prefix scripts/fichas
npm test --prefix scripts/fichas
node scripts/fichas/generar.mjs --salida _site    # necesita Google Chrome
```

`CHROME_PATH` indica otro navegador y `--datos fichas.json` usa un archivo
`{ "types": [], "items": [] }` en lugar de la base de datos.
