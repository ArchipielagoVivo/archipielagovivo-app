/*
 * ARCHIPIÉLAGO VIVO · PANEL · CONTACTO Y PERMISOS EN EL LISTADO
 * Correo, teléfono, permisos e imagen de cada ficha, para verlos en tabla,
 * ordenar y filtrar. Son datos privados: solo se leen con sesión del equipo.
 * Si falta la imagen, sus enlaces y cómo ponerla sin abrir la ficha.
 */
const active = (c) => c.status === 'granted' && !c.withdrawn_at;
const forTv = (c) => c.purpose === 'tv'
  || (['publication', 'youtube'].includes(c.purpose) && /Archipiélago Vivo TV/i.test(c.consent_text || ''));

// Mismo criterio que la base de datos para la TV: el permiso puede venir
// dentro del texto que se aceptó al publicar o al dar el vídeo.
export const PERMITS = [
  { key: 'publication', label: 'Publicar', title: 'Publicar la ficha en el mapa' },
  { key: 'contact', label: 'Dudas', title: 'Escribirles si hay dudas sobre la ficha' },
  { key: 'newsletter', label: 'Novedades', title: 'Recibir las novedades por correo' },
  { key: 'telegram', label: 'Telegram', title: 'Entrar en la comunidad de Telegram' },
  { key: 'whatsapp', label: 'WhatsApp', title: 'Entrar en la comunidad de WhatsApp' },
  { key: 'youtube', label: 'YouTube', title: 'Subir una copia de su vídeo a YouTube' },
  { key: 'tv', label: 'TV', title: 'Poner su vídeo en Archipiélago Vivo TV', test: forTv }
];

// yes · withdrawn (lo dieron y ya no vale) · no (dijeron que no) · none (no consta)
export function permit(rows, p) {
  const own = (rows || []).filter(p.test || ((c) => c.purpose === p.key));
  if (own.some(active)) return 'yes';
  if (own.some((c) => c.withdrawn_at || c.status === 'withdrawn')) return 'withdrawn';
  return own.some((c) => c.status === 'denied') ? 'no' : 'none';
}

export const mails = (e) => [...new Set([e.contributor_email, e.data?.email].map((x) => String(x || '').trim()).filter(Boolean))];
export const phone = (e) => String(e.data?.phone || '').trim();

// Dónde buscar la imagen que falta: su web, sus redes y la fuente de la ficha.
const SITES = {
  instagram: ['Instagram', 'instagram.com/'], facebook: ['Facebook', 'facebook.com/'], bsky: ['Bluesky', 'bsky.app/profile/'],
  linkedin: ['LinkedIn', 'linkedin.com/in/'], github: ['GitHub', 'github.com/'], mastodon: ['Mastodon'], pixelfed: ['Pixelfed'],
  telegram: ['Telegram', 't.me/'], threads: ['Threads', 'threads.net/@'], tiktok: ['TikTok', 'tiktok.com/@'],
  x: ['X', 'x.com/'], youtube: ['YouTube', 'youtube.com/@']
};
// Acepta la dirección completa, sin https, @usuario o @usuario@servidor.
function link(value, base) {
  const v = String(value || '').trim();
  if (/^https?:\/\//i.test(v)) return v;
  const fedi = v.match(/^@?([\w.-]+)@([\w-]+(?:\.[\w-]+)+)$/);
  if (fedi) return `https://${fedi[2]}/@${fedi[1]}`;
  if (base && /^@?[\w.-]+$/.test(v)) return 'https://' + base + v.replace(/^@/, '');
  return /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(v) ? 'https://' + v : '';
}
export function places(e) {
  const d = e.data || {};
  const all = [['Web', link(d.url)], ...Object.entries(SITES).map(([k, [name, base]]) => [name, link(d[k], base)]), ['Fuente', link(e.source_reference)]];
  return all.filter(([, u], i) => u && all.findIndex((x) => x[1] === u) === i);
}

const RANK = { yes: 0, withdrawn: 1, no: 2, none: 3 };
const TEXT = { yes: 'Sí', withdrawn: 'Retirado', no: 'No', none: '—' };

// Los permisos de todas las fichas, por ID. La API da mil filas como mucho cada vez.
export async function readConsents(sb) {
  const found = new Map();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('consents').select('item_id, purpose, status, withdrawn_at, consent_text')
      .order('consent_id').range(from, from + 999);
    if (error) return null;
    data.forEach((c) => { if (!found.has(c.item_id)) found.set(c.item_id, []); found.get(c.item_id).push(c); });
    if (data.length < 1000) return found;
  }
}

