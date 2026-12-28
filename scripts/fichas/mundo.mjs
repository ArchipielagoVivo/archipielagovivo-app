/**
 * ARCHIPIÉLAGO VIVO · Vistas lejanas de la imagen para compartir:
 * Macaronesia, España y el planeta, con Canarias señalada.
 *
 * Contornos: Natural Earth (dominio público), del paquete world-atlas. No se
 * dibujan fronteras: solo la tierra y, encima, las islas o el país del ámbito.
 */
import { createRequire } from 'node:module';
import { geoGraticule10, geoOrthographic, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';

const require = createRequire(import.meta.url);
const CANARIAS = [-15.7, 28.29];
const memoria = {};

function atlas(detalle) {
  if (!memoria[detalle]) {
    const topo = require(`world-atlas/countries-${detalle}.json`);
    const pais = (nombre) => {
      const f = feature(topo, topo.objects.countries.geometries.find((g) => g.properties.name === nombre));
      return f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
    };
    memoria[detalle] = { tierra: feature(topo, topo.objects.land), pais };
  }
  return memoria[detalle];
}
const poligonosDe = (coleccion) => coleccion.features.flatMap(({ geometry: g }) =>
  (g.type === 'Polygon' ? [g.coordinates] : g.coordinates));
const mercator = (lat) => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
// Azores, Madeira, Salvajes y Canarias están al oeste de 12° O; lo demás de Portugal y España, no.
const enOceano = (poligonos) => poligonos.filter(([anillo]) => anillo.every(([lon]) => lon < -12));

/** { fondo, punto, imagen }: SVG, dónde está Canarias y dónde va el centro de la imagen. */
export function vista(nombre) {
  if (nombre === 'planeta') {
    const centro = [850, 315], r = 288;
    const p = geoOrthographic().rotate([-CANARIAS[0], -CANARIAS[1]]).translate(centro).scale(r).clipAngle(90).precision(0.3);
    const d = geoPath(p).digits(1);
    const [x, y] = centro;
    return {
      fondo: `<rect x="500" width="700" height="630" fill="#33357d"/>
        <circle cx="${x}" cy="${y}" r="${r + 9}" fill="#5f73b4"/><circle cx="${x}" cy="${y}" r="${r}" fill="#9bd5e8"/>
        <path d="${d(geoGraticule10())}" fill="none" stroke="#bae4f1" stroke-width="1.5"/>
        <path d="${d(atlas('50m').tierra)}" fill="#fbec5f"/>`,
      punto: centro, diana: true, imagen: [648, 474]
    };
  }

  const macaronesia = nombre === 'macaronesia';
  const { tierra, pais } = atlas('10m');
  const escala = macaronesia ? 1120 : 850;
  const [ox, oy] = macaronesia ? [1030, 312] : [850, 330];
  const p = ([lon, lat]) => [
    ox + escala * (lon - CANARIAS[0]) * Math.PI / 180,
    oy - escala * (mercator(lat) - mercator(CANARIAS[1]))
  ];
  // Solo lo que cae en el lienzo; el resto del mundo no hace falta.
  const trazo = (poligonos) => poligonos.map((anillos) => anillos.map((a) => a.map(p)))
    .filter(([a]) => a.some(([x, y]) => x > 440 && x < 1260 && y > -60 && y < 690))
    .map((anillos) => anillos.map((a) => 'M' + a.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L') + 'Z').join('')).join('');
  const propias = trazo(macaronesia
    ? [...enOceano(pais('Portugal')), ...enOceano(pais('Spain')), ...pais('Cabo Verde')]
    : pais('Spain'));
  // Las islas son muy pequeñas a esta escala: un borde del mismo color las engorda un poco.
  const islas = `<path d="${propias}" fill="none" stroke="#bae4f1" stroke-width="${macaronesia ? 18 : 12}"/>
    <path d="${propias}" fill="#fbe225" stroke="#33357d" stroke-width="${macaronesia ? 6 : 4.5}"/>
    <path d="${propias}" fill="#fbe225" stroke="#fbe225" stroke-width="${macaronesia ? 2.5 : 1}"/>`;
  const rotulo = (texto, lon, lat, ancla = 'middle') => {
    const [x, y] = p([lon, lat]);
    return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${ancla}">${texto}</text>`;
  };
  return {
    fondo: `<rect x="500" width="700" height="630" fill="#9bd5e8"/>
      <path d="${trazo(poligonosDe(tierra))}" fill="#fdf5b4" fill-rule="evenodd"/>${islas}
      ${macaronesia ? `<g font-family="Ficha" font-size="23" font-weight="650" fill="#33357d">${rotulo('Azores', -27.6, 35.6)}${
        rotulo('Madeira', -18.1, 32.5, 'end')}${rotulo('Canarias', -15.9, 26.1)}${rotulo('Cabo Verde', -21.9, 15.8, 'start')}</g>` : ''}`,
    // Al borde del archipiélago, para no taparlo.
    punto: p(macaronesia ? [-18.7, 28.3] : [-17.3, 27.2]), imagen: macaronesia ? [664, 312] : [648, 474]
  };
}
