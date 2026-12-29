/**
 * ARCHIPIÉLAGO VIVO · Página e imagen para compartir cada actividad de la agenda.
 * Están en agenda/<ruta>/, con la ruta que da la base de datos:
 *   agenda/canarias/la-palma/2027-01-15/taller-de-semillas/
 * Mientras no se publican, web/404.html abre la actividad en la agenda.
 */
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { ALTO, ANCHO, esc } from './tarjeta.mjs';

// Las fechas y los lugares se escriben igual que en la agenda.
export async function comun(cfg) {
  const window = { MAPA_CONFIG: cfg };
  vm.runInNewContext(await readFile(new URL('../../agenda/comun.js', import.meta.url), 'utf8'), { window, Intl, Date, URL });
  return window.AVAgenda;
}

/** @param extra { A, logo, fuente, imagen }: comun(), y data: URI ya cargados */
export function tarjetaActividad(a, { A, logo = '', fuente = '', imagen = null }) {
  const dia = A.date(a.starts_on);
  const donde = [A.MODES[a.mode], ...(a.mode === 'online' ? [] : [a.area, a.locality])].filter(Boolean).join(' / ');
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><style>
@font-face { font-family: Ficha; src: url(${fuente}) format('woff2'); font-weight: 200 800; }
* { box-sizing: border-box; margin: 0; }
body { width: ${ANCHO}px; height: ${ALTO}px; display: grid; grid-template-columns: 560px 640px; overflow: hidden; background: #fff; color: #33357d; font-family: Ficha, sans-serif; }
.cartel { position: relative; height: ${ALTO}px; overflow: hidden; background: #9bd5e8; }
.cartel img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
/* El cartel se ve entero; lo que sobra se rellena con él mismo, desenfocado. */
.cartel img.fondo { inset: -40px; width: 640px; height: 710px; object-fit: cover; filter: blur(24px) brightness(.85); }
.av-band { position: absolute; inset: 0 0 auto; width: 100%; height: auto; }
.dia { height: 100%; display: grid; align-content: center; justify-items: center; background: #0f5c6e; color: #fff; font-size: 52px; font-weight: 600; line-height: 1.1; }
.dia strong { font-size: 290px; line-height: .95; font-weight: 750; letter-spacing: -.04em; }
.texto { height: ${ALTO}px; padding: 34px 50px 42px; display: flex; flex-direction: column; }
.logo { width: 104px; height: 104px; margin: 0 0 auto -15px; }
.donde { font-size: 27px; line-height: 1.2; font-weight: 500; color: #4a4c5e; margin: 10px 0; }
.chips { display: flex; gap: 10px; }
.chips span { padding: 3px 16px 7px; border-radius: 12px; background: #fbec5f; font-size: 28px; font-weight: 700; }
.chips .off { background: #8c1d18; color: #fff; }
h1 { font-size: 68px; line-height: 1.04; font-weight: 750; letter-spacing: -.02em; text-wrap: balance; overflow-wrap: break-word;
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 6; overflow: hidden; padding-bottom: .12em; }
.cuando { font-size: 32px; line-height: 1.2; font-weight: 650; margin-top: 10px; }
.quien small { display: block; font-size: 21px; font-style: italic; }
.quien { font-size: 26px; line-height: 1.25; color: #4a4c5e; margin-top: 10px; }
</style></head><body>
<div class="cartel">${imagen ? `<img class="fondo" src="${imagen}" alt=""><img src="${imagen}" alt="">`
    : `<div class="dia"><span>${a.open_ended ? 'desde el' : esc(A.fmt({ weekday: 'long' }).format(dia))}</span><strong>${dia.getUTCDate()}</strong><span>${esc(A.fmt({ month: 'long' }).format(dia))}</span></div>`}${A.band(a)}</div>
<div class="texto">
  <img class="logo" src="${logo}" alt="">
  <p class="chips">${A.notice(a) ? `<span class="off">${A.NOTICES[A.notice(a)]}</span>` : ''}${a.kind ? `<span>${esc(a.kind)}</span>` : ''}</p>
  <p class="donde">${esc(donde)}</p>
  <h1>${esc(a.title)}</h1>
  <p class="cuando">${esc(A.when(a))}</p>
  <p class="quien">Organiza ${esc(a.item_name)}${A.note(a) ? `<small>${esc(A.note(a))}</small>` : ''}</p>
</div>
</body></html>`;
}

/**
 * La página es la propia agenda, con las etiquetas de la actividad: agenda.js
 * la abre por su dirección. `plantilla` es agenda.html ya montada.
 */
export function paginaActividad(a, { cfg, A, imagen, plantilla }) {
  const url = A.pageUrl(a);
  const titulo = (A.notice(a) ? `${A.NOTICES[A.notice(a)]}: ` : '') + a.title;
  const resumen = [a.notice_text, A.when(a), A.where(a), a.kind, `Organiza ${a.item_name}`, A.note(a)].filter(Boolean).join(' · ');
  const etiquetas = `<title>${esc(titulo)} | ${esc(cfg.name)}</title>
  <meta name="description" content="${esc(resumen)}">
  <link rel="canonical" href="${esc(url)}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="${esc(cfg.name)}">
  <meta property="og:locale" content="es_ES">
  <meta property="og:url" content="${esc(url)}">
  <meta property="og:title" content="${esc(titulo)}">
  <meta property="og:description" content="${esc(resumen)}">
  <meta property="og:image" content="${esc(imagen)}">
  <meta property="og:image:type" content="image/jpeg">
  <meta property="og:image:width" content="${ANCHO}">
  <meta property="og:image:height" content="${ALTO}">
  <meta property="og:image:alt" content="${esc(`${titulo}. ${resumen}`)}">
  <meta name="twitter:card" content="summary_large_image">`;
  const texto = `<h2>${esc(titulo)}</h2><p>${esc(resumen)}</p>${a.description ? `<p>${esc(a.description)}</p>` : ''}`;
  return plantilla
    .replace(/<!-- agenda:etiquetas -->[\s\S]*?<!-- agenda:fin -->/, () => etiquetas)
    .replace(/<!-- agenda:texto -->[\s\S]*?<!-- agenda:fin -->/, () => texto);
}

/**
 * Las direcciones por encima de las actividades (/agenda/, /agenda/canarias/,
 * …/la-palma/, …/2027-01-15/), que abren la agenda ya filtrada.
 */
export function carpetasAgenda(actividades, cfg) {
  const lugares = ['online', 'todas-las-islas', ...(cfg.map?.layers ?? []).map((l) => l.slug).filter((s) => s !== 'canarias')];
  const dias = actividades.flatMap((a) => [a.path, ...(a.old_paths ?? [])]).map((p) => p.split('/').slice(0, 3).join('/'));
  return [...new Set(['', 'canarias', ...lugares.map((l) => `canarias/${l}`), ...dias])];
}
