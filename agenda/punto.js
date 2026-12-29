/*
 * ARCHIPIÉLAGO VIVO · AGENDA · De un punto del mapa a su isla y municipio
 * Usa los límites que ya dibuja el mapa (map/municipios.geojson), sin preguntar
 * a ningún servicio externo.
 */
const NEAR = [0, 300, 1000, 2500];   // metros: los bordes están simplificados y las playas pueden quedar fuera

function inRing(x, y, ring) {
  let odd = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) odd = !odd;
  }
  return odd;
}
const holds = ({ type, coordinates }, x, y) => (type === 'Polygon' ? [coordinates] : coordinates)
  .some((rings) => inRing(x, y, rings[0]) && !rings.slice(1).some((hole) => inRing(x, y, hole)));

// Fila de `locations` del municipio donde cae el punto; si no está en la lista,
// la de su isla. null en el mar. `scope` es window.AVScope (map/ambito.js).
export function rowAt(lat, lon, features, locations, scope) {
  const find = (level) => {
    for (const m of NEAR) {
      for (let n = 0; n < (m ? 8 : 1); n++) {
        const y = lat + (m / 111320) * Math.sin(n * Math.PI / 4);
        const x = lon + (m / 111320 / Math.cos(lat * Math.PI / 180)) * Math.cos(n * Math.PI / 4);
        const f = features.find((g) => g.properties.level === level && holds(g.geometry, x, y));
        if (f) return f;
      }
    }
    return null;
  };
  const island = find('island'), town = find('municipality');
  if (!island) return null;
  // Las mismas equivalencias de nombres que usa el mapa.
  const zone = (l, level) => scope.zoneOf({ area: l.area || l.label, locality: l.locality, data: { l: level } },
    { field: 'l', levels: { municipality: { level: 'municipality' }, island: { level: 'island' } } }, features)?.feature;
  const here = locations.filter((l) => l.level !== 'region' && zone(l, 'island') === island);
  return (town && here.find((l) => l.level === 'locality' && zone(l, 'municipality') === town))
    || here.find((l) => l.level === 'area') || null;
}

let zones = null;
const load = () => {
  zones ||= fetch(new URL('../map/municipios.geojson', import.meta.url)).then((r) => {
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }).catch((e) => { zones = null; throw e; });
  return zones;
};
// Todos los municipios, [{ name, island }]; vacío si no se puede leer.
export const allTowns = () => load().then((z) => z.features.map((f) => f.properties).filter((p) => p.level === 'municipality'), () => []);
export async function placeAt(lat, lon, locations) {
  try { return rowAt(lat, lon, (await load()).features, locations, window.AVScope); } catch { return null; }
}

// «28.46,-16.25» → [28.46, -16.25] o null.
export function readPoint(text) {
  if (!/^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(text || '')) return null;
  const [lat, lon] = text.split(',').map(Number);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lat, lon] : null;
}
