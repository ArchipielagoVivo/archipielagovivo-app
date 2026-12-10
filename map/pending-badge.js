/**
 * Ayudas para pintar la marca "pendiente de verificación" en el mapa Leaflet.
 * Requiere map/pending-badge.css.
 *
 *   AVPending.isPending(entity)               → true si verification_status = 'pending'
 *   AVPending.imageHtml(entity, alt)          → <img> envuelta con el icono si está pendiente
 *   AVPending.chipHtml(entity)                → etiqueta "Pendiente de verificar" o ''
 *   AVPending.decorateMarker(marker, entity)  → añade la clase av-pending al icono
 */
(function (global) {
  'use strict';

  const LABEL = (global.MAPA_CONFIG && global.MAPA_CONFIG.pendingLabel) || 'Pendiente de verificación';

  const escape = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));

  const isPending = (entity) =>
    !!entity && String(entity.verification_status || '').toLowerCase() === 'pending';

  function imageHtml(entity, alt) {
    if (!entity || !entity.img) return '';
    const img = `<img src="${escape(entity.img)}" alt="${escape(alt || entity.name || '')}" loading="lazy">`;
    return isPending(entity)
      ? `<span class="av-pending-img" title="${LABEL}" aria-label="${LABEL}">${img}</span>`
      : img;
  }

  const chipHtml = (entity) =>
    isPending(entity) ? `<span class="av-pending-chip">${LABEL}</span>` : '';

  function decorateMarker(marker, entity) {
    if (!isPending(entity) || !marker) return marker;
    const apply = () => {
      const node = marker.getElement && marker.getElement();
      if (node) {
        node.classList.add('av-pending');
        node.setAttribute('title', LABEL);
      }
    };
    if (marker.getElement && marker.getElement()) apply();
    else if (marker.on) marker.on('add', apply);
    return marker;
  }

  global.AVPending = { LABEL, isPending, imageHtml, chipHtml, decorateMarker };
})(typeof window !== 'undefined' ? window : globalThis);
