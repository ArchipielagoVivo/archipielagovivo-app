// node --test agenda/leer.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { guessPlace, sameOrganizer } from './leer.js';

const L = [['', '', 'region', 'Canarias'], ...['Tenerife', 'La Palma', 'Gran Canaria', 'Lanzarote', 'La Gomera'].map((a) => [a, '', 'area', a]),
  ...[['Tenerife', 'La Laguna'], ['Tenerife', 'Santa Cruz de Tenerife'], ['Tenerife', 'La Victoria de Acentejo'], ['La Palma', 'Santa Cruz de La Palma'], ['Gran Canaria', 'Las Palmas de Gran Canaria'], ['Gran Canaria', 'San Bartolomé de Tirajana'],
    ['Lanzarote', 'San Bartolomé'], ['La Gomera', 'San Sebastián de La Gomera']].map(([a, t]) => [a, t, 'locality', t])].map(([area, locality, level, label]) => ({ area, locality, level, label }));
const at = (t) => guessPlace(t, L)?.label;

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
