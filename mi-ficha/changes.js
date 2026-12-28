/*
 * ARCHIPIÉLAGO VIVO · DIFERENCIAS ENTRE DOS VERSIONES DE UNA FICHA
 * Pinta item_changes.changes como «Antes / Después», con lo quitado y lo
 * añadido marcado. Lo usan mi-ficha/ y el panel. Devuelve HTML ya escapado.
 */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isEmpty = (v) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);

const CONSENTS = {
  publication: 'Permiso para publicar la ficha', contact: 'Permiso para escribirle',
  whatsapp: 'Entrar en la comunidad de WhatsApp', telegram: 'Entrar en la comunidad de Telegram', newsletter: 'Recibir las novedades por correo',
  youtube: 'Subir una copia de su vídeo a YouTube'
};

// Diferencia por palabras: [['=', texto], ['-', texto], ['+', texto], …]
export function wordDiff(before, after) {
  const text = (s) => String(s).replace(/\r\n/g, '\n');
  const a = text(before).match(/\s+|[^\s]+/g) || [];
  const b = text(after).match(/\s+|[^\s]+/g) || [];
  if (a.length * b.length > 1500000) return [['-', before], ['+', after]];
  const w = b.length + 1;
  const lcs = new Uint16Array((a.length + 1) * w);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i * w + j] = a[i] === b[j] ? lcs[(i + 1) * w + j + 1] + 1
        : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
    }
  }
  const out = [];
  const push = (op, t) => {
    if (out.length && out[out.length - 1][0] === op) out[out.length - 1][1] += t;
    else out.push([op, t]);
  };
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { push('=', a[i]); i++; j++; }
    else if (j >= b.length || (i < a.length && lcs[(i + 1) * w + j] >= lcs[i * w + j + 1])) push('-', a[i++]);
    else push('+', b[j++]);
  }
  return out;
}

const NONE = '<em class="chg-none">Vacío</em>';
const plain = (v) => v === true ? 'Sí' : v === false ? 'No' : esc(v);

function sides(from, to) {
  if (Array.isArray(from) || Array.isArray(to)) {
    const a = isEmpty(from) ? [] : [].concat(from);
    const b = isEmpty(to) ? [] : [].concat(to);
    const list = (xs, other, tag) => xs.map((x) =>
      `<li>${other.includes(x) ? esc(x) : `<${tag}>${esc(x)}</${tag}>`}</li>`).join('');
    return [a.length ? `<ul>${list(a, b, 'del')}</ul>` : NONE, b.length ? `<ul>${list(b, a, 'ins')}</ul>` : NONE];
  }
  if (typeof from === 'string' && typeof to === 'string' && from && to) {
    const parts = wordDiff(from, to);
    // Si no se parecen en nada, es más claro ver los dos textos enteros.
    const same = parts.filter(([op]) => op === '=').reduce((n, [, t]) => n + t.trim().length, 0);
    if (same >= Math.min(from.length, to.length) * 0.25) {
      const side = (skip, op, tag) => parts.filter(([o]) => o !== skip)
        .map(([o, t]) => (o === op ? `<${tag}>${esc(t)}</${tag}>` : esc(t))).join('');
      return [side('+', '-', 'del'), side('-', '+', 'ins')];
    }
  }
  return [isEmpty(from) ? NONE : `<del>${plain(from)}</del>`, isEmpty(to) ? NONE : `<ins>${plain(to)}</ins>`];
}

/**
 * changes   contenido de item_changes.changes
 * fields    campos del tipo (item_types.fields), para los nombres y el orden
 * imageUrl  ruta guardada → URL
 * item      opcional: ficha publicada; «Antes» sale de ella y no de lo que
 *           había al proponer el cambio
 */
export function renderChanges(changes, { fields = [], imageUrl, item = null }) {
  const labelOf = (k) => k === 'location' ? 'Ubicación' : k === 'img' ? 'Imagen'
    : fields.find((f) => f.key === k)?.label || k;
  const order = ['name', 'location', 'img', ...fields.map((f) => 'data.' + f.key)];
  const rank = (k) => { const n = order.indexOf(k); return n < 0 ? 999 : n; };

  const live = (key, from) => {
    if (!item) return from;
    if (key === 'name') return item.name;
    if (key === 'img') return item.img;
    if (key.startsWith('data.')) return item.data?.[key.slice(5)];
    return from;
  };

  const rows = Object.entries(changes).sort(([a], [b]) => rank(a) - rank(b)).map(([key, c]) => {
    let title, before, after;
    if (key.startsWith('public.')) {
      title = labelOf(key.slice(7)) + ': quién puede verlo';
      const text = (v) => v ? 'Todo el mundo' : 'Solo el equipo';
      [before, after] = [`<del>${text(c.from)}</del>`, `<ins>${text(c.to)}</ins>`];
    } else if (key.startsWith('consent.')) {
      title = CONSENTS[key.slice(8)] || 'Permiso: ' + key.slice(8);
      [before, after] = [`<del>${plain(c.from)}</del>`, `<ins>${plain(c.to)}</ins>`];
    } else {
      title = key === 'name' ? 'Nombre' : labelOf(key.replace(/^data\./, ''));
      if (c.removed) [before, after] = ['<em class="chg-none">Dato borrado; no se conserva</em>', NONE];
      else if (key === 'img') {
        const pic = (v, alt) => isEmpty(v) ? '<em class="chg-none">Sin imagen</em>'
          : `<img src="${esc(imageUrl(v))}" alt="${alt}" loading="lazy">`;
        [before, after] = [pic(live(key, c.from), 'Imagen anterior'), pic(c.to, 'Imagen nueva')];
      } else [before, after] = sides(live(key, c.from), c.to);
    }
    return `<div class="chg-row"><h4>${esc(title)}</h4>
      <div class="chg-side"><span class="chg-tag">Antes</span><div>${before}</div></div>
      <div class="chg-side"><span class="chg-tag">Después</span><div>${after}</div></div></div>`;
  });
  return `<div class="chg">${rows.join('')}</div>`;
}
