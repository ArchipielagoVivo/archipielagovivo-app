# Puesta en marcha

Pasos para dejar funcionando la base de datos, el formulario, el mapa, el
panel, los avisos y la difusión. Casi todo lo hace GitHub Actions; a mano
solo hay que crear cuentas y copiar claves.

> Nunca se escriben en el repositorio ni en el código la clave
> `service_role`, la contraseña de la base de datos ni las claves de Brevo,
> Bluesky, Mastodon o Telegram. Van en los **secretos** de GitHub.
> La clave `anon` sí es pública y va en `config/site.js`.

## 1. Proyecto de Supabase

1. Crear el proyecto en [supabase.com](https://supabase.com) (región
   Europa, p. ej. *West EU (Ireland)*). Guardar la contraseña de la base
   de datos en un gestor de contraseñas.
2. En **Project Settings → API** copiar la *Project URL*
   (`https://<ref>.supabase.co`) y la clave **anon / publishable**.
   Ponerlas en `config/site.js` (`supabaseUrl`, `supabaseAnonKey`).
3. En **Account → Access Tokens** crear un token para GitHub Actions.

## 2. Secretos en GitHub

Repositorio → **Settings → Secrets and variables → Actions → New repository secret**:

| Secreto | Valor |
| --- | --- |
| `SUPABASE_ACCESS_TOKEN` | el token del paso 1.3 |
| `SUPABASE_PROJECT_REF` | las 20 letras de la Project URL |
| `SUPABASE_DB_PASSWORD` | la contraseña de la base de datos |
| `NOTIFY_SECRET` | un texto aleatorio largo (p. ej. de un generador de contraseñas, 40 caracteres) |
| `BREVO_API_KEY` | Brevo → SMTP & API → API Keys |
| `MAIL_FROM` | `Archipiélago Vivo <remitente@dominio>` (remitente validado en Brevo) |

Si la clave de Brevo es restringida, necesita lectura y escritura en tres
recursos: contactos (lista del boletín, altas y bajas), campañas de correo
(borradores) y correo transaccional (avisos y confirmaciones). Se cambia en
Brevo → Ajustes → SMTP y API → Claves API → Editar. Si faltan los contactos,
el borrador se crea igual, pero no entra ningún correo en la lista y el panel
lo dice al rehacerlo.

Opcionales, cuando se quiera activar cada canal:
`BSKY_HANDLE` + `BSKY_APP_PASSWORD` (Bluesky → Ajustes → Contraseñas de
aplicación), `MASTODON_URL` + `MASTODON_TOKEN` (Preferencias → Desarrollo →
Nueva aplicación, permiso `write:statuses`), `PIXELFED_URL` + `PIXELFED_TOKEN`
(Pixelfed → Ajustes → Aplicaciones → token personal con permiso `write`; solo
publica fichas con imagen), `SOCIAL_NO_MENTIONS` (variable, no secreto: redes donde no se mencionan las otras fichas, p. ej. `pixelfed`), `TELEGRAM_BOT_TOKEN` +
`TELEGRAM_CHAT_ID` (bot de @BotFather añadido como administrador del canal;
el id es `@nombre_del_canal`), `TELEGRAM_AGENDA_CHAT_ID` (el grupo donde el mismo bot
publica la agenda; pasos en `inscripcion-y-verificacion.md`, «La agenda en Telegram»), `TELEGRAM_WELCOME_CHAT_ID` (el grupo «Bienvenida»: las bienvenidas salen también allí con el mismo bot, que debe estar en el grupo y poder escribir; vale el enlace copiado de un mensaje del grupo; solo las que se publiquen desde entonces), `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_AI_TOKEN` (leer
carteles en el panel; pasos en el mismo documento, «Rellenar desde un enlace o un cartel»), `VERIFIER_EMAILS` (si no, se avisa al
equipo con rol admin o verifier).

Variables (pestaña **Variables**): `SEND_CONFIRMATION=true` para mandar el
correo de confirmación a quien se inscribe, y `SITE_BASE_URL` si el panel
no se publica en `https://archipielagovivo.org`.

## 3. Desplegar

Pestaña **Actions → Desplegar Supabase → Run workflow**. El workflow
(`.github/workflows/supabase-deploy.yml`):

- aplica las migraciones de `supabase/migrations/` y los datos iniciales
  de `supabase/seed/` (tipos de ficha, islas, ajustes de difusión);
- guarda los secretos de las funciones y los dos secretos de Vault que usa
  el aviso al equipo verificador;
- despliega las funciones `notify-verifiers`, `announce` y `blog-feed`.

