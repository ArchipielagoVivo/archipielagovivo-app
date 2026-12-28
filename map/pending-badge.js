/**
 * Ayudas para pintar en el mapa Leaflet la marca "pendiente de verificación" (reloj)
 * o la de "añadida de oficio" (icono de Archipiélago Vivo). Nunca van juntas.
 * Requiere map/pending-badge.css.
 *
 *   AVPending.isTeam(entity)                  → true si la añadió el equipo (added_by_team)
 *   AVPending.isPending(entity)               → true si verification_status = 'pending'
 *   AVPending.imageHtml(entity, alt)          → <img> envuelta con el icono si está pendiente
 *   AVPending.chipHtml(entity)                → etiqueta "Pendiente de verificar" o ''
 *   AVPending.decorateMarker(marker, entity)  → añade la clase av-pending al icono
 */
(function (global) {
  'use strict';

  const LABEL = (global.MAPA_CONFIG && global.MAPA_CONFIG.pendingLabel) || 'Pendiente de verificación';

  const TEAM_LABEL = (global.MAPA_CONFIG && global.MAPA_CONFIG.teamLabel) || 'Añadida de oficio';

  const escape = (s) =>
    String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));

  const isTeam = (entity) => !!entity && entity.added_by_team === true;

  const isPending = (entity) =>
    !!entity && !isTeam(entity) && String(entity.verification_status || '').toLowerCase() === 'pending';

  const labelOf = (entity) => (isTeam(entity) ? TEAM_LABEL : isPending(entity) ? LABEL : '');
  const teamClass = (entity) => (isTeam(entity) ? ' av-team' : '');

  function imageHtml(entity, alt) {
    if (!entity || !entity.img) return '';
    const img = `<img src="${escape(entity.img)}" alt="${escape(alt || entity.name || '')}" loading="lazy">`;
    const label = labelOf(entity);
    return label
      ? `<span class="av-pending-img${teamClass(entity)}" title="${label}" aria-label="${label}">${img}</span>`
      : img;
  }

  const chipHtml = (entity) =>
    labelOf(entity) ? `<span class="av-pending-chip${teamClass(entity)}">${labelOf(entity)}</span>` : '';

  function decorateMarker(marker, entity) {
    if (!labelOf(entity) || !marker) return marker;
    const apply = () => {
      const node = marker.getElement && marker.getElement();
      if (node) {
        node.classList.add('av-pending');
        node.classList.toggle('av-team', isTeam(entity));
        node.setAttribute('title', labelOf(entity));
      }
    };
    if (marker.getElement && marker.getElement()) apply();
    else if (marker.on) marker.on('add', apply);
    return marker;
  }

  global.AVPending = { LABEL, TEAM_LABEL, isPending, isTeam, imageHtml, chipHtml, decorateMarker };
})(typeof window !== 'undefined' ? window : globalThis);
