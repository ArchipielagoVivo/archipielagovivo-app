# Montar tu propio mapa vivo

Un kit para que cualquier grupo monte un **mapa colaborativo de lo que quiera**: personas y colectivos, puntos de recogida de residuos, fuentes, herramientas para prestar, huertos, locales vacíos… Incluye un formulario público de alta, verificación por un equipo, un panel de administración amable y un mapa web.

No hace falta servidor propio. Todo funciona con **Supabase** (base de datos, acceso del equipo e imágenes, plan gratuito) y **GitHub Pages** (las páginas). Tiempo aproximado: 45 minutos.

## Qué vas a tener

| Pieza | Carpeta | Para qué |
|---|---|---|
| Base de datos | `supabase/` | Tipos, elementos, ubicaciones, consentimientos, equipo y reglas de seguridad |
| Formulario | `inscripcion/` | Alta pública, que se construye sola a partir de los tipos. Todo entra como *pendiente* |
| Mapa | `map/` | Mapa con filtros por tipo y zona. Lo pendiente lleva un icono de reloj |
| Panel | `admin/` | El equipo entra con su correo: verifica, edita, sube imágenes, define tipos y campos |
| Blog | `blog/` | Entradas escritas desde la pestaña Blog del panel, con RSS |
| Aviso | `supabase/functions/notify-verifiers/` | Correo al equipo cuando llega un alta |
| Mantenimiento | `.github/workflows/supabase-keepalive.yml` | Evita que Supabase gratuito se pause |
| Utilidades | `scripts/` | Importar desde CSV y exportar a JSON o GeoJSON estáticos |
| Configuración | `config/instance.js` | **Lo único que se edita a mano**: nombre, colores, encuadre del mapa y textos |

## Ideas clave

- **Tipos.** Cada cosa que mapeas es un tipo con sus campos: un *punto de recogida* tiene «qué recoge» y «horario», y una *herramienta* tiene «estado» y «fianza». Se crean en el panel, en la pestaña **Tipos**, sin programar. El formulario y la ficha del mapa se adaptan solos.
- **Ubicaciones.** Es la lista de lugares de tu territorio (municipios, barrios, zonas). Quien da de alta elige una, y si quiere puede dar el punto exacto. Cada ubicación pertenece a una *capa* del mapa.
- **Privacidad por tipo.**
  - *Quién lo ve:* un tipo puede ser solo para el equipo. Por ejemplo, personas mayores que buscan compañía: nunca salen en el mapa público.
  - *Precisión pública:* un tipo puede publicarse solo a nivel de municipio o de zona, aunque el equipo conozca el punto exacto.
  - *Campos:* cada campo puede ser solo del equipo, o dejar que quien da de alta lo oculte.
- **Verificación.** Lo que llega del formulario sale como pendiente, con un icono, o no sale hasta verificarlo (se elige en **Ajustes**).
- **Cercanía.** En la ficha de cada elemento, el panel muestra qué hay a menos de 2 km. Sirve para emparejar, por ejemplo, voluntariado a pie con quien lo necesita, o una herramienta con quien la pide cerca.

## 1. Copia el repositorio

En GitHub, pulsa **Use this template** para crear tu copia.

## 2. Crea el proyecto en Supabase

