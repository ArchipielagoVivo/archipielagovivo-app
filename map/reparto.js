/*
 * ARCHIPIÉLAGO VIVO · REPARTO DE MARCADORES
 * Coloca los marcadores sin que se tapen y lo más cerca posible de su sitio.
 * Trabaja en píxeles del nivel de zoom que se vaya a ver. Con los mismos datos
 * da siempre el mismo resultado, y no cambia las coordenadas de las fichas.
 */
(function (root) {
  'use strict';

  const STEPS = 24;           // direcciones que se prueban en cada vuelta
  const FAR_IN_TOWN = 130;    // px que puede alejarse sin salir del municipio
  const FAR_IN_ISLAND = 80;   // … sin salir de la isla

  // Marcadores que comparten sitio: con pocos, en corro y con el sitio a la vista.
  const firstRing = function (n, d) {
    return n > 1 && n <= 6 ? d / (2 * Math.sin(Math.PI / n)) : 0;
  };

  const attempt = function (points, size, gap, far, enough) {
    const d = size + gap;
    const grid = new Map();
    const free = function (x, y) {
      const cx = Math.floor(x / d), cy = Math.floor(y / d);
      for (let i = cx - 1; i <= cx + 1; i++) {
        for (let j = cy - 1; j <= cy + 1; j++) {
          const cell = grid.get(i + ':' + j);
          if (cell && cell.some(function (p) { return Math.hypot(p.x - x, p.y - y) < d - 0.01; })) return false;
        }
      }
      return true;
    };
    const near = function (p, start, max, allowed) {
      for (let r = start; r <= max; r += d / 6) {
        for (let s = 0; s < (r ? STEPS : 1); s++) {
          const a = 2 * Math.PI * s / STEPS - Math.PI / 2;
          const x = p.x + r * Math.cos(a), y = p.y + r * Math.sin(a);
          if (free(x, y) && (!allowed || allowed(x, y))) return { x: x, y: y, moved: r };
        }
      }
      return null;
    };

    const find = function (p) {
      const start = p.exact ? 0 : firstRing(p.mates, d);
      return (p.inTown && near(p, start, Math.min(far, FAR_IN_TOWN), p.inTown)) ||
        (p.inIsland && near(p, start, Math.min(far, FAR_IN_ISLAND), p.inIsland)) ||
        near(p, start, far);
    };
    const cellOf = function (slot) { return Math.floor(slot.x / d) + ':' + Math.floor(slot.y / d); };
    const put = function (slot) {
      const key = cellOf(slot);
      if (!grid.has(key)) grid.set(key, []);
      grid.get(key).push(slot);
    };
    const take = function (slot) {
      const cell = grid.get(cellOf(slot));
      cell.splice(cell.indexOf(slot), 1);
    };
    // Lo mal que le viene un hueco a un punto: lejos, en el mar o en otro municipio.
    const cost = function (p, at) {
      return Math.hypot(at.x - p.x, at.y - p.y) +
        (p.inIsland && !p.inIsland(at.x, at.y) ? 60 : 0) + (p.inTown && !p.inTown(at.x, at.y) ? 30 : 0);
    };

    const slots = [];
    const left = [];
    for (const p of points) {
      const slot = find(p);
      if (!slot || slot.moved > enough) {
        if (enough < far) return null;      // con este tamaño no caben bien
        if (!slot) { left.push(p); continue; }
      }
      slot.points = [p];
      slots.push(slot);
      put(slot);
    }

    // Repaso: dos marcadores se cambian el hueco si así quedan más cerca de su
    // sitio (las líneas dejan de cruzarse), y cada uno se arrima si quedó sitio.
    for (let round = 0, better = true; better && round < 8; round++) {
      better = false;
      for (let i = 0; i < slots.length; i++) {
        for (let j = i + 1; j < slots.length; j++) {
          const a = slots[i], b = slots[j], p = a.points[0], q = b.points[0];
          if (p.exact || q.exact || p.key === q.key || Math.abs(p.x - q.x) > 2 * far || Math.abs(p.y - q.y) > 2 * far) continue;
          if (cost(p, b) + cost(q, a) < cost(p, a) + cost(q, b) - 0.5) {
            a.points = [q];
            b.points = [p];
            better = true;
          }
        }
      }
      slots.forEach(function (slot) {
        const p = slot.points[0];
        take(slot);
        const next = find(p);
        if (next && cost(p, next) < cost(p, slot) - 0.5) {
          slot.x = next.x;
          slot.y = next.y;
          better = true;
        }
        put(slot);
      });
    }

    // Lo que de verdad no cabe se suma al marcador más cercano a su sitio.
    left.forEach(function (p) {
      let best = null, dist = Infinity;
      slots.forEach(function (s) {
        const far = Math.hypot(s.x - p.x, s.y - p.y) + (s.points[0].key === p.key ? 0 : 1000);
        if (far < dist) { dist = far; best = s; }
      });
      best.points.push(p);
    });
    return { size: size, slots: slots };
  };

  /**
   * points   [{ id, x, y, key, exact, inTown, inIsland }] — `key` es igual en los que comparten
   *          sitio; inTown(x, y) e inIsland(x, y) dicen si un punto sigue dentro (opcionales).
   * opts     { sizes: de mayor a menor, gap, far: px que puede alejarse un marcador }
   * Devuelve { size, slots: [{ x, y, points }] }. Con más de un punto en un hueco, van juntos.
   */
  const place = function (points, opts) {
    const count = {};
    points.forEach(function (p) { count[p.key] = (count[p.key] || 0) + 1; });
    points.forEach(function (p) { p.mates = count[p.key]; });
    // Primero los que publican su punto exacto; después, los sitios con menos fichas.
    const order = points.slice().sort(function (a, b) {
      return (b.exact ? 1 : 0) - (a.exact ? 1 : 0) || a.mates - b.mates ||
        (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) || (a.id < b.id ? -1 : 1);
    });
    for (let i = 0; i < opts.sizes.length - 1; i++) {
      const s = opts.sizes[i];
      const done = attempt(order, s, opts.gap, opts.far, Math.min(opts.far * 0.99, s * (opts.reach || 2.4)));
      if (done) return done;
    }
    return attempt(order, opts.sizes[opts.sizes.length - 1], opts.gap, opts.far, opts.far);
  };

  // ¿Está (x, y) dentro de estos polígonos? rings: anillos [[x, y]…], islotes y huecos incluidos.
  const inside = function (rings) {
    const boxes = rings.map(function (r) {
      return r.reduce(function (b, p) {
        return [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])];
      }, [Infinity, Infinity, -Infinity, -Infinity]);
    });
    return function (x, y) {
      let odd = false;
      rings.forEach(function (r, n) {
        const b = boxes[n];
        if (x < b[0] || y < b[1] || x > b[2] || y > b[3]) return;
        for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
          if ((r[i][1] > y) !== (r[j][1] > y) &&
            x < (r[j][0] - r[i][0]) * (y - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) odd = !odd;
        }
      });
      return odd;
    };
  };

  root.AVPlace = { place: place, inside: inside };
})(typeof window === 'undefined' ? globalThis : window);
