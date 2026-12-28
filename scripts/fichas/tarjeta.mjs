/**
 * ARCHIPIÉLAGO VIVO · Dibujo de la imagen para compartir (1200 × 630).
 *
 * El mapa se encuadra según el ámbito de la ficha (su «Territorio»):
 *   barrio o municipio → el municipio · comarca → la comarca · isla → la isla
 *   varias islas o Canarias → el archipiélago
 *   Macaronesia, España, internacional → vistas de mundo.mjs
 * Sin ámbito público se ve la isla. Con la ubicación privada, siempre el
 * archipiélago, sin señalar nada.
 *
 * Las zonas salen de las mismas reglas y los mismos límites que el mapa:
 * map/ambito.js, map/municipios.geojson y map.zones de config/site.js. No se
 * piden teselas a ningún servidor.
 */
import { readFileSync } from 'node:fs';
import '../../map/ambito.js';

export const ANCHO = 1200;
export const ALTO = 630;

const { features: LIMITES } = JSON.parse(readFileSync(new URL('../../map/municipios.geojson', import.meta.url), 'utf8'));
const anillosDe = (f) => f.geometry.coordinates.flat();
const porNivel = (nivel) => LIMITES.filter((f) => f.properties.level === nivel);
// «La Graciosa» → «la-graciosa», como en item.layer.
const slug = (nombre) => nombre.toLowerCase().replace(/ /g, '-');
const ISLAS = Object.fromEntries(porNivel('island').map((f) => [slug(f.properties.name), anillosDe(f)]));

// Zona del lienzo que ocupa el mapa; a su izquierda va el texto.
const MAPA = { x: 500, y: 0, w: ANCHO - 500, h: ALTO };
const RADIO = 122;                      // imagen de la ficha
const ESQUINA = 52;                     // esquinas redondeadas: un círculo recortaría los logos
const COLA = 46;                        // mínimo del borde de la imagen al punto
const ARRIBA = 2 * RADIO + 30;          // hasta aquí llega la imagen cuando la zona va debajo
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

/**
 * Vista del mapa: 'punto' o 'isla' (se ve la isla o una zona suya, con o sin
 * punto que señalar), 'archipielago', 'macaronesia', 'espana' o 'planeta'.
 * La vista pública no distingue una ubicación privada de «toda Canarias»:
 * en los dos casos sale el archipiélago, sea cual sea el territorio.
 */
export function encuadre(ficha, zones) {
  const conIsla = Object.hasOwn(ISLAS, ficha.layer ?? '');
  if (!conIsla || ficha.location_level === 'region') return 'archipielago';
  const amplia = zones?.wide?.[ficha.data?.[zones.field]];
  if (amplia) return amplia;
  return tienePunto(ficha) ? 'punto' : 'isla';
}
const tienePunto = (ficha) => ['exact', 'locality'].includes(ficha.location_level)
  && Number.isFinite(ficha.lat) && Number.isFinite(ficha.lon);

/**
 * Zona de la isla que se dibuja: { nivel, partial, anillos, caja, circulo }.
 * null si no hay, o si lo que hace falta para saberlo es privado.
 */
export function ambito(ficha, zones) {
  if (!zones || !['punto', 'isla'].includes(encuadre(ficha, zones))) return null;
  const { circle } = globalThis.AVScope.zoneOf(ficha, zones, LIMITES) ?? {};
  // El barrio también se encuadra en su municipio: se pide sin el círculo.
  const zona = globalThis.AVScope.zoneOf({ ...ficha, location_level: null }, zones, LIMITES);
  if (!zona) return null;
  const anillos = anillosDe(zona.feature);
  return { nivel: zona.feature.properties.level, partial: zona.partial, anillos, caja: caja(anillos), circulo: circle ?? null };
}