// getConsents(): lo que da readConsents, o null si no se han podido leer.
export function initItemTable({ esc, select, imageSelect, imageUrl, getConsents, onSort, problems }) {
  let sort = { key: '', down: false };
  const of = (e) => getConsents()?.get(e.id);

  select.innerHTML = `<option value="">Contacto y permisos: todo</option>
    <optgroup label="Contacto">
      <option value="mail:1">Con correo</option><option value="mail:0">Sin correo</option>
      <option value="phone:1">Con teléfono</option><option value="phone:0">Sin teléfono</option>
      <option value="links:1">Con enlaces o teléfonos que no funcionan</option>
    </optgroup>
    <optgroup label="Dieron permiso">${PERMITS.map((p) => `<option value="${p.key}:1">${esc(p.label)}: sí</option>`).join('')}</optgroup>
    <optgroup label="Sin permiso">${PERMITS.map((p) => `<option value="${p.key}:0">${esc(p.label)}: no</option>`).join('')}</optgroup>`;

  const has = (e, key) => (key === 'mail' ? mails(e).length > 0 : key === 'phone' ? !!phone(e) : key === 'links' ? problems(e).length > 0
    : permit(of(e), PERMITS.find((p) => p.key === key)) === 'yes');
  function matches(e) {
    if (imageSelect.value && !!e.img !== (imageSelect.value === '1')) return false;
    if (!select.value) return true;
    const [key, want] = select.value.split(':');
    return has(e, key) === (want === '1');
  }

  // Lo vacío va siempre al final, también al dar la vuelta al orden.
  function sorted(rows) {
    if (!sort.key) return rows;
    const name = (a, b) => a.name.localeCompare(b.name, 'es');
    const dir = sort.down ? -1 : 1;
    const p = PERMITS.find((x) => x.key === sort.key);
    if (p) return [...rows].sort((a, b) => dir * (RANK[permit(of(a), p)] - RANK[permit(of(b), p)]) || name(a, b));
    const val = { name: (e) => e.name, mail: (e) => mails(e)[0] || '', phone }[sort.key];
    return [...rows].sort((a, b) => !val(a) - !val(b) || dir * val(a).localeCompare(val(b), 'es') || name(a, b));
  }

  const head = (key, label, title = '') => {
    const on = sort.key === key;
    return `<th aria-sort="${on ? (sort.down ? 'descending' : 'ascending') : 'none'}"><button type="button" class="sort" data-sort="${key}" title="${esc(title || 'Ordenar')}">${esc(label)}<span aria-hidden="true">${on ? (sort.down ? ' ▼' : ' ▲') : ''}</span></button></th>`;
  };

  const imageCell = (e) => (e.img ? `<img src="${esc(imageUrl(e.img))}" alt="" loading="lazy">` : `<div class="it-add">
    <button type="button" data-upload="${esc(e.id)}" aria-label="Subir imagen de ${esc(e.name)}">Subir</button>
    <button type="button" data-paste="${esc(e.id)}" title="Pegar una imagen copiada" aria-label="Pegar imagen de ${esc(e.name)}">Pegar</button></div>`);
  const search = (e) => 'https://duckduckgo.com/?iax=images&ia=images&q=' + encodeURIComponent([e.name, e.area, 'logo'].filter(Boolean).join(' '));
  const where = (e) => (e.img ? '' : `<br><small class="it-where">Buscar imagen: ${[...places(e), ['Buscador', search(e)]]
    .map(([name, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(name)}</a>`).join(' · ')}</small>`);

  const broken = (e) => problems(e).map((p) => `<br><small class="link-warn">${esc(p.label)}: ${esc(p.problem)}</small>`).join('');

  // extra(e): lo que va debajo del nombre · pick: casillas para marcar
  function html(rows, { extra, pick }) {
    const read = getConsents();
    const hidden = (e, key) => (e.private_fields || []).includes(key) ? ' <small>(privado)</small>' : '';
    return `<div class="imp-scroll it-wrap"><table class="table it-table"><thead><tr>${pick ? '<th>Marcar</th>' : ''}
      <th>Imagen</th>${head('name', 'Ficha')}${head('mail', 'Correo')}${head('phone', 'Teléfono')}${PERMITS.map((p) => head(p.key, p.label, p.title)).join('')}</tr></thead><tbody>
      ${rows.map((e) => `<tr class="${pick ? 'item-pick' : ''}">${pick ? `<td><input type="checkbox" value="${esc(e.id)}" aria-label="Marcar ${esc(e.name)}"></td>` : ''}
        <td class="it-img">${imageCell(e)}</td>
        <td><button type="button" class="linklike item-open" data-id="${esc(e.id)}">${esc(e.name)}</button><br>${extra(e)}${broken(e)}${where(e)}</td>
        <td class="it-mail">${mails(e).map((m) => `<a href="mailto:${esc(encodeURIComponent(m).replace('%40', '@'))}">${esc(m)}</a>${m === e.contributor_email ? '' : hidden(e, 'email')}`).join('<br>') || '—'}</td>
        <td>${phone(e) ? `<a href="tel:${esc(phone(e).replace(/[^\d+]/g, ''))}">${esc(phone(e))}</a>${hidden(e, 'phone')}` : '—'}</td>
        ${PERMITS.map((p) => { const s = read ? permit(of(e), p) : ''; return `<td class="it-${s}">${read ? TEXT[s] : '?'}</td>`; }).join('')}</tr>`).join('')}
      </tbody></table></div>`;
  }

  // Un clic en la cabecera ordena; otro, al revés; el tercero vuelve al de siempre.
  function sortBy(key) {
    sort = sort.key !== key ? { key, down: false } : sort.down ? { key: '', down: false } : { key, down: true };
    onSort();
    document.querySelector(`#list [data-sort="${key}"]`)?.focus();
  }

  return { matches, sorted, html, sortBy };
}

