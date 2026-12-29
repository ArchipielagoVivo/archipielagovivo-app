/*
 * ARCHIPIÉLAGO VIVO · PANEL · FUSIONAR Y ELIMINAR FICHAS
 * Las reglas las pone la base de datos (merge_items y delete_hidden_items):
 * al fusionar desaparece siempre una ficha de oficio sin respuesta, y solo
 * se eliminan fichas ocultas o rechazadas.
 */
const isTeam = (e) => e.team_state === 'unclaimed';
export const isHidden = (e) => e.status !== 'active' || e.verification_status === 'rejected';

const BASE = [['name', 'Nombre'], ['location', 'Lugar'], ['img', 'Imagen'],
  ['contributor_email', 'Correo de contacto'], ['source_reference', 'Fuente']];
const host = (e) => String(e.data?.url || '').toLowerCase().replace(/^https?:\/\/(www\.)?/, '').split(/[/?#]/)[0];
const place = (e) => [e.locality, e.area].filter(Boolean).join(', ');
const text = (v) => (Array.isArray(v) ? v.join(', ') : typeof v === 'boolean' ? (v ? 'Sí' : 'No') : String(v ?? ''));
const empty = (v) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
const value = (e, f) => (f === 'location' ? place(e) || e.location_text || '' : f.startsWith('data.') ? e.data?.[f.slice(5)] : e[f]);

// getItems: las fichas ya cargadas · reasons(e): por qué no se ve ·
// done(texto): volver a cargar las listas y contar lo que ha pasado.
export function initItemActions({ sb, esc, flash, bucket, imageUrl, storedPath, typeOf, getItems, reasons, done }) {
  const $ = (sel) => document.querySelector(sel);
  const mg = $('#mg-dialog'), del = $('#del-dialog');
  for (const d of [mg, del]) d.addEventListener('click', (ev) => { if (ev.target.closest('[data-close]')) d.close(); });

  // Borra las imágenes guardadas de una ficha. Devuelve false si algo falla.
  async function removeImages(id, images = []) {
    const files = sb.storage.from(bucket);
    // Los carteles de sus actividades (mi-ficha/actividades.js).
    const posters = (await files.list(`actividades/${id}`)).data || [];
    if (posters.length) await files.remove(posters.map((f) => `actividades/${id}/${f.name}`));
    const { data, error } = await files.list(id);
    if (error) return false;
    const paths = [...(data || []).map((f) => `${id}/${f.name}`), ...images.map(storedPath).filter((p) => p.startsWith('pending/'))];
    return !paths.length || !(await files.remove(paths)).error;
  }

  // ---------- Fusionar ----------
  let first = null, keep = null, drop = null;

  function openMerge(item) {
    first = item;
    // Desaparece una de oficio sin respuesta: hace falta que lo sea al menos una.
    const others = getItems().filter((e) => e.id !== item.id && e.type === item.type && (isTeam(item) || isTeam(e)));
    const alike = (e) => (host(e) && host(e) === host(item))
      || (e.contributor_email && e.contributor_email === item.contributor_email);
    const byName = (a, b) => a.name.localeCompare(b.name, 'es');
    const option = (e) => `<option value="${esc(e.id)}">${esc(e.name)} · ${esc(place(e) || 'Canarias')}${isTeam(e) ? '' : ' · no es de oficio'}${isHidden(e) ? ' · oculta' : ''}</option>`;
    const near = others.filter(alike).sort(byName), rest = others.filter((e) => !alike(e)).sort(byName);
    $('#mg-title').textContent = `Fusionar «${item.name}»`;
    $('#mg-other').innerHTML = `<option value="">Elijan la otra ficha</option>
      ${near.length ? `<optgroup label="Comparten web o correo">${near.map(option).join('')}</optgroup>` : ''}
      <optgroup label="${near.length ? 'Las demás' : 'Fichas'}">${rest.map(option).join('')}</optgroup>`;
    keep = drop = null;
    renderMerge();
    flash($('#mg-msg'), '');
    mg.showModal();
  }

  // Solo lo que cambia entre las dos. El acceso de una ficha de la entidad no se toca.
  function differing() {
    const all = [...BASE, ...typeOf(keep.type).fields.map((f) => ['data.' + f.key, f.label, f.type])];
    return all.filter(([f]) => {
      const b = value(drop, f);
      if (empty(b) || text(value(keep, f)) === text(b)) return false;
      return isTeam(keep) || !['contributor_email', 'source_reference'].includes(f);
    });
  }

  function renderMerge() {
    const box = $('#mg-body');
    $('#mg-go').disabled = !keep;
    if (!keep) { box.innerHTML = ''; return; }
    const free = isTeam(keep) && isTeam(drop);
    const show = (e, f) => (empty(value(e, f)) ? '<em>vacío</em>'
      : f === 'img' ? `<img src="${esc(imageUrl(e.img))}" alt="Imagen de ${esc(e.name)}">` : esc(text(value(e, f))));
    const list = differing();
    box.innerHTML = `
      <fieldset class="mg-keep"><legend>¿Cuál se queda?</legend>
        ${(keep === first ? [keep, drop] : [drop, keep]).map((e) => `<label class="check"><input type="radio" name="mg-keep" value="${esc(e.id)}"
          ${e === keep ? 'checked' : ''} ${free ? '' : 'disabled'}> ${esc(e.name)} <small>${esc(e.id)}${isHidden(e) ? ' · oculta' : ''}</small></label>`).join('')}
        ${free ? '' : `<p class="hint">Se queda «${esc(keep.name)}», que es de la entidad: conserva sus permisos y su acceso.</p>`}
      </fieldset>
      ${isHidden(keep) && !isHidden(drop) ? '<p class="msg err">La que se queda está oculta: después de fusionar no se verá ninguna en el mapa.</p>' : ''}
      ${list.length ? `<table class="table mg-table"><thead><tr><th>Dato</th><th>El de la que se queda</th><th>El de la otra</th><th>Los dos</th></tr></thead><tbody>
        ${list.map(([f, label, type]) => {
          const none = empty(value(keep, f));
          const pick = free && none ? 'drop' : 'keep';
          const radio = (v, html) => `<label><input type="radio" name="mg:${esc(f)}" value="${v}" ${v === pick ? 'checked' : ''}> <span>${html}</span></label>`;
          return `<tr data-f="${esc(f)}"><th>${esc(label)}</th><td>${radio('keep', show(keep, f))}</td><td>${radio('drop', show(drop, f))}</td>
            <td>${!none && (type === 'multiselect' || type === 'tags') ? radio('both', 'Juntar') : ''}</td></tr>`;
        }).join('')}</tbody></table>` : '<p>No hay datos distintos que elegir.</p>'}
      <p class="hint">«${esc(drop.name)}» desaparece y sus enlaces llevan a la que se queda. No se puede deshacer.</p>`;
  }

  $('#mg-other').addEventListener('change', (ev) => {
    const other = getItems().find((e) => e.id === ev.target.value);
    [keep, drop] = !other ? [null, null] : isTeam(other) ? [first, other] : [other, first];
    flash($('#mg-msg'), '');
    renderMerge();
  });
  $('#mg-body').addEventListener('change', (ev) => {
    if (ev.target.name !== 'mg-keep' || ev.target.value === keep.id) return;
    [keep, drop] = [drop, keep];
    renderMerge();
  });

  $('#mg-go').addEventListener('click', async () => {
    if (!confirm(`¿Unir «${drop.name}» a «${keep.name}»? No se puede deshacer.`)) return;
    const take = {};
    mg.querySelectorAll('[data-f]').forEach((tr) => {
      const v = tr.querySelector('input:checked').value;
      if (v !== 'keep') take[tr.dataset.f] = v;
    });
    const files = sb.storage.from(bucket);
    const oldImage = storedPath(keep.img);
    let img = null, copied = null;
    $('#mg-go').disabled = true;
    flash($('#mg-msg'), 'Fusionando…');
    try {
      if (take.img) {
        const from = storedPath(drop.img);
        if (from) {
          const to = `${keep.id}/logo-${Date.now().toString(36)}.${from.split('.').pop()}`;
          const { error } = await files.copy(from, to);
          if (error) throw new Error('No se ha podido copiar la imagen: ' + error.message);
          copied = to;
        }
        img = copied || drop.img;
        delete take.img;
      }
      const { error } = await sb.rpc('merge_items', { p_keep: keep.id, p_drop: drop.id, p_take: take, p_img: img });
      if (error) throw new Error(error.message);
    } catch (err) {
      if (copied) await files.remove([copied]);
      flash($('#mg-msg'), 'No se ha cambiado nada. ' + err.message, 'err');
      $('#mg-go').disabled = false;
      return;
    }
    if (img && oldImage.startsWith(keep.id + '/')) await files.remove([oldImage]);
    const clean = await removeImages(drop.id);
    mg.close();
    await done(`«${drop.name}» se ha unido a «${keep.name}».${clean ? '' : ' Su imagen antigua no se ha podido borrar.'}`);
  });

  // ---------- Eliminar ----------
  let doomed = [];
  function openDelete(items) {
    doomed = items.filter(isHidden);
    if (!doomed.length) return;
    const n = doomed.length;
    $('#del-title').textContent = n === 1 ? `¿Eliminar «${doomed[0].name}» para siempre?` : `¿Eliminar estas ${n} fichas para siempre?`;
    $('#del-list').innerHTML = doomed.map((e) => `<li><strong>${esc(e.name)}</strong> <small>${esc(e.id)}</small><br><small>${reasons(e).map(esc).join('<br>')}</small></li>`).join('');
    // Las de oficio volverían a crearse al subir otra vez el mismo Excel.
    $('#del-block').checked = doomed.some((e) => e.team_state);
    $('#del-go').textContent = n === 1 ? 'Eliminar 1 ficha' : `Eliminar ${n} fichas`;
    $('#del-go').disabled = false;
    flash($('#del-msg'), '');
    del.showModal();
  }
  $('#del-go').addEventListener('click', async () => {
    $('#del-go').disabled = true;
    flash($('#del-msg'), 'Eliminando…');
    const { data, error } = await sb.rpc('delete_hidden_items', { p_ids: doomed.map((e) => e.id), p_block: $('#del-block').checked });
    if (error) {
      flash($('#del-msg'), 'No se ha eliminado nada. ' + error.message, 'err');
      $('#del-go').disabled = false;
      return;
    }
    const left = [];
    for (const d of data.deleted) if (!await removeImages(d.id, d.images)) left.push(d.name);
    del.close();
    const n = data.deleted.length;
    await done([
      n === 1 ? `Eliminada «${data.deleted[0].name}».` : `Eliminadas ${n} fichas.`,
      data.kept.length ? `Siguen ahí porque ya no están ocultas: ${data.kept.map((k) => k.name).join(', ')}.` : '',
      left.length ? `No se ha podido borrar la imagen de ${left.join(', ')}.` : ''
    ].filter(Boolean).join(' '));
  });

  return { openMerge, openDelete };
}
