/*
 * ARCHIPIÉLAGO VIVO · PANEL · FICHAS DE OFICIO
 * Sube el Excel de entidades, trae sus logos y escribe a cada una para que
 * acepte, complete o elimine su ficha. Enviar, borrar y descargar logos lo
 * hace la Edge Function team-items, que comprueba el permiso.
 */
import { initImport } from './import.js';
import { mapTeamWorkbook } from './team-map.js';

const MAX_SIDE = 1200, MIN_SIDE = 300, MAX_SEND = 50;

const teamExcel = {
  map: mapTeamWorkbook,
  prepare: (plan) => plan.items.forEach((i) => {
    if (i.logo) plan.notes.get(i.id).push('El logo se trae al importar.');
  }),
  duplicate: (r) => `Ya hay una ficha con el mismo nombre, correo, web o red (${r.detail}). Si marcan esta, quedarán las dos.`,
  call: (sb, items, plan, dry) => sb.rpc('import_team_items', { p_items: items, p_dry_run: dry })
};

async function toWebp(raw) {
  // Llega sin su tipo, y un SVG no se abre si no se le dice que lo es.
  const svg = /<svg|<\?xml/i.test(await raw.slice(0, 500).text());
  const blob = svg ? new Blob([raw], { type: 'image/svg+xml' }) : raw;
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const w = img.naturalWidth || MIN_SIDE, h = img.naturalHeight || MIN_SIDE;
    const scale = svg ? 600 / Math.max(w, h) : Math.min(1, MAX_SIDE / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const out = await new Promise((resolve) => { canvas.toBlob(resolve, 'image/webp', 0.9); });
    if (!out) throw new Error('No se puede convertir');
    return { blob: out, small: Math.max(canvas.width, canvas.height) < MIN_SIDE };
  } finally { URL.revokeObjectURL(url); }
}