// ---------- Poner la imagen sin abrir la ficha ----------
const MAX = 2 * 1024 * 1024; // el límite del almacén
async function shrink(file) {
  const img = new Image();
  const url = URL.createObjectURL(file);
  try {
    img.src = url;
    await img.decode().catch(() => { throw new Error('No es una imagen que se pueda leer.'); });
    const w = img.naturalWidth || 600, h = img.naturalHeight || 600;
    const scale = Math.min(1, 1200 / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((r) => { canvas.toBlob(r, 'image/webp', 0.9); });
    if (!blob || blob.size > MAX) throw new Error('No se ha podido preparar la imagen: prueben con otra más pequeña.');
    return { blob, small: Math.min(w, h) < 300 };
  } finally { URL.revokeObjectURL(url); }
}

// done(e, small): la ficha ya tiene su imagen; small avisa de que es muy pequeña.
export function initQuickImage({ sb, bucket, find, message, done }) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  let target = null;

  async function save(e, file) {
    message(`Guardando la imagen de «${e.name}»…`);
    const files = sb.storage.from(bucket);
    let path = null;
    try {
      const { blob, small } = await shrink(file);
      const to = `${e.id}/logo-${Date.now().toString(36)}.${blob.type === 'image/webp' ? 'webp' : 'png'}`;
      const up = await files.upload(to, blob, { contentType: blob.type });
      if (up.error) throw new Error(up.error.message);
      path = to;
      // Si alguien la cambió entretanto, no se pisa.
      const { data, error } = await sb.from('items').update({ img: path }).eq('id', e.id).eq('updated_at', e.updated_at).select('updated_at');
      if (error) throw new Error(error.message);
      if (!data.length) throw new Error('la ficha ha cambiado entretanto. Recarguen la lista y prueben otra vez.');
      Object.assign(e, { img: path, updated_at: data[0].updated_at });
      done(e, small);
    } catch (err) {
      if (path) await files.remove([path]);
      message(`No se ha guardado la imagen de «${e.name}»: ${err.message}`, 'err');
    }
  }

  input.addEventListener('change', () => {
    const file = input.files[0];
    if (file && target) save(target, file);
    input.value = '';
  });

  return {
    upload(id) { target = find(id); input.click(); },
    async paste(id) {
      const e = find(id);
      try {
        for (const item of await navigator.clipboard.read()) {
          const type = item.types.find((t) => t.startsWith('image/'));
          if (type) { await save(e, await item.getType(type)); return; }
        }
        message('No hay ninguna imagen copiada. En la web de la entidad: botón derecho sobre la imagen y «Copiar imagen».', 'err');
      } catch {
        message('El navegador no ha dejado leer lo copiado. Den permiso o guarden la imagen y pulsen «Subir».', 'err');
      }
    }
  };
}
