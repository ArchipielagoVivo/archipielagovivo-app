/*
 * ARCHIPIÉLAGO VIVO · PANEL · SUSCRIPTORES
 * Miembros de la red que se apuntaron sin ficha (página boletin/). Los da
 * list_subscribers(), solo al equipo; quitarlos pasa por la función
 * newsletter, que también los saca de la lista de Brevo.
 */
export function initSubscribers({ sb, esc, norm, flash, locale, isAdmin, open }) {
  const $ = (s) => document.querySelector(s);
  const body = $('#sub-body');
  const msg = $('#sub-msg');
  let rows = [];

  const FILTERS = {
    '': (r) => !r.item_id,
    newsletter: (r) => !r.item_id && r.newsletter_at,
    community: (r) => !r.item_id && r.community_at,
    item: (r) => r.item_id,
    all: () => true
  };
  const day = (d) => d ? `Sí, ${new Date(d).toLocaleDateString(locale)}` : 'No';

  function render() {
    const q = norm($('#sub-search').value.trim());
    const list = rows.filter(FILTERS[$('#sub-filter').value]).filter((r) => norm(r.email).includes(q));
    $('#sub-count').textContent = list.length === 1 ? '1 persona' : `${list.length} personas`;
    body.innerHTML = list.map((r) => `<tr>
      <td>${esc(r.email)}</td><td>${day(r.newsletter_at)}</td><td>${day(r.community_at)}</td>
      <td>${r.item_id ? `<button type="button" data-open="${esc(r.item_id)}">${esc(r.item_name || r.item_id)}</button>` : 'Sin ficha'}</td>
      <td>${isAdmin() ? `<button type="button" class="danger" data-remove="${esc(r.email)}">Quitar…</button>` : ''}</td></tr>`).join('')
      || `<tr><td colspan="5" class="empty">${rows.length ? 'Nadie con ese filtro.' : 'Todavía no se ha apuntado nadie.'}</td></tr>`;
  }

  async function load() {
    flash(msg, '');
    const { data, error } = await sb.rpc('list_subscribers');
    if (error) { flash(msg, error.message, 'err'); return; }
    rows = data;
    render();
  }

  async function remove(button) {
    const email = button.dataset.remove;
    if (!confirm(`¿Quitar a ${email}? Se borra su suscripción y sale de la lista del boletín. Del grupo de Telegram hay que sacarla allí. No se puede deshacer.`)) return;
    button.disabled = true;
    flash(msg, 'Un momento…');
    const { data, error } = await sb.functions.invoke('newsletter', { body: { action: 'remove', email } });
    if (error) {
      const detail = await error.context?.json?.().catch(() => null);
      button.disabled = false;
      flash(msg, detail?.error || error.message, 'err');
      return;
    }
    await load();
    flash(msg, `Quitada la suscripción de ${email}.` + (data.still_by_item ? ' Sigue recibiendo el boletín porque lo pidió en su ficha.' : ''), 'ok');
  }

  $('#sub-search').addEventListener('input', render);
  $('#sub-filter').addEventListener('change', render);
  body.addEventListener('click', (ev) => {
    const b = ev.target.closest('button');
    if (b?.dataset.open) open(b.dataset.open);
    else if (b?.dataset.remove) remove(b);
  });

  return { load };
}
