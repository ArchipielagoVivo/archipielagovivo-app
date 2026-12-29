import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import '../map/ambito.js';
import { readPoint, rowAt } from './punto.js';

const { features } = JSON.parse(await readFile(new URL('../map/municipios.geojson', import.meta.url)));
const area = (n) => ({ label: n, area: n, level: 'area' });
const town = (a, l) => ({ label: `${a} > ${l}`, area: a, locality: l, level: 'locality' });
const rows = [{ label: 'Canarias', level: 'region' }, area('Tenerife'), area('Gran Canaria'), area('La Graciosa'), area('Lanzarote'),
  town('Tenerife', 'Santa Cruz de Tenerife'), town('Tenerife', 'San Cristóbal de La Laguna'), town('Gran Canaria', 'Telde'), town('Lanzarote', 'Teguise')];
const at = (lat, lon) => rowAt(lat, lon, features, rows, globalThis.AVScope)?.label ?? null;

test('el punto da su municipio, con las equivalencias del mapa', () => {
  assert.equal(at(28.4886, -16.3159), 'Tenerife > San Cristóbal de La Laguna');
  assert.equal(at(27.997, -15.417), 'Gran Canaria > Telde');
});
test('sin ese municipio en la lista, la isla', () => assert.equal(at(28.39, -16.523), 'Tenerife'));
test('La Graciosa no se confunde con Lanzarote', () => assert.equal(at(29.25, -13.51), 'La Graciosa'));
test('en el mar, nada', () => assert.equal(at(28.3, -15.9), null));
test('solo se admiten puntos bien escritos', () => {
  assert.deepEqual(readPoint('28.46,-16.25'), [28.46, -16.25]);
  for (const bad of [null, '', '28.46', '95,0', '1,2,3', '<b>,1']) assert.equal(readPoint(bad), null);
});
