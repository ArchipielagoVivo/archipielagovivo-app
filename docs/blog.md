# Blog

Las entradas se escriben en el panel y se leen en la web.

- **Base de datos:** la migración `supabase/migrations/20261210000005_blog.sql` crea la tabla `posts` y el bucket público `blog-images`. El público solo ve las entradas publicadas cuya fecha ya ha llegado, así que se pueden programar.
- **Escribir:** panel → pestaña **Blog → + Nueva entrada**. Hay botones para negrita, subtítulos, listas, citas, enlaces e imágenes, y una pestaña de **Vista previa**. Se puede guardar como borrador, publicar al momento o poner una fecha futura.
- **Leer:** la página pública es `https://archipielagovivo.org/blog.html` (repo `www`), y cada entrada se abre en `?p=<dirección>`. Usa una copia de `blog/blog.js`, `blog/render.js` y `blog/blog.css`: si cambias alguno, cámbialo también en `www/blog/`. `blog/index.html` de este repo solo redirige a la web y conserva el enlace a la entrada.
- **RSS:** `supabase functions deploy blog-feed --no-verify-jwt` y define `SITE_NAME`, `SITE_URL` y `BLOG_URL` con `supabase secrets set`. El feed queda en `https://<proyecto>.supabase.co/functions/v1/blog-feed` y sirve para lectores RSS o para anunciar entradas en Bluesky y Mastodon.
- En `config/site.js`, `blog.publicUrl` es la dirección pública del blog (la usa el enlace «Ver en la web» del panel).
