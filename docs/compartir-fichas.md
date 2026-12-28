# Compartir una ficha

Cada ficha **verificada** tiene una página propia, `ficha/<ID>/`, con las
etiquetas Open Graph que leen WhatsApp, Telegram, Mastodon, Facebook y
demás para la vista previa, y una imagen de 1200 × 630 (`tarjeta.jpg`).
Quien abre el enlace llega a la ficha en el mapa. Los enlaces
`map/?item=<ID>` siguen funcionando igual.

## Qué enseña la imagen

El mapa se encuadra según el **ámbito** de la ficha (su «Territorio»):

| Territorio | Vista |
| --- | --- |
| Barrio | El municipio, con el borde a trazos, y un círculo aproximado si la ficha publica su punto exacto |
| Municipio | El municipio |
| Comarca | La comarca |
| Isla | La isla |
| Varias islas, Canarias | El archipiélago |
| Macaronesia | Azores, Madeira, Canarias y Cabo Verde |
| España | España, centrada en Canarias |
| Internacional | El planeta, centrado en Canarias |
| Privado o sin rellenar | La isla, sin zona marcada |

- Con la **ubicación privada** sale siempre el archipiélago, sin punto ni
  zona, sea cual sea el territorio. La vista pública no la distingue de una
  ficha situada en «toda Canarias», así que esas salen igual.
- Si una ficha de barrio, municipio o comarca solo dice la isla, se ve la isla.
- Sin imagen, o con la imagen privada, sale la inicial del nombre.

Las reglas son las del mapa (`map/ambito.js` y `map.zones` de
`config/site.js`; `wide` son los ámbitos mayores que la isla). Los límites
salen de `map/municipios.geojson` (Gobierno de Canarias, CC BY 3.0; las
comarcas, del ISTAC) y las vistas lejanas, de Natural Earth (dominio
público). No se piden teselas a los servidores de OpenStreetMap, cuyas normas
no permiten descargas en bloque. La fuente va escrita en la imagen: no la
quiten al cambiar el diseño.

El diseño está en `scripts/fichas/tarjeta.mjs` y las vistas lejanas, en
`scripts/fichas/mundo.mjs`.

## Cómo se actualiza

El workflow *Publicar la web* se ejecuta al cambiar `main`, por horario y
cada vez que termina *Difusión de fichas verificadas*. Si algo ha cambiado, lo rehace todo desde la vista
`public_items`, que ya excluye lo privado, lo oculto y lo que no tiene
permiso de publicación, y lo publica en GitHub Pages.

El horario pide una pasada cada 15 minutos, pero GitHub se salta muchas y
entre dos pueden pasar horas. Si hay prisa, por ejemplo al retirar una
ficha: **Actions → Publicar la web → Run workflow**.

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
