# Inscripción automática y verificación

Un item inscrito aparece en el mapa **en cuanto se envía**, marcada con un
icono de *pendiente de verificación* sobre su imagen. Cuando alguien del
equipo la verifica en el panel, el icono desaparece.

```text
inscripcion/ (formulario por pasos)
   │  imagen opcional → storage item-images/pending/<uuid>.webp
   │  RPC submit_item(payload) → id
   ▼
public.items  (verification_status = 'pending')
   │  trigger entities_notify_verifiers → pg_net → Edge Function notify-verifiers
   │        ├─ correo al equipo verificador (staff admin/verifier o VERIFIER_EMAILS)
   │        └─ correo de confirmación a quien se inscribe (opcional)
   ▼
public.public_items  (incluye verification_status)
   ▼
mapa Leaflet  → map/pending-badge.css + map/pending-badge.js pintan el icono
   ▲
panel admin → verificar (verification_status = 'verified') → sin icono
```

## Piezas

| Ruta | Qué es |
| --- | --- |
| `inscripcion/index.html` | Página del formulario. Carga `../config/site.js`. Textos con `signupTitle`, `signupIntro`, `pendingLabel`; estilos propios con `stylesheets` y `theme`. |
| `inscripcion/place.js` | Los dos campos del lugar, isla y municipio (opcional), sacados de `locations`. Lo comparten el formulario, Mi ficha y el panel. |
| `inscripcion/point.js` | Mapa para marcar el punto de un barrio (opcional). Sale con los territorios que tienen `radius` en `config/site.js` → `map.zones`. Lo usan el formulario y el panel. Se guarda como `lat` y `lon`, y es público salvo que se marque la ubicación como privada. En Mi ficha no sale: lo cambia el equipo desde el panel. |
| `inscripcion/form.js` | Genera el formulario **a partir de `public.item_types`**: un selector con los tipos abiertos al público y, para cada tipo, pasos por `section` de sus `fields`. Añade siempre nombre, ubicación (de `locations`), imagen, datos de contacto, campos privados y consentimientos (`MAPA_CONFIG.consents`). Envía a `submit_item`. Sin dependencias. |
| `inscripcion/picker.js`, `picker.css` | Campo con buscador, sinónimos y etiquetas. Lo comparten la inscripción, `mi-ficha/` y el editor del panel. |
| `inscripcion/encuesta.js` | Encuesta opcional al terminar la inscripción y al guardar en Mi ficha. Ver «Encuesta». |
| `inscripcion/form.css` | Estilos base del formulario. |
| `map/pending-badge.css` / `.js` | Icono de pendiente: `.av-pending-img`, `.av-pending`, `.av-pending-chip`. |
| `supabase/functions/notify-verifiers/` | Aviso al equipo verificador y confirmación a quien se inscribe (Brevo o Resend). |
| `supabase/functions/announce/` | Difusión de items verificados (redes, Telegram, borrador de correo). |
| `supabase/migrations/…0002_notify_verifiers.sql` | Trigger de aviso al insertar en `items`. |
| `supabase/migrations/…0004_announcements.sql` | Cola de difusión al verificar. |

El mapa admite varios tipos de elemento:
basta con añadir una fila a `item_types` con sus `fields`. El formulario,
el aviso y la difusión no necesitan cambios.

### Tipos de campo (`item_types.fields[].type`)

`text`, `textarea`, `url`, `email`, `phone`, `number`, `date`, `select`,
`multiselect` (se envía como lista; se elige con un buscador), `tags` (etiquetas
libres; texto separado por comas), `boolean` (Sí/No), `social` (va al paso
"Redes y enlaces" y se usa para las menciones). Opciones: `required`, `help`,
`placeholder`, `section` (agrupa en pasos), `section_intro` (párrafo que explica el paso; basta en un campo de la sección), `help_link` y `help_link_label` (enlace tras la ayuda), `submit: false` (no se pregunta en el formulario público; lo rellena el equipo), `can_be_private` (aparece en
"¿Qué NO quieres que se publique?").

Las listas `multiselect` admiten `synonyms`: `{"Medioambiente": ["ecología", …]}`.
Quien busca «ecologia» encuentra «Medioambiente», que es lo que se guarda. No
importan tildes, mayúsculas ni plurales. El equipo los cambia en el panel →
Tipos → «Sinónimos de…», sin tocar el formulario.

Las etiquetas sugieren las que ya usan otras fichas públicas (`public_items`,
que excluye las privadas). Al escribir una que solo cambia en tildes,
mayúsculas o guiones se usa la que ya existe.

Imagen: rechaza la de menos de 300 px de lado y avisa por debajo de 600 px,
tanto si se sube (se convierte a WebP ≤1200 px en `item-images/pending/`)
como si se pega un enlace.

