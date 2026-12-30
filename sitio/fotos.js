/*
 * ARCHIPIÉLAGO VIVO · COPIAS LIGERAS DE LAS IMÁGENES
 * Al publicar la web se guarda en fotos/ una copia pequeña de cada imagen
 * (scripts/fichas/fotos.mjs). El mapa y la agenda usan esas copias, para no
 * gastar las descargas de Supabase. Si una imagen es nueva y aún no tiene
 * copia, o la copia falla, se usa la original.
 */
window.AVFotos = (function () {
  'use strict';
  const base = new URL('../fotos/', document.currentScript.src).href;
  const ORIGINAL = 'data-original';
  let indice = {};

  // Va antes que los demás avisos de error de la página, que quitan la imagen.
  document.addEventListener('error', function (ev) {
    const i = ev.target;
    const original = i.getAttribute && i.getAttribute(ORIGINAL);
    if (!original) return;
    ev.stopImmediatePropagation();
    i.removeAttribute(ORIGINAL);
    i.src = original;
  }, true);

  const esc = function (s) { return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); };

  // Si el índice no llega pronto, la página sigue con las originales.
  const lista = fetch(base + 'indice.json', { signal: AbortSignal.timeout ? AbortSignal.timeout(4000) : undefined })
    .then(function (r) { return r.ok ? r.json() : {}; })
    .then(function (d) { indice = d; })
    .catch(function () {});

  return {
    // Se cumple siempre, haya índice o no.
    lista: lista,
    // Atributos src de una imagen. lado: 160, 640 o 1200 (los de fotos.mjs).
    src: function (img, original, lado) {
      const copia = Object.prototype.hasOwnProperty.call(indice, img) && indice[img][0];
      return copia ? 'src="' + base + copia + '-' + lado + '.webp" ' + ORIGINAL + '="' + esc(original) + '"'
        : 'src="' + esc(original) + '"';
    }
  };
})();
