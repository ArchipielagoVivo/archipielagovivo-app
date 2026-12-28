/*
 * ARCHIPIÉLAGO VIVO · BLOG PÚBLICO
 * Pinta el listado de entradas o una entrada (?p=<slug>) dentro de
 * cualquier página. Lee directamente de Supabase con la clave anon;
 * solo ve lo publicado (política posts_public_read).
 *
 *   <div id="blog"></div>
 *   <script src="config/site.js"></script>
 *   <script type="module">
 *     import { mountBlog } from './blog/blog.js';
 *     mountBlog(document.getElementById('blog'), window.MAPA_CONFIG);
 *   </script>
 */
import { renderMarkdown, blogImageUrl, formatDate, readingMinutes } from './render.js';

const PAGE = 12;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function mountBlog(root, cfg) {
  const locale = cfg.locale || 'es';
  const headers = { apikey: cfg.supabaseAnonKey,
    ...(/^eyJ/.test(cfg.supabaseAnonKey) ? { Authorization: 'Bearer ' + cfg.supabaseAnonKey } : {}) };
  const api = (q) => fetch(`${cfg.supabaseUrl}/rest/v1/posts?${q}`, { headers })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))));
  const baseTitle = document.title;
  const feedUrl = `${cfg.supabaseUrl}/functions/v1/blog-feed`;

  // Enlace al RSS para lectores y navegadores.
  if (!document.querySelector('link[type="application/rss+xml"]')) {
    const l = document.createElement('link');
    Object.assign(l, { rel: 'alternate', type: 'application/rss+xml', title: cfg.blog?.title || 'Blog', href: feedUrl });
    document.head.appendChild(l);
  }

  const params = () => new URLSearchParams(location.search);
  const link = (q) => { const u = new URL(location.href); u.search = q ? '?' + q : ''; u.hash = ''; return u.pathname + u.search; };

  function setMeta(name, content, attr = 'name') {
    let m = document.querySelector(`meta[${attr}="${name}"]`);
    if (!m) { m = document.createElement('meta'); m.setAttribute(attr, name); document.head.appendChild(m); }
    m.setAttribute('content', content || '');
  }

  function card(p) {
    const img = blogImageUrl(cfg, p.cover_img);
    return `<article class="blog-card">
      <a href="${esc(link('p=' + encodeURIComponent(p.slug)))}" data-nav>
        ${img ? `<img src="${esc(img)}" alt="${esc(p.cover_alt || '')}" loading="lazy">` : '<span class="blog-card-noimg" aria-hidden="true"></span>'}
        <h2>${esc(p.title)}</h2>
      </a>
      <p class="blog-meta"><time datetime="${esc(p.published_at)}">${esc(formatDate(p.published_at, locale))}</time>${p.author_name ? ' · ' + esc(p.author_name) : ''}</p>
      ${p.summary ? `<p>${esc(p.summary)}</p>` : ''}
      ${tagList(p.tags)}
    </article>`;
  }

  function tagList(tags) {
    if (!tags?.length) return '';
    return `<p class="blog-tags">${tags.map((t) => `<a href="${esc(link('tag=' + encodeURIComponent(t)))}" data-nav>#${esc(t)}</a>`).join(' ')}</p>`;
  }

  async function showList(tag, offset = 0, append = false) {
    if (!append) {
      document.title = (tag ? `#${tag} · ` : '') + baseTitle;
      root.innerHTML = '<p class="blog-empty">Cargando…</p>';
    }
    const filter = tag ? `&tags=cs.${encodeURIComponent(JSON.stringify([tag]).replace('[', '{').replace(']', '}'))}` : '';
    let rows;
    try {
      rows = await api(`select=slug,title,summary,cover_img,cover_alt,author_name,tags,published_at${filter}` +
        `&order=published_at.desc&limit=${PAGE + 1}&offset=${offset}`);
    } catch {
      root.innerHTML = '<p class="blog-empty">No se ha podido cargar el blog. Prueba de nuevo en un rato.</p>';
      return;
    }
    const more = rows.length > PAGE;
    rows = rows.slice(0, PAGE);
    const cards = rows.map(card).join('');
    if (append) {
      root.querySelector('.blog-more')?.remove();
      root.querySelector('.blog-grid').insertAdjacentHTML('beforeend', cards);
    } else {
      root.innerHTML = `
        ${tag ? `<p class="blog-filter">Entradas con <strong>#${esc(tag)}</strong> · <a href="${esc(link(''))}" data-nav>ver todas</a></p>` : ''}
        ${rows.length ? `<div class="blog-grid">${cards}</div>` : '<p class="blog-empty">Todavía no hay entradas publicadas.</p>'}
        <p class="blog-rss"><a href="${esc(feedUrl)}">Suscríbete por RSS</a></p>`;
    }
    if (more) {
      root.querySelector('.blog-grid').insertAdjacentHTML('afterend', '<p class="blog-more"><button type="button">Ver más entradas</button></p>');
      root.querySelector('.blog-more button').onclick = () => showList(tag, offset + PAGE, true);
    }
  }

  async function showPost(slug) {
    root.innerHTML = '<p class="blog-empty">Cargando…</p>';
    let p;
    try {
      [p] = await api(`select=*&slug=eq.${encodeURIComponent(slug)}&limit=1`);
    } catch { /* abajo */ }
    if (!p) {
      document.title = 'Entrada no encontrada · ' + baseTitle;
      root.innerHTML = `<p class="blog-empty">No encontramos esta entrada. <a href="${esc(link(''))}" data-nav>Volver al blog</a></p>`;
      return;
    }
    const img = blogImageUrl(cfg, p.cover_img);
    document.title = `${p.title} · ${baseTitle}`;
    setMeta('description', p.summary || '');
    setMeta('og:title', p.title, 'property');
    setMeta('og:description', p.summary || '', 'property');
    setMeta('og:type', 'article', 'property');
    if (img) setMeta('og:image', img, 'property');

    root.innerHTML = `<article class="blog-post">
      <p><a href="${esc(link(''))}" data-nav>← Todas las entradas</a></p>
      <h1>${esc(p.title)}</h1>
      <p class="blog-meta"><time datetime="${esc(p.published_at)}">${esc(formatDate(p.published_at, locale))}</time>${p.author_name ? ' · ' + esc(p.author_name) : ''} · ${readingMinutes(p.body)} min de lectura</p>
      ${img ? `<img class="blog-cover" src="${esc(img)}" alt="${esc(p.cover_alt || '')}">` : ''}
      ${p.summary ? `<p class="blog-summary">${esc(p.summary)}</p>` : ''}
      <div class="prose">${renderMarkdown(p.body)}</div>
      ${tagList(p.tags)}
      <p class="blog-share">Compartir:
        <a href="https://bsky.app/intent/compose?text=${encodeURIComponent(p.title + ' ' + location.href)}" target="_blank" rel="noopener">Bluesky</a> ·
        <a href="https://mastodonshare.com/?text=${encodeURIComponent(p.title)}&url=${encodeURIComponent(location.href)}" target="_blank" rel="noopener">Mastodon</a> ·
        <a href="https://t.me/share/url?url=${encodeURIComponent(location.href)}&text=${encodeURIComponent(p.title)}" target="_blank" rel="noopener">Telegram</a> ·
        <a href="https://wa.me/?text=${encodeURIComponent(p.title + ' ' + location.href)}" target="_blank" rel="noopener">WhatsApp</a>
      </p>
    </article>`;
  }

  function route() {
    const q = params();
    if (q.get('p')) showPost(q.get('p'));
    else showList(q.get('tag'));
  }

  // Navegación interna sin recargar la página.
  root.addEventListener('click', (ev) => {
    const a = ev.target.closest('a[data-nav]');
    if (!a || ev.metaKey || ev.ctrlKey || ev.shiftKey) return;
    ev.preventDefault();
    history.pushState(null, '', a.getAttribute('href'));
    route();
    window.scrollTo({ top: root.getBoundingClientRect().top + scrollY - 80 });
  });
  window.addEventListener('popstate', route);
  route();
}
