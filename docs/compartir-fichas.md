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

## Copias ligeras de las imágenes

En la misma publicación se guarda en `fotos/` una copia reducida de cada imagen
de las fichas que se ven en el mapa, también las pendientes y las de oficio, y
de la agenda. El mapa y la agenda usan esas copias,
que sirve GitHub Pages, y no las de Supabase, cuyo plan gratuito limita las
descargas al mes.

| Copia | Dónde se usa |
| --- | --- |
| 160 px | Marcadores y listado del mapa |
| 640 px | Ficha del mapa y lista de la agenda |
| 1200 px | Cartel ampliado de la agenda |

- `fotos/indice.json` dice qué copia es la de cada imagen. Si una imagen es
  nueva o su copia falla, se ve la de Supabase
  (`sitio/fotos.js`).
- La copia lleva en el nombre una huella de la imagen: si la imagen cambia,
  cambia el nombre.
- Al retirar, ocultar o rechazar una ficha, o al quitar su imagen, su copia desaparece en la siguiente
  publicación, como la tarjeta.
- Lo que no ha cambiado no se vuelve a bajar de Supabase: se pregunta si sigue
  igual y se toma la copia ya publicada. Si Supabase falla, se conserva.
- El registro de *Preparar la web y las fichas* dice cuánto pesan las originales
  y las copias, y cuánto se ha bajado esta vez.

El código está en `scripts/fichas/fotos.mjs`.

## Actividades de la agenda

Cada actividad publicada tiene también su página, con la isla u online, el día y
el título: `agenda/canarias/la-palma/2027-01-15/taller-de-semillas/`. Lleva su
título, fecha, lugar y quién organiza, y una imagen con el cartel entero. Sin
cartel, sale el día en grande. La página es la propia agenda con la actividad abierta.
El diseño está en `scripts/fichas/actividad.mjs`.

«Copiar el enlace», Telegram y el boletín usan esta dirección. Mientras la
página no se ha publicado, `web/404.html` lleva a la actividad en la agenda: el
enlace funciona desde el primer momento, aunque sin vista previa. Las que ya
pasaron conservan la suya, y los enlaces `agenda.html#actividad-<id>` siguen
valiendo.

La dirección la pone la base de datos (`set_activity_path`). Las híbridas llevan
su isla y las de toda Canarias, `todas-las-islas`; si dos coinciden, la segunda
acaba en `-2`. Al cambiar el título, el día o la isla cambia la dirección, y la
anterior (`activity_paths`) lleva a la nueva. Los tramos intermedios, como
`agenda/canarias/la-palma/`, abren la agenda ya filtrada.

Para que se cree y se corrija en unos minutos, sin esperar al horario, la
función `announce` puede pedir la publicación al ver un cambio en la agenda:

1. En GitHub, *Settings → Developer settings → Fine-grained tokens*, una clave
   de la organización, solo para este repositorio y con un único permiso:
   **Actions: Read and write**.
2. Guardarla como secreto `PUBLISH_TOKEN` del repositorio.
3. **Actions → Desplegar Supabase → Run workflow**.

La clave caduca: al renovarla se repiten los pasos 2 y 3. Sin ella todo
funciona, pero la vista previa puede tardar horas. Las redes guardan durante un
tiempo la que ya han leído.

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
