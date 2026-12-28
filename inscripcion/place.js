/**
 * Lugar en dos campos: isla y, si se quiere, uno de sus municipios.
 *
 * Lo usan el formulario de inscripción, Mi ficha y el panel. Cada quien pone
 * sus dos <select> y un campo oculto, que lleva el valor que se guarda: el de
 * la fila de `locations` del municipio o, sin municipio, el de la isla.
 *
 * Tras cambiar el campo oculto desde fuera hay que lanzarle «av-sync».
 */
window.AVPlace = (() => {
  'use strict';

  const words = () => ({
    area: 'Zona', locality: 'Localidad', wholeArea: 'Toda la zona', ...(window.MAPA_CONFIG || {}).placeLabels
  });

  /**
   * area, town   los dos <select>
   * townBox      lo que se oculta cuando la isla no tiene municipios
   * input        campo oculto con el valor
   * locations    filas de `locations`: { label, area, locality, level, … }
   * valueOf      fila → valor que se guarda
   * placeholder  primera opción de la isla
   */
  function connect({ area, town, townBox, input, locations, valueOf, placeholder }) {
    const { compare } = new Intl.Collator((window.MAPA_CONFIG || {}).locale || 'es');
    const option = (value, text) => new Option(text, value);

    // nombre → { row: fila de la isla o la región, towns: filas de sus municipios }
    const places = new Map();
    const place = (name) => places.get(name) || places.set(name, { row: null, region: false, towns: [] }).get(name);
    for (const l of locations) {
      if (l.level === 'locality' && l.area) place(l.area).towns.push(l);
      else Object.assign(place(l.label), { row: l, region: l.level === 'region' });
    }
    const townName = (l) => l.locality || l.label;
    for (const p of places.values()) p.towns.sort((a, b) => compare(townName(a), townName(b)));

    area.replaceChildren(option('', placeholder), ...[...places]
      .sort(([a, p], [b, q]) => q.region - p.region || compare(a, b))
      .map(([name]) => option(name, name)));

    function showTowns(value) {
      const p = places.get(area.value);
      const towns = p ? p.towns : [];
      town.replaceChildren(option('', p && !p.row ? placeholder : words().wholeArea),
        ...towns.map((l) => option(String(valueOf(l)), townName(l))));
      town.value = value;
      town.required = Boolean(p && !p.row);
      townBox.hidden = !towns.length;
    }

    function save() {
      const p = places.get(area.value);
      input.value = town.value || (p && p.row ? String(valueOf(p.row)) : '');
    }

    function load() {
      const row = locations.find((l) => String(valueOf(l)) === input.value);
      const isTown = Boolean(row && row.level === 'locality' && row.area);
      area.value = row ? (isTown ? row.area : row.label) : '';
      showTowns(isTown ? input.value : '');
      save();
    }

    area.addEventListener('change', () => { showTowns(''); save(); });
    town.addEventListener('change', save);
    input.addEventListener('av-sync', load);
    load();
  }

  return { connect, words };
})();
