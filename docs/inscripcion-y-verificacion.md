# Inscripción automática y verificación

Una inscripción aparece en el mapa **en cuanto se envía**, marcada con un
icono de *pendiente de verificación* sobre su imagen. Cuando alguien del
equipo la verifica en el panel, el icono desaparece.

```text
inscripcion/ (formulario por pasos)
   │  imagen opcional → storage entity-images/pending/<uuid>.webp
   │  RPC submit_entity(payload) → entity_id
   ▼
public.entities  (verification_status = 'pending')
   │  trigger entities_notify_verifiers → pg_net → Edge Function notify-verifiers
   │        ├─ correo al equipo verificador (staff admin/verifier o VERIFIER_EMAILS)
   │        └─ correo de confirmación a quien se inscribe (opcional)
   ▼
public.public_entities  (incluye verification_status)
   ▼
mapa Leaflet  → map/pending-badge.css + map/pending-badge.js pintan el icono
   ▲
panel admin → verificar (verification_status = 'verified') → sin icono
```

## Piezas de este directorio

| Ruta | Qué es |
| --- | --- |
| `inscripcion/index.html` | Página del formulario. Carga `../config/instance.js`. |
| `inscripcion/forms/persona.json`, `forms/entidad.json` | Un formulario por tipo, con sus preguntas, pasos y textos. **Se editan aquí** para adaptarlos a otra instancia. Para añadir un tipo: nuevo JSON y su nombre en `MAPA_CONFIG.formTypes`. |
| `inscripcion/form.js` | Motor del formulario: pasos, validación, subida de imagen (redimensiona a WebP ≤1200 px), envío al RPC. Sin dependencias. |
| `inscripcion/form.css` | Estilos del formulario. |
| `map/pending-badge.css` | Icono de pendiente: `.av-pending-img` (sobre la imagen), `.av-pending` (marcador), `.av-pending-chip` (etiqueta). |
| `map/pending-badge.js` | `AVPending.imageHtml(entity)`, `chipHtml`, `decorateMarker`, `isPending`. |
| `supabase/functions/notify-verifiers/` | Edge Function de avisos por correo (Brevo o Resend). |
| `supabase/migrations/20261210000002_notify_verifiers.sql` | Trigger que llama a la función al entrar un alta pendiente. |

El esquema base (`entities`, `public_entities`, `submit_entity`, bucket
`entity-images`, `settings.show_unverified`) está en
`supabase/migrations/20261210000001_init.sql`.

## Formulario: estructura de `forms/<tipo>.json`

`title`, `fixed` (valores que se envían siempre, p. ej. `registration_type`) y `steps[]`.

### Tipos de campo

`text`, `textarea`, `email`, `url`, `tel`, `number`, `select`, `radio`,
`checkboxes` (se envía como texto separado por comas), `yesno` (true/false),
`consent` (casilla obligatoria), `image` (archivo o enlace), `group`
(desplegable con subcampos). Opciones extra: `required`, `help`,
`maxlength`, `showIf: {campo: valor}`, `showIfFilled: "campo"`,
`optionsFrom: "locations"` (carga las ubicaciones de Supabase, agrupadas por isla).
En `image`: `minSide` (rechaza imágenes con el lado corto menor, 300 px) y
`recommendedSide` (avisa por debajo, 600 px). También avisa si el enlace pegado
es una imagen pequeña o no se puede abrir.

Anti-spam: campo trampa oculto `website_confirm` + límite de 5 altas por
correo y hora en `submit_entity`.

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

## Puesta en marcha de los avisos (una vez por instancia)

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

## Moderación

- Ocultar una ficha: `status = 'hidden'` (desaparece del mapa).
- Rechazarla: `verification_status = 'rejected'`.
- No mostrar pendientes en el mapa: `settings.show_unverified = false`.

## Difusión al verificar

Cuando una ficha pasa a `verified` (y tiene consentimiento de publicación),
la migración `20261210000004_announcements.sql` crea tres anuncios en
`public.announcements`:

| Canal | Estado inicial | Qué pasa |
| --- | --- | --- |
| `newsletter` | `approved` | Entra en el siguiente resumen. Cada `settings.newsletter_interval_days` (14) la función `announce` crea un **borrador de campaña en Brevo** con todas las fichas nuevas. No se envía solo: se revisa y se envía desde Brevo. |
| `social` | `draft` | Texto de bienvenida (`settings.social_welcome_template`) programado para la próxima `social_post_hour` (10:00 hora canaria). Al aprobarlo en el panel (`status = 'approved'`), `announce` lo publica en **Bluesky, Mastodon y Telegram** y responde con las menciones al resto de fichas verificadas, en bloques de 10. |
| `whatsapp` | `draft` | Mismo texto, para copiar a mano en la comunidad (WhatsApp no permite publicar automáticamente sin pagar). |

Si la ficha se oculta o se rechaza, sus anuncios pendientes pasan a `skipped`.

Menciones: `public.social_mentions(red, excluir)` devuelve los perfiles
(normalizados desde enlaces o @usuario) de las fichas públicas verificadas
que no los marcaron como privados. Sirve también para copiar las menciones
de Instagram desde el panel.

A quien marque "quiero unirme a la comunidad de WhatsApp", el correo de
confirmación le incluye `settings.whatsapp_invite_url`.

### Puesta en marcha

```sh
supabase functions deploy announce --no-verify-jwt
supabase secrets set \
  BSKY_HANDLE=archplgvivo.bsky.social BSKY_APP_PASSWORD=<contraseña de aplicación> \
  MASTODON_URL=https://mastodon.art MASTODON_TOKEN=<token con write:statuses> \
  TELEGRAM_BOT_TOKEN=<de @BotFather> TELEGRAM_CHAT_ID=@<canal>
```

```sql
update public.settings set
  public_map_url      = 'https://archipielagovivo.org/map/',
  newsletter_list_ids = '{<id de la lista de Brevo>}',
  whatsapp_invite_url = 'https://chat.whatsapp.com/…';
```

En GitHub, secretos `SUPABASE_URL` y `NOTIFY_SECRET` para el workflow
`.github/workflows/announce.yml` (cada 15 min). Con `DRY_RUN=true` en los
secretos de la función no publica nada y devuelve lo que haría.
