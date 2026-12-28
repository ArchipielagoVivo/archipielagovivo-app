// Pruebas del reparto de marcadores del mapa: node --test scripts/mapa/
import test from 'node:test';
import assert from 'node:assert/strict';
import '../../map/reparto.js';

const { place, inside } = globalThis.AVPlace;
const options = { sizes: [40, 34, 28, 24], gap: 3, far: 160 };
const same = (n, x = 100, y = 100, key = 'a') =>
  Array.from({ length: n }, (_, i) => ({ id: key + i, key, x, y, exact: false }));

const overlaps = ({ slots, size }) => slots.some((a, i) =>
  slots.slice(i + 1).some((b) => Math.hypot(a.x - b.x, a.y - b.y) < size));

test('varias fichas en el mismo punto salen todas por separado', () => {
  for (const n of [1, 2, 3, 7, 30]) {
    const done = place(same(n), options);
    assert.equal(done.slots.length, n);
    assert.ok(done.slots.every((s) => s.points.length === 1));
    assert.equal(overlaps(done), false);
  }
});

test('un punto exacto no se mueve', () => {
  const done = place([...same(5), { id: 'z', key: 'z', x: 100, y: 100, exact: true }], options);
  const slot = done.slots.find((s) => s.points[0].id === 'z');
  assert.deepEqual([slot.x, slot.y], [100, 100]);
});

test('si no caben, se agrupan sin perder ninguna', () => {
  const done = place(same(400), options);
  assert.ok(done.slots.length < 400);
  assert.equal(done.slots.reduce((n, s) => n + s.points.length, 0), 400);
  assert.equal(overlaps(done), false);
});

test('se quedan en su isla si hay sitio', () => {
  const land = inside([[[90, 0], [400, 0], [400, 400], [90, 400]]]);
  const done = place(same(6).map((p) => ({ ...p, inIsland: land })), options);
  assert.ok(done.slots.every((s) => land(s.x, s.y)));
});

test('el resultado no depende del orden de llegada', () => {
  const pts = [...same(4), ...same(4, 130, 110, 'b')];
  const where = (d) => d.slots.map((s) => [s.points[0].id, s.x, s.y].join()).sort();
  assert.deepEqual(where(place(pts, options)), where(place([...pts].reverse(), options)));
});