Después se vuelve a ejecutar solo cada vez que cambie algo en `supabase/`.
Si falta algún secreto obligatorio, no hace nada.

## 4. Publicar las páginas

**Settings → Pages → Build and deployment → Source: GitHub Actions**, y
después **Actions → Publicar la web → Run workflow**. En la misma pantalla,
*Custom domain*: `archipielagovivo.org`, con *Enforce HTTPS*. Un dominio solo
puede estar en un repositorio: si lo tiene otro, hay que quitarlo allí antes.

Queda todo en `https://archipielagovivo.org/`: la portada, `blog.html` y las
páginas legales están en la carpeta `web/`; `map/`, `inscripcion/`,
`mi-ficha/`, `boletin/`, `admin/` y `ficha/<ID>/` van a su lado. Las direcciones
antiguas de `archipielagovivo.github.io/archipielagovivo-app/` las redirige
GitHub mientras el dominio esté puesto.

Un cambio en cualquiera de estas páginas se publica solo en unos minutos.

El workflow *Publicar la web* añade una página con su imagen por cada ficha
verificada (ver [`compartir-fichas.md`](compartir-fichas.md)).

## 5. Acceso al panel

1. Supabase → **Authentication → URL Configuration**: en *Site URL* y en
   *Redirect URLs* poner la dirección del panel
   (`https://archipielagovivo.org/admin/`). En *Redirect URLs* añadir también
   `https://archipielagovivo.org/mi-ficha/`, para que cada quien pueda entrar a
   cambiar su ficha.
2. Abrir el panel, escribir el correo y abrir el enlace que llega.
3. La primera persona que entra pulsa **Ser la primera persona administradora**. Desde
   la pestaña **Equipo** se añade al resto (rol `verifier` o `admin`).

Supabase envía como mucho unos pocos correos de acceso por hora con su
servidor propio. Para más, **Authentication → SMTP Settings** con los datos
SMTP de Brevo.

## 6. Datos existentes

En el panel → **Ajustes → Traer las fichas de la hoja de Google** se elige la
hoja descargada como `.xlsx`. El navegador la lee (`admin/xlsx.js`), la
convierte (`admin/import-map.js`) y hace un ensayo con `import_items` que no
guarda nada. Se guarda al pulsar *Importar*. No hace falta ninguna clave.

- Conserva ID, fechas, datos privados y permisos. La fecha de verificación
  sale de `_manual`; si no consta, de la última revisión.
- Lo que está sin verificar entra como pendiente: sale en el mapa con su marca y
  en *Por verificar*. Lo inactivo o sin permiso de publicación entra oculto.
- Se puede repetir: no toca las fichas que ya existen ni recupera las que se
  importaron y después se borraron.
- No envía avisos ni crea anuncios de difusión.
- La imagen es la que preparó el equipo en `img.archipielagovivo.org`. Si no hay,
  la del enlace que dio la persona, siempre que se pueda mostrar.

Ese archivo tiene datos personales: no se sube a ningún repositorio.

## 7. Difusión

En el panel, pestaña **Ajustes**: id de la lista de Brevo del correo
quincenal y comprobar el enlace de la comunidad de WhatsApp. El workflow
*Difusión de fichas verificadas* corre cada 15 minutos sin más
configuración.

## Comprobación

- Abrir `inscripcion/`, enviar una ficha de prueba: debe salir en el mapa
  con el icono de pendiente y llegar el aviso al equipo.
- Entrar en `mi-ficha/` con el correo de esa ficha y cambiar algo: con la
  ficha ya verificada, el cambio sale en el panel como *Cambios por revisar*.
- Verificarla en el panel: desaparece el icono y aparecen los anuncios en
  **Difusión**.

## Mantenimiento

- *Supabase keepalive* (lunes y jueves) evita que el proyecto gratuito se
  pause.
- *Mantenimiento* (cada día) llama a la función `maintenance`, que avisa
  por correo (Brevo) de las claves por renovar: 30, 15 y 7 días antes y,
  desde ahí, cada día hasta que se pulsa **Ya está hecho** en el correo.
  Ese botón abre `mantenimiento/`, donde se confirma y se pone la nueva
  fecha de caducidad; abrir el enlace no marca nada por sí solo. El día 1
  de cada mes llega también un resumen, que mantiene activa la clave de
  Brevo. El workflow reactiva además los workflows programados para que
  GitHub no los apague tras 60 días sin cambios.
- Las tareas están en la tabla `maintenance_tasks` (migración 0007):
  renovar el token de Supabase y la clave de Brevo, ambas con fecha
  28/12/2027. Quién recibe los avisos: secreto `MAINTENANCE_EMAIL`.
