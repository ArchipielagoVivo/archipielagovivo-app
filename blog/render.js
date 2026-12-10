/*
 * ARCHIPIÉLAGO VIVO · BLOG · UTILIDADES COMPARTIDAS
 * Las usan el panel (vista previa) y la página pública del blog, para que
 * lo que se ve al escribir sea lo mismo que se publica.
 */
import { marked } from 'https://cdn.jsdelivr.net/npm/marked@15/+esm';
import DOMPurify from 'https://cdn.jsdelivr.net/npm/dompurify@3/+esm';

marked.setOptions({ gfm: true, breaks: true });

// Markdown → HTML limpio (sin scripts ni atributos peligrosos).
export function renderMarkdown(md) {
  const html = marked.parse(String(md || ''));
  const clean = DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });
  // Enlaces externos en pestaña nueva; imágenes con carga diferida.
  const tpl = document.createElement('template');
  tpl.innerHTML = clean;
  tpl.content.querySelectorAll('a[href^="http"]').forEach((a) => {
    if (a.host !== location.host) { a.target = '_blank'; a.rel = 'noopener noreferrer'; }
  });
  tpl.content.querySelectorAll('img').forEach((img) => { img.loading = 'lazy'; img.decoding = 'async'; });
  return tpl.innerHTML;
}

// "¡Hola, Mundo Vivo!" → "hola-mundo-vivo"
export function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/ñ/g, 'n')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '') || 'entrada';
}

export function blogImageUrl(cfg, img) {
  if (!img) return null;
  if (/^https?:\/\//i.test(img)) return img;
  const bucket = cfg.blog?.imagesBucket || 'blog-images';
  return `${cfg.supabaseUrl}/storage/v1/object/public/${bucket}/${img.split('/').map(encodeURIComponent).join('/')}`;
}

export function formatDate(iso, locale = 'es') {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });
}

// Minutos de lectura aproximados (200 palabras/minuto).
export function readingMinutes(md) {
  const words = String(md || '').trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 200));
}
