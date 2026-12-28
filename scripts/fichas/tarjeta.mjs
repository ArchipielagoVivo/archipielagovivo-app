/**
 * ARCHIPIÉLAGO VIVO · Dibujo de la imagen para compartir (1200 × 630).
 *
 * Una ficha con su punto en el mapa lleva su imagen en un marcador clavado
 * en la isla. Si solo consta la isla, la imagen va sobre ella sin señalar
 * ningún punto. Si la ubicación es privada (o es toda Canarias), se ve el
 * archipiélago entero.
 *
 * El mapa se dibuja con la costa de islas.json (© colaboradores de
 * OpenStreetMap), sin pedir teselas a ningún servidor.
 */
import { readFileSync } from 'node:fs';

export const ANCHO = 1200;
export const ALTO = 630;
export const CREDITO_MAPA = '© colaboradores de OpenStreetMap';

const AQUI = new URL('./', import.meta.url);
const { islas: ISLAS } = JSON.parse(readFileSync(new URL('islas.json', AQUI), 'utf8'));

// Zona del lienzo que ocupa el mapa; a su izquierda va el texto.
const MAPA = { x: 500, y: 0, w: ANCHO - 500, h: ALTO };
const RADIO = 122;                      // imagen de la ficha
const ESQUINA = 52;                     // esquinas redondeadas: un círculo recortaría los logos
const COLA = 46;                        // del borde de la imagen al punto
const COS = Math.cos(28.4 * Math.PI / 180);
const plano = ([lon, lat]) => [lon * COS, -lat];

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const caja = (anillos) => {
  const pts = anillos.flat().map(plano);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
};
const limitar = (v, a, b) => Math.min(b, Math.max(a, v));

/** Qué enseña el mapa: 'punto', 'isla' o 'archipielago'. */
export function encuadre(ficha) {
  const conIsla = Object.hasOwn(ISLAS, ficha.layer ?? '');
  if (!conIsla || ficha.location_level === 'region') return 'archipielago';
  const conPunto = ['exact', 'locality'].includes(ficha.location_level)
    && Number.isFinite(ficha.lat) && Number.isFinite(ficha.lon);
  return conPunto ? 'punto' : 'isla';
}

function escena(ficha) {
  const modo = encuadre(ficha);
  const cx = MAPA.x + MAPA.w / 2, cy = MAPA.h / 2;
  const b = caja(modo === 'archipielago' ? Object.values(ISLAS).flat() : ISLAS[ficha.layer]);
  const [w, h] = { punto: [600, 500], isla: [600, 520], archipielago: [610, 400] }[modo];
  // La Graciosa es tan pequeña que, sin tope, perdería de vista Lanzarote.
  const k = Math.min(w / (b.x1 - b.x0), h / (b.y1 - b.y0), 2600);
  let dx = cx - k * (b.x0 + b.x1) / 2;
  let dy = cy - k * (b.y0 + b.y1) / 2;
  let marcador;

  if (modo === 'punto') {
    const [px, py] = plano([ficha.lon, ficha.lat]);
    const margen = RADIO + 34;
    // Se mueve el mapa lo justo para que el marcador quepa entero.
    const x = limitar(k * px + dx, MAPA.x + margen, ANCHO - margen);
    const y = limitar(k * py + dy, 2 * RADIO + COLA + 34, ALTO - 62);
    dx = x - k * px;
    dy = y - k * py;
    marcador = { x, y: y - COLA - RADIO, punto: [x, y] };
  } else if (modo === 'isla') {
    marcador = { x: cx, y: cy };
  } else {
    dy += 118;                          // las islas, abajo; la imagen, encima
    marcador = { x: cx, y: 198 };
  }

  const trazo = (anillo) => 'M' + anillo.map((c) => {
    const [x, y] = plano(c);
    return (k * x + dx).toFixed(1) + ' ' + (k * y + dy).toFixed(1);
  }).join('L') + 'Z';
  const propias = [], vecinas = [];
  for (const [slug, anillos] of Object.entries(ISLAS)) {
    (modo === 'archipielago' || slug === ficha.layer ? propias : vecinas).push(...anillos.map(trazo));
  }
  return { modo, propias: propias.join(''), vecinas: vecinas.join(''), marcador };
}

const inicial = (nombre) => (String(nombre ?? '').match(/[\p{L}\p{N}]/u)?.[0] ?? '·').toLocaleUpperCase('es');

/** Lugar que se puede nombrar, con lo que ya deja pasar la vista pública. */
export const lugar = (ficha) => [ficha.locality, ficha.area].filter(Boolean).join(', ') || 'Canarias';

/**
 * @param ficha  fila de public_items
 * @param extra  { tipo, imagen, logo, fuente }: textos y data: URI ya cargados
 */
