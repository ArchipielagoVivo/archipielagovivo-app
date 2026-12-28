/**
 * blog-feed · Edge Function
 *
 * Devuelve el blog como feed RSS 2.0 (las 30 entradas más recientes).
 * Sirve para lectores de RSS y para anunciar entradas nuevas en Bluesky,
 * Mastodon o Telegram con cualquier herramienta que lea RSS.
 *
 * Es pública: desplegar con  supabase functions deploy blog-feed --no-verify-jwt
 *
 * Secretos opcionales (supabase secrets set …):
 *   SITE_NAME        título del feed (por defecto "Blog")
 *   SITE_URL         web principal, p. ej. https://archipielagovivo.org
 *   BLOG_URL         página del blog, p. ej. https://archipielagovivo.org/blog.html
 *   BLOG_DESCRIPTION descripción del feed
 *
 * SUPABASE_URL y SUPABASE_ANON_KEY los inyecta Supabase. Solo lee lo que
 * ya es público (la política RLS posts_public_read).
 */

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
// Clave pública: la nueva (SUPABASE_PUBLISHABLE_KEYS, JSON) o la antigua.
const ANON = (() => {
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') ?? '{}');
    const k = keys.default ?? Object.values(keys)[0];
    if (k) return k as string;
  } catch { /* sin claves nuevas */ }
  return Deno.env.get('SUPABASE_ANON_KEY') ?? '';
})();
const SITE_NAME = Deno.env.get('SITE_NAME') || 'Blog';
const SITE_URL = Deno.env.get('SITE_URL') || '';
const BLOG_URL = Deno.env.get('BLOG_URL') || (SITE_URL ? SITE_URL.replace(/\/$/, '') + '/blog.html' : '');
const DESCRIPTION = Deno.env.get('BLOG_DESCRIPTION') || SITE_NAME;
const BUCKET = 'blog-images';

type Post = {
  slug: string;
  title: string;
  summary: string | null;
  cover_img: string | null;
  author_name: string | null;
  tags: string[];
  published_at: string;
  updated_at: string;
};

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]!));

const imageUrl = (img: string | null) => !img ? null
  : /^https?:\/\//i.test(img) ? img
  : `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/${img.split('/').map(encodeURIComponent).join('/')}`;

const postUrl = (slug: string) => `${BLOG_URL}${BLOG_URL.includes('?') ? '&' : '?'}p=${encodeURIComponent(slug)}`;

Deno.serve(async () => {
  const r = await fetch(
    `${SUPABASE_URL}/rest/v1/posts?select=slug,title,summary,cover_img,author_name,tags,published_at,updated_at` +
      `&order=published_at.desc&limit=30`,
    { headers: { apikey: ANON, ...(ANON.startsWith('eyJ') ? { Authorization: `Bearer ${ANON}` } : {}) } },
  );
  if (!r.ok) return new Response('Error leyendo el blog', { status: 502 });
  const posts: Post[] = await r.json();

  const items = posts.map((p) => {
    const img = imageUrl(p.cover_img);
    return `    <item>
      <title>${esc(p.title)}</title>
      <link>${esc(postUrl(p.slug))}</link>
      <guid isPermaLink="true">${esc(postUrl(p.slug))}</guid>
      <pubDate>${new Date(p.published_at).toUTCString()}</pubDate>
      ${p.author_name ? `<dc:creator>${esc(p.author_name)}</dc:creator>` : ''}
      ${(p.tags || []).map((t) => `<category>${esc(t)}</category>`).join('')}
      <description>${esc(p.summary || '')}</description>
      ${img ? `<enclosure url="${esc(img)}" type="image/${img.endsWith('.png') ? 'png' : img.endsWith('.webp') ? 'webp' : 'jpeg'}" length="0"/>` : ''}
    </item>`;
  }).join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${esc(SITE_NAME)}</title>
    <link>${esc(BLOG_URL || SITE_URL)}</link>
    <description>${esc(DESCRIPTION)}</description>
    <language>es</language>
    <atom:link href="${esc(SUPABASE_URL + '/functions/v1/blog-feed')}" rel="self" type="application/rss+xml"/>
    ${posts[0] ? `<lastBuildDate>${new Date(posts[0].updated_at).toUTCString()}</lastBuildDate>` : ''}
${items}
  </channel>
</rss>`;

  return new Response(xml, {
    headers: {
      'content-type': 'application/rss+xml; charset=utf-8',
      'cache-control': 'public, max-age=600',
      'access-control-allow-origin': '*',
    },
  });
});
