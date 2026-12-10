# Montar tu propio mapa vivo

Esta guía sirve para que cualquier colectivo monte un mapa de personas, colectivos y proyectos con inscripción pública, verificación por un equipo y un mapa web. No hace falta servidor propio: todo funciona con **Supabase** (base de datos, acceso del equipo e imágenes, plan gratuito) y **GitHub Pages** (las páginas web).

Tiempo aproximado: 45 minutos.

## Qué vas a tener

| Pieza | Carpeta | Para qué |
|---|---|---|
| Base de datos | `supabase/` | Entidades, ubicaciones, consentimientos, equipo y reglas de seguridad |
| Formulario | `inscripcion/` | Alta pública. Todo entra como *pendiente de verificación* |
| Mapa | `map/` | Mapa Leaflet. Lo pendiente se ve con un icono de reloj |
| Panel | `admin/` | El equipo entra con su correo, revisa, edita, sube imagen y verifica |
| Blog | `blog/` | Entradas escritas desde la pestaña Blog del panel, con RSS |
| Aviso | `supabase/functions/notify-verifiers/` | Correo al equipo cuando llega un alta |
| Mantenimiento | `.github/workflows/supabase-keepalive.yml` | Evita que Supabase gratuito se pause |
| Datos estáticos | `scripts/export-public-data.mjs` | JSON y GeoJSON para otras webs o una TV |
| Configuración | `config/instance.js` | **El único archivo que personalizas** |

## 1. Copia el repositorio

En GitHub, pulsa **Use this template** (o haz un fork) para crear tu copia.

## 2. Crea el proyecto en Supabase

