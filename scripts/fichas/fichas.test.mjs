import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { carpetasAgenda, comun, paginaActividad, tarjetaActividad } from './actividad.mjs';
import { huella, leerConfig, paginaHtml } from './generar.mjs';
import { ambito, encuadre, tarjetaHtml } from './tarjeta.mjs';

const cfg = { name: 'Archipiélago Vivo', shareUrl: 'https://ejemplo.org/ficha', mapUrl: 'https://ejemplo.org/map/' };
const ficha = {
  id: 'ABCDEFGH', type: 'entidad', name: 'Huerto', layer: 'tenerife', location_level: 'exact',
  lat: 28.3, lon: -16.5, area: 'Tenerife', locality: 'Arafo', data: {}, content_updated_at: '2026-12-01T00:00:00+00:00'
};

test('solo se señala un punto cuando consta y es público', () => {
  assert.equal(encuadre(ficha), 'punto');
  assert.equal(encuadre({ ...ficha, location_level: 'area' }), 'isla');
  assert.equal(encuadre({ ...ficha, location_level: 'region' }), 'archipielago');
  assert.equal(encuadre({ ...ficha, layer: 'canarias' }), 'archipielago');
  assert.equal(encuadre({ ...ficha, lat: null }), 'isla');
});

test('lo que escribe una ficha no se interpreta como HTML', () => {
  const malo = { ...ficha, name: '<img src=x onerror=1>"', data: { mission: '"><script>x</script>' } };
  for (const html of [tarjetaHtml(malo, { tipo: '<b>' }), paginaHtml(malo, { cfg, tipo: '', imagen: 'https://ejemplo.org/i.jpg' })]) {
    assert.doesNotMatch(html, /<img src=x|<script>x|<b>/);
  }
});

test('la página lleva a la ficha en el mapa', () => {
  const html = paginaHtml(ficha, { cfg, tipo: 'Proyecto', imagen: 'https://ejemplo.org/i.jpg?v=1' });
  assert.match(html, /href="https:\/\/ejemplo\.org\/map\/\?item=ABCDEFGH"/);
  assert.match(html, /og:url" content="https:\/\/ejemplo\.org\/ficha\/ABCDEFGH\/"/);
  assert.match(html, /og:image" content="https:\/\/ejemplo\.org\/i\.jpg\?v=1"/);
});

test('la huella cambia al retirar la imagen o la ficha', () => {
  const h = (fichas) => huella({ tipos: {}, fichas }, 'v', '2026-12-28');
  assert.equal(h([ficha]), h([{ ...ficha }]));
  assert.notEqual(h([{ ...ficha, img: 'a.webp' }]), h([{ ...ficha, img: null }]));
  assert.notEqual(h([ficha]), h([]));
});

test('el ámbito sigue las reglas del mapa y no sale si es privado', async () => {
  const { zones } = (await leerConfig()).map;
  const con = (territory, extra = {}) => ambito({ ...ficha, ...extra, data: { territory } }, zones);
  assert.equal(con('2 - Municipio').nivel, 'municipality');
  assert.equal(con('3 - Comarca').nivel, 'comarca');
  assert.equal(con('4 - Isla', { location_level: 'area', locality: null }).nivel, 'island');
  assert.equal(con('1 - Barrio').nivel, 'municipality');
  assert.equal(con('1 - Barrio').circulo.radius, 500);
  assert.equal(con('1 - Barrio', { location_level: 'locality' }).circulo, null);
  assert.equal(con('1 - Barrio', { location_level: 'locality' }).partial, true);
  assert.equal(con('6 - Canarias'), null);
  assert.equal(con(undefined), null);
  assert.equal(con('2 - Municipio', { location_level: 'region', area: null, locality: null }), null);
});

test('cada territorio tiene su vista; con la ubicación privada, siempre el archipiélago', async () => {
  const { zones } = (await leerConfig()).map;
  const privada = { layer: 'canarias', location_level: 'region', area: null, locality: null };
  const vistas = {
    '1 - Barrio': 'punto', '2 - Municipio': 'punto', '3 - Comarca': 'punto', '4 - Isla': 'punto',
    '5 - Varias islas': 'archipielago', '6 - Canarias': 'archipielago',
    '7 - Macaronesia': 'macaronesia', '8 - España': 'espana', '9 - Internacional': 'planeta'
  };
  for (const [territory, esperada] of Object.entries(vistas)) {
    assert.equal(encuadre({ ...ficha, data: { territory } }, zones), esperada);
    const oculta = { ...ficha, ...privada, data: { territory } };
    assert.equal(encuadre(oculta, zones), 'archipielago');
    assert.equal(ambito(oculta, zones), null);
    assert.equal(tarjetaHtml(oculta, { zones }), tarjetaHtml({ ...oculta, data: {} }, { zones }));
  }
});

test('la página de una actividad lleva sus datos y a la agenda, sin HTML ajeno', async () => {
  const web = { ...cfg, agenda: { publicUrl: 'https://ejemplo.org/agenda.html', bands: { postponed: { text: 'APLAZADO', color: '#000' } } } };
  const A = await comun(web);
  const plantilla = await readFile(new URL('../../web/agenda.html', import.meta.url), 'utf8');
  const a = { id: 7, path: 'canarias/tenerife/2027-01-09/taller', title: '<b>Taller</b>"', item_name: '<i>Huerta', starts_on: '2027-01-09', ends_on: '2027-01-09', starts_at: '10:00:00', ends_at: null,
    mode: 'in_person', area: 'Tenerife', locality: 'Arafo', address: 'Plaza', cancelled: true };
  const html = paginaActividad(a, { cfg: web, A, plantilla, imagen: 'https://ejemplo.org/i.jpg?v=1' });
  assert.match(html, /og:url" content="https:\/\/ejemplo\.org\/agenda\/canarias\/tenerife\/2027-01-09\/taller\/"/);
  assert.match(html, /og:title" content="Cancelada: &lt;b&gt;Taller/);
  assert.match(tarjetaActividad({ ...a, notice: 'postponed' }, { A }), /class="av-band"[\s\S]*APLAZADO[\s\S]*Aplazada</);
  assert.match(html, /og:description" content="Sábado, 9 de enero.*a las 10:00 · Plaza, Arafo, Tenerife/);
  assert.equal(html.match(/og:title/g).length, 1);
  assert.match(html, /agenda\/agenda\.js/);
  assert.doesNotMatch(html, /agenda:|Cargando/);
  assert.doesNotMatch(html + tarjetaActividad(a, { A }), /<b>|<i>/);
});

test('la huella cambia al modificar una actividad', () => {
  const h = (actividades) => huella({ tipos: {}, fichas: [], actividades }, 'v', '2026-12-28');
  assert.notEqual(h([{ id: 1, updated_at: 'a' }]), h([{ id: 1, updated_at: 'b' }]));
});

test('cada tramo de la dirección tiene su página', () => {
  const layers = [{ slug: 'la-palma' }, { slug: 'canarias' }];
  assert.deepEqual(carpetasAgenda([{ path: 'canarias/la-palma/2027-01-15/taller', old_paths: ['canarias/online/2027-01-14/taller'] }], { map: { layers } }),
    ['', 'canarias', 'canarias/online', 'canarias/todas-las-islas', 'canarias/la-palma', 'canarias/la-palma/2027-01-15', 'canarias/online/2027-01-14']);
});