Anti-spam: campo trampa `website_confirm` y límite de altas por correo en `submit_item`.

## Mapa: cómo pintar el icono

```html
<link rel="stylesheet" href="map/pending-badge.css">
<script src="map/pending-badge.js"></script>
```

```js
const marker = L.marker([e.lat, e.lon], {
  icon: L.divIcon({ className: 'av-marker' + (AVPending.isPending(e) ? ' av-pending' : ''), html: '' })
});
marker.bindPopup(`<h3>${e.name}</h3>${AVPending.imageHtml(e)} ${AVPending.chipHtml(e)}`);
```

Si una ficha pendiente no tiene imagen, conviene mostrar igualmente la
etiqueta (`chipHtml`) para que se distinga.

## Puesta en marcha de los avisos (una sola vez)

Lo hace el workflow *Desplegar Supabase* (ver [puesta-en-marcha.md](puesta-en-marcha.md)). A mano con el CLI:

1. Desplegar la función: `supabase functions deploy notify-verifiers --no-verify-jwt`
2. Secretos de la función:
   ```sh
   supabase secrets set NOTIFY_SECRET=<valor aleatorio largo> \
     BREVO_API_KEY=<clave de Brevo>   # o RESEND_API_KEY
     MAIL_FROM="Archipiélago Vivo <remitente-validado@dominio>" \
     ADMIN_URL=https://<sitio>/admin/ SITE_NAME="Archipiélago Vivo" \
     SEND_CONFIRMATION=true
   ```
   `VERIFIER_EMAILS` es opcional: si no se pone, se avisa a todo el `staff`
   con rol `admin` o `verifier`.
3. En el SQL Editor:
   ```sql
   select vault.create_secret('https://<proyecto>.supabase.co/functions/v1/notify-verifiers', 'notify_verifiers_url');
   select vault.create_secret('<el mismo NOTIFY_SECRET>', 'notify_verifiers_secret');
   ```
   Sin estos dos secretos no se envía nada y las altas siguen funcionando.

## Listado del panel

«Todas» sale en tabla: imagen, correo, teléfono y cada permiso. Se ordena desde
las cabeceras y se filtra por contacto, permiso e imagen a la vez. Es información
privada: solo la lee el equipo. Un permiso vale si está dado y no retirado; las
bajas hechas desde un correo del boletín están en Brevo, no aquí. En las fichas
sin imagen salen los enlaces a su web y redes, y se puede subir o pegar allí mismo.

## Moderación

- Ocultar una ficha: `status = 'hidden'` (desaparece del mapa).
- Rechazarla: `verification_status = 'rejected'`.
- Eliminarla para siempre: solo si está oculta, archivada o rechazada. En el panel,
  desde la ficha o marcando varias en los filtros «Ocultas o archivadas» y
  «Rechazadas», donde se ve el motivo de cada una. Lo hace `delete_hidden_items`,
  solo para administración; la base de datos no deja borrar una ficha visible.
- No mostrar pendientes en el mapa: `settings.show_unverified = false`.

## Cada quien cambia su ficha

En `mi-ficha/` se entra con un enlace al correo de contacto privado de la
ficha (`items.contributor_email`, no el correo público). Con un mismo correo
se pueden llevar varias fichas. Las funciones y las reglas de acceso están
en la migración `20261228000015_item_changes.sql`.

| Qué se hace | Cuándo se ve |
| --- | --- |
| Cambiar datos de una ficha verificada | Cuando el equipo lo aprueba. Hasta entonces se ve la versión anterior. |
| Volver a hacer público un dato privado | Cuando el equipo lo aprueba. |
| Borrar un dato, marcarlo como privado o retirar el permiso de publicación | Al momento. |
| Cambiar una ficha todavía sin verificar | Al momento; sigue pendiente de verificación. |

En el panel, la ficha aparece en **Por verificar** con la etiqueta *Cambios
por revisar*. Al abrirla se ve cada dato antes y después, con lo quitado y lo
añadido marcado, y se aprueba o no, con una nota opcional. Más abajo queda el
historial. Aprobar no cambia la fecha de verificación.

- La página envía el enlace a cualquier correo que se escriba, tenga ficha o
  no, para no revelar quién está en la base de datos.
- Quien entra no lee tablas: `my_items()` devuelve solo sus fichas, sin las
  notas internas ni los campos con `submit: false`.
- Lo que se borra tampoco se guarda en el historial.
- El correo con el que se entra solo lo cambia el equipo.
- El equipo recibe un correo por cada propuesta nueva. Quien lleva la ficha
  recibe el resultado si `SEND_CONFIRMATION` es `true`.

## Encuesta

