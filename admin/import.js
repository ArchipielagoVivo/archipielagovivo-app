/*
 * ARCHIPIÉLAGO VIVO · PANEL · TRAER FICHAS DE UN .XLSX
 * Sirve para la hoja de Google (Ajustes) y para el Excel de entidades
 * (Fichas de oficio, admin/team-items.js), cada uno con su `source`.
 * El archivo se lee en este navegador. Primero se hace un ensayo que no
 * guarda nada (p_dry_run) y se enseña el resultado; solo
 * se guarda al pulsar «Importar».
 */
import { readXlsx } from './xlsx.js';
import { mapWorkbook } from './import-map.js';

// La hoja guarda el enlace que escribió la persona, que muchas veces no es una
// imagen. Vale antes la que preparó el equipo; si no hay, la suya si se abre.
const TEAM_IMAGES = 'https://img.archipielagovivo.org/';
const loads = (url) => new Promise((resolve) => {
  const img = new Image();
  const timer = setTimeout(() => resolve(false), 8000);
  img.onload = () => { clearTimeout(timer); resolve(true); };
  img.onerror = () => { clearTimeout(timer); resolve(false); };
  img.src = url;
});
async function chooseImage(item, notes) {
  const team = `${TEAM_IMAGES}${item.id}/logo.webp`;
  if (await loads(team)) { item.img = team; return; }
  if (!item.img || await loads(item.img)) return;
  notes.push('El enlace de la imagen no se puede mostrar: entra sin imagen y el enlace queda en las notas internas.');
  item.verification_notes = [item.verification_notes, 'Falta la imagen. Enlace que dieron: ' + item.img].filter(Boolean).join('\n');
  item.img = null;
}

export const googleSheet = {
  map: mapWorkbook,
  prepare: (plan) => Promise.all(plan.items.map((i) => chooseImage(i, plan.notes.get(i.id)))),
  call: (sb, items, plan, dry) => sb.rpc('import_items', { p_items: items, p_locations: plan.locations, p_dry_run: dry })
};