1. Entra en [supabase.com](https://supabase.com) y crea un proyecto en la región más cercana. Guarda la contraseña de la base de datos.
2. Ve a **SQL Editor** y ejecuta, en este orden, el contenido de cada archivo de `supabase/migrations/`, de menor a mayor número.
3. Define tu territorio. Copia `supabase/seed/locations.example.sql`, cambia los nombres y las coordenadas, y ejecútalo en el SQL Editor. Hace falta **una** ubicación `region` marcada como `is_default`: es la que se usa cuando alguien no indica dónde está.
4. Ve a **Project Settings → API** y copia la **Project URL** y la clave **anon public**.
5. Ve a **Authentication → URL Configuration** y en *Site URL* pon la dirección donde estará tu panel, por ejemplo `https://tu-usuario.github.io/tu-repo/admin/`. Añádela también en *Redirect URLs*.

> Con la CLI de Supabase también vale: `supabase link` y después `supabase db push`.

## 3. Personaliza `config/instance.js`

Copia `config/instance.example.js` sobre `config/instance.js` y rellena:

- `name`, `tagline`, `siteUrl`, `theme` (colores y logo).
- `supabaseUrl` y `supabaseAnonKey` del paso anterior. La clave anon es pública: la protegen las reglas de la base de datos. **Nunca pongas aquí la clave `service_role`.**
- `map.center` y `map.zoom` para encuadrar tu territorio.
- `map.layers`: una entrada por cada valor de `layer` que usaste en tus ubicaciones.
- Los textos de `consents`.

## 4. Publica las páginas

En tu repositorio: **Settings → Pages → Deploy from a branch → main / (root)**. Quedarán en:

- `…/map/` el mapa
- `…/inscripcion/` el formulario
- `…/admin/` el panel
- `…/blog/` el blog

Si tienes dominio propio, añádelo en la misma pantalla.

## 5. Conviértete en administrador/a

1. Abre `…/admin/`, escribe tu correo y entra con el enlace que te llega.
2. Como aún no hay nadie en el equipo, verás el botón **Ser la primera persona administradora**. Púlsalo.

Hazlo nada más publicar: ese botón solo funciona mientras el equipo está vacío.

Para sumar verificadores: cada persona entra una vez con su correo y después la añades en **Equipo**.

## 6. Mantén Supabase activo

Los proyectos gratuitos se pausan tras una semana sin uso. La acción `supabase-keepalive.yml` lo evita llamando a la base de datos los lunes y los jueves.

1. En GitHub: **Settings → Secrets and variables → Actions → New repository secret**, crea `SUPABASE_URL` y `SUPABASE_ANON_KEY`.
2. En la pestaña **Actions**, abre *Supabase keepalive* y pulsa **Run workflow** para probarla.

Ojo: GitHub desactiva las acciones programadas de un repositorio que pasa 60 días sin commits, y avisa por correo antes. Si tu repo va a estar quieto, reactívala desde Actions cuando llegue el aviso. Otra opción es programar la misma llamada en un servicio de cron externo gratuito.

## 7. Aviso al equipo cuando llega un alta (opcional)

Sigue `docs/inscripcion-y-verificacion.md`: despliegas la función `notify-verifiers` y creas un *Database Webhook* sobre `entities`.

## 8. Datos estáticos para otras webs (opcional)

```bash
SUPABASE_URL=… SUPABASE_ANON_KEY=… node scripts/export-public-data.mjs --out map --map-url https://tu-sitio/map/
```

Genera `entities.json` y un GeoJSON por capa. Puedes publicarlos cada hora desde otro repositorio con una GitHub Action.

## 9. Blog (opcional)

El blog viene incluido: la migración `*_blog.sql` crea la tabla de entradas y el espacio para sus imágenes.

- **Escribir:** en el panel, pestaña **Blog → + Nueva entrada**. Hay botones para negrita, subtítulos, listas, citas, enlaces e imágenes, y una pestaña de **Vista previa**. Se puede guardar como borrador, publicar al momento o poner una fecha futura para que salga sola.
- **Leer:** `…/blog/` muestra el listado y cada entrada en `…/blog/?p=<dirección>`. Para meterlo en otra web, copia la carpeta `blog/` y sigue el ejemplo del comentario de `blog/blog.js`.
- **RSS:** `supabase functions deploy blog-feed --no-verify-jwt` y define `SITE_NAME`, `SITE_URL` y `BLOG_URL` con `supabase secrets set`. El feed queda en `https://TU-PROYECTO.supabase.co/functions/v1/blog-feed` y sirve para lectores RSS o para anunciar las entradas en redes.
- En `config/instance.js`, `blog.publicUrl` es la dirección pública del blog (la usa el enlace «Ver en la web» del panel).

## Venir desde Google Sheets (migración)

Si ya tienes los datos en la hoja del sistema anterior:

1. Descarga como CSV las hojas `data`, `_locations` y, si existe, `_consents` (**Archivo → Descargar → CSV**). Guárdalas en una carpeta `export/` **fuera del repositorio**, porque contienen datos personales.
2. Clona el repositorio de imágenes si lo tienes.
3. Haz primero un ensayo, que no escribe nada:

   ```bash
   node scripts/migrate-from-sheets.mjs --dir ../export --img-dir ../img --default-location "Nombre de tu región" --dry-run
   ```

   Revisa los avisos: ubicaciones que no se reconocen y entidades publicadas sin consentimiento registrado.
4. Lanza la migración real con la clave `service_role` (**Project Settings → API**). Usa la clave solo en tu ordenador y no la guardes en ningún archivo:

   ```bash
   SUPABASE_URL=https://xxx.supabase.co SUPABASE_SERVICE_ROLE_KEY=… \
   node scripts/migrate-from-sheets.mjs --dir ../export --img-dir ../img --default-location "Nombre de tu región"
   ```

Se puede repetir sin duplicar nada. Las entidades conservan su `entity_id`, así que los enlaces antiguos `?feature=ID` siguen abriendo la ficha en el nuevo mapa.

## Cómo funciona la verificación

- Toda alta del formulario entra como `pending`. Si `settings.show_unverified` está activado (lo está por defecto), sale en el mapa con el icono de pendiente. Si no, no aparece hasta que alguien la verifique.
- En el panel, **Verificar y publicar** la marca como verificada, guarda quién y cuándo lo hizo, y mueve la imagen subida a su ubicación definitiva.
- **Ocultar** la quita del mapa sin borrarla. **Rechazar** la descarta.
- Los campos que la persona marcó como privados nunca salen de la base de datos hacia el público.
- Sin un consentimiento de publicación registrado, nada se publica.