Al terminar la inscripción, y al guardar cambios en `mi-ficha/`, sale una
pregunta opcional: si ha sido fácil, con cinco caras de «Muy difícil» a
«Muy fácil» (se guarda de 1 a 5), y un comentario. No sale al
aceptar o completar una ficha de oficio, ni otra vez en la misma visita si ya
se contestó. Quien abandona el formulario a medias no la ve.

Las respuestas están en `form_feedback` y se leen en la pestaña **Encuesta**
del panel, separadas en altas y modificaciones. No se guarda quién contesta ni
qué ficha es, y de la fecha solo el mes. Administración puede quitar una
respuesta. Se admiten 1000 al mes, para que nadie llene la tabla.

## Agenda

Las entidades anuncian sus actividades desde `mi-ficha/`, junto a la opción de
modificar la ficha. La agenda solo anuncia y enlaza: no hay reservas ni pagos.
Está en las migraciones `20261229003000_agenda.sql`, `…010000_agenda_punto.sql`
y `…020000_agenda_directa.sql`.

| Qué se hace | Cuándo se ve |
| --- | --- |
| Añadir, cambiar, cancelar, aplazar o borrar una actividad | Al momento, sin aprobación previa. |
| El equipo la cambia, la oculta o la borra en el panel, pestaña **Agenda** | Al momento. |

- Si el equipo oculta una, la entidad la ve como retirada; aunque la cambie,
  sigue oculta hasta que el equipo la vuelva a publicar.
- **Cancelada o aplazada** (`activities.notice`, migración
  `20261229184500_agenda_avisos.sql`): lo marcan la entidad y el equipo en
  «Cancelar o aplazar», con un motivo opcional. En la agenda, en la imagen para
  compartir y en Telegram, el cartel lleva una banda en diagonal. El texto y los
  colores están en `config/site.js`, `agenda.bands`. Al ponerle otra fecha a una
  aplazada, el aviso se quita solo.
- **Las pasadas se quedan** en el calendario, señaladas. La entidad puede
  corregirlas, menos el día: para repetirlas, las copia en otra fecha. El
  equipo puede cambiarlo todo. Si no hay ninguna por venir, la lista enseña
  las últimas.
- **Quién puede:** fichas verificadas, visibles y de un tipo incluido en
  `settings.activity_types` (`{entidad}`). Lo comprueba la base de datos. Para
  admitir también a personas verificadas:
  `update settings set activity_types = '{entidad,persona}';`, y cambiar los
  textos que hablan solo de entidades.
- Si la ficha deja de estar verificada o se oculta, sus actividades dejan de
  verse; si vuelve, reaparecen.
- **Dónde salen:** `agenda.html` (por fecha, en lista o calendario, con selector de isla u online y filtro
  por uno o varios tipos, que quedan en la dirección de la página; lo que es online sale en todas las islas), la ficha
  de la entidad en el mapa, el boletín y, si está configurado, el grupo de
  Telegram de la agenda (abajo). En las redes, no.
- **En el menú**, el pie y la portada sale desde que hay una publicada, futura
  o pasada (`scripts/sitio/agenda.mjs`). Con la primera aparece al momento
  (`sitio/menu.js`).
- **Desde el mapa:** quien ya ha entrado en `mi-ficha/` y puede anunciar ve
  «Añadir actividad»; pulsa el sitio y se abre el formulario con el punto, la
  isla y el municipio puestos (`agenda/punto.js`, con `map/municipios.geojson`).
  El punto es opcional y público, y se puede marcar también en el formulario
  (migración `20261229010000_agenda_punto.sql`).
- **Tipo** es qué es (taller, convocatoria, herramienta…) y **tema**, de qué
  trata. Las listas están en `config/site.js`, `agenda.kinds` y `agenda.topics`.
  Las actividades anteriores al tipo salen sin él hasta que se cambien.
- **Sin fecha de fin** (`open_ended`): sale como «Desde el 1 de enero» y, una vez
  empezada, en «En marcha», hasta que se le pone el último día. En el calendario
  sale solo el día en que empieza y en el boletín, solo antes de empezar.
  `public_activities` le da `ends_on` = 9999-12-31.
- Las imágenes van al almacén de las fichas, en `actividades/<ficha>/`.
- El equipo recibe un correo por cada actividad nueva de una entidad. La
  entidad, si el equipo publica, cambia u oculta una suya y `SEND_CONFIRMATION`
  es `true`.

### Seguir una actividad

En la ficha completa de una actividad, «Seguir por Telegram» abre un chat
privado con el bot; al pulsar «Iniciar», la sigue. Quien la organiza y el
equipo mandan novedades desde «Mandar una novedad» (migración `20261229190000_agenda_seguir.sql`, función
`event-follow`).

- **Una novedad** tiene un texto público, que sale en la actividad, y un añadido
  opcional solo para quienes la siguen, por ejemplo un teléfono. Todo va en el
  mismo mensaje. El añadido no está en ninguna vista pública ni va al grupo de
  Telegram, pero lo recibe cualquiera que siga la actividad. Cinco al día por
  actividad.