1. En [supabase.com](https://supabase.com) crea un proyecto en la región más cercana.
2. En **SQL Editor**, ejecuta en orden cada archivo de `supabase/migrations/`, de menor a mayor número.
3. Define tu territorio: copia `supabase/seed/locations.example.sql`, cambia nombres y coordenadas, y ejecútalo. Hace falta **una** ubicación de nivel `region` marcada como `is_default`: es la que se usa cuando alguien no dice dónde está. Luego podrás añadir más desde el panel.
4. (Opcional) Ejecuta `supabase/seed/types.example.sql` para partir de dos tipos de ejemplo. También puedes crearlos desde cero en el panel.
5. En **Project Settings → API**, copia la **Project URL** y la clave **anon public**.
6. En **Authentication → URL Configuration**, pon en *Site URL* y en *Redirect URLs* la dirección del panel, por ejemplo `https://tu-usuario.github.io/tu-repo/admin/`.

> Con la CLI de Supabase: `supabase link` y `supabase db push`.

## 3. Personaliza `config/instance.js`

Copia `config/instance.example.js` sobre `config/instance.js` y rellena:

- `name`, `tagline`, `siteUrl`, `privacyUrl` y `theme` (colores y logo).
- `supabaseUrl` y `supabaseAnonKey`. La clave anon es pública: la protegen las reglas de la base de datos. **Nunca pongas aquí la clave `service_role`.**
- `map.center` y `map.zoom` para encuadrar tu territorio, y `map.layers`, con una entrada por cada valor de `layer` de tus ubicaciones.
- Los textos de `consents`.

## 4. Publica las páginas

En tu repositorio: **Settings → Pages → Deploy from a branch → main / (root)**. Quedan en `…/map/`, `…/inscripcion/`, `…/admin/` y `…/blog/`. Si tienes dominio propio, añádelo en la misma pantalla.

## 5. Entra como administrador/a

1. Abre `…/admin/`, escribe tu correo y entra con el enlace que te llega.
2. Pulsa **Ser la primera persona administradora**. Solo funciona mientras el equipo esté vacío, así que hazlo nada más publicar.
3. En **Tipos**, crea lo que vas a mapear. En **Ubicaciones**, completa tu territorio.

Para sumar a otras personas al equipo, cada una entra una vez con su correo y después la añades en **Equipo**.

## 6. Mantén Supabase activo

Los proyectos gratuitos se pausan tras una semana sin uso. La acción `supabase-keepalive.yml` llama a la base de datos los lunes y los jueves.

1. En **Settings → Secrets and variables → Actions**, crea `SUPABASE_URL` y `SUPABASE_ANON_KEY`.
2. En **Actions → Supabase keepalive**, pulsa **Run workflow** para probarla.

Ojo: GitHub desactiva las acciones programadas de un repositorio que pasa 60 días sin commits, y antes avisa por correo. Si llega el aviso, reactívala desde Actions. Otra opción es programar la misma llamada en un servicio de cron externo gratuito.

## 7. Aviso al equipo cuando llega un alta (opcional)

Sigue `docs/inscripcion-y-verificacion.md`.

## 8. Blog (opcional)

El blog viene incluido: la migración `*_blog.sql` crea la tabla de entradas y el espacio para sus imágenes.

- **Escribir:** en el panel, pestaña **Blog → + Nueva entrada**. Hay botones para negrita, subtítulos, listas, citas, enlaces e imágenes, y una pestaña de **Vista previa**. Se puede guardar como borrador, publicar al momento o poner una fecha futura para que salga sola.
- **Leer:** `…/blog/` muestra el listado y cada entrada en `…/blog/?p=<dirección>`. Para meterlo en otra web, copia la carpeta `blog/` y sigue el ejemplo del comentario de `blog/blog.js`.
- **RSS:** `supabase functions deploy blog-feed --no-verify-jwt` y define `SITE_NAME`, `SITE_URL` y `BLOG_URL` con `supabase secrets set`. El feed queda en `https://TU-PROYECTO.supabase.co/functions/v1/blog-feed` y sirve para lectores RSS o para anunciar las entradas en redes.
- En `config/instance.js`, `blog.publicUrl` es la dirección pública del blog (la usa el enlace «Ver en la web» del panel).

## Cargar datos que ya tienes

Para un CSV con una fila por elemento, por ejemplo un listado municipal de contenedores:

```bash
# Ensayo: no escribe nada y te dice qué columnas reconoce
SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… node scripts/import-csv.mjs --type punto-recogida --file contenedores.csv --dry-run
# De verdad
SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… node scripts/import-csv.mjs --type punto-recogida --file contenedores.csv
```

Columnas reconocidas: `name`, `lat`, `lon`, `location`, `img`, `id` y las claves de los campos del tipo. En las listas de varias opciones, separa los valores con `;`. Usa la clave `service_role` solo en tu ordenador y no la guardes en ningún archivo.

## Datos estáticos para otras webs

```bash
SUPABASE_URL=… SUPABASE_ANON_KEY=… node scripts/export-public-data.mjs --out public-data
```

Genera `items.json`, un GeoJSON con todo, uno por capa y uno por tipo. El mapa puede leer `items.json` en lugar de Supabase si pones `map.dataUrl` en la configuración.

## Ejemplos de uso

- **Red de colectivos:** tipos *persona* y *entidad*, con autorización de publicación y redes sociales. Es el caso de Archipiélago Vivo (ver `instances/`).
- **Puntos de recogida:** un tipo sin autorización de publicación, con «qué recoge» como lista de varias opciones. Se importan de golpe desde un CSV.
- **Banco de herramientas:** un tipo *herramienta* (estado, fianza, quién la guarda) con precisión pública de barrio. Se puede añadir un tipo *taller*.
- **Acompañamiento:** un tipo *persona que busca compañía* visible solo para el equipo, y un tipo *voluntaria* con precisión de barrio. Desde la ficha, «Ver qué hay cerca» propone voluntariado a menos de 2 km.