export function tarjetaHtml(ficha, { tipo = '', imagen = null, logo = '', fuente = '' }) {
  const { modo, propias, vecinas, marcador: m } = escena(ficha);
  const cola = m.punto
    ? `<path d="M${m.x - 40} ${m.y + RADIO - 6} L${m.punto[0]} ${m.punto[1]} L${m.x + 40} ${m.y + RADIO - 6}Z" fill="#fff"/>` : '';
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><style>
@font-face { font-family: Ficha; src: url(${fuente}) format('woff2'); font-weight: 200 800; }
* { box-sizing: border-box; margin: 0; }
body { width: ${ANCHO}px; height: ${ALTO}px; position: relative; overflow: hidden; background: #fff; color: #33357d; font-family: Ficha, sans-serif; }
svg { position: absolute; inset: 0; }
.texto { position: absolute; inset: 0 auto 0 0; width: ${MAPA.x}px; padding: 52px 40px 48px 56px; display: flex; flex-direction: column; }
/* El logo trae margen blanco: se compensa para alinearlo con el texto. */
.logo { width: 140px; height: 140px; margin: -16px 0 auto -21px; }
.tipo { font-size: 27px; font-weight: 500; color: #4a4c5e; margin-bottom: 12px; }
h1 { font-size: 68px; line-height: 1.02; font-weight: 750; letter-spacing: -.02em; text-wrap: balance; overflow-wrap: break-word;
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 6; overflow: hidden; padding-bottom: .12em; }
.lugar { font-size: 31px; line-height: 1.2; font-weight: 600; margin-top: 14px; }
.imagen { position: absolute; left: ${m.x - RADIO}px; top: ${m.y - RADIO}px; width: ${RADIO * 2}px; height: ${RADIO * 2}px; border-radius: ${ESQUINA}px;
  border: 9px solid #fff; background: #fff; overflow: hidden; display: grid; place-items: center; }
.imagen img { width: 100%; height: 100%; object-fit: cover; }
.imagen img.entera { object-fit: contain; }
.imagen span { width: 100%; height: 100%; display: grid; place-items: center; background: #33357d; color: #fff; font-size: 128px; font-weight: 700; line-height: 1; }
.credito { position: absolute; right: 16px; bottom: 11px; font-size: 15px; color: #23456b; }
</style></head><body>
<svg viewBox="0 0 ${ANCHO} ${ALTO}" width="${ANCHO}" height="${ALTO}">
  <defs>
    <clipPath id="mar"><rect x="${MAPA.x}" y="0" width="${MAPA.w}" height="${ALTO}"/></clipPath>
    <filter id="sombra" x="-30%" y="-30%" width="160%" height="170%"><feDropShadow dx="0" dy="7" stdDeviation="11" flood-color="#1d2a55" flood-opacity=".38"/></filter>
  </defs>
  <g clip-path="url(#mar)" stroke-linejoin="round">
    <rect x="${MAPA.x}" width="${MAPA.w}" height="${ALTO}" fill="#9bd5e8"/>
    <path d="${propias}${vecinas}" fill="none" stroke="#a9dcec" stroke-width="${modo === 'archipielago' ? 34 : 76}"/>
    <path d="${propias}${vecinas}" fill="none" stroke="#bae4f1" stroke-width="${modo === 'archipielago' ? 16 : 36}"/>
    <path d="${vecinas}" fill="#fdf7c4"/>
    <path d="${propias}" fill="#fbec5f"/>
  </g>
  <g filter="url(#sombra)">${cola}<rect x="${m.x - RADIO}" y="${m.y - RADIO}" width="${RADIO * 2}" height="${RADIO * 2}" rx="${ESQUINA}" fill="#fff"/></g>
  ${m.punto ? `<circle cx="${m.punto[0]}" cy="${m.punto[1]}" r="9" fill="#33357d" stroke="#fff" stroke-width="4"/>` : ''}
</svg>
<div class="texto">
  <img class="logo" src="${logo}" alt="">
  ${tipo ? `<p class="tipo">${esc(tipo)}</p>` : ''}
  <h1>${esc(ficha.name)}</h1>
  <p class="lugar">${esc(lugar(ficha))}</p>
</div>
<div class="imagen">${imagen ? `<img src="${imagen}" alt="">` : `<span>${esc(inicial(ficha.name))}</span>`}</div>
<p class="credito">Mapa: ${CREDITO_MAPA}</p>
</body></html>`;
}

/**
 * Últimos ajustes, ya con la imagen y la letra cargadas (se ejecuta en la página):
 * reduce el nombre hasta que cabe sin partir palabras y deja ver entero el
 * logo apaisado o vertical de fondo claro, que al llenar el hueco se cortaría.
 */
export function ajustar() {
  const h1 = document.querySelector('h1');
  const caja = document.querySelector('.texto');
  h1.style.overflowWrap = 'normal';
  for (let t = 68; t >= 34; t -= 2) {
    h1.style.fontSize = t + 'px';
    if (h1.scrollWidth <= h1.clientWidth && h1.scrollHeight <= h1.clientHeight + 1
      && caja.scrollHeight <= caja.clientHeight && h1.clientHeight <= 330) break;
  }
  h1.style.overflowWrap = '';

  const img = document.querySelector('.imagen img');
  if (!img) return;
  const proporcion = img.naturalWidth / img.naturalHeight;
  if (proporcion > 0.9 && proporcion < 1.1) return;
  const lienzo = document.createElement('canvas');
  lienzo.width = lienzo.height = 16;
  const c = lienzo.getContext('2d');
  c.fillStyle = '#fff';
  c.fillRect(0, 0, 16, 16);
  c.drawImage(img, 0, 0, 16, 16);
  const claro = [[0, 0], [15, 0], [0, 15], [15, 15]]
    .every(([x, y]) => c.getImageData(x, y, 1, 1).data.slice(0, 3).every((v) => v > 235));
  img.classList.toggle('entera', claro);
}
