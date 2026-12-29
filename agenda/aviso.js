/*
 * ARCHIPIÉLAGO VIVO · AGENDA · Marcar una actividad como cancelada o aplazada
 * Lo usan mi-ficha/ y el panel. Pregunta cuál y el motivo, enseña cómo queda el
 * cartel y prepara una copia con la banda, para Telegram. Quién puede lo decide
 * la base de datos (set_activity_notice).
 */
import { extraField, mailNote } from './novedades.js';

const A = window.AVAgenda;
const HELP = {
  cancelled: 'Ya no se hace.',
  postponed: 'Se hará otro día. Cuando sepas la fecha, ponla en «Cambiar» y el aviso se quita solo. Si ya la sabes, cambia directamente el día.'
};

// ask(a) → { notice, text, extra } o null si se arrepiente.
function ask(a, esc, src, followers) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.className = 'ac-notice';
    d.setAttribute('aria-labelledby', 'ac-notice-title');
    d.innerHTML = `<form method="dialog"><h2 id="ac-notice-title" tabindex="-1">Cancelar o aplazar</h2>
      <p>«${esc(a.title)}», ${esc(A.when(a))}. Se verá en la agenda desde ahora.${followers ? ` ${mailNote(followers)}` : ''}</p>
      <fieldset class="av-field"><legend>¿Qué ha pasado?</legend>${Object.entries(A.NOTICES).map(([k, name]) =>
        `<label class="av-option"><input type="radio" name="notice" value="${k}"${k === (a.notice || 'cancelled') ? ' checked' : ''}> ${name}</label>`).join('')}
        <p class="av-help" id="ac-notice-help"></p></fieldset>
      <div class="av-field"><label for="ac-notice-text">Motivo (opcional)</label>
        <input type="text" id="ac-notice-text" maxlength="140" value="${esc(a.notice_text ?? '')}" placeholder="Por ejemplo: por el mal tiempo"></div>
      ${followers ? extraField('ac-notice-extra') : ''}
      ${src ? `<div class="ac-notice-img"><img src="${esc(src)}" alt="Así se verá el cartel"><span></span></div>` : ''}
      <div class="av-nav"><button type="button" class="button button-secondary" data-no>Volver</button>
        <button type="submit" class="button button-primary" value="ok">Poner el aviso</button></div></form>`;
    const f = d.querySelector('form');
    const sync = () => {
      const k = f.elements.notice.value;
      d.querySelector('#ac-notice-help').textContent = HELP[k];
      if (src) d.querySelector('.ac-notice-img span').innerHTML = A.band({ notice: k });
    };
    f.addEventListener('change', sync);
    d.querySelector('[data-no]').addEventListener('click', () => d.close());
    d.addEventListener('close', () => {
      resolve(d.returnValue === 'ok' ? { notice: f.elements.notice.value, text: f.elements['ac-notice-text'].value.trim(), extra: f.elements['ac-notice-extra']?.value.trim() || null } : null);
      d.remove();
    });
    document.body.append(d);
    sync();
    d.showModal();
    d.querySelector('h2').focus();
  });
}

const load = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });

/** El cartel con la banda encima, en JPG. */
async function stamp(blob, notice) {
  const pic = await createImageBitmap(blob);
  const band = await load('data:image/svg+xml,' + encodeURIComponent(A.band({ notice })));
  const canvas = document.createElement('canvas');
  canvas.width = pic.width;
  canvas.height = pic.height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(pic, 0, 0);
  const h = pic.width * band.height / band.width;
  ctx.drawImage(band, 0, Math.min(0, (pic.height - h) / 2), pic.width, h);
  return new Promise((r) => { canvas.toBlob(r, 'image/jpeg', 0.85); });
}

// → { text } con lo que se ha hecho, { error } o null si no se ha hecho nada.
export async function setNotice({ sb, cfg, esc, a, remove, followers = 0 }) {
  const files = sb.storage.from(cfg.imagesBucket || 'item-images');
  const src = a.img ? files.getPublicUrl(a.img).data.publicUrl : '';
  const want = await ask(a, esc, src, followers);
  if (!want) return null;
  let path = null;
  if (src) {
    // Si falla, el aviso se pone igual: solo Telegram se queda con el cartel sin banda.
    try {
      const out = await stamp(await (await fetch(src)).blob(), want.notice);
      const to = `actividades/${a.item_id || 'SIN-FICHA'}/${crypto.randomUUID()}.jpg`;
      if (!(await files.upload(to, out, { contentType: out.type })).error) path = to;
    } catch { /* sin imagen con banda */ }
  }
  const { data, error } = await sb.rpc('set_activity_notice', { p_id: a.id, p_notice: want.notice, p_text: want.text, p_img: path, ...(want.extra ? { p_extra: want.extra } : {}) });
  if (error || !data) {
    if (path) await remove([path]);
    return { error: error?.message || 'No se ha podido hacer. Vuelve a probar.' };
  }
  if (a.notice_img) await remove([a.notice_img]);
  return { text: `sale como ${A.NOTICES[want.notice].toLowerCase()}.` };
}

export async function clearNotice({ sb, a, remove, followers = 0 }) {
  if (followers && !confirm(`¿Quitar el aviso? ${mailNote(followers)}`)) return null;
  const { data, error } = await sb.rpc('set_activity_notice', { p_id: a.id, p_notice: null });
  if (error || !data) return { error: error?.message || 'No se ha podido hacer. Vuelve a probar.' };
  if (a.notice_img) await remove([a.notice_img]);
  return { text: 'ya no lleva aviso.' };
}