// source.map lee el archivo y source.call lo guarda. Opcionales: prepare(plan),
// antes del ensayo; check(plan, say), después; duplicate(r) → texto; y
// choices(item, r) → { options: [[valor, texto]], value, html }, para que una
// coincidencia se elija en una lista en vez de con una casilla. Los valores son
// «new» (ficha nueva), «update» (los cambios marcados con data-field) y «».
// box: contenedor con [data-imp="file"], [data-imp="msg"] y [data-imp="result"].
// afterImport(items, say) recibe las fichas que entraron o cambiaron, con el ID que tienen; say cambia el mensaje.
export function initImport({ box, source, sb, esc, flash, getTypes, afterImport }) {
  const $ = (name) => box.querySelector(`[data-imp="${name}"]`);
  const file = $('file'), msg = $('msg'), out = $('result');
  let plan = null, busy = false;

  const call = async (items, dry) => {
    const { data, error } = await source.call(sb, items, plan, dry);
    if (error) throw new Error(error.message);
    return data;
  };

  const RESULT = {
    exists: () => 'Ya está en el panel: no se toca.',
    deleted: () => 'Ya se importó y después se borró: no vuelve a entrar.',
    duplicate: source.duplicate || ((r) => `Ya hay una ficha con este nombre (${r.detail}). Si marcan esta, quedarán las dos.`),
    blocked: () => 'Pidieron que se borrara: no vuelve a entrar.',
    error: (r) => 'No puede entrar: ' + r.detail
  };

  function render() {
    const rows = plan.items.map((i) => {
      const r = plan.results.get(i.id);
      const can = r.result === 'imported' || r.result === 'duplicate';
      const on = r.result === 'imported' && !plan.skip.has(i.id);
      const pick = r.result === 'duplicate' && source.choices?.(i, r);
      const why = [!pick && RESULT[r.result]?.(r), plan.skip.get(i.id), ...(plan.notes.get(i.id) || [])].filter(Boolean);
      return { i, can, on: pick ? !!pick.value : on, why, pick };
    }).sort((a, b) => b.on - a.on || b.can - a.can || a.i.name.localeCompare(b.i.name, 'es'));
    out.innerHTML = `
      <p data-imp="count" role="status"></p>
      ${plan.locations.length ? `<p class="hint">También se añaden ${plan.newLocations} ubicaciones nuevas (municipios). Aparecerán en el formulario.</p>` : ''}
      ${plan.general.length ? `<ul>${plan.general.map((g) => `<li>${esc(g)}</li>`).join('')}</ul>` : ''}
      <div class="imp-scroll"><table class="table"><thead><tr><th>Traer</th><th>Ficha</th><th>Tipo</th><th>Lugar</th><th>En el mapa</th><th>A tener en cuenta</th></tr></thead><tbody>
      ${rows.map(({ i, can, on, why, pick }) => `<tr data-row="${esc(i.id)}">
        <td>${pick ? `<select aria-label="Qué hacer con ${esc(i.name)}">${pick.options.map(([v, l]) => `<option value="${v}" ${v === pick.value ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`
          : `<input type="checkbox" value="${esc(i.id)}" aria-label="Traer ${esc(i.name)}" ${on ? 'checked' : ''} ${can ? '' : 'disabled'}>`}</td>
        <td>${esc(i.name)}<br><small>${esc(pick ? plan.results.get(i.id).target : i.id)}</small></td>
        <td>${i.type === 'persona' ? 'Persona' : 'Entidad'}</td><td>${esc(i.location)}</td>
        <td>${i.status !== 'active' ? 'Oculta' : i.team ? 'Sí, con el icono de Archipiélago Vivo' : i.verification_status === 'verified' ? 'Sí' : 'Pendiente'}</td>
        <td>${pick ? pick.html : ''}${why.map(esc).join('<br>')}</td></tr>`).join('')}
      </tbody></table></div>
      <button type="button" data-imp="go" class="primary"></button>`;
    count();
  }

  // → [{ item, action: 'new' | 'update', fields }]
  const chosen = () => Array.from(out.querySelectorAll('[data-row]'), (row) => {
    const select = row.querySelector('select');
    return {
      item: plan.items.find((i) => i.id === row.dataset.row),
      action: select ? select.value : row.querySelector('input').checked ? 'new' : '',
      fields: Array.from(row.querySelectorAll('[data-field]:checked'), (c) => c.dataset.field)
    };
  }).filter((c) => c.action === 'new' || (c.action === 'update' && c.fields.length));

  const some = (n, one, many) => (n === 1 ? one : many.replace('#', n));
  function count() {
    out.querySelectorAll('[data-row]').forEach((row) => {
      const off = row.querySelector('select')?.value !== 'update';
      row.querySelectorAll('[data-field]').forEach((c) => { c.disabled = off; });
    });
    const all = chosen();
    const add = all.filter((c) => c.action === 'new'), change = all.length - add.length;
    const hidden = add.filter((c) => c.item.status !== 'active').length;
    $('count').innerHTML = `Ensayo hecho, todavía no se ha guardado nada. En el archivo hay ${plan.items.length} fichas: <strong>entran ${add.length}</strong>`
      + `${hidden ? ` (${hidden} oculta${hidden > 1 ? 's' : ''})` : ''}`
      + `${source.choices ? `, <strong>se actualizan ${change}</strong>` : ''} y se quedan fuera ${plan.items.length - all.length}.`;
    $('go').textContent = [
      add.length || !change ? some(add.length, 'Importar 1 ficha', 'Importar # fichas') : '',
      change ? some(change, 'Actualizar 1 ficha', 'Actualizar # fichas') : ''
    ].filter(Boolean).join(' y ').replace(' y A', ' y a');
    $('go').disabled = !all.length;
  }
  out.addEventListener('change', count);

  file.addEventListener('change', async () => {
    if (!file.files[0] || busy) return;
    busy = true;
    out.innerHTML = '';
    flash(msg, 'Leyendo el archivo y haciendo el ensayo…');
    try {
      const { data: locations, error } = await sb.from('locations').select('*');
      if (error) throw new Error(error.message);
      plan = source.map(await readXlsx(await file.files[0].arrayBuffer()), getTypes(), locations);
      await source.prepare?.(plan);
      const trial = await call(plan.items, true);
      plan.newLocations = trial.locations;
      plan.results = new Map(trial.items.map((r) => [r.id, r]));
      await source.check?.(plan, (text) => flash(msg, text));
      render();
      flash(msg, '');
    } catch (err) {
      plan = null;
      flash(msg, err.message, 'err');
    }
    file.value = '';
    busy = false;
  });

  out.addEventListener('click', async (ev) => {
    if (ev.target.dataset.imp !== 'go' || busy) return;
    busy = true;
    ev.target.disabled = true;
    flash(msg, 'Importando…');
    const picked = chosen();
    try {
      const done = await call(picked.map(({ item, action, fields }) => {
        const r = plan.results.get(item.id);
        return action === 'update' ? { ...item, update: r.target, fields } : { ...item, allow_duplicate: r.result === 'duplicate' };
      }), false);
      const byId = new Map(done.items.map((r) => [r.id, r]));
      const added = done.items.filter((r) => r.result === 'imported').length;
      const changed = done.items.filter((r) => r.result === 'updated').length;
      const bad = done.items.filter((r) => !['imported', 'updated'].includes(r.result));
      const nameOf = (id) => plan.items.find((i) => i.id === id)?.name || id;
      out.innerHTML = bad.length ? `<ul>${bad.map((r) => `<li>${esc(nameOf(r.id))}: ${esc(RESULT[r.result]?.(r) || r.result)}</li>`).join('')}</ul>` : '';
      const text = `Listo: ${[
        added || !changed ? some(added, 'ha entrado 1 ficha', 'han entrado # fichas') : '',
        changed ? some(changed, 'se ha actualizado 1 ficha', 'se han actualizado # fichas') : ''
      ].filter(Boolean).join(' y ')}. No se ha avisado a nadie.`;
      flash(msg, text, bad.length ? '' : 'ok');
      const entered = picked.filter((c) => ['imported', 'updated'].includes(byId.get(c.item.id)?.result))
        .map(({ item, action, fields }) => (action === 'update'
          ? { ...item, id: byId.get(item.id).target, logo: fields.includes('logo') ? item.logo : '' } : item));
      plan = null;
      await afterImport(entered, (more) => flash(msg, `${text} ${more}`, bad.length ? '' : 'ok'));
    } catch (err) {
      flash(msg, 'No se ha guardado nada: ' + err.message, 'err');
      ev.target.disabled = false;
    }
    busy = false;
  });
}
