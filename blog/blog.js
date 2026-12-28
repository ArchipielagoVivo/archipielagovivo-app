/*
 * ARCHIPIÉLAGO VIVO · BLOG PÚBLICO
 * Pinta el listado de entradas o una entrada (?p=<slug>) dentro de
 * cualquier página. Lee directamente de Supabase con la clave anon;
 * solo ve lo publicado (política posts_public_read).
 *
 *   ?p=<slug>        una entrada
 *   ?tag=<etiqueta>  entradas con esa etiqueta
 *   ?mes=AAAA-MM     entradas de ese mes
 *   ?dia=AAAA-MM-DD  entradas de ese día
 *
 * En el listado, al lado (o debajo, en el móvil) va un calendario para llegar a las
 * entradas por fecha, el archivo por meses y los temas. En una entrada,
 * todo eso va debajo, tras las recomendadas (primero las que comparten
 * etiquetas), para que el texto tenga todo el ancho.
 *
 *   <div id="blog"></div>
 *   <script src="/blog/config.js"></script>
 *   <script type="module">
 *     import { mountBlog } from "/blog/blog.js";
 *     mountBlog(document.getElementById('blog'), window.BLOG_CONFIG);
 *   </script>
 */
import { renderMarkdown, blogImageUrl, formatDate, readingMinutes } from './render.js';

const PAGE = 12;
const RELATED = 3;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
// Fecha local de quien lee, en AAAA-MM-DD y AAAA-MM.
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const monthKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;

