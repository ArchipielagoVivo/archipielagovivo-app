// node --test agenda/leer.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { cleanLink, guessPlace, sameOrganizer } from './leer.js';

const L = [['', '', 'region', 'Canarias'], ...['Tenerife', 'La Palma', 'Gran Canaria', 'Lanzarote', 'La Gomera'].map((a) => [a, '', 'area', a]),
  ...[['Tenerife', 'La Laguna'], ['Tenerife', 'Santa Cruz de Tenerife'], ['Tenerife', 'La Victoria de Acentejo'], ['La Palma', 'Santa Cruz de La Palma'], ['Gran Canaria', 'Las Palmas de Gran Canaria'], ['Gran Canaria', 'San Bartolomé de Tirajana'],
    ['Lanzarote', 'San Bartolomé'], ['La Gomera', 'San Sebastián de La Gomera']].map(([a, t]) => [a, t, 'locality', t])].map(([area, locality, level, label]) => ({ area, locality, level, label }));
const at = (t) => guessPlace(t, L)?.row.label;

test('del texto sale el municipio, o la isla si no está claro', () => {
  assert.equal(at('Casa del Pueblo, LA LAGUNA'), 'La Laguna');
  assert.equal(at('Santa Cruz de Tenerife, Tenerife'), 'Santa Cruz de Tenerife');
  assert.equal(at('Plaza, Santa Cruz de La Palma'), 'Santa Cruz de La Palma');
  assert.equal(at('Las Palmas de Gran Canaria'), 'Las Palmas de Gran Canaria');
  assert.equal(at('San Sebastian de la Gomera'), 'San Sebastián de La Gomera');
  assert.equal(at('San Bartolomé de Tirajana'), 'San Bartolomé de Tirajana');
  assert.equal(at('San Bartolomé, Lanzarote'), 'San Bartolomé');
  assert.equal(at('En algún sitio de Tenerife'), 'Tenerife');
  assert.equal(at('Tenerife y Lanzarote'), undefined);
  assert.equal(at('Madrid'), undefined);
  assert.equal(at(''), undefined);
});

test('la entidad del mapa, solo si se llama igual', () => {
  const o = [{ id: 'A', name: 'Asociación El Árbol' }, { id: 'B', name: 'Otra' }];
  assert.equal(sameOrganizer('asociacion el arbol', o).id, 'A');
  assert.equal(sameOrganizer('El Árbol', o), null);
  assert.equal(sameOrganizer('', o), null);
});

test('la isla sale del municipio, aunque el texto diga otra', async () => {
  const { features } = JSON.parse(await readFile(new URL('../map/municipios.geojson', import.meta.url)));
  const towns = features.map((f) => f.properties).filter((p) => p.level === 'municipality');
  const areas = [...new Set(towns.map((t) => t.island))];
  const islands = [...areas, 'La Graciosa'].map((area) => ({ area, locality: null, level: 'area', label: area }));
  const full = [...islands, ...towns.map((t) => ({ area: t.island, locality: t.name, level: 'locality', label: `${t.island} > ${t.name}` }))];
  assert.equal(towns.length, 88);
  for (const t of towns) {
    for (const say of [t.name, `${t.name}, ${t.island}`, ...(t.name.startsWith('Las Palmas') ? [] : [`${t.name.toUpperCase()}, Santa Cruz de Tenerife`])]) assert.equal(guessPlace(say, full, towns)?.row.label, `${t.island} > ${t.name}`, say);
    // Sin el municipio en la lista de ubicaciones, su isla.
    assert.deepEqual([guessPlace(t.name, islands, towns).row.label, guessPlace(t.name, islands, towns).town], [t.island, t.name]);
    for (const wrong of areas.filter((a) => a !== t.island && !(t.name === 'San Bartolomé' && a === 'Gran Canaria'))) {
      assert.equal(guessPlace(`${t.name}, ${wrong}`, full, towns).row.area, t.island, `${t.name}, ${wrong}`);
    }
  }
  assert.equal(guessPlace('San Bartolomé, Gran Canaria', full, towns).row.locality, 'San Bartolomé de Tirajana');
  assert.equal(guessPlace('¿Quién haría un huerto en la antigua escuela?', full, towns), null);
  assert.equal(guessPlace('Paseo por Arico con la gente del barrio', full, towns).row.locality, 'Arico');
});

test('el enlace se guarda sin datos de seguimiento', () => {
  assert.equal(cleanLink('https://www.facebook.com/share/p/abc/?mibextid=xyz'), 'https://www.facebook.com/share/p/abc/');
  assert.equal(cleanLink('https://e.org/a?id=3&utm_source=x&fbclid=y'), 'https://e.org/a?id=3');
  assert.equal(cleanLink('nada'), '');
});
