import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import '../../map/ambito.js';

const { features } = JSON.parse(readFileSync(new URL('../../map/municipios.geojson', import.meta.url), 'utf8'));
const cfg = {
  field: 'territory',
  levels: {
    '1 - Barrio': { level: 'municipality', partial: true, radius: 500 },
    '2 - Municipio': { level: 'municipality' },
    '3 - Comarca': { level: 'comarca' },
    '4 - Isla': { level: 'island' }
  }
};
const zone = (area, locality, territory = '2 - Municipio') =>
  globalThis.AVScope.zoneOf({ area, locality, data: { territory } }, cfg, features);
const name = (...args) => zone(...args)?.feature.properties.name;

test('están los 88 municipios, las 27 comarcas y las 8 islas, con geometría', () => {
  const count = (level) => features.filter((f) => f.properties.level === level).length;
  assert.equal(count('municipality'), 88);
  assert.equal(count('comarca'), 27);
  assert.equal(count('island'), 8);
  assert.ok(features.every((f) => f.geometry.coordinates.length));
});

test('cada municipio se encuentra por su nombre', () => {
  for (const { properties: p } of features.filter((f) => f.properties.level === 'municipality')) {
    assert.equal(name(p.island, p.name), p.name);
  }
});

test('reconoce nombres corrientes sin confundir islas', () => {
  assert.equal(name('Tenerife', 'San Cristóbal de La Laguna'), 'La Laguna');
  assert.equal(name('Gran Canaria', 'Santa María de Guía de Gran Canaria'), 'Santa María de Guía');
  assert.equal(name('El Hierro', 'El Pinar de El Hierro'), 'El Pinar');
  assert.equal(name('Gran Canaria', 'Palmas de Gran Canaria, Las'), 'Las Palmas de Gran Canaria');
  assert.equal(name('Lanzarote', 'San Bartolomé'), 'San Bartolomé');
  assert.equal(name('Gran Canaria', 'San Bartolomé'), 'San Bartolomé de Tirajana');
  assert.equal(name('Tenerife', 'Santa Cruz'), 'Santa Cruz de Tenerife');
  assert.equal(name('La Palma', 'Santa Cruz'), 'Santa Cruz de la Palma');
  assert.equal(name('La Graciosa', 'Teguise'), 'Teguise');
});

test('barrio e isla', () => {
  assert.equal(zone('Tenerife', 'Arafo', '1 - Barrio').partial, true);
  assert.equal(name('El Hierro', null, '4 - Isla'), 'El Hierro');
  assert.equal(name('Tenerife', 'Arafo', '4 - Isla'), 'Tenerife');
});

test('la comarca sale del municipio', () => {
  assert.equal(name('Tenerife', 'Arafo', '3 - Comarca'), 'Valle de Güímar');
  assert.equal(name('Gran Canaria', 'San Bartolomé', '3 - Comarca'), 'Suroeste');
  assert.equal(zone('Tenerife', 'Adeje', '3 - Comarca').feature.properties.island, 'Tenerife');
  for (const { properties: p } of features.filter((f) => f.properties.level === 'municipality')) {
    assert.ok(name(p.island, p.name, '3 - Comarca'), p.name);
  }
});

test('el círculo del barrio solo sale con el punto exacto público', () => {
  const at = (area, location_level) => globalThis.AVScope.zoneOf(
    { area, locality: 'Arafo', lat: 28.34, lon: -16.42, location_level, data: { territory: '1 - Barrio' } }, cfg, features);
  assert.deepEqual(at('Tenerife', 'exact').circle, { lat: 28.34, lon: -16.42, radius: 500 });
  assert.equal(at('Tenerife', 'locality').circle, undefined);
  assert.equal(at(null, 'region'), null);
});

test('sin zona cuando el dato es privado, falta o no es de ámbito local', () => {
  assert.equal(zone(null, null), null);
  assert.equal(zone('Tenerife', null), null);
  assert.equal(zone('Tenerife', 'Arafo', null), null);
  assert.equal(zone('Tenerife', null, '3 - Comarca'), null);
  assert.equal(zone(null, null, '3 - Comarca'), null);
  assert.equal(zone('Tenerife', 'Arafo', '6 - Canarias'), null);
  assert.equal(zone('Tenerife', 'No existe'), null);
});

test('de isla en adelante, un ámbito sale también en los que incluye; los menores, solo en el suyo', () => {
  const options = ['1 - Barrio', '2 - Municipio', '3 - Comarca', '4 - Isla', '5 - Varias islas', '6 - Canarias', '7 - Macaronesia'];
  const within = (value) => globalThis.AVScope.within(value, options, '4 - Isla');
  for (const local of options.slice(0, 4)) assert.deepEqual(within(local), [local]);
  assert.deepEqual(within('7 - Macaronesia'), options.slice(3));
  assert.deepEqual(within('5 - Varias islas'), ['4 - Isla', '5 - Varias islas']);
  assert.deepEqual(within(undefined), []);
});
