/*
 * ARCHIPIÉLAGO VIVO · CAMPO CON BUSCADOR
 * Lo usan la inscripción, Mi ficha y el editor del panel.
 *
 * Lo elegido sale como etiquetas con aspa y el resto en un desplegable
 * (patrón «combobox» de WAI-ARIA).
 *
 * - picker: opciones cerradas. Encuentra también por sinónimos
 *   (field.synonyms), pero guarda siempre nuestra opción. El valor
 *   está en casillas ocultas, como en cualquier lista de casillas.
 * - tags: texto libre que sugiere las etiquetas de otras fichas. El
 *   valor es un texto separado por comas en un campo oculto.
 *
 * Tras cambiar el valor desde fuera hay que lanzarle «av-sync» a .av-picker.
 */
window.AVPicker = (() => {
  'use strict';

  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
      if (value === null || value === undefined || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
      else node.setAttribute(key, value === true ? '' : value);
    }
    for (const child of children.flat()) {
      if (child === null || child === undefined) continue;
      node.append(child.nodeType ? child : document.createTextNode(child));
    }
    return node;
  }

  const optionValue = (o) => (typeof o === 'string' ? o : o.value);
  const optionLabel = (o) => (typeof o === 'string' ? o : o.label);

  const fold = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const words = (s) => fold(s).split(/[^a-z0-9]+/).filter(Boolean);
  // «Medio-Ambiente», «medio ambiente» y «#medio  ambiente» son la misma etiqueta.
  const tagKey = (s) => words(s).join(' ') || fold(s).trim();
  const splitTags = (s) => String(s || '').split(',').map(cleanTag).filter(Boolean);
  const cleanTag = (s) => s.replace(/\s+/g, ' ').trim().replace(/^#\s*/, '');

  const EMPTY_WORDS = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'y', 'e', 'o', 'a', 'en', 'para', 'con', 'por']);
  // Singular/plural y masculino/femenino: «huertas» encuentra «huerto».
  const stem = (w) => (w.length > 3 ? w.replace(/e?s$/, '').replace(/[aoe]$/, '') : w);
  const wordMatches = (typed, word) => word.startsWith(typed) || (typed.length > 3 && stem(typed) === stem(word));

  // options: [{ value, label, synonyms }] → [{ option, via }], lo más parecido primero.
  function searchOptions(options, query) {
    const all = words(query);
    if (!all.length) return options.map((option) => ({ option }));
    const useful = all.filter((w) => !EMPTY_WORDS.has(w));
    const typed = useful.length ? useful : all;

    const find = (matches) => options.map((option) => {
      if (matches(option.label)) return { option, rank: fold(option.label).startsWith(fold(query).trim()) ? 0 : 1 };
      const via = option.synonyms.find((s) => tagKey(s) === tagKey(query)) || option.synonyms.find(matches);
      return via ? { option, via, rank: tagKey(via) === tagKey(query) ? 2 : 3 } : null;
    }).filter(Boolean).sort((a, b) => a.rank - b.rank);

    const found = find((term) => { const ws = words(term); return typed.every((t) => ws.some((w) => wordMatches(t, w))); });
    if (found.length || typed.length < 2) return found;
    // Nada con todas las palabras: vale con que coincida alguna.
    return find((term) => { const ws = words(term); return typed.some((t) => t.length > 3 && ws.some((w) => wordMatches(t, w))); });
  }

  // Textos «a, b, c» de varias fichas → etiquetas de más a menos usada, cada
  // una con su forma más repetida.
  function rankTags(texts) {
    const used = new Map();
    for (const tag of texts.flatMap(splitTags)) {
      const k = tagKey(tag);
      if (!used.has(k)) used.set(k, { n: 0, spellings: new Map() });
      const u = used.get(k);
      u.n++;
      u.spellings.set(tag, (u.spellings.get(tag) || 0) + 1);
    }
    return [...used.values()].sort((a, b) => b.n - a.n).map((u) =>
      [...u.spellings].sort((a, b) => b[1] - a[1])[0][0]);
  }

  // loadTags(clave) → promesa con las etiquetas que se sugieren.
  function create(field, { id, req = null, help = null, describedBy = null, loadTags }) {
    const free = field.type === 'tags';
    const synonyms = field.synonyms || {};
    let options = free ? [] : field.options.map((o) => ({
      value: optionValue(o), label: optionLabel(o), synonyms: [].concat(synonyms[optionValue(o)] || [])
    }));
    let rows = [];     // lo que muestra el desplegable: { option, via } o { create }
    let active = -1;

    const chips = el('ul', { class: 'av-chips', 'aria-label': `${field.label}: lo que has elegido` });
    const input = el('input', {
      type: 'text', id, class: 'av-picker-input', role: 'combobox', autocomplete: 'off', spellcheck: 'false',
      'aria-autocomplete': 'list', 'aria-expanded': 'false', 'aria-controls': id + '-list',
      'aria-describedby': describedBy, 'aria-required': field.required ? 'true' : null,
      maxlength: free ? null : 80, enterkeyhint: free ? 'done' : null
    });
    const toggle = el('button', { type: 'button', class: 'av-picker-toggle', tabindex: '-1',
      'aria-label': 'Ver opciones de ' + field.label });
    const control = el('div', { class: 'av-picker-control' }, chips, input, toggle);
    const list = el('ul', { class: 'av-picker-list', id: id + '-list', role: 'listbox',
      'aria-label': field.label, 'aria-multiselectable': 'true', hidden: true });
    const empty = el('p', { class: 'av-picker-empty', hidden: true });
    const status = el('p', { class: 'av-sr', role: 'status' });
    const warning = el('p', { class: 'av-warning', hidden: true });
    const store = free
      ? el('input', { type: 'hidden', name: field.name })
      : el('div', { hidden: true }, options.map((o) => el('input', { type: 'checkbox', name: field.name, value: o.value })));
    const picker = el('div', { class: 'av-picker', 'aria-live': 'off' }, control, list, empty);

    /* Valor */
    let original = ''; // el texto tal como estaba: si no se cambia, se guarda igual
    const box = (value) => [...store.children].find((i) => i.value === String(value));
    let picked = []; // opciones cerradas, en el orden en que se eligen
    const selected = () => (free ? uniqueTags(splitTags(store.value)) : picked);
    const labelOf = (value) => (free ? value : options.find((o) => o.value === value).label);
    const isSelected = (value) => (free ? selected().some((t) => tagKey(t) === tagKey(value)) : box(value).checked);

    function uniqueTags(tags) {
      const seen = new Set();
      return tags.filter((t) => !seen.has(tagKey(t)) && seen.add(tagKey(t)));
    }

    function set(value, on) {
      if (free) {
        const next = selected().filter((t) => tagKey(t) !== tagKey(value));
        if (on) next.push(value);
        const text = next.join(', ');
        store.value = text === uniqueTags(splitTags(original)).join(', ') ? original : text;
      } else {
        box(value).checked = on;
        picked = picked.filter((v) => v !== value).concat(on ? [value] : []);
      }
      warning.hidden = true;
      status.textContent = `${labelOf(value)}: ${on ? 'añadida' : 'quitada'}.`;
      renderChips();
      store.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function renderChips() {
      const values = selected();
      chips.replaceChildren(...values.map((value) => el('li', { class: 'av-chip' },
        el('span', { text: labelOf(value) }),
        el('button', { type: 'button', 'aria-label': 'Quitar ' + labelOf(value), onclick: () => {
          const at = selected().indexOf(value);
          set(value, false);
          const left = chips.querySelectorAll('button');
          (left[Math.min(at, left.length - 1)] || input).focus();
          if (!list.hidden) refresh();
        } }))));
      chips.hidden = !values.length;
      input.placeholder = values.length ? '' : (field.placeholder || (free ? 'Escribe una etiqueta…' : 'Busca o elige…'));
    }

    /* Desplegable */
    function refresh(keep) {
      const query = input.value.trim();
      const wasClosed = list.hidden;
      rows = searchOptions(options, query);
      if (free) {
        rows = rows.filter((r) => !isSelected(r.option.value)).slice(0, 30);
        const known = options.some((o) => tagKey(o.value) === tagKey(query));
        if (query && !known && !isSelected(query)) rows.push({ create: cleanTag(query) });
      }
      list.replaceChildren(...rows.map((row, i) => el('li', {
        role: 'option', id: `${id}-o${i}`, 'data-i': i,
        'aria-selected': String(!row.create && isSelected(row.option.value))
      },
        el('span', { text: row.create ? `Añadir «${row.create}»` : row.option.label }),
        row.via ? el('span', { class: 'av-picker-via', text: row.via }) : null)));

      const kept = keep === undefined ? -1 : rows.findIndex((r) => r.option && r.option.value === keep);
      // Con opciones cerradas, Intro elige la primera; las etiquetas se añaden tal como se escriben.
      setActive(kept >= 0 ? kept : query && !free && rows.length ? 0 : -1);
      list.hidden = !rows.length;
      if (wasClosed && rows.length) list.scrollIntoView({ block: 'nearest' });
      empty.hidden = !!rows.length || !query;
      empty.textContent = free ? 'Esa etiqueta ya está puesta.' : 'No hay ninguna opción parecida. Prueba con otra palabra.';
      input.setAttribute('aria-expanded', String(!list.hidden));
      if (query) status.textContent = !rows.length ? empty.textContent : rows.length === 1 ? '1 opción.' : `${rows.length} opciones.`;
    }

    function setActive(i) {
      active = i;
      [...list.children].forEach((li, n) => li.classList.toggle('is-active', n === i));
      if (i < 0) { input.removeAttribute('aria-activedescendant'); list.scrollTop = 0; return; }
      input.setAttribute('aria-activedescendant', `${id}-o${i}`);
      const li = list.children[i];
      if (li.offsetTop < list.scrollTop) list.scrollTop = li.offsetTop;
      else if (li.offsetTop + li.offsetHeight > list.scrollTop + list.clientHeight) {
        list.scrollTop = li.offsetTop + li.offsetHeight - list.clientHeight;
      }
    }

    function close() {
      list.hidden = true;
      empty.hidden = true;
      active = -1;
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    }

    function choose(row) {
      input.value = '';
      if (row.create) addTags(row.create);
      else set(row.option.value, !isSelected(row.option.value));
      refresh(row.option && row.option.value);
    }

    // Si la etiqueta ya existe en otras fichas, se usa como está escrita allí.
    function addTags(text) {
      for (const tag of splitTags(text)) {
        const known = options.find((o) => tagKey(o.value) === tagKey(tag));
        if (!isSelected(tag)) set(known ? known.value : tag, true);
      }
    }

    input.addEventListener('input', (e) => {
      warning.hidden = true;
      if (free && !e.isComposing && input.value.includes(',')) {
        const parts = input.value.split(',');
        input.value = parts.pop().trimStart();
        addTags(parts.join(','));
      }
      refresh();
    });

    input.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (list.hidden) { refresh(); if (active >= 0) return; }
        if (rows.length) setActive(e.key === 'ArrowDown' ? (active + 1) % rows.length : (active <= 0 ? rows.length : active) - 1);
      } else if (e.key === 'Enter') {
        e.preventDefault(); // nunca envía el formulario
        if (!list.hidden && active >= 0) choose(rows[active]);
        else if (free && input.value.trim()) { addTags(input.value); input.value = ''; refresh(); }
      } else if (e.key === 'Escape' && !(list.hidden && empty.hidden)) {
        e.stopPropagation();
        e.preventDefault(); // dentro de un diálogo, no lo cierra
        close();
      } else if (e.key === 'Backspace' && !input.value) {
        const last = selected().at(-1);
        if (last !== undefined) { set(last, false); if (!list.hidden) refresh(); }
      }
    });

    // Pulsar en el campo o en las opciones no quita el foco del buscador.
    picker.addEventListener('mousedown', (e) => { if (e.target !== input) e.preventDefault(); });
    control.addEventListener('click', (e) => {
      if (e.target.closest('.av-chip')) return;
      const wasOpen = !list.hidden;
      input.focus();
      if (wasOpen && e.target === toggle) close(); else if (!wasOpen) refresh();
    });
    list.addEventListener('click', (e) => {
      const li = e.target.closest('[role=option]');
      if (li) choose(rows[Number(li.dataset.i)]);
    });

    picker.addEventListener('focusout', (e) => {
      if (picker.contains(e.relatedTarget)) return;
      const left = input.value.trim();
      if (left && free) { addTags(left); input.value = ''; }
      close();
      if (left && !free) {
        warning.textContent = `«${left}» no se ha añadido: elige una de las opciones de la lista.`;
        warning.hidden = false;
      }
    });

    picker.addEventListener('av-sync', () => {
      if (free) original = store.value;
      else picked = options.filter((o) => box(o.value).checked).map((o) => o.value);
      renderChips();
    });
    renderChips();
    if (free) {
      loadTags(field.name).then((tags) => {
        options = tags.map((t) => ({ value: t, label: t, synonyms: [] }));
        if (document.activeElement === input) refresh();
      }).catch((err) => console.warn('Sin etiquetas sugeridas', err));
    }

    return el('fieldset', { class: 'av-field av-picker-field', 'data-field': field.name, 'data-required': field.required ? '1' : null },
      el('legend', {}, el('label', { for: id }, field.label, req)),
      help, picker, store, warning, status,
      el('p', { class: 'av-error', role: 'alert', hidden: true }));
  }

  return { create, rankTags, el, optionValue, optionLabel };
})();