function escena(ficha, zones, mundo) {
  const modo = encuadre(ficha, zones);
  if (!['punto', 'isla', 'archipielago'].includes(modo)) {
    const { fondo, punto, diana, imagen: [x, y] } = mundo.vista(modo);
    return { fondo, marcador: { x, y, punto, sinDiana: !diana }, credito: 'Mapa: Natural Earth' };
  }
  const zona = ambito(ficha, zones);
  const cx = MAPA.x + MAPA.w / 2, cy = MAPA.h / 2;
  const b = caja(modo === 'archipielago' ? Object.values(ISLAS).flat() : ISLAS[ficha.layer]);
  const [w, h] = { punto: [600, 500], isla: [600, 520], archipielago: [610, 400] }[modo];
  // La Graciosa es tan pequeña que, con un punto y sin tope, perdería de vista Lanzarote.
  let k = Math.min(w / (b.x1 - b.x0), h / (b.y1 - b.y0), modo === 'punto' ? 2600 : Infinity);
  let dx = cx - k * (b.x0 + b.x1) / 2;
  let dy = cy - k * (b.y0 + b.y1) / 2;
  let marcador;

  if (modo === 'punto') {
    const [px, py] = plano([ficha.lon, ficha.lat]);
    const margen = RADIO + 34;
    let x, y, cola = COLA;
    if (zona && zona.nivel !== 'island') {
      // Se acerca hasta que la zona se ve bien, con la imagen por encima de ella.
      const z = zona.caja;
      const hueco = ALTO - 50 - ARRIBA;
      k = Math.min(520 / (z.x1 - z.x0), hueco / (z.y1 - z.y0), k * 3.2);
      const alto = k * (z.y1 - z.y0);
      const arriba = ARRIBA + Math.max(0, (hueco - alto) / 2) * 0.6;
      x = limitar(cx + k * (px - (z.x0 + z.x1) / 2), MAPA.x + margen, ANCHO - margen);
      y = limitar(arriba + k * (py - z.y0), 2 * RADIO + COLA + 34, ALTO - 62);
      // La imagen se aparta de la zona alargando la cola.
      cola = Math.max(COLA, Math.min(y - 2 * RADIO - 24, k * (py - z.y0) + 14));
    } else {
      if (zona) {
        // La isla es el ámbito: se aleja lo justo para que se vea entera.
        const cabe = (px_, tramo) => (tramo > 0 ? px_ / tramo : Infinity);
        const k0 = k;
        k = Math.min(k, cabe(ALTO - 30 - ARRIBA - COLA, b.y1 - py),
          cabe(MAPA.w - margen - 16, px - b.x0), cabe(MAPA.w - margen - 16, b.x1 - px));
        dx += (k0 - k) * (b.x0 + b.x1) / 2;
        dy += (k0 - k) * (b.y0 + b.y1) / 2;
      }
      // Se mueve el mapa lo justo para que el marcador quepa entero.
      x = limitar(k * px + dx, MAPA.x + margen, ANCHO - margen);
      y = limitar(k * py + dy, ARRIBA + COLA, ALTO - 62);
    }
    dx = x - k * px;
    dy = y - k * py;
    marcador = { x, y: y - cola - RADIO, punto: [x, y] };
  } else if (modo === 'isla') {
    marcador = { x: cx, y: cy };
  } else {
    dy += 118;                          // las islas, abajo; la imagen, encima
    marcador = { x: cx, y: 172 };
    if (ficha.location_level !== 'region' && ISLAS[ficha.layer] && tienePunto(ficha)) {
      const [px, py] = plano([ficha.lon, ficha.lat]);
      marcador.punto = [k * px + dx, k * py + dy];
      marcador.x = limitar(marcador.punto[0], MAPA.x + RADIO + 34, ANCHO - RADIO - 34);
    }
  }

  const trazo = (anillo) => 'M' + anillo.map((c) => {
    const [x, y] = plano(c);
    return (k * x + dx).toFixed(1) + ' ' + (k * y + dy).toFixed(1);
  }).join('L') + 'Z';
  const propias = [], vecinas = [];
  for (const [isla, anillos] of Object.entries(ISLAS)) {
    (modo === 'archipielago' || isla === ficha.layer ? propias : vecinas).push(...anillos.map(trazo));
  }

  // Dentro de la isla, el ámbito va en amarillo vivo y el resto, más claro.
  const parcial = zona && zona.nivel !== 'island';
  let dibujo = '';
  if (zona) {
    dibujo = `<path d="${zona.anillos.map(trazo).join('')}" fill-rule="evenodd" fill="${zona.partial ? '#fdf08a' : parcial ? '#fbe225' : '#fbec5f'}" stroke="#33357d" stroke-width="${parcial ? 4 : 3}"${zona.partial ? ' stroke-dasharray="13 9"' : ''}/>`;
  }
  if (zona?.circulo && marcador.punto) {
    // A escala, salvo que sea tan pequeño que lo tape el punto.
    const radio = Math.max(24, k * zona.circulo.radius / 111320);
    dibujo += `<circle cx="${marcador.punto[0]}" cy="${marcador.punto[1]}" r="${radio.toFixed(1)}" fill="#f7cf00" stroke="#33357d" stroke-width="3"/>`;
  }
  const bordes = parcial ? porNivel('municipality').flatMap(anillosDe).map(trazo).join('') : '';
  const [halo, orilla] = modo === 'archipielago' ? [34, 16] : [76, 36];
  const costa = propias.join('') + vecinas.join('');
  return {
    marcador,
    credito: `Límites: Gobierno de Canarias (simplificados)${zona?.nivel === 'comarca' ? ' e ISTAC' : ''}, CC BY 3.0`,
    fondo: `<rect x="${MAPA.x}" width="${MAPA.w}" height="${ALTO}" fill="#9bd5e8"/>
    <path d="${costa}" fill="none" stroke="#a9dcec" stroke-width="${halo}"/>
    <path d="${costa}" fill="none" stroke="#bae4f1" stroke-width="${orilla}"/>
    <path d="${vecinas.join('')}" fill="#fdf7c4"/>
    <path d="${propias.join('')}" fill="${parcial ? '#fdf5b4' : '#fbec5f'}"/>
    ${bordes ? `<path d="${bordes}" fill="none" stroke="#e3d584" stroke-width="2"/>` : ''}
    ${dibujo}`
  };
}