export function mountBlog(root, cfg) {
  const locale = cfg.locale || 'es';
  const headers = { apikey: cfg.supabaseAnonKey,
    ...(/^eyJ/.test(cfg.supabaseAnonKey) ? { Authorization: 'Bearer ' + cfg.supabaseAnonKey } : {}) };
  const api = (q) => fetch(`${cfg.supabaseUrl}/rest/v1/posts?${q}`, { headers })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))));
  const baseTitle = document.title;
  const feedUrl = `${cfg.supabaseUrl}/functions/v1/blog-feed`;
  const monthName = (ym) => {
    const [y, m] = ym.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString(locale, { month: 'long', year: 'numeric' });
  };
  const dayName = (key) => new Date(key + 'T12:00:00').toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });

  // Enlace al RSS para lectores y navegadores.
  if (!document.querySelector('link[type="application/rss+xml"]')) {
    const l = document.createElement('link');
    Object.assign(l, { rel: 'alternate', type: 'application/rss+xml', title: cfg.blog?.title || 'Blog', href: feedUrl });
    document.head.appendChild(l);
  }

  const params = () => new URLSearchParams(location.search);
  const link = (q) => { const u = new URL(location.href); u.search = q ? '?' + q : ''; u.hash = ''; return u.pathname + u.search; };
  const postLink = (p) => link('p=' + encodeURIComponent(p.slug));

  function setMeta(name, content, attr = 'name') {
    let m = document.querySelector(`meta[${attr}="${name}"]`);
    if (!m) { m = document.createElement('meta'); m.setAttribute(attr, name); document.head.appendChild(m); }
    m.setAttribute('content', content || '');
  }

  // ---------- Índice de entradas (sin el cuerpo) ----------
  // Se pide una vez: con él salen el listado, los filtros, el calendario
  // y las recomendadas sin más peticiones.
  let index = null;
  async function loadIndex() {
    if (index) return index;
    const rows = await api('select=slug,title,summary,cover_img,cover_alt,author_name,tags,published_at' +
      '&order=published_at.desc&limit=1000');
    index = rows.map((p) => {
      const d = new Date(p.published_at);
      return { ...p, tags: p.tags || [], _day: dayKey(d), _month: monthKey(d) };
    });
    return index;
  }

  // ---------- Piezas ----------
  // La portada se ve entera (sin recortar) sobre un fondo suave.
  function cover(p) {
    const img = blogImageUrl(cfg, p.cover_img);
    return img
      ? `<span class="blog-thumb"><img src="${esc(img)}" alt="${esc(p.cover_alt || '')}" loading="lazy" decoding="async"></span>`
      : '<span class="blog-thumb is-empty" aria-hidden="true"></span>';
  }

  const meta = (p) => `<p class="blog-meta"><time datetime="${esc(p.published_at)}">${esc(formatDate(p.published_at, locale))}</time>${p.author_name ? ' · ' + esc(p.author_name) : ''}</p>`;

  function tagList(tags) {
    if (!tags?.length) return '';
    return `<p class="blog-tags">${tags.map((t) => `<a href="${esc(link('tag=' + encodeURIComponent(t)))}" data-nav>#${esc(t)}</a>`).join(' ')}</p>`;
  }

  function card(p, heading = 'h2') {
    return `<article class="blog-card">
      <a href="${esc(postLink(p))}" data-nav>
        ${cover(p)}
        <${heading}>${esc(p.title)}</${heading}>
      </a>
      ${meta(p)}
      ${p.summary ? `<p class="blog-card-summary">${esc(p.summary)}</p>` : ''}
      ${tagList(p.tags)}
    </article>`;
  }

  // La más reciente, en grande: imagen a un lado y texto al otro.
  function featured(p) {
    return `<article class="blog-featured">
      <a class="blog-featured-media" href="${esc(postLink(p))}" data-nav tabindex="-1" aria-hidden="true">${cover(p)}</a>
      <div class="blog-featured-body">
        <p class="blog-kicker">Lo último</p>
        <h2><a href="${esc(postLink(p))}" data-nav>${esc(p.title)}</a></h2>
        ${meta(p)}
        ${p.summary ? `<p class="blog-card-summary">${esc(p.summary)}</p>` : ''}
        ${tagList(p.tags)}
        <p><a class="blog-readmore" href="${esc(postLink(p))}" data-nav>Leer la entrada →</a></p>
      </div>
    </article>`;
  }

  // ---------- Calendario ----------
  // Muestra un mes; los días con entradas son enlaces. Las flechas
  // saltan al mes anterior o siguiente que tenga alguna entrada.
  function calendarHtml(posts, ym, selectedDay) {
    const [y, m] = ym.split('-').map(Number);
    const months = [...new Set(posts.map((p) => p._month))].sort();
    const prev = months.filter((k) => k < ym).pop();
    const next = months.find((k) => k > ym);
    const byDay = new Map();
    posts.forEach((p) => { if (p._month === ym) byDay.set(p._day, [...(byDay.get(p._day) || []), p]); });

    const lead = (new Date(y, m - 1, 1).getDay() + 6) % 7; // la semana empieza en lunes
    const days = new Date(y, m, 0).getDate();
    const today = dayKey(new Date());
    const names = Array.from({ length: 7 }, (_, i) =>
      new Date(2024, 0, 1 + i).toLocaleDateString(locale, { weekday: 'narrow' }));

    let cells = '';
    for (let i = 0; i < lead; i++) cells += '<td></td>';
    for (let d = 1; d <= days; d++) {
      const key = `${y}-${pad(m)}-${pad(d)}`;
      const list = byDay.get(key);
      const cls = [list ? 'has-post' : '', key === today ? 'is-today' : '', key === selectedDay ? 'is-selected' : '']
        .filter(Boolean).join(' ');
      let inner = String(d);
      if (list) {
        const href = list.length === 1 ? postLink(list[0]) : link('dia=' + key);
        const label = `${dayName(key)}: ${list.map((p) => p.title).join(' · ')}`;
        inner = `<a href="${esc(href)}" data-nav title="${esc(label)}" aria-label="${esc(label)}">${d}</a>`;
      }
      cells += `<td${cls ? ` class="${cls}"` : ''}>${inner}</td>`;
      if ((lead + d) % 7 === 0 && d < days) cells += '</tr><tr>';
    }
    const tail = (7 - ((lead + days) % 7)) % 7;
    for (let i = 0; i < tail; i++) cells += '<td></td>';

    const arrow = (target, what, text) => target
      ? `<button type="button" data-cal="${target}" aria-label="${what}: ${esc(monthName(target))}">${text}</button>`
      : `<button type="button" disabled aria-label="No hay entradas ${what === 'Antes' ? 'anteriores' : 'posteriores'}">${text}</button>`;

    return `<div class="blog-cal">
      <div class="blog-cal-head">
        ${arrow(prev, 'Antes', '‹')}
        <a href="${esc(link('mes=' + ym))}" data-nav class="blog-cal-month">${esc(monthName(ym))}</a>
        ${arrow(next, 'Después', '›')}
      </div>
      <table><thead><tr>${names.map((n) => `<th scope="col">${esc(n)}</th>`).join('')}</tr></thead>
      <tbody><tr>${cells}</tr></tbody></table>
    </div>`;
  }

  function sidebar(posts, { month, day } = {}) {
    const shownMonth = month || (day ? day.slice(0, 7) : posts[0]._month);

    const monthCounts = new Map();
    posts.forEach((p) => monthCounts.set(p._month, (monthCounts.get(p._month) || 0) + 1));
    // Con un solo mes, el archivo diría lo mismo que el calendario.
    const archive = monthCounts.size > 1 ? `<section class="blog-side-box">
        <h2 class="blog-side-title">Archivo</h2>
        <ul class="blog-archive">${[...monthCounts].map(([k, n]) =>
          `<li><a href="${esc(link('mes=' + k))}" data-nav${k === month ? ' aria-current="page"' : ''}>${esc(monthName(k))}</a> <span>${n}</span></li>`).join('')}</ul>
      </section>` : '';

    const tagCounts = new Map();
    posts.forEach((p) => p.tags.forEach((t) => tagCounts.set(t, (tagCounts.get(t) || 0) + 1)));
    const tags = [...tagCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], locale)).slice(0, 15);
    const topics = tags.length ? `<section class="blog-side-box">
        <h2 class="blog-side-title">Temas</h2>
        <p class="blog-tags">${tags.map(([t]) => `<a href="${esc(link('tag=' + encodeURIComponent(t)))}" data-nav>#${esc(t)}</a>`).join(' ')}</p>
      </section>` : '';

    return `<aside class="blog-side" aria-label="Buscar entradas por fecha y tema">
      <section class="blog-side-box">
        <h2 class="blog-side-title">Calendario</h2>
        <div class="blog-cal-wrap">${calendarHtml(posts, shownMonth, day)}</div>
      </section>
      ${archive}
      ${topics}
      <p class="blog-rss"><a href="${esc(feedUrl)}">Suscríbete por RSS</a></p>
    </aside>`;
  }

  // La página puede esconder su título «Blog» al abrir una entrada.
  const setView = (view) => { document.documentElement.dataset.blogView = view; };

  // ---------- Listado ----------
  async function showList({ tag, month, day }) {
    setView('list');
    root.innerHTML = '<p class="blog-empty">Cargando…</p>';
    let posts;
    try { posts = await loadIndex(); } catch {
      root.innerHTML = '<p class="blog-empty">No se ha podido cargar el blog. Prueba de nuevo en un rato.</p>';
      return;
    }
    document.title = (tag ? `#${tag} · ` : '') + baseTitle;
    if (!posts.length) {
      root.innerHTML = '<p class="blog-empty">Todavía no hay entradas publicadas.</p>';
      return;
    }

    let rows = posts;
    let label = '';
    if (tag) { rows = rows.filter((p) => p.tags.includes(tag)); label = `con <strong>#${esc(tag)}</strong>`; }
    if (month) { rows = rows.filter((p) => p._month === month); label = `de <strong>${esc(monthName(month))}</strong>`; }
    if (day) { rows = rows.filter((p) => p._day === day); label = `del <strong>${esc(dayName(day))}</strong>`; }
    const filtered = !!(tag || month || day);

    let main;
    let heading = 'h2';
    if (filtered) {
      main = `<p class="blog-filter">${rows.length === 1 ? 'Una entrada' : `${rows.length} entradas`} ${label} · <a href="${esc(link(''))}" data-nav>ver todas</a></p>
        ${rows.length ? `<div class="blog-grid">${rows.slice(0, PAGE).map((p) => card(p)).join('')}</div>` : ''}`;
    } else {
      // Sin filtro: la última en grande y, si hay más, el resto en rejilla.
      const [first, ...rest] = rows;
      heading = 'h3';
      main = featured(first) + (rest.length ? `<h2 class="blog-section-title">Más entradas</h2>
        <div class="blog-grid">${rest.slice(0, PAGE).map((p) => card(p, heading)).join('')}</div>` : '');
      rows = rest;
    }

    root.innerHTML = `<div class="blog-layout"><div class="blog-main">${main}</div>${sidebar(posts, { month, day })}</div>`;

    // «Ver más» cuando hay más de una página.
    let shown = PAGE;
    const grid = root.querySelector('.blog-grid');
    if (!grid || rows.length <= shown) return;
    grid.insertAdjacentHTML('afterend', '<p class="blog-more"><button type="button">Ver más entradas</button></p>');
    root.querySelector('.blog-more button').onclick = () => {
      grid.insertAdjacentHTML('beforeend', rows.slice(shown, shown + PAGE).map((p) => card(p, heading)).join(''));
      shown += PAGE;
      if (shown >= rows.length) root.querySelector('.blog-more')?.remove();
    };
  }

  // ---------- Entrada ----------
  // Recomendadas: primero las que comparten más etiquetas, luego las más nuevas.
  function related(posts, p) {
    const shared = (x) => x.tags.filter((t) => p.tags.includes(t)).length;
    return posts
      .filter((x) => x.slug !== p.slug)
      .map((x) => ({ x, s: shared(x) }))
      .sort((a, b) => b.s - a.s || new Date(b.x.published_at) - new Date(a.x.published_at))
      .slice(0, RELATED)
      .map(({ x }) => x);
  }

  async function showPost(slug) {
    setView('post');
    root.innerHTML = '<p class="blog-empty">Cargando…</p>';
    let p;
    let posts = [];
    try {
      [[p], posts] = await Promise.all([
        api(`select=*&slug=eq.${encodeURIComponent(slug)}&limit=1`),
        loadIndex().catch(() => [])
      ]);
    } catch { /* abajo */ }
    if (!p) {
      document.title = 'Entrada no encontrada · ' + baseTitle;
      root.innerHTML = `<p class="blog-empty">No encontramos esta entrada. <a href="${esc(link(''))}" data-nav>Volver al blog</a></p>`;
      return;
    }
    p.tags = p.tags || [];
    const img = blogImageUrl(cfg, p.cover_img);
    document.title = `${p.title} · ${baseTitle}`;
    setMeta('description', p.summary || '');
    setMeta('og:title', p.title, 'property');
    setMeta('og:description', p.summary || '', 'property');
    setMeta('og:type', 'article', 'property');
    if (img) setMeta('og:image', img, 'property');

    // Anterior y siguiente por fecha.
    const pos = posts.findIndex((x) => x.slug === p.slug);
    const newer = pos > 0 ? posts[pos - 1] : null;
    const older = pos >= 0 && pos < posts.length - 1 ? posts[pos + 1] : null;
    const pager = newer || older ? `<nav class="blog-pager" aria-label="Otras entradas por fecha">
        ${older ? `<a href="${esc(postLink(older))}" data-nav class="blog-pager-prev"><span>← Anterior</span>${esc(older.title)}</a>` : '<span></span>'}
        ${newer ? `<a href="${esc(postLink(newer))}" data-nav class="blog-pager-next"><span>Siguiente →</span>${esc(newer.title)}</a>` : '<span></span>'}
      </nav>` : '';

    const rel = related(posts, p);
    const more = rel.length ? `<section class="blog-related" aria-labelledby="blog-related-title">
        <h2 id="blog-related-title" class="blog-section-title">Sigue leyendo</h2>
        <div class="blog-grid">${rel.map((x) => card(x, 'h3')).join('')}</div>
      </section>` : '';

    const url = location.href;
    const article = `<article class="blog-post">
      <p class="blog-back"><a href="${esc(link(''))}" data-nav>← Todas las entradas</a></p>
      <h1>${esc(p.title)}</h1>
      <p class="blog-meta"><time datetime="${esc(p.published_at)}">${esc(formatDate(p.published_at, locale))}</time>${p.author_name ? ' · ' + esc(p.author_name) : ''} · ${readingMinutes(p.body)} min de lectura</p>
      ${p.summary ? `<p class="blog-summary">${esc(p.summary)}</p>` : ''}
      ${img ? `<figure class="blog-cover"><img src="${esc(img)}" alt="${esc(p.cover_alt || '')}"></figure>` : ''}
      <div class="prose">${renderMarkdown(p.body)}</div>
      ${tagList(p.tags)}
      <p class="blog-share">Compartir:
        <a href="https://bsky.app/intent/compose?text=${encodeURIComponent(p.title + ' ' + url)}" target="_blank" rel="noopener">Bluesky</a> ·
        <a href="https://mastodonshare.com/?text=${encodeURIComponent(p.title)}&url=${encodeURIComponent(url)}" target="_blank" rel="noopener">Mastodon</a> ·
        <a href="https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(p.title)}" target="_blank" rel="noopener">Telegram</a> ·
        <a href="https://wa.me/?text=${encodeURIComponent(p.title + ' ' + url)}" target="_blank" rel="noopener">WhatsApp</a>
      </p>
      ${pager}
    </article>`;

    const when = new Date(p.published_at);
    const side = posts.length ? sidebar(posts, { month: monthKey(when), day: dayKey(when) }) : '';
    // Lectura pausada: la entrada va sola, a todo el ancho; el calendario,
    // el archivo y los temas pasan debajo, después de las recomendadas.
    root.innerHTML = `<div class="blog-reading">${article}${more}${side ? side.replace('class="blog-side"', 'class="blog-side is-below"') : ''}</div>`;
  }

  // Solo se vuelve a pintar si cambia la búsqueda (?p=, ?tag=…), no
  // cuando cambia el # (por ejemplo, el enlace «Contacto» del menú).
  let lastSearch = null;
  function route() {
    if (location.search === lastSearch) return;
    lastSearch = location.search;
    const q = params();
    if (q.get('p')) return showPost(q.get('p'));
    const valid = (v, re) => (v && re.test(v) ? v : undefined);
    return showList({
      tag: q.get('tag') || undefined,
      month: valid(q.get('mes'), /^\d{4}-\d{2}$/),
      day: valid(q.get('dia'), /^\d{4}-\d{2}-\d{2}$/)
    });
  }

  root.addEventListener('click', (ev) => {
    // Flechas del calendario: cambian de mes sin cambiar de página.
    const b = ev.target.closest('button[data-cal]');
    if (b && index) {
      const q = params();
      const selected = q.get('dia') || index.find((x) => x.slug === q.get('p'))?._day;
      const wrap = b.closest('.blog-cal-wrap');
      const dir = b.textContent.trim();
      wrap.innerHTML = calendarHtml(index, b.dataset.cal, selected);
      // El foco sigue en la misma flecha (o en la otra si esta ya no lleva a nada).
      const buttons = wrap.querySelectorAll('.blog-cal-head button');
      const same = [...buttons].find((x) => x.textContent.trim() === dir && !x.disabled);
      (same || [...buttons].find((x) => !x.disabled))?.focus();
      return;
    }

    // Navegación interna sin recargar la página.
    const a = ev.target.closest('a[data-nav]');
    if (!a || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button) return;
    ev.preventDefault();
    history.pushState(null, '', a.getAttribute('href'));
    route();
    const top = (root.closest('section') || root).getBoundingClientRect().top + scrollY - 80;
    if (scrollY > top) window.scrollTo({ top });
  });
  window.addEventListener('popstate', route);
  route();
}
