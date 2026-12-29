/*
 * ARCHIPIÉLAGO VIVO · AGENDA · Seguir una actividad y sus novedades
 * En la ficha completa: las novedades y el botón que abre el bot de Telegram.
 * Lo demás ocurre en Telegram (supabase/functions/event-follow).
 */
const cfg = window.MAPA_CONFIG;
const A = window.AVAgenda;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const get = async (path) => {
  const res = await fetch(`${cfg.supabaseUrl}/rest/v1/${path}`, { headers: { apikey: cfg.supabaseAnonKey } });
  return res.ok ? res.json() : null;
};

const canFollow = (a) => (a.ends_on >= A.today() || a.notice === 'postponed') && A.notice(a) !== 'cancelled';
export const followHtml = (a) => `<div data-news></div>${canFollow(a) ? '<div data-bot hidden></div>' : ''}`;

// El botón sale solo si el bot está listo para contestar.
let bot;
export async function loadBot(a, dialog) {
  bot ??= get('rpc/follow_bot').catch(() => null);
  const name = await bot;
  const box = dialog.querySelector('[data-bot]');
  if (!/^\w{3,}$/.test(name || '') || !box || dialog.dataset.activity !== String(a.id)) return;   // ya se abrió otra
  box.className = 'ag-bot';
  box.innerHTML = `<a class="ag-open" href="https://t.me/${name}?start=a${a.id}" target="_blank" rel="noopener">Seguir por Telegram</a>
    <p>Pulsa «Iniciar» y te escribiremos por privado si hay novedades, o si se cancela o se aplaza. Cuando termine, te preguntaremos qué tal. Quien organiza ve cuántas personas la siguen, no quiénes son.${cfg.privacyUrl ? ` <a href="${esc(cfg.privacyUrl)}">Cómo cuidamos tus datos</a>.` : ''}</p>`;
  box.hidden = false;
}

// Texto de quien organiza, con sus enlaces.
const rich = (s) => esc(s).replace(/https?:\/\/[^\s<>"]+?(?=[.,;:!?)]*(?:\s|&quot;|&#39;|&gt;|&lt;|$))/g, (u) => `<a href="${u}" target="_blank" rel="noopener nofollow">${u}</a>`);
const day = new Intl.DateTimeFormat(cfg.locale || 'es', { timeZone: A.zone, day: 'numeric', month: 'long' });

export async function loadNews(a, dialog) {
  try {
    const rows = await get(`public_activity_updates?activity_id=eq.${a.id}&order=id.desc`) || [];
    const box = dialog.querySelector('[data-news]');
    if (!rows.length || !box || dialog.dataset.activity !== String(a.id)) return;   // ya se abrió otra
    box.innerHTML = `<section class="ag-news"><h3>Novedades</h3>${rows.map((u) =>
      `<div><p class="ag-meta">${esc(day.format(new Date(u.created_at)))}</p><p class="ag-text">${rich(u.body)}</p></div>`).join('')}</section>`;
  } catch { /* sin novedades, la ficha vale igual */ }
}