- **Avisos solos:** cancelar, aplazar, quitar el aviso y poner fecha nueva a una
  aplazada. Al cancelar o aplazar se puede escribir también el añadido. Los demás
  cambios no avisan: al guardarlos se recuerda que se puede mandar una novedad.
  Borrar u ocultar tampoco avisa.
- **De qué evento es:** todo llega al mismo chat del bot, así que cada mensaje
  empieza por el nombre, la fecha y el lugar, lleva el cartel (con la banda, si se
  cancela o se aplaza) y responde al mensaje anterior de ese evento. Los botones
  «Ver evento» y «Dejar de seguir» son solo de ese.
- **En el bot:** `/mis_eventos` enseña los próximos, con los aplazados, y en
  «Pasados», los del último mes. `/parar` los deja todos. En los grupos no contesta.
- **Qué tal fue** (migración `20261229193000_agenda_valorar.sql`): al día siguiente
  de terminar, desde las 10:00, el bot pregunta a quienes la seguían si fueron. Si
  fueron, de 1 a 5 estrellas y un comentario opcional. No pregunta por las
  canceladas, las aplazadas ni las que no tienen fin. La entidad y el equipo ven
  los totales, la media y los comentarios, sin nombres, en «Mi ficha» y en el
  panel. No es público.
- **Quién sigue:** la entidad y el equipo ven cuántas personas, no quiénes. Se
  guarda solo el número del chat con el bot.
- **Se borra** quién la sigue un mes después de la actividad, con los añadidos; si
  se aplazó y no tuvo fecha nueva, a los seis meses.
