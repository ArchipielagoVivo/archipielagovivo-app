import assert from 'node:assert/strict';
import { test } from 'node:test';
import { huella, paginaHtml } from './generar.mjs';
import { encuadre, tarjetaHtml } from './tarjeta.mjs';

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
