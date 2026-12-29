/*
 * ARCHIPIÉLAGO VIVO · PANEL · PESTAÑA BLOG
 * Escribir, programar, publicar y retirar entradas. El texto va en
 * Markdown, pero la barra de botones lo hace sin saber Markdown.
 */
import { renderMarkdown, slugify, blogImageUrl, formatDate } from '../blog/render.js';

export function initBlog({ sb, cfg, esc, norm, flash, getSession }) {
  const $ = (sel) => document.querySelector(sel);
  const BUCKET = cfg.blog?.imagesBucket || 'blog-images';
  const locale = cfg.locale || 'es';
  const form = $('#post-form');
  const body = $('#pe-body');

  let posts = [];
  let current = null;
  let slugTouched = false;

  // ---------- Listado ----------
  async function load() {
    $('#blog-list').innerHTML = '<p class="empty">Cargando…</p>';
    const { data, error } = await sb.from('posts').select('*')
      .order('published_at', { ascending: false, nullsFirst: true })
      .order('updated_at', { ascending: false });
    if (error) { $('#blog-list').innerHTML = `<p class="empty">Error: ${esc(error.message)}</p>`; return; }
    posts = data;
    render();
  }

  function stateBadge(p) {
    if (p.status === 'draft') return '<span class="badge b-hidden">Borrador</span>';
    if (new Date(p.published_at) > new Date()) return `<span class="badge b-pending">Programada · ${esc(formatDate(p.published_at, locale))}</span>`;
    return '<span class="badge b-verified">Publicada</span>';
  }

  function render() {
    const f = $('#blog-filter').value;
    const q = norm($('#blog-search').value);
    const rows = posts.filter((p) => f === 'all' || p.status === f)
      .filter((p) => !q || norm([p.title, p.summary, p.author_name, (p.tags || []).join(' ')].join(' ')).includes(q));
    if (!rows.length) {
      $('#blog-list').innerHTML = `<p class="empty">${posts.length ? 'Sin resultados.' : 'Todavía no hay entradas. Empieza con «+ Nueva entrada».'}</p>`;
      return;
    }
    $('#blog-list').innerHTML = rows.map((p) => {
      const img = blogImageUrl(cfg, p.cover_img);
      const when = p.published_at ? formatDate(p.published_at, locale) : 'Sin publicar';
      return `<button class="item" data-id="${esc(p.id)}">
        ${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : `<span class="noimg">✎</span>`}
        <span><h3>${esc(p.title)}</h3>
        <span class="sub">${esc([when, p.author_name].filter(Boolean).join(' · '))}</span><br>
        ${stateBadge(p)}</span>
      </button>`;
    }).join('');
  }

  $('#blog-list').addEventListener('click', (ev) => {
    const b = ev.target.closest('.item');
    if (b) open(posts.find((p) => p.id === b.dataset.id));
  });
  $('#blog-filter').addEventListener('change', render);
  $('#blog-search').addEventListener('input', render);
  $('#new-post').addEventListener('click', () => open(null));

  // ---------- Editor ----------
  const toLocalInput = (iso) => {
    if (!iso) return '';
    // De 5 en 5 minutos (step=300), redondeando hacia atrás.
    const d = new Date(Math.floor(new Date(iso).getTime() / 300000) * 300000);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  };

  function open(post) {
    current = post ? { ...post } : { status: 'draft', tags: [], body: '' };
    slugTouched = !!post;
    form.reset();
    $('#pe-title').textContent = post ? post.title : 'Nueva entrada';
    form.title.value = current.title || '';
    form.summary.value = current.summary || '';
    body.value = current.body || '';
    form.cover_alt.value = current.cover_alt || '';
    form.author_name.value = current.author_name ?? (post ? '' : (getSession()?.user?.user_metadata?.name || ''));
    form.tags.value = (current.tags || []).join(', ');
    form.published_at.value = toLocalInput(current.published_at);
    form.slug.value = current.slug || '';
    setCover(current.cover_img);
    $('#pe-file').value = '';
    const pubUrl = postUrl(current);
    $('#pe-facts').innerHTML = post ? [
      ['Creada', new Date(post.created_at).toLocaleString(locale)],
      ['Última edición', new Date(post.updated_at).toLocaleString(locale)],
      ['Enlace', post.status === 'published' && pubUrl ? `<a href="${esc(pubUrl)}" target="_blank" rel="noopener">Ver en la web</a>` : '']
    ].filter(([, v]) => v).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${k === 'Enlace' ? v : esc(v)}</dd>`).join('') : '';
    showTab('write');
    flash($('#pe-msg'), '');
    $('#pe-delete').hidden = !post;
    $('#pe-unpublish').hidden = current.status !== 'published';
    $('#pe-publish').textContent = current.status === 'published' ? 'Guardar y mantener publicada' : 'Publicar';
    $('#post-editor').showModal();
  }

  function postUrl(p) {
    const base = cfg.blog?.publicUrl;
    return base && p?.slug ? `${base}${base.includes('?') ? '&' : '?'}p=${encodeURIComponent(p.slug)}` : '';
  }

  function setCover(img) {
    current.cover_img = img || null;
    const url = blogImageUrl(cfg, img);
    if (url) { $('#pe-cover').src = url; } else { $('#pe-cover').removeAttribute('src'); }
    $('#pe-cover-del').hidden = !url;
  }

  form.title.addEventListener('input', () => { if (!slugTouched) form.slug.value = slugify(form.title.value); });
  form.slug.addEventListener('input', () => { slugTouched = true; });
  $('#pe-cover-del').onclick = () => setCover(null);
  $('#pe-file').addEventListener('change', () => {
    const f = $('#pe-file').files[0];
    if (f) { $('#pe-cover').src = URL.createObjectURL(f); $('#pe-cover-del').hidden = true; }
  });

  // Pestañas Escribir / Vista previa
  function showTab(tab) {
    form.querySelectorAll('.pe-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    const preview = tab === 'preview';
    body.hidden = preview;
    $('#pe-toolbar').hidden = preview;
    $('#pe-preview').hidden = !preview;
    if (preview) $('#pe-preview').innerHTML = renderMarkdown(body.value) || '<p class="hint">Nada que mostrar todavía.</p>';
  }
  form.querySelector('.pe-tabs').addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-tab]');
    if (b) showTab(b.dataset.tab);
  });

  // ---------- Barra de formato ----------
  function wrapSelection(before, after = before, placeholder = 'texto') {
    const { selectionStart: s, selectionEnd: e, value } = body;
    const sel = value.slice(s, e) || placeholder;
    body.setRangeText(before + sel + after, s, e, 'end');
    body.setSelectionRange(s + before.length, s + before.length + sel.length);
    body.focus();
  }
  function prefixLines(prefix) {
    const { selectionStart: s, selectionEnd: e, value } = body;
    const start = value.lastIndexOf('\n', s - 1) + 1;
    const block = value.slice(start, e) || '';
    const out = block.split('\n').map((l) => prefix + l.replace(/^(#{1,6} |> |- )/, '')).join('\n');
    body.setRangeText(out, start, e, 'end');
    body.focus();
  }
  function insertBlock(text) {
    const { selectionStart: s, value } = body;
    const pre = s > 0 && value[s - 1] !== '\n' ? '\n\n' : '';
    body.setRangeText(pre + text + '\n', s, body.selectionEnd, 'end');
    body.focus();
  }

  $('#pe-toolbar').addEventListener('click', (ev) => {
    const b = ev.target.closest('button[data-md]');
    if (!b) return;
    const kind = b.dataset.md;
    if (kind === 'bold') wrapSelection('**');
    else if (kind === 'italic') wrapSelection('_');
    else if (kind === 'h2') prefixLines('## ');
    else if (kind === 'ul') prefixLines('- ');
    else if (kind === 'quote') prefixLines('> ');
    else if (kind === 'link') {
      const url = prompt('Pega la dirección del enlace (https://…)');
      if (url) wrapSelection('[', `](${url.trim()})`, 'texto del enlace');
    }
  });

  async function uploadImage(file) {
    if (!current.id) current.id = crypto.randomUUID();
    const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace('jpeg', 'jpg');
    const base = slugify(file.name.replace(/\.[^.]+$/, '')).slice(0, 40);
    const path = `${current.id}/${base}-${Date.now().toString(36)}.${ext}`;
    const { error } = await sb.storage.from(BUCKET).upload(path, file, { contentType: file.type });
    if (error) throw error;
    return path;
  }

  $('#pe-inline-file').addEventListener('change', async (ev) => {
    const file = ev.target.files[0];
    ev.target.value = '';
    if (!file) return;
    const msg = $('#pe-msg');
    flash(msg, 'Subiendo imagen…');
    try {
      const path = await uploadImage(file);
      const alt = prompt('Describe brevemente la imagen (para quien no puede verla):', '') || '';
      insertBlock(`![${alt.replace(/[\[\]]/g, '')}](${blogImageUrl(cfg, path)})`);
      flash(msg, 'Imagen insertada.', 'ok');
    } catch (err) {
      flash(msg, 'No se pudo subir la imagen: ' + err.message, 'err');
    }
  });

  // ---------- Guardar ----------
  function readForm() {
    const local = form.published_at.value;
    return {
      title: form.title.value.trim(),
      summary: form.summary.value.trim() || null,
      body: body.value,
      cover_alt: form.cover_alt.value.trim() || null,
      author_name: form.author_name.value.trim() || null,
      tags: form.tags.value.split(',').map((t) => t.trim()).filter(Boolean),
      published_at: local ? new Date(local).toISOString() : null,
      slug: slugify(form.slug.value || form.title.value)
    };
  }

  async function save(extra = {}) {
    const msg = $('#pe-msg');
    const patch = { ...readForm(), ...extra };
    if (!patch.title) { flash(msg, 'Ponle un título.', 'err'); return false; }
    flash(msg, 'Guardando…');

    const file = $('#pe-file').files[0];
    try {
      if (file) setCover(await uploadImage(file));
    } catch (err) { flash(msg, 'No se pudo subir la portada: ' + err.message, 'err'); return false; }
    patch.cover_img = current.cover_img;

    const isNew = !posts.some((p) => p.id === current.id);
    const q = isNew
      ? sb.from('posts').insert({ ...patch, id: current.id || undefined }).select().single()
      : sb.from('posts').update(patch).eq('id', current.id).select().single();
    const { data, error } = await q;
    if (error) {
      flash(msg, error.code === '23505' ? 'Ya hay otra entrada con esa dirección web. Cámbiala.' : error.message, 'err');
      return false;
    }
    current = data;
    return true;
  }

  async function done() { $('#post-editor').close(); await load(); }

  $('#pe-close').onclick = () => $('#post-editor').close();
  $('#pe-save').onclick = async () => { if (await save()) done(); };
  $('#pe-publish').onclick = async () => { if (await save({ status: 'published' })) done(); };
  $('#pe-unpublish').onclick = async () => {
    if (await save({ status: 'draft' })) done();
  };
  $('#pe-delete').onclick = async () => {
    if (!confirm('¿Borrar esta entrada para siempre?')) return;
    const { error } = await sb.from('posts').delete().eq('id', current.id);
    if (error) { flash($('#pe-msg'), error.message, 'err'); return; }
    const { data: files } = await sb.storage.from(BUCKET).list(current.id);
    if (files?.length) await sb.storage.from(BUCKET).remove(files.map((f) => `${current.id}/${f.name}`));
    done();
  };

  return { load };
}