/** Triángulo del centro de la imagen al punto, en cualquier dirección. */
function cola({ x, y, punto: [px, py] }) {
  const largo = Math.hypot(px - x, py - y);
  const ux = (px - x) / largo, uy = (py - y) / largo;
  // Sale de un poco antes del borde, para que no asome por las esquinas.
  const d = (RADIO - 14) / Math.max(Math.abs(ux), Math.abs(uy));
  const bx = x + ux * d, by = y + uy * d;
  return `<path d="M${bx - uy * 36} ${by + ux * 36} L${px} ${py} L${bx + uy * 36} ${by - ux * 36}Z" fill="#fff"/>`;
}

const inicial = (nombre) => (String(nombre ?? '').match(/[\p{L}\p{N}]/u)?.[0] ?? '·').toLocaleUpperCase('es');

/** Lugar que se puede nombrar, con lo que ya deja pasar la vista pública. */
export const lugar = (ficha) => [ficha.locality, ficha.area].filter(Boolean).join(', ') || 'Canarias';

/**
 * @param ficha  fila de public_items
 * @param extra  { tipo, imagen, logo, fuente }: textos y data: URI ya cargados;
 *               { zones, mundo }: map.zones de config/site.js y el módulo mundo.mjs
 */
export function tarjetaHtml(ficha, { tipo = '', imagen = null, logo = '', fuente = '', zones = null, mundo = null }) {
  const { fondo, marcador: m, credito } = escena(ficha, zones, mundo);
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
.credito { position: absolute; right: 0; bottom: 0; padding: 4px 12px 5px; font-size: 14px; color: #23456b; background: rgb(255 255 255 / .88); border-top-left-radius: 8px; }
</style></head><body>
<svg viewBox="0 0 ${ANCHO} ${ALTO}" width="${ANCHO}" height="${ALTO}">
  <defs>
    <clipPath id="mar"><rect x="${MAPA.x}" y="0" width="${MAPA.w}" height="${ALTO}"/></clipPath>
    <filter id="sombra" x="-30%" y="-30%" width="160%" height="170%"><feDropShadow dx="0" dy="7" stdDeviation="11" flood-color="#1d2a55" flood-opacity=".38"/></filter>
  </defs>
  <g clip-path="url(#mar)" stroke-linejoin="round">
    ${fondo}
  </g>
  <g filter="url(#sombra)">${m.punto ? cola(m) : ''}<rect x="${m.x - RADIO}" y="${m.y - RADIO}" width="${RADIO * 2}" height="${RADIO * 2}" rx="${ESQUINA}" fill="#fff"/></g>
  ${m.punto && !m.sinDiana ? `<circle cx="${m.punto[0]}" cy="${m.punto[1]}" r="9" fill="#33357d" stroke="#fff" stroke-width="4"/>` : ''}
</svg>
<div class="texto">
  <img class="logo" src="${logo}" alt="">
  ${tipo ? `<p class="tipo">${esc(tipo)}</p>` : ''}
  <h1>${esc(ficha.name)}</h1>
  <p class="lugar">${esc(lugar(ficha))}</p>
</div>
<div class="imagen">${imagen ? `<img src="${imagen}" alt="">` : `<span>${esc(inicial(ficha.name))}</span>`}</div>
<p class="credito">${credito}</p>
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
