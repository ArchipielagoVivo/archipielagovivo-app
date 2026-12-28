/*
 * Conexión del blog con Supabase: los mismos valores que config/site.js
 * en archipielagovivo-app. La clave publicable es pública: la protegen
 * las reglas de la base de datos. Nunca pongas aquí la clave service_role.
 */
window.BLOG_CONFIG = {
  name: 'Archipiélago Vivo',
  locale: 'es',
  supabaseUrl: 'https://bfgcnbqjlgwnepbtxpdk.supabase.co',
  supabaseAnonKey: 'sb_publishable_Iws1vCxP4I0qXSQhkMdElQ_wXD4DauW',
  blog: { title: 'Blog', imagesBucket: 'blog-images' }
};