export function initTeamItems({ sb, esc, flash, bucket, getTypes, open }) {
  const $ = (sel) => document.querySelector(sel);
  const dialog = $('#ti-dialog'), mailForm = $('#ti-mail');
  let rows = [], saved = {}, chosen = [], previewed = 0;

  async function call(body) {
    const { data, error } = await sb.functions.invoke('team-items', { body });
    if (error) {
      const detail = await error.context?.json?.().catch(() => null);
      throw new Error(detail?.error || error.message);
    }
    return data;
  }

  // ---------- Logos ----------
  async function bringLogo(item) {
    const { data, error } = await sb.functions.invoke('team-items', { body: { action: 'logo', url: item.logo } });
    if (error || !(data instanceof Blob)) throw new Error('No se puede descargar');
    const { blob, small } = await toWebp(data);
    const path = `${item.id}/logo.webp`;
    const up = await sb.storage.from(bucket).upload(path, blob, { upsert: true, contentType: blob.type });
    if (up.error) throw up.error;
    const { error: ue } = await sb.from('items').update({ img: path }).eq('id', item.id);
    if (ue) throw ue;
    return small;
  }

  async function bringLogos(items, say) {
    const withLogo = items.filter((i) => i.logo);
    const lost = [], small = [];
    for (const [n, item] of withLogo.entries()) {
      say(`Trayendo logos: ${n + 1} de ${withLogo.length}…`);
      try {
        if (await bringLogo(item)) small.push(item.name);
      } catch {
        lost.push(item.name);
        await sb.from('items').update({
          verification_notes: [item.verification_notes, 'Falta el logo. Enlace: ' + item.logo].filter(Boolean).join('\n')
        }).eq('id', item.id);
      }
    }
    say([
      withLogo.length > lost.length ? `Logos traídos: ${withLogo.length - lost.length}.` : '',
      lost.length ? `No se ha podido traer el logo de ${lost.join(', ')}: súbanlo desde su ficha, en «Cambiar imagen».` : '',
      small.length ? `El logo de ${small.join(', ')} es muy pequeño y se verá borroso.` : ''
    ].filter(Boolean).join(' '));
    await load();
  }

  initImport({ box: $('#ti-import'), source: teamExcel, sb, esc, flash, getTypes, afterImport: bringLogos });

  // ---------- Lista ----------
  const date = (d) => new Date(d).toLocaleDateString('es', { dateStyle: 'medium' });
  function state(r) {
    if (r.team_state === 'claimed') return 'Aceptada' + (r.verification_status === 'verified' ? ' y verificada' : ', falta verificarla');
    if (r.team_state === 'declined') return 'Respondieron sin dar permiso: no sale en el mapa';
    if (r.status !== 'active') return 'Oculta';
    return 'En el mapa, sin respuesta';
  }
  const canWrite = (r) => r.team_state === 'unclaimed' && r.status === 'active' && r.contributor_email && !r.link?.sent_at;

  async function load() {
    const [items, links, settings] = await Promise.all([
      sb.from('items').select('id, name, area, locality, img, status, verification_status, team_state, contributor_email, created_at')
        .not('team_state', 'is', null).order('created_at', { ascending: false }),
      sb.from('team_item_links').select('item_id, sent_at, sent_to'),
      sb.from('settings').select('team_mail_subject, team_mail_body').single()
    ]);
    const error = items.error || links.error || settings.error;
    if (error) { $('#ti-list').innerHTML = `<p class="empty">Error: ${esc(error.message)}</p>`; return; }
    const byId = new Map(links.data.map((l) => [l.item_id, l]));
    rows = items.data.map((r) => ({ ...r, link: byId.get(r.id) }));
    // No se pisa lo que alguien esté escribiendo.
    const dirty = Object.keys(saved).some((k) => mailForm.elements[k].value !== (saved[k] ?? ''));
    if (!dirty) for (const [k, v] of Object.entries(settings.data)) mailForm.elements[k].value = v ?? '';
    saved = settings.data;
    render();
  }

  function render() {
    $('#ti-list').innerHTML = rows.length ? `<div class="imp-scroll"><table class="table">
      <thead><tr><th>Escribir</th><th>Entidad</th><th>Respuesta</th><th>Correo</th><th></th></tr></thead><tbody>
      ${rows.map((r) => `<tr>
        <td><input type="checkbox" value="${esc(r.id)}" aria-label="Escribir a ${esc(r.name)}" ${canWrite(r) ? '' : 'disabled'}></td>
        <td><button type="button" class="linklike" data-open="${esc(r.id)}">${esc(r.name)}</button><br><small>${esc([r.locality, r.area].filter(Boolean).join(', '))}${r.img ? '' : ' · sin logo'}</small></td>
        <td>${esc(state(r))}</td>
        <td>${r.link?.sent_at ? `Escrito el ${esc(date(r.link.sent_at))}<br><small>${esc(r.link.sent_to)}</small>`
          : r.contributor_email ? `Sin escribir<br><small>${esc(r.contributor_email)}</small>` : 'Falta el correo'}</td>
        <td><button type="button" class="danger" data-delete="${esc(r.id)}">Borrar</button></td></tr>`).join('')}
      </tbody></table></div>` : '<p class="hint">Todavía no hay ninguna.</p>';
    count();
  }
  const count = () => {
    chosen = Array.from($('#ti-list').querySelectorAll('input:checked'), (c) => c.value);
    $('#ti-preview').disabled = !chosen.length;
  };
  $('#ti-list').addEventListener('change', count);

  $('#ti-list').addEventListener('click', async (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.open) { open(b.dataset.open); return; }
    const r = rows.find((x) => x.id === b.dataset.delete);
    if (!r || !confirm(`¿Borrar la ficha de «${r.name}» y su imagen? No se puede deshacer, y no volverá a entrar con otro Excel.`)) return;
    b.disabled = true;
    try {
      await call({ action: 'delete', id: r.id });
      flash($('#ti-msg'), `Borrada la ficha de «${r.name}».`, 'ok');
    } catch (err) { flash($('#ti-msg'), err.message, 'err'); }
    await load();
  });

  // ---------- Correo ----------
  async function saveMail() {
    const patch = Object.fromEntries(Object.keys(saved).map((k) => [k, mailForm.elements[k].value.trim()]));
    if (Object.values(patch).some((v) => !v)) throw new Error('Escriban el asunto y el texto del correo.');
    const { data, error } = await sb.from('settings').update(patch).eq('id', true).select('id');
    if (error || !data.length) throw new Error(error?.message || 'Solo la administración puede cambiar el texto.');
    Object.assign(saved, patch);
    for (const [k, v] of Object.entries(patch)) mailForm.elements[k].value = v;
  }
  mailForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try { await saveMail(); flash($('#ti-mail-msg'), 'Guardado.', 'ok'); } catch (err) { flash($('#ti-mail-msg'), err.message, 'err'); }
  });

  async function preview() {
    const turn = ++previewed;
    $('#ti-send').disabled = true;
    flash($('#ti-send-msg'), 'Un momento…');
    try {
      const r = await call({ action: 'preview', id: $('#ti-who').value });
      if (turn !== previewed) return;
      $('#ti-head').innerHTML = `<strong>Para:</strong> ${esc(r.to)}<br><strong>Asunto:</strong> ${esc(r.subject)}`;
      $('#ti-frame').srcdoc = r.html;
      flash($('#ti-send-msg'), '');
      $('#ti-send').disabled = false;
    } catch (err) { if (turn === previewed) flash($('#ti-send-msg'), err.message, 'err'); }
  }

  // Se guarda antes de enseñarlo: lo que se ve es lo que sale.
  $('#ti-preview').addEventListener('click', async () => {
    if (chosen.length > MAX_SEND) { flash($('#ti-msg'), `Como mucho ${MAX_SEND} cada vez.`, 'err'); return; }
    try { await saveMail(); } catch (err) { flash($('#ti-msg'), err.message, 'err'); return; }
    flash($('#ti-msg'), '');
    $('#ti-who').innerHTML = chosen.map((id) => `<option value="${esc(id)}">${esc(rows.find((r) => r.id === id).name)}</option>`).join('');
    $('#ti-send').textContent = chosen.length === 1 ? 'Enviar a 1 entidad' : `Enviar a ${chosen.length} entidades`;
    $('#ti-head').textContent = '';
    $('#ti-frame').srcdoc = '';
    dialog.showModal();
    preview();
  });
  $('#ti-who').addEventListener('change', preview);
  dialog.addEventListener('click', (ev) => { if (ev.target.dataset.ti === 'close') dialog.close(); });

  const RESULT = {
    failed: 'no ha salido', unknown: 'el servicio de correo no ha respondido y no sabemos si salió', no_email: 'no tiene correo',
    already_sent: 'ya se le había escrito', answered: 'ya respondió o está oculta'
  };
  $('#ti-send').addEventListener('click', async () => {
    const n = chosen.length;
    if (!confirm(`¿Enviar ahora ${n === 1 ? 'este correo' : `estos ${n} correos`}? No se puede deshacer.`)) return;
    $('#ti-send').disabled = true;
    flash($('#ti-send-msg'), 'Enviando…');
    try {
      const { results } = await call({ action: 'send', ids: chosen });
      const bad = Object.entries(results).filter(([, r]) => r !== 'sent')
        .map(([id, r]) => `${rows.find((x) => x.id === id)?.name}: ${RESULT[r] || r}.`);
      dialog.close();
      flash($('#ti-msg'), `Correos enviados: ${n - bad.length}. ${bad.join(' ')}`, bad.length ? 'err' : 'ok');
      await load();
    } catch (err) {
      flash($('#ti-send-msg'), err.message, 'err');
      $('#ti-send').disabled = false;
    }
  });

  return { load };
}
