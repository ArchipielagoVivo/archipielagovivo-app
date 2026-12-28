/**
 * Formulario de inscripción · Archipiélago Vivo
 *
 * - Lee la configuración del sitio (window.MAPA_CONFIG, ../config/site.js).
 * - Construye el formulario por pasos a partir de forms/<tipo>.json (?tipo=persona|entidad).
 * - Sube la imagen (opcional) al bucket público `entity-images` en pending/<uuid>.webp.
 * - Envía la inscripción al RPC `submit_entity(payload jsonb) → entity_id`.
 *
 * La ficha entra en el mapa al momento como "pendiente de verificación"
 * (verification_status = 'pending') hasta que un verificador la apruebe.
 *
 * mi-ficha/ usa este mismo formulario para editar una ficha: con
 * data-mode="edit" en #inscripcion-form no arranca solo y se abre con
 * window.AVForm.edit({ item, onSave }).
 */

(() => {
  'use strict';

  const CFG = window.MAPA_CONFIG || {};
  const SUPABASE_URL = String(CFG.supabaseUrl || '').replace(/\/+$/, '');
  const SUPABASE_KEY = CFG.supabaseAnonKey || '';
  // Las claves nuevas (sb_publishable_…) van solo en «apikey»; las antiguas
  // (JWT, empiezan por eyJ) también en Authorization.
  const AUTH = /^eyJ/.test(SUPABASE_KEY) ? { ...AUTH } : {};
  const IMAGE_BUCKET = CFG.imagesBucket || CFG.imageBucket || 'item-images';
  const PENDING_LABEL = CFG.pendingLabel || 'Pendiente de verificación';

  // Sustituye {clave} por valores de MAPA_CONFIG (p. ej. {privacyUrl}).
  const fillConfig = (text) =>
    String(text).replace(/\{(\w+)\}/g, (m, k) => (CFG[k] !== undefined && CFG[k] !== null ? String(CFG[k]) : m));

  const root = document.getElementById('inscripcion-form');
  if (!root) return;
  const chooser = document.getElementById('inscripcion-chooser');
  const requestedType = new URLSearchParams(location.search).get('tipo');

  let formConfig = null;
  let currentType = null;
  let currentStep = 0;
  let editing = null; // { item, onSave } al editar una ficha existente
  const imageState = { file: null, blob: null, previewUrl: '', warned: false, lowRes: false, removed: false };

  /* ---------------------------------------------------------------
   * Utilidades
   * ------------------------------------------------------------- */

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

  // «Texto con [enlace]» → texto + <a>. Todo como texto plano.
  function linkedText(text, href) {
    const m = String(text).match(/^(.*)\[(.+?)\](.*)$/);
    if (!m) return el('span', { class: 'av-consent-text', text });
    return el('span', { class: 'av-consent-text' }, m[1],
      el('a', { href, target: '_blank', rel: 'noopener', text: m[2] }), m[3]);
  }

  const optionValue = (o) => (typeof o === 'string' ? o : o.value);
  const optionLabel = (o) => (typeof o === 'string' ? o : o.label);

  const uuid = () =>
    (crypto.randomUUID && crypto.randomUUID()) ||
    'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });

  const allFields = () =>
    formConfig.steps.flatMap((s) =>
      s.fields.flatMap((f) => (f.type === 'group' || f.type === 'section' ? f.fields : [f]))
    );

  /* ---------------------------------------------------------------
   * Render
   * ------------------------------------------------------------- */

  function renderField(field) {
    const id = 'f-' + field.name;
    const help = field.help ? el('p', { class: 'av-help', id: id + '-help' }, field.help,
      field.helpLink ? [' ', el('a', { href: field.helpLink.href, target: '_blank', rel: 'noopener', text: field.helpLink.label })] : null) : null;
    const describedBy = field.help ? id + '-help' : null;
    const req = field.required ? el('span', { class: 'av-req', 'aria-hidden': 'true', text: ' *' }) : null;

    let control;

    switch (field.type) {
      case 'section':
        return el('fieldset', { class: 'av-block' },
          el('legend', { class: 'av-block-title', text: field.label }),
          field.help ? el('p', { class: 'av-help', text: field.help }) : null,
          field.fields.map(renderField));

      case 'switch':
        return el('div', { class: 'av-field av-switch-field', 'data-field': field.name,
          'data-video-only': field.showIf ? '1' : null },
          el('label', { class: 'av-switch' },
            el('input', { type: 'checkbox', role: 'switch', id, name: field.name, value: 'true' }),
            el('span', { class: 'av-switch-track', 'aria-hidden': 'true' }),
            el('span', { class: 'av-consent-text', text: field.label })
          ));

      case 'group': {
        const details = el('details', { class: 'av-group', open: field.collapsed ? null : true },
          el('summary', { text: field.label }),
          field.help ? el('p', { class: 'av-group-help', text: field.help }) : null,
          field.links ? el('p', { class: 'av-group-help av-group-links' },
            field.links.label + ' ',
            field.links.items.flatMap((l, i) => [i ? ' · ' : '',
              el('a', { href: l.href, target: '_blank', rel: 'noopener', text: l.label })])) : null,
          el('div', { class: 'av-group-body' }, field.fields.map(renderField))
        );
        return details;
      }

      case 'textarea':
        control = el('textarea', {
          id, name: field.name, rows: 5, required: field.required,
          maxlength: field.maxlength, 'aria-describedby': describedBy
        });
        break;

      case 'select':
        control = el('select', { id, name: field.name, required: field.required, 'aria-describedby': describedBy },
          el('option', { value: '', text: 'Elige una opción…' }),
          renderSelectOptions(field.options)
        );
        break;

      case 'radio':
      case 'checkboxes': {
        const type = field.type === 'radio' ? 'radio' : 'checkbox';
        return el('fieldset', {
          class: 'av-field av-choices' + (field.options.length > 8 ? ' av-choices-grid' : ''),
          'data-field': field.name, 'data-required': field.required ? '1' : null,
          'aria-describedby': describedBy
        },
          el('legend', {}, field.label, req),
          help,
          el('div', { class: 'av-options' },
            field.options.map((o, i) =>
              el('label', { class: 'av-option' },
                el('input', {
                  type, name: field.name, value: optionValue(o),
                  required: type === 'radio' && field.required && i === 0 ? true : null
                }),
                el('span', { text: optionLabel(o) })
              )
            )
          ),
          el('p', { class: 'av-error', role: 'alert', hidden: true })
        );
      }

      case 'picker':
      case 'tags':
        return renderPicker(field, id, req, help, describedBy);

      case 'yesno':
        return el('fieldset', {
          class: 'av-field av-choices av-yesno', 'data-field': field.name,
          'data-required': field.required ? '1' : null,
          'data-show-if-filled': field.showIfFilled || null
        },
          el('legend', {}, field.label, req),
          help,
          el('div', { class: 'av-options av-options-inline' },
            el('label', { class: 'av-option' },
              el('input', { type: 'radio', name: field.name, value: 'true', required: field.required }),
              el('span', { text: 'Sí' })),
            el('label', { class: 'av-option' },
              el('input', { type: 'radio', name: field.name, value: 'false' }),
              el('span', { text: 'No' }))
          ),
          el('p', { class: 'av-error', role: 'alert', hidden: true })
        );

      case 'consent':
        return el('div', { class: 'av-field av-consent', 'data-field': field.name },
          el('label', { class: 'av-option' },
            el('input', { type: 'checkbox', id, name: field.name, value: 'true', required: field.required }),
            el('span', {}, field.inlineLink ? linkedText(field.label, field.inlineLink) : el('span', { class: 'av-consent-text', text: field.label }), req)
          ),
          help,
          field.link && !/\{\w+\}/.test(fillConfig(field.link.href))
            ? el('p', { class: 'av-help' },
                el('a', { href: fillConfig(field.link.href), target: '_blank', rel: 'noopener', text: fillConfig(field.link.label) }))
            : null
        );

      case 'image':
        return renderImageField(field, id, req, help);

      default:
        control = el('input', {
          id, name: field.name, disabled: field.disabled,
          type: ['email', 'url', 'tel', 'number'].includes(field.type) ? field.type : 'text',
          required: field.required, maxlength: field.maxlength, min: field.min, max: field.max,
          placeholder: field.placeholder, 'aria-describedby': describedBy,
          inputmode: field.type === 'number' ? 'numeric' : null,
          autocomplete: field.name === 'contributor_email' ? 'email'
            : field.name === 'contributor_creator' ? 'name' : 'off'
        });
    }

    return el('div', {
      class: 'av-field', 'data-field': field.name,
      'data-show-if': field.showIf ? JSON.stringify(field.showIf) : null
    },
      el('label', { for: id }, field.label, req),
      help,
      control
    );
  }

  function renderSelectOptions(options) {
    const out = [];
    let group = null;
    let groupName = null;
    for (const o of options) {
      const option = el('option', { value: optionValue(o), text: optionLabel(o) });
      const g = typeof o === 'object' ? o.group || '' : '';
      if (!g) { out.push(option); group = null; groupName = null; continue; }
      if (g !== groupName) { group = el('optgroup', { label: g }); out.push(group); groupName = g; }
      group.append(option);
    }
    return out;
  }

  /* ---------------------------------------------------------------
   * Campo con buscador: lo elegido sale como etiquetas con aspa y el
   * resto en un desplegable (patrón «combobox» de WAI-ARIA).
   *
   * - picker: opciones cerradas. Encuentra también por sinónimos
   *   (field.synonyms), pero guarda siempre nuestra opción. El valor
   *   está en casillas ocultas, como en cualquier lista de casillas.
   * - tags: texto libre que sugiere las etiquetas de otras fichas. El
   *   valor es un texto separado por comas en un campo oculto.
   *
   * Tras cambiar el valor desde fuera hay que lanzarle «av-sync».
   * ------------------------------------------------------------- */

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

  // Etiquetas de las fichas públicas, de más a menos usada. La vista
  // public_items ya deja fuera las que alguien marcó como privadas.
  async function loadUsedTags(key) {
    if (!SUPABASE_URL || !SUPABASE_KEY || !/^[a-z0-9_]+$/.test(key)) return [];
    const rows = await rest(`public_items?select=tags:data->>${key}&data->>${key}=not.is.null`);
    const used = new Map();
    for (const tag of rows.flatMap((r) => splitTags(r.tags))) {
      const k = tagKey(tag);
      if (!used.has(k)) used.set(k, { n: 0, spellings: new Map() });
      const u = used.get(k);
      u.n++;
      u.spellings.set(tag, (u.spellings.get(tag) || 0) + 1);
    }
    return [...used.values()].sort((a, b) => b.n - a.n).map((u) =>
      [...u.spellings].sort((a, b) => b[1] - a[1])[0][0]);
  }

  function renderPicker(field, id, req, help, describedBy) {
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
      loadUsedTags(field.name).then((tags) => {
        options = tags.map((t) => ({ value: t, label: t, synonyms: [] }));
        if (document.activeElement === input) refresh();
      }).catch((err) => console.warn('Sin etiquetas sugeridas', err));
    }

    return el('fieldset', { class: 'av-field av-picker-field', 'data-field': field.name, 'data-required': field.required ? '1' : null },
      el('legend', {}, el('label', { for: id }, field.label, req)),
      help, picker, store, warning, status,
      el('p', { class: 'av-error', role: 'alert', hidden: true }));
  }

  function renderImageField(field, id, req, help) {
    const preview = el('div', { class: 'av-image-preview', hidden: true },
      el('span', { class: editing ? null : 'av-pending-img' }, el('img', { alt: 'Vista previa de la imagen' })),
      el('button', { type: 'button', class: 'av-link-button', text: 'Quitar imagen', onclick: () => {
        clearImage();
        if (editing) {
          imageState.removed = true;
          const url = document.getElementById('f-img-url');
          if (url) url.value = '';
        }
      } })
    );

    const fileInput = el('input', {
      type: 'file', id, accept: 'image/png,image/jpeg,image/webp',
      'aria-describedby': id + '-help',
      onchange: (e) => handleImageFile(e.target.files && e.target.files[0], field, preview)
    });

    const urlInput = el('input', {
      type: 'url', id: id + '-url', name: 'img_url', placeholder: 'https://… (o pega un enlace)',
      'aria-label': 'Enlace a la imagen',
      onchange: (e) => checkImageUrl(e.target, field)
    });

    return el('div', { class: 'av-field', 'data-field': field.name },
      el('label', { for: id }, field.label, req),
      help ? el('p', { class: 'av-help', id: id + '-help', text: field.help }) : null,
      fileInput,
      urlInput,
      preview,
      el('p', { class: 'av-warning', role: 'status', hidden: true }),
      el('p', { class: 'av-error', role: 'alert', hidden: true })
    );
  }

  // Comprueba el tamaño de una imagen enlazada (no hace falta CORS para leer sus dimensiones).
  function checkImageUrl(input, field) {
    const wrapper = input.closest('.av-field');
    const warning = wrapper.querySelector('.av-warning');
    const url = input.value.trim();
    warning.hidden = true;
    if (!url || imageState.blob) return;
    const probe = new Image();
    probe.onload = () => {
      const w = probe.naturalWidth, h = probe.naturalHeight, short = Math.min(w, h);
      const min = field.recommendedSide || field.minSide;
      if (min && short < min) {
        warning.textContent = `La imagen del enlace mide ${w}×${h} px y puede verse borrosa. ` +
          `Si tienes una de ${min} px o más, mejor súbela.`;
        warning.hidden = false;
      }
    };
    probe.onerror = () => {
      warning.textContent = 'No hemos podido abrir la imagen de ese enlace. Comprueba que es una imagen pública, o súbela directamente.';
      warning.hidden = false;
    };
    probe.src = url;
  }

  function clearImage() {
    imageState.file = null;
    imageState.blob = null;
    imageState.lowRes = false;
    const warning = root.querySelector('.av-warning');
    if (warning) warning.hidden = true;
    if (imageState.previewUrl) URL.revokeObjectURL(imageState.previewUrl);
    imageState.previewUrl = '';
    const input = document.getElementById('f-img');
    if (input) input.value = '';
    const preview = root.querySelector('.av-image-preview');
    if (preview) preview.hidden = true;
  }

  async function handleImageFile(file, field, preview) {
    const wrapper = preview.closest('.av-field');
    const error = wrapper.querySelector('.av-error');
    error.hidden = true;
    if (!file) { clearImage(); if (editing) showCurrentImage(); return; }

    try {
      const { blob, width, height } = await resizeToWebp(file, field.maxSide || 1200);
      const shortSide = Math.min(width, height);
      if (field.minSide && shortSide < field.minSide) {
        throw new Error(
          `La imagen es demasiado pequeña (${width}×${height} px). ` +
          `Necesitamos al menos ${field.minSide} px de lado; mejor ${field.recommendedSide || field.minSide} px o más.`
        );
      }
      imageState.lowRes = !!(field.recommendedSide && shortSide < field.recommendedSide);
      imageState.warned = false;
      const warning = wrapper.querySelector('.av-warning');
      if (warning) {
        warning.hidden = !imageState.lowRes;
        warning.textContent = imageState.lowRes
          ? `La imagen tiene poca resolución (${width}×${height} px) y puede verse borrosa en el mapa. ` +
            `Si tienes una de ${field.recommendedSide} px o más, súbela; si no, puedes seguir con esta.`
          : '';
      }
      if (blob.size > (field.maxBytes || 2000000)) {
        throw new Error('La imagen sigue pesando más de 2 MB después de reducirla. Prueba con otra.');
      }
      imageState.file = file;
      imageState.blob = blob;
      if (imageState.previewUrl) URL.revokeObjectURL(imageState.previewUrl);
      imageState.previewUrl = URL.createObjectURL(blob);
      preview.querySelector('img').src = imageState.previewUrl;
      preview.hidden = false;
    } catch (err) {
      clearImage();
      if (editing) showCurrentImage();
      error.textContent = err.message || 'No se ha podido leer la imagen.';
      error.hidden = false;
    }
  }

  function resizeToWebp(file, maxSide) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        canvas.toBlob(
          (blob) => (blob
            ? resolve({ blob, width: img.naturalWidth, height: img.naturalHeight })
            : reject(new Error('No se ha podido convertir la imagen.'))),
          'image/webp', 0.85
        );
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Formato de imagen no válido.')); };
      img.src = url;
    });
  }

  function render() {
    const steps = formConfig.steps;

    const progress = el('ol', { class: 'av-progress', 'aria-label': 'Pasos del formulario' },
      steps.map((s, i) => el('li', { 'data-step': i }, editing
        ? el('button', { type: 'button', text: s.title, onclick: () => go(i - currentStep) })
        : s.title))
    );

    const form = el('form', { class: 'av-form', novalidate: true, onsubmit: onSubmit,
      oninput: (ev) => { if (['contributor_name', 'name'].includes(ev.target.name)) refreshAccuracyText(); } },
      // Honeypot: invisible para personas, los bots suelen rellenarlo.
      el('div', { class: 'av-hp', 'aria-hidden': 'true' },
        el('label', { for: 'f-website_confirm', text: 'No rellenes este campo' }),
        el('input', { id: 'f-website_confirm', name: 'website_confirm', type: 'text', tabindex: '-1', autocomplete: 'off' })
      ),
      steps.map((s, i) =>
        el('section', { class: 'av-step', 'data-step': i, hidden: i !== 0, 'aria-labelledby': 'step-title-' + i },
          el('h3', { id: 'step-title-' + i, tabindex: '-1' },
            el('span', { class: 'av-step-count', text: `Paso ${i + 1} de ${steps.length}` }),
            s.title),
          s.description ? el('p', { class: 'av-help', text: s.description }) : null,
          s.fields.map(renderField)
        )
      ),
      el('div', { class: 'av-nav' },
        el('button', { type: 'button', class: 'button button-secondary', 'data-action': 'prev', text: 'Atrás', onclick: () => go(-1) }),
        el('button', { type: 'button', class: 'button button-primary', 'data-action': 'next', text: 'Siguiente', onclick: () => go(1) }),
        el('button', { type: 'submit', class: 'button button-primary', 'data-action': 'submit', text: submitLabel() })
      ),
      el('p', { class: 'av-form-error', role: 'alert', hidden: true })
    );

    const header = el('div', { class: 'av-form-head' },
      formConfig.title ? el('h2', { text: formConfig.title }) : null,
      (window.__avTypeCount || 0) > 1
        ? el('a', { href: location.pathname, class: 'av-help', text: '← Cambiar tipo de inscripción' })
        : null
    );

    root.replaceChildren(header, progress, form);
    form.addEventListener('change', (e) => {
      const fs = e.target.closest('fieldset');
      if (fs) { const err = fs.querySelector('.av-error'); if (err) err.hidden = true; }
      e.target.removeAttribute('aria-invalid');
      updateConditionals();
    });
    form.addEventListener('input', updateConditionals);
    updateConditionals();
    updateNav();
  }

  function updateConditionals() {
    const form = root.querySelector('form');
    if (!form) return;
    const data = new FormData(form);

    form.querySelectorAll('[data-show-if]').forEach((node) => {
      const cond = JSON.parse(node.getAttribute('data-show-if'));
      const visible = Object.entries(cond).every(([k, v]) => data.get(k) === v);
      node.hidden = !visible;
      node.querySelectorAll('input,select,textarea').forEach((c) => { c.disabled = !visible; });
    });

    form.querySelectorAll('[data-video-only]').forEach((node) => {
      const v = String(data.get('video') || '').trim();
      const visible = v !== '' && !/(^|\/\/|\.)(youtube\.com|youtu\.be)\//i.test(v);
      node.hidden = !visible;
      node.querySelectorAll('input').forEach((c) => { c.disabled = !visible; if (!visible) c.checked = false; });
    });

    form.querySelectorAll('[data-show-if-filled]').forEach((node) => {
      const other = node.getAttribute('data-show-if-filled');
      const visible = String(data.get(other) || '').trim() !== '';
      node.hidden = !visible;
      node.querySelectorAll('input').forEach((c) => { c.disabled = !visible; });
    });
  }

  function updateNav() {
    const last = formConfig.steps.length - 1;
    root.querySelectorAll('.av-step').forEach((s, i) => { s.hidden = i !== currentStep; });
    root.querySelectorAll('.av-progress li').forEach((li, i) => {
      li.classList.toggle('is-current', i === currentStep);
      li.classList.toggle('is-done', i < currentStep);
      if (i === currentStep) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    });
    root.querySelector('[data-action=prev]').hidden = currentStep === 0;
    root.querySelector('[data-action=next]').hidden = currentStep === last;
    root.querySelector('[data-action=submit]').hidden = !editing && currentStep !== last;
  }

  function validateStep(index) {
    const section = root.querySelector(`.av-step[data-step="${index}"]`);
    let firstInvalid = null;

    section.querySelectorAll('.av-error').forEach((e) => { e.hidden = true; });

    section.querySelectorAll('input:not([type=radio]):not([type=checkbox]):not([type=file]),select,textarea,input[type=checkbox][required]')
      .forEach((c) => {
        if (c.disabled || c.closest('[hidden]')) return;
        if (c.type !== 'checkbox' && c.value) c.value = c.value.trim();
        if (!c.checkValidity()) {
          c.setAttribute('aria-invalid', 'true');
          firstInvalid = firstInvalid || c;
        } else {
          c.removeAttribute('aria-invalid');
        }
      });

    section.querySelectorAll('fieldset[data-required]').forEach((fs) => {
      if (fs.closest('[hidden]') || fs.hidden) return;
      const checked = fs.querySelector('input:checked, .av-chip');
      const error = fs.querySelector('.av-error');
      if (!checked) {
        error.textContent = 'Elige al menos una opción.';
        error.hidden = false;
        firstInvalid = firstInvalid || fs.querySelector('input');
      }
    });

    if (firstInvalid) {
      firstInvalid.focus();
      if (firstInvalid.reportValidity) firstInvalid.reportValidity();
      return false;
    }
    return true;
  }

  // En «¿Qué no quieres que se publique?» solo se ofrecen los datos que se
  // han rellenado (la ubicación siempre, porque es obligatoria).
  function refreshPrivateOptions() {
    const form = root.querySelector('form.av-form');
    const box = form && form.querySelector('[data-field="private_fields"]');
    if (!box) return;
    const filled = (key) => {
      if (key === 'location') return true;
      if (key === 'img') return !!imageState.blob || (!!editing && !!editing.item.img && !imageState.removed) || !!String(form.elements.img_url?.value || '').trim();
      const els = [...form.querySelectorAll(`[name="${CSS.escape(key)}"]`)];
      return els.some((e) => (e.type === 'checkbox' || e.type === 'radio') ? e.checked : String(e.value || '').trim() !== '');
    };
    box.querySelectorAll('.av-option input').forEach((input) => {
      const show = filled(input.value);
      input.closest('.av-option').hidden = !show;
      if (!show) input.checked = false;
    });
  }

  // «Yo, {contacto}, confirmo que la información facilitada de {ficha}…»
  // Se rellena con los nombres escritos; sin alguno de ellos, el texto general.
  function refreshAccuracyText() {
    const form = root.querySelector('form.av-form');
    const span = form && form.querySelector('[data-field="consent_accuracy"] .av-consent-text');
    if (!span) return;
    if (!span.dataset.base) span.dataset.base = span.textContent;
    if (CFG.consents && CFG.consents.accuracy) return; // texto propio en la configuración
    const who = String(form.elements.contributor_name?.value || '').trim();
    const what = String(form.elements.name?.value || '').trim();
    const norm = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ');
    let text = span.dataset.base;
    if (who && what) {
      text = norm(who) === norm(what)
        ? `Yo, ${who}, confirmo que mi información es correcta y que puedo compartirla (textos, imágenes y enlaces).`
        : `Yo, ${who}, confirmo que la información facilitada de ${what} es correcta y que puedo compartirla (textos, imágenes y enlaces).`;
    }
    span.textContent = text; // texto plano, nunca HTML

    // Con videopresentación, el permiso de publicación incluye la TV.
    const pub = form.querySelector('[data-field="consent_publication"] .av-consent-text');
    if (pub) {
      if (!pub.dataset.base) pub.dataset.base = pub.textContent;
      const hasVideo = String(form.elements.video?.value || '').trim() !== '';
      pub.textContent = hasVideo && CFG.consentsWithVideo && CFG.consentsWithVideo.publication
        ? CFG.consentsWithVideo.publication : pub.dataset.base;
    }
  }

  function go(delta) {
    if (delta > 0 && !validateStep(currentStep)) return;
    currentStep = Math.max(0, Math.min(formConfig.steps.length - 1, currentStep + delta));
    updateNav();
    refreshPrivateOptions();
    refreshAccuracyText();
    const title = root.querySelector(`#step-title-${currentStep}`);
    root.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (title) title.focus({ preventScroll: true });
  }

  /* ---------------------------------------------------------------
   * Envío
   * ------------------------------------------------------------- */

  /**
   * Payload de submit_item:
   * { type, name, location, img, data: {…}, private_fields: [], contributor_name,
   *   contributor_email, consents: { publication: true, … }, website_confirm }
   */
  function buildPayload(form) {
    const data = new FormData(form);
    const payload = { type: currentType.slug, data: {}, consents: {}, private_fields: [] };

    for (const field of allFields()) {
      if (field.type === 'image') continue;
      const inputs = form.querySelectorAll(`[name="${field.name}"]`);
      if (!inputs.length || [...inputs].every((i) => i.disabled)) continue;

      let value;
      if (field.type === 'checkboxes' || field.type === 'picker') {
        value = data.getAll(field.name);
        if (!value.length) continue;
      } else if (field.type === 'switch') {
        value = data.get(field.name) === 'true'; // apagado = no
      } else if (field.type === 'yesno' || field.type === 'consent') {
        const v = data.get(field.name);
        if (v === null) continue;
        value = v === 'true';
      } else {
        const v = String(data.get(field.name) || '').trim();
        if (!v) continue;
        value = field.type === 'number' ? Number(v) : v;
      }

      switch (field.target) {
        case 'top': payload[field.name] = value; break;
        case 'consent': payload.consents[field.name.replace(/^consent_/, '')] = value; break;
        case 'private': payload.private_fields = value; break;
        case 'none': break;
        default: payload.data[field.name] = value;
      }
    }

    // Texto exacto que se mostró en cada permiso enviado (se guarda con la versión).
    payload.consent_texts = {};
    for (const key of Object.keys(payload.consents)) {
      const node = form.querySelector(`[data-field="consent_${key}"] .av-consent-text`);
      if (node) payload.consent_texts[key] = node.textContent.trim().slice(0, 2000);
    }

    payload.website_confirm = String(data.get('website_confirm') || '');
    const imgUrl = String(data.get('img_url') || '').trim();
    if (imgUrl) payload.img = imgUrl;
    else if (editing && imageState.removed) payload.img = null;
    return payload;
  }

  async function uploadImage() {
    if (!imageState.blob) return null;
    const path = `pending/${uuid()}.webp`;
    const res = await fetch(`${SUPABASE_URL}/storage/v1/object/${IMAGE_BUCKET}/${path}`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_KEY,
        ...AUTH,
        'Content-Type': 'image/webp',
        'x-upsert': 'false'
      },
      body: imageState.blob
    });
    if (!res.ok) throw new Error('No se ha podido subir la imagen (' + res.status + ').');
    return `${SUPABASE_URL}/storage/v1/object/public/${IMAGE_BUCKET}/${path}`;
  }

  async function submitEntity(payload) {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/submit_item`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_KEY,
        ...AUTH,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ payload })
    });
    const text = await res.text();
    if (!res.ok) {
      let message = '';
      try { message = JSON.parse(text).message || ''; } catch (_) { /* ignore */ }
      throw new Error(message || 'El servidor ha rechazado la inscripción (' + res.status + ').');
    }
    try { return JSON.parse(text); } catch (_) { return text; }
  }

  async function onSubmit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const errorBox = form.querySelector('.av-form-error');
    errorBox.hidden = true;

    for (let i = 0; i < formConfig.steps.length; i++) {
      if (!validateStep(i)) {
        currentStep = i;
        updateNav();
        validateStep(i);
        return;
      }
    }

    const button = form.querySelector('[data-action=submit]');
    button.disabled = true;
    button.textContent = 'Enviando…';

    try {
      if (!SUPABASE_URL || !SUPABASE_KEY) {
        throw new Error('El formulario no está configurado (falta config/site.js).');
      }
      const payload = buildPayload(form);
      const uploaded = await uploadImage();
      if (uploaded) payload.img = uploaded;
      if (editing) {
        payload.updated_at = editing.item.updated_at;
        await editing.onSave(payload);
        return;
      }
      const entityId = await submitEntity(payload);
      showSuccess(payload, entityId);
    } catch (err) {
      errorBox.textContent = (err && err.message) || 'Algo ha fallado. Inténtalo de nuevo.';
      errorBox.hidden = false;
      button.disabled = false;
      button.textContent = submitLabel();
    }
  }

  function showSuccess(payload, entityId) {
    const published = !!(payload.consents && payload.consents.publication) || currentType.requires_publication_consent === false;
    const base = CFG.mapUrl || '../map/';
    const mapUrl = entityId ? base + (base.includes('?') ? '&' : '?') + 'item=' + encodeURIComponent(entityId) : base;
    root.replaceChildren(
      el('div', { class: 'av-success', role: 'status', tabindex: '-1' },
        el('h3', { text: '¡Gracias! Hemos recibido tu inscripción.' }),
        published
          ? el('p', {},
              'Tu ficha ya aparece en el mapa con una marca de ',
              el('span', { class: 'av-pending-chip', text: 'pendiente de verificar' }),
              '. La quitaremos en cuanto alguien del equipo la revise.')
          : el('p', { text: 'Como no has autorizado la publicación, la guardamos sin mostrarla en el mapa.' }),
        entityId ? el('p', { class: 'av-help' }, 'Código de tu ficha: ', el('code', { text: String(entityId) })) : null,
        el('p', { class: 'av-help' }, 'Para cambiar algo o retirarla, entra en ',
          el('a', { href: '../mi-ficha/', text: 'Mi ficha' }), ' con el correo que nos has dado.'),
        published ? el('a', { class: 'button button-primary', href: mapUrl, text: entityId ? 'Ver tu ficha en el mapa' : 'Ver el mapa' }) : null
      )
    );
    root.querySelector('.av-success').focus();
  }

  /* ---------------------------------------------------------------
   * Del tipo (item_types) al formulario
   * ------------------------------------------------------------- */

  const rest = (path) =>
    fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
      headers: { apikey: SUPABASE_KEY, ...AUTH }
    }).then((r) => {
      if (!r.ok) throw new Error('No se ha podido conectar con la base de datos (' + r.status + ').');
      return r.json();
    });

  async function loadTypes() {
    if (Array.isArray(CFG.itemTypes)) return CFG.itemTypes; // demo o pruebas sin base de datos
    return rest('item_types?select=*&public_submission=eq.true&order=sort.asc,label.asc');
  }

  async function loadLocations() {
    try {
      const rows = (await rest('locations?select=label,area,locality,level&order=label.asc')).filter((r) => r.label);
      const rank = { region: 0, area: 1, locality: 2 };
      const collator = new Intl.Collator(CFG.locale || 'es');
      rows.sort((a, b) =>
        (a.level === 'region' ? -1 : 0) - (b.level === 'region' ? -1 : 0) ||
        collator.compare(a.area || '', b.area || '') ||
        (rank[a.level] ?? 3) - (rank[b.level] ?? 3) ||
        collator.compare(a.label, b.label));
      return rows.map((r) => ({
        value: r.label,
        label: r.level === 'locality' ? (r.locality || r.label) : r.level === 'area' ? `${r.label} (toda la zona)` : r.label,
        group: r.level === 'region' ? '' : (r.area || '')
      }));
    } catch (err) {
      console.warn('Sin ubicaciones', err);
      return [];
    }
  }

  // Tipos de campo de item_types.fields → tipos del formulario.
  const FIELD_TYPE = {
    text: 'text', textarea: 'textarea', url: 'url', email: 'email', phone: 'tel',
    number: 'number', date: 'date', select: 'select', multiselect: 'picker',
    boolean: 'yesno', social: 'text', tags: 'tags'
  };

  const SOCIAL_PLACEHOLDER = '@usuario o enlace';

  // Redes donde la difusión publica y menciona automáticamente (por API).
  // El resto solo se muestran como enlaces en la ficha.
  const NETWORK_NAMES = { bsky: 'Bluesky', mastodon: 'Mastodon', pixelfed: 'Pixelfed', telegram: 'Telegram' };
  const PROPRIETARY_NOTE = 'Estas redes son propiedad de empresas y no son libres ni abiertas. ' +
    'Al publicar en ellas conservas la autoría, pero les concedes una licencia amplia (mundial, gratuita y, ' +
    'en casi todas, transferible y sublicenciable) para usar tu contenido según sus condiciones; en GitHub se ' +
    'limita a prestar el servicio. Aquí solo enlazamos tu perfil: no publicamos en ellas.';
  const TERMS = {
    instagram: 'https://help.instagram.com/581066165581870',
    facebook: 'https://www.facebook.com/terms.php',
    threads: 'https://help.instagram.com/769983657850450',
    whatsapp: 'https://www.whatsapp.com/legal/terms-of-service-eea',
    x: 'https://x.com/tos',
    linkedin: 'https://www.linkedin.com/legal/user-agreement',
    tiktok: 'https://www.tiktok.com/legal/page/eea/terms-of-service/es',
    youtube: 'https://www.youtube.com/t/terms',
    github: 'https://docs.github.com/es/site-policy/github-terms/github-terms-of-service'
  };
  function socialGroups(socials) {
    const auto = Array.isArray(CFG.autoMentionNetworks) ? CFG.autoMentionNetworks : ['bsky', 'mastodon', 'pixelfed', 'telegram'];
    const first = auto.map((k) => socials.find((s) => s.name === k)).filter(Boolean);
    const rest = socials.filter((s) => !first.includes(s));
    const names = first.map((s) => s.label || NETWORK_NAMES[s.name] || s.name);
    const list = names.length > 1 ? names.slice(0, -1).join(', ') + ' y ' + names[names.length - 1] : names[0];
    const groups = [];
    if (first.length) groups.push({ type: 'group', label: 'Redes donde te mencionamos', fields: first,
      help: `Cuando verifiquemos tu ficha, publicaremos una bienvenida en ${list} y te mencionaremos. Pon tu usuario o el enlace a tu perfil.` });
    if (rest.length) {
      const terms = rest.map((s) => TERMS[s.name] && { href: TERMS[s.name], label: s.label }).filter(Boolean);
      groups.push({ type: 'group', label: first.length ? 'Otras redes (de empresas)' : 'Redes sociales', collapsed: rest.length > 4, fields: rest,
        help: CFG.proprietaryNote || PROPRIETARY_NOTE, links: terms.length ? { label: 'Condiciones de uso:', items: terms } : null });
    }
    return groups;
  }

  function buildFormConfig(type, locations, forEdit = false) {
    const fields = Array.isArray(type.fields) ? type.fields : [];
    const sections = [];
    const bySection = new Map();
    const socials = [];
    const intros = new Map(); // texto de introducción de cada paso (section_intro)

    for (const f of fields) {
      if (!f || !f.key) continue;
      if (f.section_intro && !intros.has(f.section || 'Detalles')) intros.set(f.section || 'Detalles', f.section_intro);
      if (f.staff_only === true || f.submit === false) continue; // lo rellena el equipo
      const field = {
        name: f.key,
        label: f.label || f.key,
        type: FIELD_TYPE[f.type] || 'text',
        options: f.type === 'multiselect' ? f.options || [] : f.options,
        synonyms: f.synonyms,
        required: !!f.required,
        help: f.help,
        helpLink: f.help_link && /^https:\/\//.test(f.help_link) ? { href: f.help_link, label: f.help_link_label || f.help_link.replace(/^https:\/\//, '') } : null,
        placeholder: f.placeholder || (f.type === 'social' ? SOCIAL_PLACEHOLDER : undefined),
        target: 'data'
      };
      if (f.type === 'social') { socials.push(field); continue; }
      const section = f.section || 'Detalles';
      if (!bySection.has(section)) { bySection.set(section, []); sections.push(section); }
      bySection.get(section).push(field);
    }

    const privatizable = [
      { value: 'location', label: 'Ubicación exacta (se mostrará solo la zona general)' },
      { value: 'img', label: 'Imagen' },
      ...fields.filter((f) => f && f.key && f.public !== false && f.can_be_private)
        .map((f) => ({ value: f.key, label: f.label || f.key }))
    ];

    // Permisos: los necesarios para publicar (casillas) y los opcionales
    // (interruptores, apagados al empezar). Cada uno se guarda por separado.
    const consentTexts = CFG.consents || {};
    const required = [];
    required.push({
      name: 'consent_accuracy', target: 'consent', type: 'consent', required: true,
      label: consentTexts.accuracy || 'Confirmo que la información es correcta y que puedo compartirla (textos, imágenes y enlaces).'
    });
    if (type.requires_publication_consent !== false) {
      required.push({
        name: 'consent_publication', target: 'consent', type: forEdit ? 'switch' : 'consent', required: !forEdit,
        label: consentTexts.publication || 'Pueden publicar esta información en el mapa, sin lo que he marcado como privado.'
      });
    }
    // «He leído cómo cuidan mis datos»: el enlace va dentro de la frase.
    const privacy = CFG.privacyText || 'He leído [cómo cuidan mis datos].';
    if (!forEdit) required.push({
      name: 'privacy_acknowledged', target: 'none', type: 'consent', required: true,
      label: CFG.privacyUrl ? privacy : privacy.replace(/[\[\]]/g, ''),
      inlineLink: CFG.privacyUrl || null
    });
    const optional = [];
    for (const [key, text] of Object.entries(consentTexts)) {
      if (['publication', 'accuracy'].includes(key)) continue;
      optional.push({ name: 'consent_' + key, target: 'consent', type: 'switch', label: text,
        showIf: key === 'youtube' ? 'video_not_youtube' : null });
    }
    const consentFields = [
      { type: 'section', label: 'Para publicar tu ficha', fields: required,
        help: forEdit && type.requires_publication_consent !== false
          ? 'Si apagas el permiso de publicación, tu ficha deja de verse enseguida. Puedes volver a encenderlo cuando quieras.' : null },
      ...(optional.length ? [{ type: 'section', label: 'Si te apetece', help: forEdit ? 'Es opcional.' : 'Es opcional. Puedes cambiarlo cuando quieras en «Mi ficha».', fields: optional }] : [])
    ];

    const steps = [
      {
        id: 'basico',
        title: 'Lo básico',
        fields: [
          { name: 'name', target: 'top', type: 'text', required: true, maxlength: 160, label: type.name_label || 'Nombre' },
          { name: 'location', target: 'top', type: 'select', required: true, options: locations,
            label: '¿Dónde está?', help: 'Elige la zona o la localidad.' },
          { name: 'img', type: 'image', label: 'Imagen', maxBytes: 2000000, maxSide: 1200, minSide: 300, recommendedSide: 600,
            help: 'Sube una foto o pega un enlace. Mínimo 600 px de lado para que se vea bien.' }
        ]
      },
      ...sections.map((name, i) => ({ id: 'sec' + i, title: name, description: intros.get(name), fields: bySection.get(name) })),
      ...(socials.length ? [{ id: 'redes', title: 'Redes y enlaces', fields: socialGroups(socials) }] : []),
      {
        id: 'permisos',
        title: 'Tus datos y permisos',
        fields: [
          { name: 'contributor_name', target: 'top', type: 'text', label: 'Tu nombre',
            help: 'Solo para gestionar la inscripción. No se publica.' },
          { name: 'contributor_email', target: 'top', type: 'email', required: true, label: 'Tu correo electrónico',
            disabled: forEdit, help: forEdit
              ? 'Con este correo entras a editar la ficha. No se publica. Para cambiarlo, escríbenos.'
              : 'Para avisarte y poder verificar la ficha, y para que puedas editarla. No se publica.' },
          { name: 'private_fields', target: 'private', type: 'checkboxes', options: privatizable,
            label: CFG.privateFieldsTitle || '¿Hay alguna información que nos has dado que no te gustaría que fuese pública?',
            help: CFG.privateFieldsHelp || (forEdit ? 'Lo que marques deja de verse en cuanto guardes. ' : '') + `Marca lo que prefieras mantener en privado. Ten en cuenta que puede limitar las formas de contacto de las personas que visitan y usan ${CFG.name || 'el mapa'}.` },
          ...consentFields
        ]
      }
    ];

    return { title: type.label, steps };
  }

  function showChooser(types) {
    root.hidden = true;
    if (!chooser) return;
    chooser.hidden = false;
    const list = chooser.querySelector('.av-chooser');
    list.replaceChildren(...types.map((t) =>
      el('a', { href: `?tipo=${encodeURIComponent(t.slug)}#formulario`, style: t.color ? `border-left: 6px solid ${t.color}` : null },
        el('h3', {}, t.icon && t.icon.length <= 4 ? t.icon + ' ' : '', t.label || t.slug),
        t.description ? el('p', { text: t.description }) : null)));
  }

  /* ---------------------------------------------------------------
   * Edición de una ficha existente (mi-ficha/)
   * ------------------------------------------------------------- */

  const submitLabel = () => (editing ? 'Guardar cambios' : 'Enviar inscripción');

  const imageUrl = (img) => (/^https?:\/\//i.test(img) ? img
    : `${SUPABASE_URL}/storage/v1/object/public/${IMAGE_BUCKET}/${img}`);

  function showCurrentImage() {
    const preview = root.querySelector('.av-image-preview');
    if (!preview || !editing.item.img || imageState.removed) return;
    preview.querySelector('img').src = imageUrl(editing.item.img);
    preview.hidden = false;
  }

  function fillForm(item) {
    const form = root.querySelector('form.av-form');
    const values = { ...item.data, name: item.name, location: item.location,
      contributor_name: item.contributor_name, contributor_email: item.contributor_email,
      private_fields: item.private_fields };
    for (const [purpose, given] of Object.entries(item.consents || {})) {
      if (purpose !== 'accuracy') values['consent_' + purpose] = given; // se confirma en cada cambio
    }

    for (const [name, value] of Object.entries(values)) {
      if (value === null || value === undefined) continue;
      const inputs = [...form.querySelectorAll(`[name="${CSS.escape(name)}"]`)];
      if (!inputs.length) continue;
      if (inputs[0].type === 'checkbox' || inputs[0].type === 'radio') {
        const wanted = [].concat(value).map(String);
        inputs.forEach((i) => { i.checked = wanted.includes(i.value); });
      } else {
        inputs[0].value = String(value);
        // Un valor antiguo que no cumple el formato (p. ej. una web sin https://)
        // no debe impedir guardar el resto.
        if (inputs[0].type !== 'text' && inputs[0].tagName === 'INPUT' && !inputs[0].checkValidity()) {
          inputs[0].type = 'text';
          inputs[0].value = String(value);
        }
      }
    }
    form.querySelectorAll('.av-picker').forEach((p) => p.dispatchEvent(new Event('av-sync')));
    showCurrentImage();
  }

  // Valores guardados que ya no están entre las opciones: se ofrecen igual,
  // para que guardar otro cambio no los borre.
  function keepUnlistedOptions(config, item) {
    for (const f of config.steps.flatMap((s) => s.fields)) {
      if (f.target !== 'data' || !Array.isArray(f.options)) continue;
      const known = new Set(f.options.map((o) => String(optionValue(o))));
      const extra = [].concat(item.data[f.name] ?? []).filter((v) => !known.has(String(v)));
      if (extra.length) f.options = [...f.options, ...extra];
    }
  }

  async function edit({ item, onSave }) {
    root.hidden = false;
    root.replaceChildren(el('p', { text: 'Cargando tu ficha…' }));
    const [types, locations] = await Promise.all([rest('item_types?select=*'), loadLocations()]);
    currentType = types.find((t) => t.slug === item.type);
    if (!currentType || !locations.length) throw new Error('No se ha podido cargar la ficha. Inténtalo de nuevo.');
    editing = { item, onSave };
    currentStep = 0;
    Object.assign(imageState, { file: null, blob: null, previewUrl: '', warned: false, lowRes: false, removed: false });
    formConfig = buildFormConfig(currentType, locations, true);
    formConfig.title = item.name;
    keepUnlistedOptions(formConfig, item);
    window.__avTypeCount = 0;
    render();
    fillForm(item);
    updateConditionals();
    refreshPrivateOptions();
    refreshAccuracyText();
  }

  if (root.dataset.mode === 'edit') {
    window.AVForm = { edit };
    return;
  }

  /* ---------------------------------------------------------------
   * Arranque
   * ------------------------------------------------------------- */

  (async () => {
    try {
      if (!SUPABASE_URL || !SUPABASE_KEY) {
        if (!Array.isArray(CFG.itemTypes)) throw new Error('El formulario no está configurado (falta config/site.js).');
      }
      const types = (await loadTypes()).filter((t) => t && t.slug);
      window.__avTypeCount = types.length;
      if (!types.length) throw new Error('No hay tipos de inscripción abiertos al público.');

      currentType = types.find((t) => t.slug === requestedType) || (types.length === 1 ? types[0] : null);
      if (!currentType) return showChooser(types);
      if (chooser) chooser.hidden = true;

      const locations = await loadLocations();
      formConfig = buildFormConfig(currentType, locations);
      render();
    } catch (err) {
      if (chooser) chooser.hidden = true;
      root.hidden = false;
      root.replaceChildren(el('p', { class: 'av-form-error', role: 'alert', text: err.message }));
    }
  })();
})();