- **Límites:** no hay tope diario; el bot envía 25 mensajes por
  segundo ([admite unos 30](https://core.telegram.org/bots/faq#my-bot-is-hitting-limits-how-do-i-avoid-this)).
- Los avisos salen al momento. Si falla el envío, la base de datos lo reintenta
  durante dos días (`agenda-seguir`, con `pg_cron`).

**Conectar el bot.** Lo hace solo el despliegue, con el `TELEGRAM_BOT_TOKEN` que ya
usa la agenda: Telegram pasa a llamar a `event-follow` cuando alguien le escribe
(`setWebhook`). Un bot solo puede contestar desde un sitio. Si ya está conectado a
otro, no se le quita: el despliegue avisa y la web no enseña el botón. Entonces hace
falta un bot propio de Archipiélago Vivo o desconectar el otro.

### Eventos desde el panel y rol «Agenda»

En **Panel → Agenda → Nuevo evento**, el equipo publica eventos de una entidad
verificada o de quien no está en el mapa (migración
`20261229080000_rol_agenda.sql`).

- **Rol «Agenda»** (`staff.role = 'agenda'`): administración lo da en *Equipo* a
  alguien que ya haya entrado una vez al panel. Solo crea, cambia, oculta y
  borra eventos. No lee fichas, correos, permisos ni suscriptores, tampoco
  llamando a la base de datos: `is_staff()` vale solo para administración y
  verificación, y lo de la agenda va aparte, con `can_manage_agenda()`. **Al
  añadir algo nuevo para el equipo, usar `is_staff()`.**
- **Quien no está en el mapa:** se escribe su nombre (`organizer`; varios,
  separados por comas) y hace falta el cartel o un enlace. En la agenda, al
  compartir, en Telegram, en el boletín y en el calendario sale «Añadido por el
  equipo de Archipiélago Vivo». Si después se inscribe, en «Cambiar» se elige su
  ficha y pasa a llevarlo desde `mi-ficha/`.
- **Varias fechas:** «Añadir otra fecha» copia todo, también el cartel, menos el
  día.
- El panel dice quién creó cada una; el rol «Agenda» solo ve cuáles son suyas.

### Rellenar desde un enlace o un cartel

Al crear un evento, en el panel o en `mi-ficha/`, la función `event-draft` propone
los datos.
Solo rellena lo que está vacío y lo marca con «Revisar»; no guarda ni publica
nada, y sin ella el formulario funciona igual, a mano.

- **Enlace:** lee la página y saca título, texto y cartel de sus etiquetas para
  compartir (Open Graph) y la fecha y el lugar de `schema.org/Event`, si los
  tiene. Facebook e Instagram suelen negarse: entonces, el cartel o a mano,
  y el enlace se queda en «Información o inscripción».
- **Cartel:** el botón «Leer el cartel» sale solo si están los dos secretos de
  abajo. La imagen se envía a Cloudflare Workers AI
  (`@cf/google/gemma-4-26b-a4b-it`), que
  [no la guarda ni entrena con ella](https://developers.cloudflare.com/workers-ai/platform/data-usage/).
  El [plan gratuito](https://developers.cloudflare.com/workers-ai/platform/pricing/)
  da 10.000 unidades al día; al agotarse deja de leer hasta el día siguiente.
- **Correos y teléfonos:** no se copian. Se enseñan aparte y la persona decide
  si pone alguno.
- **Varias fechas:** propone la primera y avisa de las demás, para «Añadir otra
  fecha» (en `mi-ficha/`, «Copiar en otra fecha»).
- **Límites:** quien lleva la agenda, 60 lecturas por hora y persona. Quien lleva
  una ficha que puede anunciar, 15 al día, y 200 entre todas las entidades: un
  cartel gasta unas 25 unidades (cálculo nuestro) y queda margen para el equipo.
  Están en `claim_event_draft`; `event_drafts` no guarda qué se leyó. No abre direcciones internas ni
  descarga más de 2 MB de página o 6 MB de imagen. Lo leído son datos: el modelo
  no puede hacer nada con ello y de su respuesta solo se aceptan los campos.

Para activar la lectura de carteles:

1. En [Cloudflare](https://dash.cloudflare.com/), **Workers AI → Use REST API →
   Create a Workers AI API Token**. En la misma página está el *Account ID*.
2. En GitHub, *Settings → Secrets and variables → Actions*, dos secretos:
   `CLOUDFLARE_ACCOUNT_ID` y `CLOUDFLARE_AI_TOKEN`. No se escriben en ningún
   otro sitio.
3. **Actions → Desplegar Supabase → Run workflow**, para que lleguen a la función.

### La agenda en Telegram

El bot publica cada actividad en un grupo, con su imagen, fecha, lugar y enlace
(`announce?only=agenda`, `supabase/functions/announce/agenda.ts`). La base de
datos lo llama cada 5 minutos con `pg_cron`; sin esa extensión, o para probar,
**Actions → Difusión de fichas verificadas → Run workflow** con `agenda`.

- **Nueva:** sale cuando lleva 10 minutos sin cambios, para juntar las
  correcciones. Las pasadas, las canceladas y las aplazadas no se publican.
- **Cambia:** se corrige el mismo mensaje. Si cambia la fecha, la hora, el
  lugar, la modalidad o el enlace para conectarse, además se responde al
  mensaje con lo que cambia. Una errata no avisa.
- **Se cancela o se aplaza:** cambia el cartel por el que lleva la banda y se avisa sin esperar los 10 minutos.
- **Se oculta o se borra:** se borra el mensaje. Telegram solo deja a los bots
  borrar los de menos de 48 horas; si es más antiguo, se cambia por «Esta
  actividad se ha retirado de la agenda», sin su imagen.
- Los mensajes se corrigen hasta 30 días después de la actividad. Si alguien
  borra uno a mano en Telegram, no se vuelve a publicar.
- El enlace de videoconferencia sale solo si quien organiza eligió mostrarlo.
  Lo online no siempre es una videoconferencia (`activities.call_link`): si no la
  hay, no se habla de ella ni de apuntarse.

#### Carteles que otras personas ponen en el grupo

Migración `20261230123000_agenda_carteles_del_grupo.sql`, tabla `agenda_tips`.

1. Alguien pone una foto en el grupo. `event-follow` (`tips.ts`) la lee con el
   mismo lector de `event-draft`. Si no es el cartel de un evento por venir, no
   guarda nada ni contesta.
2. Si lo es, contesta en el grupo y queda en **Panel → Agenda → Carteles del
   grupo de Telegram**. No se publica nada.
3. **Revisar y publicar** abre el formulario relleno. Al publicarlo sale en la
   agenda y, a los 10 minutos sin cambios, en el grupo, con «Vía» y quien lo mandó.
4. Solo después de salir el nuevo se borran el original y la respuesta del bot.
   Telegram pone un límite de 48 horas: si no se deja borrar, se queda y el
   registro lo dice. **Descartar** no toca el mensaje.

- El mismo cartel repetido o las demás fotos de un álbum no crean otro pendiente.
- Se leen 100 fotos al día como mucho. Los archivos sin comprimir no se leen.
- La imagen no se guarda hasta publicarla: el panel se la pide a Telegram.
- El bot tiene que ser administrador del grupo con **Eliminar mensajes**: así ve
  los mensajes y puede borrarlos.
- Hacen falta los secretos de Cloudflare de [arriba](#rellenar-desde-un-enlace-o-un-cartel).

Para conectarlo (sin los dos secretos no hace nada):

1. En Telegram, `@BotFather` → `/newbot`. Da la clave del bot. Si ya hay uno
   en `TELEGRAM_BOT_TOKEN`, vale el mismo.
2. Añadir el bot al grupo. Si solo pueden escribir los administradores,
   hacerlo administrador.
3. En el grupo, sobre cualquier mensaje, **Copiar enlace**. Si no aparece esa
   opción, activar antes en el grupo **Historial del chat: visible** y usar un
   mensaje nuevo: así pasa a ser supergrupo, que es lo que tiene enlaces.
4. En GitHub, *Settings → Secrets and variables → Actions*, dos secretos:
   `TELEGRAM_BOT_TOKEN` (la clave) y `TELEGRAM_AGENDA_CHAT_ID` (el enlace del
   mensaje, `@nombre` o el id). No se escriben en ningún otro sitio.
5. **Actions → Desplegar Supabase → Run workflow**, para que lleguen a la función.
6. Para probarlo, **Actions → Difusión de fichas verificadas → Run workflow**
   con `agenda`: el registro dice cuántas ha publicado o qué ha fallado.

## Fichas de oficio

Son entidades que añade el equipo sin que se hayan inscrito, porque el mapa no
se entendería sin ellas. Solo entidades y proyectos, no personas particulares,
y solo con información que ellas mismas tengan publicada.

1. En el panel, **Fichas de oficio** → descargar el Excel de ejemplo y
   rellenarlo, una entidad por fila. El enlace de donde salió la información es
   obligatorio.
2. Subirlo. Primero sale un ensayo con los avisos y los posibles duplicados;
   nada se guarda hasta pulsar «Importar».
3. Las fichas salen en el mapa con su logo y el icono pequeño de Archipiélago
   Vivo, sin necesidades ni ofrecimientos. No se avisa a nadie.
4. Cuando el equipo quiera, marca a quién escribir, ve el correo y lo envía. Es
   un solo correo tipo por entidad. El texto se cambia en la misma pestaña.
5. Si no hay correo pero sí Instagram u otra red, **Enlace** (en la lista) o
   **Enlace para la entidad…** (en la ficha) da un enlace y un mensaje para
   copiar. Sirve también si la ficha está oculta. El mensaje se cambia en la
   misma pestaña, debajo del correo tipo.
6. **Devolver para corregir…**, en la ficha, manda observaciones a la entidad.

Para corregir o completar fichas ya subidas, se cambia el Excel y se vuelve a
subir. El ensayo enseña qué cambia, dato a dato, y se puede desmarcar:

| La fila coincide con… | Qué propone |
| --- | --- |
| Una ficha de oficio sin respuesta, con el mismo nombre y la misma isla | Actualizarla. |
| Otra que solo comparte nombre, correo, web o red | Nada: el equipo elige si es la misma. |
| Una ficha que ya es de la entidad | No tocarla. |

Una celda vacía no borra nada, y se conservan el ID, el enlace y los envíos. Una
imagen subida a mano no se cambia desde el Excel. El ensayo también comprueba
cada logo y dice por qué falla el que no se puede traer.

| Qué hace la entidad desde su enlace | Qué pasa |
| --- | --- |
| Aceptarla | Se guarda su permiso, se quita el icono y la ficha pasa a *Por verificar*. |
| Completarla | Lo mismo, con sus cambios. Sin permiso de publicación, deja de salir en el mapa. |
| Eliminarla | Se borran la ficha y su imagen. Queda solo una huella (sha256) de su nombre, correo, web y redes para que otra importación no la vuelva a traer. |
| Nada | La ficha sigue como está. |

- El enlace para copiar vale 15 días y se puede anular o alargar. Es distinto
  del que va en el correo. Pide un correo de contacto al aceptar o completar;
  después deja de servir y se entra en «Mi ficha». Con él no se borra: se pide,
  la ficha se oculta y decide el equipo.
- Las observaciones van al correo de la entidad con su enlace, y también salen
  al abrirlo. Si es el primer correo, es el correo tipo con ellas dentro. La
  ficha queda «Pendiente de corregir» hasta que responda. No se manda dos veces
  el mismo texto ni más de uno al día. Sin correo de contacto, van en el mensaje
  para copiar.
- Una ficha oculta que la entidad acepta vuelve a estar activa, «Por verificar».
- Quien llega desde el mapa, sin enlace, puede pedirlo. Se envía solo al correo
  de contacto de la ficha, una vez al día y tres en total.
- Si la ficha no tiene correo de contacto, o ya no es suyo, dejan otro y lo
  confirman (`20261228233000_reclamar_fichas_de_oficio.sql`):

  | Piden | Sin correo de contacto en la ficha | Con otro correo en la ficha |
  | --- | --- | --- |
  | Aceptarla, con un correo del dominio de su web | Entran directamente. | Lo decide el equipo. |
  | Aceptarla, con cualquier otro | Ponen un código en su web o red y lo decide el equipo. | Igual. |
  | Eliminarla | Se oculta al confirmar el correo; el equipo la borra o la devuelve al mapa. | Sigue en el mapa hasta que lo decida el equipo. |

  «Directamente» exige que el dominio del correo sea justo el de la portada de la
  web publicada; no vale con correos gratuitos ni webs compartidas. Límites: tres
  peticiones por correo al día, cinco por ficha y cuarenta por hora en total; se
  ocultan solas dos fichas por correo al mes y diez al día. La que el equipo
  devuelve al mapa no se vuelve a ocultar sola. Se decide en el panel → Fichas
  de oficio, y quien lo pidió recibe la respuesta.
- El correo de contacto no se publica.
- Mientras nadie responde solo se publican el nombre, el tipo, la categoría, la
  descripción, la isla y el municipio, la imagen y un enlace (la web o una red).
  Lo aplica la base de datos por cualquier vía
  (`20261229233000_oficio_datos_minimos.sql`). El resto se guarda como privado y
  la entidad decide qué enseñar al completar la ficha. Si la acepta sin cambios,
  se sigue viendo lo mismo.
- El correo que se escriba en la ficha se usa como correo de contacto si no hay
  otro.
- Mientras nadie responde no hay permisos: la ficha no entra en la difusión, el
  boletín ni la TV.
- Dos fichas de la misma entidad se unen con «Fusionar», dato a dato. Desaparece
  siempre una de oficio sin respuesta; si la otra es de la entidad, se queda con
  sus permisos y su acceso. Los enlaces de la que desaparece llevan a la que
  queda, y el Excel no la vuelve a crear.
- Para dejar de mostrarlas todas: panel → Ajustes, o `settings.show_team_added = false`.
- El Excel se genera con `python3 scripts/plantilla-entidades.py`. Si cambian
  las opciones de los tipos o los municipios, hay que generarlo otra vez.
- El código está en `admin/team-items.js`, `admin/team-map.js`, `mi-ficha/`,
  `supabase/functions/team-items/` y las migraciones
  `20261228210000_entidades_del_equipo.sql` y
  `20261229223000_enlace_y_observaciones_de_oficio.sql`.

## Difusión al verificar

Cuando una ficha pasa a `verified` (y tiene consentimiento de publicación),
la migración `20261210000004_announcements.sql` crea tres anuncios en
`public.announcements`:

| Canal | Estado inicial | Qué pasa |
| --- | --- | --- |
| `newsletter` | `approved` | Entra en el siguiente resumen. Cada `settings.newsletter_interval_days` (14) la función `announce` crea un **borrador de campaña en Brevo** con todas las fichas nuevas y las próximas actividades de la agenda. No se envía solo: se revisa y se envía desde Brevo. |
| `social` | `draft` | Texto de bienvenida (`settings.social_welcome_template`, admite `{name}`, `{type}`, `{place}`, `{map_url}` y cualquier `{clave}` de `data`) programado para la próxima `social_post_hour` (10:00 hora canaria). Al aprobarlo en el panel (`status = 'approved'`), `announce` lo publica en **Bluesky, Mastodon, Pixelfed (solo fichas con imagen) y Telegram** y responde con las menciones al resto de fichas verificadas, en bloques de 10. |
| `whatsapp` | `draft` | Mismo texto, para copiar a mano en la comunidad (WhatsApp no permite publicar automáticamente sin pagar). |

Las bienvenidas en redes llevan la imagen de la ficha en el mapa y el enlace
a su página ([`compartir-fichas.md`](compartir-fichas.md)). Si aún no está
lista, sale la imagen de la ficha y el enlace al mapa.

Si la ficha se oculta o se rechaza, sus anuncios pendientes pasan a `skipped`.

Menciones: `public.social_mentions(red, excluir)` devuelve los perfiles (de `data->>red`)
(normalizados desde enlaces o @usuario) de las fichas públicas verificadas
que no los marcaron como privados. Sirve también para copiar las menciones
de Instagram desde el panel.

A quien marque "quiero unirme a la comunidad de WhatsApp", el correo de
confirmación le incluye `settings.whatsapp_invite_url`.

### Boletín por correo

- **Carta:** en el panel, *Ajustes → Carta del próximo boletín*. Encabeza un
  solo boletín (`settings.newsletter_intro_campaign_id` guarda cuál) y, si
  cambian el texto, sale también en el siguiente que se prepare.
- **Ver cómo queda** enseña el correo con la carta tal como está escrita, sin
  guardar nada. **Guardar y rehacer el borrador de Brevo** vuelve a escribir
  la misma campaña, con sus fichas, las nuevas y la carta. No crea otra, y no
  hace nada si ya se envió o está programada. Se pierde lo cambiado a mano en
  Brevo. Solo para el rol de administración.
- **Pie:** todos los boletines llevan la invitación a apuntarse y el enlace de
  baja (`{{ unsubscribe }}`, que Brevo cambia por el de cada persona).
- **Suscriptores (miembros de la red sin ficha):** en la página `boletin/`
  eligen boletín, comunidad de Telegram o ambos. La función `newsletter` manda
  un correo de confirmación y, al confirmar:
  - el boletín pasa la dirección a las listas de `settings.newsletter_list_ids`;
    si no hay lista o Brevo falla, se reintenta al preparar el siguiente borrador;
  - la comunidad enseña los enlaces de *Ajustes* (`telegram_group_url` y
    `telegram_channel_url`). El del grupo es privado: no va en el repositorio ni
    en una página abierta.

  La constancia queda en `newsletter_signups`: `confirmed_at` y `consent_text`
  para el boletín, `community_at` y `community_text` para la comunidad. Lo que
  no se confirma se borra pasados 7 días, con la siguiente alta. El equipo los
  ve en el panel, *Suscriptores*; la administración puede quitarlos, y salen
  también de la lista de Brevo. Si alguien inscribe después una ficha con el
  mismo correo, pasa al filtro «Ya tienen ficha», y en Brevo sigue siendo un
  solo contacto, así que recibe un solo correo.
- **Quien lo pidió en su ficha:** al preparar o rehacer un borrador, el correo
  privado de las fichas activas con el permiso `newsletter` vigente pasa a la
  lista. Cada dirección se añade una vez (`newsletter_item_contacts`) y antes
  se comprueba en Brevo que no se haya dado de baja. Quien retira el permiso
  en «Mi ficha» sale de la lista en la siguiente pasada de la difusión, que
  puede tardar unas horas. **Ver cómo queda** dice cuántos correos entrarían.
  Si Brevo no los admite, el panel dice el motivo al rehacer el borrador y se
  reintenta en el siguiente.

### Puesta en marcha

```sh
supabase functions deploy announce newsletter --no-verify-jwt
supabase secrets set \
  BSKY_HANDLE=archplgvivo.bsky.social BSKY_APP_PASSWORD=<contraseña de aplicación> \
  MASTODON_URL=https://<servidor> MASTODON_TOKEN=<token con write:statuses> \
  TELEGRAM_BOT_TOKEN=<de @BotFather> TELEGRAM_CHAT_ID=@<canal>
```

Antes de crear la cuenta, lean las normas del servidor: muchos piden permiso
para cuentas automáticas. Si un servidor pide no automatizar menciones, pongan
su red en la variable `SOCIAL_NO_MENTIONS` (p. ej. `pixelfed,mastodon`): la
bienvenida se publica igual, sin los comentarios que mencionan al resto. En
Pixelfed la foto lleva texto alternativo con el nombre, el tipo y el lugar
público de la ficha.

```sql
update public.settings set
  public_map_url      = 'https://<sitio>/map/',
  social_timezone     = 'Europe/Madrid',
  newsletter_list_ids = '{<id de la lista de Brevo>}',
  whatsapp_invite_url = 'https://chat.whatsapp.com/…';
```

Ajustes de Archipiélago Vivo: `supabase/seed/settings.sql`.

En GitHub, secretos `SUPABASE_URL` y `NOTIFY_SECRET` para el workflow
`.github/workflows/announce.yml` (cada 15 min). Publica una bienvenida por pasada, con al menos 15 minutos entre una y otra, y los comentarios con menciones van como «unlisted» (no pública en la cronología) en Mastodon y Pixelfed. Con `DRY_RUN=true` en los
secretos de la función no publica nada y devuelve lo que haría.

## Videopresentaciones en Archipiélago Vivo TV

Al abrir en el panel una ficha con vídeo de YouTube se ve el vídeo y se
rellena sola su duración (la da el reproductor, sin clave de API). Al
guardar, la vista pública `tv_videos` lo ofrece a la TV si se cumple todo:

- la ficha está verificada y visible en el mapa;
- el vídeo no está marcado como privado y dura 5 minutos como máximo;
- hay permiso: el texto que aceptó la persona nombra Archipiélago Vivo TV,
  o el equipo marca en el panel que se lo ha dado (`consents.purpose = 'tv'`).
  También vale el permiso de YouTube del formulario anterior, que la nombra.

El repositorio `data` lee esa vista cada hora y añade los vídeos a la
programación. Canales, programas y parrilla siguen en la hoja de Google.

Si el vídeo no está en YouTube, no entra solo: el panel indica si hay
permiso para subir una copia al canal. Una vez subida, se pega su enlace
en el campo del vídeo de la ficha.

Para retirar un vídeo de la TV basta con marcarlo como privado, u ocultar
la ficha. Deja de programarse en la siguiente actualización.

Si se cambia el texto `consentsWithVideo` de `config/site.js`, tiene que
seguir nombrando «Archipiélago Vivo TV»: la vista lo comprueba.
