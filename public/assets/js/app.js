'use strict';

const menuToggle = document.querySelector('.menu-toggle');
const navigation = document.querySelector('.primary-navigation');
const catalogSearch = document.querySelector('#catalog-search');
const catalogQuery = document.querySelector('#catalog-query');
const advancedForm = document.querySelector('#advanced-form');
const queryDescription = document.querySelector('#query-description');
const searchFeedback = document.querySelector('#search-feedback');
const specimenResults = document.querySelector('#specimen-results');
const downloadButton = document.querySelector('#download-csv');
const detailTitle = document.querySelector('#detail-title');
const detailBody = document.querySelector('#detail-body');
const views = document.querySelectorAll('.view');
const menuLinks = document.querySelectorAll('.primary-navigation a');

const SVG_NS = 'http://www.w3.org/2000/svg';
const ICONS = {
  catalog: 'M3 5.5C5.5 4 8.5 4 12 6c3.5-2 6.5-2 9-.5V19c-2.5-1.5-5.5-1.5-9 .5-3.5-2-6.5-2-9-.5Z M12 6v13.5',
  plant: 'M5 19C4 10 9 5 20 4c0 11-5 16-14 15Zm0 0 8-8',
  person: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8c0-4 3-6 7-6s7 2 7 6',
  pin: 'M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11Zm0-8a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
};

let currentResults = herbariumSpecimens;
let currentDescription = 'Todos los ejemplares';


const normalize = (value) => String(value ?? '')
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLocaleLowerCase('es');

const contains = (value, term) => !term || normalize(value).includes(normalize(term));

const createElement = (tagName, className, text) => {
  const element = document.createElement(tagName);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
};

const createIcon = (name) => {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', ICONS[name]);
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '2');
  path.setAttribute('stroke-linejoin', 'round');
  path.setAttribute('stroke-linecap', 'round');
  svg.append(path);
  return svg;
};

const createLine = (icon, text, className = '') => {
  const line = createElement('div', `specimen-line ${className}`.trim());
  line.append(createIcon(icon), createElement('span', '', text));
  return line;
};

const catalogLabel = (specimen) => `SURCO${String(specimen.catalogNumber).padStart(6, '0')}`;
const collectorLabel = (specimen) => `${specimen.collectors.split(',')[0].trim()} ${specimen.collectionNumber}`;
const placeLabel = (specimen) => [specimen.country, specimen.department, specimen.municipality].filter(Boolean).join(', ');

// Visor con zoom: botones + / − / inicio / pantalla completa, rueda del ratón, arrastre, gestos táctiles y minimapa.
const zoomViewer = (src, alt) => {
  const box = createElement('div', 'zoom-viewer');
  const img = document.createElement('img');
  img.className = 'zoom-img';
  img.alt = alt;
  img.draggable = false;
  const bar = createElement('div', 'zoom-tools');
  const nav = createElement('div', 'zoom-nav');
  const thumb = document.createElement('img');
  thumb.alt = '';
  thumb.draggable = false;
  const frame = createElement('div', 'zoom-frame');
  nav.append(thumb, frame);

  let s = 1; let tx = 0; let ty = 0; let fit = 1;
  const MAX = 8;
  const size = () => ({ w: box.clientWidth, h: box.clientHeight });
  const clamp = () => {
    const { w, h } = size();
    const iw = img.naturalWidth * s; const ih = img.naturalHeight * s;
    tx = iw <= w ? (w - iw) / 2 : Math.min(0, Math.max(w - iw, tx));
    ty = ih <= h ? (h - ih) / 2 : Math.min(0, Math.max(h - ih, ty));
  };
  const apply = () => {
    clamp();
    img.style.transform = `translate(${tx}px, ${ty}px) scale(${s})`;
    const { w, h } = size();
    const k = nav.clientWidth / (img.naturalWidth || 1);
    const vx = Math.max(0, -tx / s); const vy = Math.max(0, -ty / s);
    const vw = Math.min(img.naturalWidth, w / s); const vh = Math.min(img.naturalHeight, h / s);
    frame.style.left = `${vx * k}px`; frame.style.top = `${vy * k}px`;
    frame.style.width = `${vw * k}px`; frame.style.height = `${vh * k}px`;
  };
  const home = () => {
    const { w, h } = size();
    fit = Math.min(w / img.naturalWidth, h / img.naturalHeight);
    s = fit; tx = 0; ty = 0; apply();
  };
  const zoomAt = (factor, cx, cy) => {
    const next = Math.min(fit * MAX, Math.max(fit, s * factor));
    const k = next / s;
    tx = cx - (cx - tx) * k; ty = cy - (cy - ty) * k; s = next; apply();
  };
  const center = (factor) => { const { w, h } = size(); zoomAt(factor, w / 2, h / 2); };

  const button = (label, title, onClick) => {
    const b = createElement('button', 'zoom-btn', label);
    b.type = 'button'; b.title = title; b.setAttribute('aria-label', title);
    b.addEventListener('click', onClick);
    return b;
  };
  bar.append(
    button('+', 'Acercar', () => center(1.5)),
    button('−', 'Alejar', () => center(1 / 1.5)),
    button('⌂', 'Vista inicial', home),
    button('⛶', 'Pantalla completa', () => {
      if (document.fullscreenElement) document.exitFullscreen();
      else if (box.requestFullscreen) box.requestFullscreen();
    }),
  );

  const pointers = new Map();
  let pinch = 0;
  box.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.zoom-tools')) return;
    box.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    box.classList.add('is-dragging');
  });
  box.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const rect = box.getBoundingClientRect();
    if (pointers.size === 2) {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch) zoomAt(dist / pinch, (a.x + b.x) / 2 - rect.left, (a.y + b.y) / 2 - rect.top);
      pinch = dist;
      return;
    }
    tx += e.clientX - p.x; ty += e.clientY - p.y;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    apply();
  });
  const release = (e) => {
    pointers.delete(e.pointerId); pinch = 0;
    if (!pointers.size) box.classList.remove('is-dragging');
  };
  box.addEventListener('pointerup', release);
  box.addEventListener('pointercancel', release);
  box.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rect = box.getBoundingClientRect();
    zoomAt(e.deltaY < 0 ? 1.2 : 1 / 1.2, e.clientX - rect.left, e.clientY - rect.top);
  }, { passive: false });
  box.addEventListener('dblclick', (e) => {
    const rect = box.getBoundingClientRect();
    zoomAt(2, e.clientX - rect.left, e.clientY - rect.top);
  });
  nav.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    const move = (ev) => {
      const r = nav.getBoundingClientRect(); const k = r.width / img.naturalWidth;
      const { w, h } = size();
      tx = w / 2 - ((ev.clientX - r.left) / k) * s; ty = h / 2 - ((ev.clientY - r.top) / k) * s; apply();
    };
    move(e);
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  });
  nav.addEventListener('wheel', (e) => e.stopPropagation());

  // Se reajusta al cambiar el tamaño (vista oculta al cargar, pantalla completa, rotación).
  new ResizeObserver(() => { if (img.naturalWidth && box.clientWidth) home(); }).observe(box);
  img.addEventListener('load', () => { thumb.src = src; requestAnimationFrame(() => { if (box.clientWidth) home(); }); });
  img.addEventListener('error', () => { box.replaceChildren(createElement('span', 'zoom-error', 'No se pudo cargar la imagen.')); });
  img.src = src;
  box.append(img, bar, nav);
  return box;
};

const requestDialog = document.getElementById('request-dialog');
const requestForm = document.getElementById('request-form');
const requestMsg = document.getElementById('request-msg');
let requestCatalog = '';
let requestKind = 'imagen';

const REQUEST_TEXTS = {
  imagen: ['Solicitar ver la imagen', 'Debe indicar un correo electrónico válido. El herbario revisará su solicitud y, si es aprobada, le enviará un enlace para ver la imagen del ejemplar.', 'Motivo de la solicitud', 'Enviar solicitud'],
  descarga: ['Solicitar descarga de datos', 'Debe indicar un correo electrónico válido. El herbario revisará su solicitud y, si es aprobada, le enviará a su correo el archivo con los datos solicitados.', 'Motivo de la descarga', 'Enviar solicitud']
};

const setRequestMsg = (text, ok) => {
  requestMsg.textContent = text;
  requestMsg.classList.toggle('ok', Boolean(ok));
  requestMsg.hidden = !text;
};

const openRequestDialog = (specimen, kind = 'imagen') => {
  requestCatalog = specimen.catalogNumber;
  requestKind = kind;
  const [title, note, reasonLabel, send] = REQUEST_TEXTS[kind];
  document.getElementById('request-title').textContent = title;
  document.getElementById('request-note').textContent = note;
  document.getElementById('request-reason-label').firstChild.textContent = `${reasonLabel} `;
  document.getElementById('request-send').textContent = send;
  requestForm.reset();
  setRequestMsg('');
  document.getElementById('request-send').disabled = false;
  requestDialog.showModal();
};

document.getElementById('request-cancel').addEventListener('click', () => requestDialog.close());
document.getElementById('request-x').addEventListener('click', () => requestDialog.close());

requestForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const email = document.getElementById('request-email').value.trim();
  const reason = document.getElementById('request-reason').value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setRequestMsg('Escriba un correo electrónico válido.');
  if (reason.length < 5) return setRequestMsg('Cuéntenos brevemente el motivo de la solicitud.');
  if (window.SITE_STATIC) {
    const body = `${requestKind === 'descarga' ? 'Descarga' : 'Imagen'}: ${requestCatalog}\nCorreo: ${email}\nMotivo: ${reason}`;
    window.location.href = `mailto:herbario@usco.edu.co?subject=${encodeURIComponent(`Solicitud de ${requestKind === 'descarga' ? 'descarga' : 'imagen'}`)}&body=${encodeURIComponent(body)}`;
    return setRequestMsg('Se abrió su programa de correo para enviar la solicitud.', true);
  }
  const send = document.getElementById('request-send');
  send.disabled = true;
  try {
    const response = await fetch('/api/solicitudes-imagen', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'herbario' },
      body: JSON.stringify({ catalogNumber: requestCatalog, email, reason, kind: requestKind })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'No se pudo enviar la solicitud.');
    setRequestMsg('Solicitud enviada. El herbario le responderá a su correo.', true);
  } catch (error) {
    setRequestMsg(error.message);
    send.disabled = false;
  }
});

const lockedImage = (specimen, className, message) => {
  const box = createElement('div', `${className} image-locked`);
  box.append(createElement('p', '', message || 'Imagen disponible bajo solicitud'));
  const button = createElement('button', 'btn-request', 'Solicitar ver imagen');
  button.type = 'button';
  button.addEventListener('click', () => openRequestDialog(specimen));
  box.append(button);
  return box;
};

const specimenPicture = (specimen, className, size) => {
  if (!specimen.image && !specimen.hasImage) return createElement('div', className, 'Sin imagen');
  const alt = `Fotografía del ejemplar ${catalogLabel(specimen)}`;
  if (!specimen.image) {
    if (size !== 'detail') return createElement('div', className, 'Imagen bajo solicitud');
    const holder = createElement('div', 'detail-image-holder');
    const token = new URLSearchParams(window.location.search).get('acceso');
    if (!token || window.SITE_STATIC) {
      holder.append(lockedImage(specimen, className));
      return holder;
    }
    holder.append(createElement('div', className, 'Verificando acceso…'));
    fetch(`/api/imagen-acceso?token=${encodeURIComponent(token)}`)
      .then((response) => (response.ok ? response.json() : Promise.reject()))
      .then((data) => {
        if (data.catalogNumber !== specimen.catalogNumber) return Promise.reject();
        const wrap = createElement('div', `${className} has-image has-zoom`);
        wrap.append(zoomViewer(data.image, alt));
        holder.replaceChildren(wrap);
      })
      .catch(() => holder.replaceChildren(lockedImage(specimen, className, 'El enlace no es válido o ya venció. Puede solicitar el acceso de nuevo.')));
    return holder;
  }
  if (size === 'detail') {
    const wrap = createElement('div', `${className} has-image has-zoom`);
    wrap.append(zoomViewer(specimen.image, alt));
    return wrap;
  }
  const box = createElement('div', `${className} has-image`);
  const img = document.createElement('img');
  img.src = specimen.image;
  img.alt = alt;
  img.loading = size === 'card' ? 'lazy' : 'eager';
  box.append(img);
  return box;
};

const sortSelect = document.querySelector('#sort-results');
const sortedResults = () => {
  const mode = sortSelect?.value;
  if (!mode) return currentResults;
  const dir = mode === 'newest' ? -1 : 1;
  // Los ejemplares sin fecha quedan siempre al final.
  return [...currentResults].sort((a, b) => {
    if (!a.collectedAt || !b.collectedAt) return (a.collectedAt ? 0 : 1) - (b.collectedAt ? 0 : 1);
    return dir * String(a.collectedAt).localeCompare(String(b.collectedAt));
  });
};
sortSelect?.addEventListener('change', () => renderResults());

const renderResults = () => {
  specimenResults.replaceChildren();
  const total = herbariumSpecimens.length;
  const count = currentResults.length;
  const filtered = currentDescription !== 'Todos los ejemplares';
  queryDescription.hidden = !filtered;
  queryDescription.replaceChildren(createElement('strong', '', 'Búsqueda: '), document.createTextNode(currentDescription));
  const noun = (n) => (n === 1 ? ' espécimen' : ' especímenes');
  searchFeedback.replaceChildren(...(filtered
    ? [createElement('strong', '', String(count)), document.createTextNode(' de ' + total + noun(total))]
    : [document.createTextNode('Total en la colección: '), createElement('strong', '', String(total)), document.createTextNode(noun(total))]));
  downloadButton.disabled = count === 0;

  if (count === 0) {
    specimenResults.append(createElement('p', 'catalog-empty', 'No encontramos ejemplares con ese criterio. Prueba otro nombre, familia o lugar.'));
    return;
  }

  const fragment = document.createDocumentFragment();
  sortedResults().forEach((specimen) => {
    const card = createElement('a', 'specimen-card');
    card.href = `${BASE}/ejemplar/${encodeURIComponent(specimen.catalogNumber)}/`;
    card.append(
      specimenPicture(specimen, 'no-image', 'card'),
      createLine('catalog', catalogLabel(specimen), 'is-id'),
      createLine('plant', specimen.scientificName),
      createLine('person', collectorLabel(specimen)),
      createLine('pin', placeLabel(specimen)),
    );
    fragment.append(card);
  });
  specimenResults.append(fragment);
};

const renderDetail = (specimen) => {
  detailTitle.textContent = catalogLabel(specimen);
  detailBody.replaceChildren();

  const name = createElement('p', 'detail-name');
  const scientific = createElement('em', '', specimen.scientificName);
  scientific.style.fontWeight = '700';
  name.append(
    createElement('span', 'family', `(${specimen.family})`),
    scientific,
    document.createTextNode(` ${specimen.authorship ?? ''}`),
  );

  const changes = createElement('a', 'btn-changes', '¿Cambios al ejemplar?');
  changes.href = `mailto:herbario@usco.edu.co?subject=${encodeURIComponent(`Cambios al ejemplar ${catalogLabel(specimen)}`)}`;

  const list = createElement('dl', 'detail-list');
  const addRow = (label, value, className = '') => {
    const row = createElement('div', `detail-row ${className}`.trim());
    row.append(createElement('dt', '', label), createElement('dd', '', value));
    list.append(row);
  };
  addRow('Determinado por:', specimen.identifiedBy || '—');
  addRow('Colectado por:', collectorLabel(specimen));
  addRow('Fecha de colecta:', specimen.collectedAt);
  addRow('Colectado en:', [placeLabel(specimen), specimen.locality].filter(Boolean).join('. '), 'split');
  if (specimen.habitat) addRow('Hábitat:', specimen.habitat);
  if (specimen.habit) addRow('Hábito:', specimen.habit);
  if (specimen.reproductiveCondition) addRow('Condición:', specimen.reproductiveCondition);

  const download = createElement('button', 'btn-download is-secondary', 'Descargar este ejemplar (XLSX)');
  download.type = 'button';
  download.addEventListener('click', () => openRequestDialog(specimen, 'descarga'));

  const info = createElement('div');
  info.append(name, changes, download, list);
  detailBody.append(specimenPicture(specimen, 'detail-image', 'detail'), info);
};

const nomenQuery = document.querySelector('#nomen-query');
nomenQuery?.addEventListener('input', () => {
  const term = nomenQuery.value.trim().toLowerCase();
  document.querySelectorAll('#nomen-table tbody tr').forEach((row) => { row.hidden = !!term && !row.textContent.toLowerCase().includes(term); });
});

const VIEW_PATHS = ['especimenes', 'busqueda-avanzada', 'acerca', 'coleccion', 'cifras', 'servicios', 'biblioteca', 'publicaciones', 'contacto', 'tour-cientifico', 'consulta-coleccion', 'apoyo', 'tesis', 'registro'];
// Con publicación estática en un subdirectorio (p. ej. GitHub Pages), data.js define SITE_BASE.
const BASE = window.SITE_BASE || '';
const toPath = (route) => (route === 'inicio' ? `${BASE}/` : `${BASE}/${route}/`);

// Los enlaces internos del HTML se escriben como #vista y aquí se convierten en rutas limpias (/vista/).
document.querySelectorAll('a[href^="#"]').forEach((link) => {
  const route = link.getAttribute('href').slice(1);
  if (route === 'inicio' || VIEW_PATHS.includes(route)) link.setAttribute('href', toPath(route));
});

const currentRoute = () => {
  const legacy = decodeURIComponent(window.location.hash.slice(1));
  if (legacy && (legacy === 'inicio' || VIEW_PATHS.includes(legacy) || legacy.startsWith('ejemplar/'))) {
    window.history.replaceState({}, '', toPath(legacy.startsWith('ejemplar/') ? legacy : legacy));
  }
  const pathname = BASE && window.location.pathname.startsWith(BASE) ? window.location.pathname.slice(BASE.length) : window.location.pathname;
  return decodeURIComponent(pathname).replace(/^\/+|\/+$/g, '') || 'inicio';
};

const navigate = (path) => {
  if (path !== window.location.pathname) window.history.pushState({}, '', path);
  showView();
  window.dispatchEvent(new Event('herbario:vista'));
};

const showView = () => {
  const hash = currentRoute();
  let current = hash;
  let detailSpecimen = null;
  let detailBook = null;

  if (hash.startsWith('biblioteca/')) {
    current = 'biblioteca-detalle';
    detailBook = libraryItems.find((book) => String(book.id) === hash.slice('biblioteca/'.length));
    if (!detailBook) current = 'biblioteca';
  }
  let detailPub = null;
  if (hash.startsWith('publicaciones/')) {
    current = 'publicaciones-detalle';
    detailPub = publications.find((pub) => String(pub.id) === hash.slice('publicaciones/'.length));
    if (!detailPub) current = 'publicaciones';
  }
  if (hash.startsWith('ejemplar/')) {
    current = 'ejemplar';
    detailSpecimen = herbariumSpecimens.find((specimen) => specimen.catalogNumber === hash.slice('ejemplar/'.length));
    if (!detailSpecimen) current = 'especimenes';
  }
  if (![...views].some((view) => view.dataset.view === current)) current = 'inicio';

  if (detailSpecimen) renderDetail(detailSpecimen);
  if (detailBook) renderBookDetail(detailBook);
  if (detailPub) renderPubDetail(detailPub);
  views.forEach((view) => { view.hidden = view.dataset.view !== current; });
  const activeMenu = current === 'publicaciones-detalle' || current === 'publicaciones' ? 'servicios' : current === 'ejemplar' || current === 'busqueda-avanzada' ? 'especimenes' : ['biblioteca', 'biblioteca-detalle', 'tour-cientifico', 'consulta-coleccion', 'tesis', 'registro'].includes(current) ? 'servicios' : current;
  menuLinks.forEach((link) => link.classList.toggle('is-active', link.getAttribute('href') === toPath(activeMenu)));
  window.scrollTo(0, 0);
};

const showResults = (results, description) => {
  currentResults = results;
  currentDescription = description;
  renderResults();
  if (window.location.pathname === toPath('especimenes')) {
    showView();
  } else {
    navigate(toPath('especimenes'));
  }
};

const FIELD_LABELS = {
  catalogNumber: 'Número de catálogo', family: 'Familia', genus: 'Género', species: 'Especie', country: 'País',
  department: 'Departamento', municipality: 'Municipio', locality: 'Localidad', minAltitude: 'Altura mínima',
  maxAltitude: 'Altura máxima', collectors: 'Colector', collectionNumber: 'Número de colector',
  habit: 'Hábito', commonName: 'Nombre común',
};

const runAdvancedSearch = () => {
  const data = Object.fromEntries(new FormData(advancedForm));
  const text = (key) => String(data[key] ?? '').trim();
  const catalogTerm = text('catalogNumber').replace(/^0+(?=\d)/, '');

  const matches = herbariumSpecimens.filter((specimen) => (
    (!catalogTerm || String(specimen.catalogNumber).replace(/^0+/, '') === catalogTerm)
    && contains(specimen.family, text('family'))
    && contains(specimen.genus, text('genus'))
    && contains(specimen.scientificName.split(' ').slice(1).join(' '), text('species'))
    && contains(specimen.country, text('country'))
    && contains(specimen.department, text('department'))
    && contains(specimen.municipality, text('municipality'))
    && contains(specimen.locality, text('locality'))
    && contains(specimen.collectors, text('collectors'))
    && contains(specimen.collectionNumber, text('collectionNumber'))
    && (!text('habit') || specimen.habit === text('habit'))
    && contains(specimen.commonName, text('commonName'))
    && (!text('minAltitude') || Number(specimen.maxAltitude ?? specimen.minAltitude) >= Number(text('minAltitude')))
    && (!text('maxAltitude') || Number(specimen.minAltitude ?? specimen.maxAltitude) <= Number(text('maxAltitude')))
  ));

  const used = Object.keys(FIELD_LABELS).filter((key) => text(key));
  showResults(
    matches,
    used.length ? used.map((key) => `${FIELD_LABELS[key]}: ${text(key)}`).join(' · ') : 'Todos los ejemplares',
  );
};

const quickSearch = () => {
  const query = catalogQuery.value.trim();
  const matches = herbariumSpecimens.filter((specimen) => contains(
    [
      specimen.catalogNumber, specimen.collectionNumber, specimen.identification, specimen.scientificName,
      specimen.authorship, specimen.rank, specimen.family, specimen.genus, specimen.habitat, specimen.habit,
      specimen.reproductiveCondition, specimen.country, specimen.department, specimen.municipality,
      specimen.locality, specimen.collectors, specimen.identifiedBy,
    ].join(' '),
    query,
  ));
  showResults(matches, query ? `Nombre científico: ${query}` : 'Todos los ejemplares');
};

[...new Set(herbariumSpecimens.map((specimen) => specimen.habit).filter(Boolean))]
  .sort((a, b) => a.localeCompare(b, 'es'))
  .forEach((habit) => advancedForm.elements.habit.append(new Option(habit, habit)));

menuToggle.addEventListener('click', () => {
  const isExpanded = menuToggle.getAttribute('aria-expanded') === 'true';
  menuToggle.setAttribute('aria-expanded', String(!isExpanded));
  navigation.classList.toggle('is-open', !isExpanded);
});

navigation.addEventListener('click', (event) => {
  const link = event.target.closest('a');
  if (!link) return;
  menuToggle.setAttribute('aria-expanded', 'false');
  navigation.classList.remove('is-open');
  if (link.getAttribute('href') === '/especimenes/') {
    currentResults = herbariumSpecimens;
    currentDescription = 'Todos los ejemplares';
    renderResults();
  }
});

catalogSearch.addEventListener('submit', (event) => {
  event.preventDefault();
  hideSuggestions();
  quickSearch();
});

const suggestionList = createElement('ul', 'suggestions');
suggestionList.id = 'catalog-suggestions';
suggestionList.setAttribute('role', 'listbox');
suggestionList.hidden = true;
catalogSearch.append(suggestionList);
catalogQuery.setAttribute('aria-controls', 'catalog-suggestions');
let suggestionIndex = -1;

const suggestionTerms = [...new Set(herbariumSpecimens.flatMap((s) => [s.scientificName, s.genus, s.family, s.commonName]).filter(Boolean))]
  .sort((a, b) => a.localeCompare(b, 'es'));

function hideSuggestions() {
  suggestionList.hidden = true;
  suggestionIndex = -1;
}

const highlightSuggestion = (index) => {
  const items = [...suggestionList.children];
  items.forEach((item, i) => item.classList.toggle('is-active', i === index));
  suggestionIndex = index;
  items[index]?.scrollIntoView({ block: 'nearest' });
};

const chooseSuggestion = (term) => {
  catalogQuery.value = term;
  hideSuggestions();
  quickSearch();
};

const showSuggestions = () => {
  const query = normalize(catalogQuery.value.trim());
  if (!query) return hideSuggestions();
  const starts = suggestionTerms.filter((t) => normalize(t).startsWith(query));
  const inside = suggestionTerms.filter((t) => !normalize(t).startsWith(query) && normalize(t).includes(query));
  const found = [...starts, ...inside].slice(0, 30);
  suggestionList.replaceChildren(...found.map((term) => {
    const item = createElement('li', '', term);
    item.setAttribute('role', 'option');
    item.addEventListener('mousedown', (event) => { event.preventDefault(); chooseSuggestion(term); });
    return item;
  }));
  suggestionIndex = -1;
  suggestionList.hidden = !found.length;
};

catalogQuery.addEventListener('input', showSuggestions);
catalogQuery.addEventListener('focus', showSuggestions);
catalogQuery.addEventListener('blur', hideSuggestions);
catalogQuery.addEventListener('keydown', (event) => {
  if (suggestionList.hidden) return;
  const count = suggestionList.children.length;
  if (event.key === 'ArrowDown') { event.preventDefault(); highlightSuggestion((suggestionIndex + 1) % count); }
  else if (event.key === 'ArrowUp') { event.preventDefault(); highlightSuggestion((suggestionIndex - 1 + count) % count); }
  else if (event.key === 'Enter' && suggestionIndex >= 0) { event.preventDefault(); chooseSuggestion(suggestionList.children[suggestionIndex].textContent); }
  else if (event.key === 'Escape') hideSuggestions();
});

advancedForm.addEventListener('submit', (event) => {
  event.preventDefault();
  runAdvancedSearch();
});

downloadButton.addEventListener('click', () => {
  openRequestDialog({ catalogNumber: `Todos los resultados de la búsqueda (${currentResults.length}): ${currentResults.map((s) => s.catalogNumber).join(', ')}` }, 'descarga');
});

const renderStats = () => {
  const list = herbariumSpecimens;
  const total = list.length;
  const $ = (id) => document.getElementById(id);
  const distinct = (items) => new Set(items.filter(Boolean)).size;
  const pct = (n) => (total ? Math.round((n / total) * 100) : 0);
  const isCoord = (v) => /^\s*-?\d+(?:[.,]\d+)?\s*°/.test(v || '') || /^-?\d+[.,]\d+$/.test((v || '').trim());
  const georef = list.filter((s) => isCoord(s.originalLatitude) && isCoord(s.originalLongitude)).length;
  const species = list.filter((s) => s.rank === 'Especie');

  $('st-total').textContent = total;
  $('st-types').textContent = list.filter((s) => s.isType).length;
  $('st-determined').textContent = pct(species.length);
  $('st-geo').textContent = pct(georef);
  $('st-families').textContent = distinct(list.map((s) => s.family));
  $('st-genera').textContent = distinct(list.map((s) => s.genus));
  $('st-species').textContent = distinct(species.map((s) => s.scientificName));

  const rank = (key) => {
    const counts = new Map();
    list.forEach((s) => { if (s[key]) counts.set(s[key], (counts.get(s[key]) || 0) + 1); });
    return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'es')).slice(0, 15);
  };
  const fill = (listId, titleId, title, rows) => {
    $(titleId).textContent = `${title}`;
    const ul = $(listId);
    ul.replaceChildren();
    rows.forEach(([name, count]) => {
      const li = document.createElement('li');
      const label = document.createElement('span');
      const pill = document.createElement('span');
      label.textContent = name;
      pill.className = 'pill';
      pill.textContent = count;
      li.append(label, pill);
      ul.append(li);
    });
  };
  const fams = rank('family');
  const gens = rank('genus');
  const deps = rank('department');
  fill('st-fam-list', 'st-fam-title', `${fams.length} familias más representadas`, fams);
  fill('st-gen-list', 'st-gen-title', `${gens.length} géneros más representados`, gens);
  fill('st-dep-list', 'st-dep-title', `Registros por departamento (${deps.length})`, deps);
  $('st-dep-text').textContent = `Los registros de la base de datos corresponden a ${deps.length} departamento${deps.length === 1 ? '' : 's'} de Colombia: ${deps.map((d) => d[0]).join(', ')}.`;

  const norm = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const byDept = new Map(deps.map(([n, c]) => [norm(n), c]));
  const colors = ['#fde9b0', '#f7c66b', '#e9913a', '#c4501f', '#7f1d1d'];
  const bucket = (n) => (n < 500 ? 0 : n < 1000 ? 1 : n < 1500 ? 2 : n < 2000 ? 3 : 4);
  const svg = $('co-map');
  const NS = 'http://www.w3.org/2000/svg';
  svg.setAttribute('viewBox', `0 0 ${colombiaMap.width} ${colombiaMap.height}`);
  svg.replaceChildren();
  colombiaMap.departments.forEach((dep) => {
    const count = byDept.get(norm(dep.name)) || 0;
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', dep.d);
    path.setAttribute('fill', count ? colors[bucket(count)] : '#2b2b2b');
    path.setAttribute('stroke', '#777');
    path.setAttribute('stroke-width', '0.6');
    const tip = document.createElementNS(NS, 'title');
    tip.textContent = `${dep.name}: ${count} ejemplar${count === 1 ? '' : 'es'}`;
    path.append(tip);
    svg.append(path);
  });
  const legend = $('map-legend');
  legend.replaceChildren();
  const head = document.createElement('li');
  head.className = 'legend-title';
  head.textContent = 'Número de ejemplares';
  legend.append(head);
  ['< 500', '500 - 1000', '1000 - 1500', '1500 - 2000', '> 2000'].forEach((text, i) => {
    const li = document.createElement('li');
    const sw = document.createElement('i');
    sw.style.background = colors[i];
    li.append(sw, text);
    legend.append(li);
  });
};

const libForm = document.getElementById('lib-form');
const libSelected = new Map();
const LIB_FACETS = {
  status: ['status'], format: ['format'], location: ['location'], publisher: ['publisher'],
  contributor: ['contributors'], language: ['language'], subject: ['subjects'], year: ['year'],
};

const libValues = (item, facet) => [].concat(item[LIB_FACETS[facet][0]] ?? []).map(String).filter(Boolean);

const libFiltered = () => {
  const query = document.getElementById('lib-query').value.trim().toLowerCase();
  const field = document.getElementById('lib-field').value;
  const haystack = (item) => ({
    title: [item.title], author: [item.author], subject: item.subjects || [],
    all: [item.title, item.author, item.publisher, item.year, ...(item.subjects || []), ...(item.contributors || [])],
  }[field].join(' ').toLowerCase());
  return libraryItems.filter((item) => (
    (!query || haystack(item).includes(query))
    && [...libSelected].every(([facet, values]) => !values.size || libValues(item, facet).some((v) => values.has(v)))
  ));
};

const bookPath = (item) => toPath(`biblioteca/${item.id}`);

// La vista de detalle usa la misma búsqueda/filtros activos para el "Anterior/Siguiente".
const renderBookDetail = (item) => {
  const set = (id, ...nodes) => document.getElementById(id).replaceChildren(...nodes);
  const text = (tag, value, className) => { const n = document.createElement(tag); n.textContent = value; if (className) n.className = className; return n; };
  const joined = (value) => [].concat(value ?? []).join(', ');

  set('libd-kind', item.format || 'Libro');
  set('libd-title', item.title);

  const summary = [];
  const add = (label, value) => {
    if (!value || (Array.isArray(value) && !value.length)) return;
    const p = document.createElement('p');
    p.append(text('strong', `${label}: `), joined(value));
    summary.push(p);
  };
  add('Por', item.author);
  add('Colaboradores', item.contributors);
  add('Publicado', [item.publisher, item.year].filter(Boolean).join(', '));
  add('Edición', item.edition);
  set('libd-summary', ...summary);

  const row = document.createElement('tr');
  [item.status || '—', item.location || '—', item.available || '—'].forEach((v) => row.append(text('td', v)));
  set('libd-avail', row);

  const details = [];
  const detail = (label, value) => {
    if (!value || (Array.isArray(value) && !value.length)) return;
    details.push(text('dt', label), text('dd', joined(value)));
  };
  detail('Idioma', item.language);
  detail('Editor', item.publisher);
  detail('Año de publicación', item.year);
  detail('Edición', item.edition);
  detail('Temas', item.subjects);
  detail('Tipo de documento', item.format || 'Libro');
  detail('Ubicación', item.location);
  set('libd-details', ...details);

  const results = libFiltered();
  const at = results.findIndex((book) => book.id === item.id);
  const step = (offset) => results[at + offset];
  const go = (book) => { if (book) navigate(bookPath(book)); };
  document.getElementById('libd-pos').textContent = at >= 0 ? `${at + 1} de ${results.length}` : '';
  const prev = document.getElementById('libd-prev');
  const next = document.getElementById('libd-next');
  prev.disabled = at <= 0;
  next.disabled = at < 0 || at >= results.length - 1;
  prev.onclick = () => go(step(-1));
  next.onclick = () => go(step(1));

  // Estante: otros registros que comparten la primera materia (o el mismo formato si no tiene).
  const topic = (item.subjects || [])[0];
  const related = libraryItems
    .filter((book) => book.id !== item.id && (topic ? (book.subjects || []).includes(topic) : book.format === item.format))
    .slice(0, 5);
  set('libd-shelf', ...related.map((book) => {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = bookPath(book);
    const cover = text('div', '📖', 'lib-cover');
    const author = text('small', book.author || book.publisher || '');
    a.append(cover, text('small', book.format || 'Libro'), text('strong', book.title.length > 60 ? `${book.title.slice(0, 57)}…` : book.title), author);
    li.append(a);
    return li;
  }));
};

const renderLibrary = () => {
  const results = libFiltered();
  const count = document.getElementById('lib-count');
  count.replaceChildren('Resultados: ');
  const strong = document.createElement('strong');
  strong.textContent = results.length ? `1-${results.length} de ${results.length}` : '0';
  count.append(strong);

  const list = document.getElementById('lib-list');
  list.replaceChildren();
  if (!results.length) {
    const empty = document.createElement('li');
    empty.className = 'lib-empty';
    empty.textContent = libraryItems.length
      ? 'No se encontraron registros con los criterios indicados.'
      : 'Aún no hay registros bibliográficos cargados en el catálogo de la biblioteca.';
    list.append(empty);
  }
  results.forEach((item, index) => {
    const li = document.createElement('li');
    li.className = 'lib-item';
    const icon = document.createElement('a');
    icon.className = 'lib-cover lib-cover-link';
    icon.href = bookPath(item);
    icon.setAttribute('aria-label', `Ver ${item.title}`);
    icon.textContent = '📖';
    const body = document.createElement('div');
    const line = (label, value) => {
      if (!value || (Array.isArray(value) && !value.length)) return;
      const p = document.createElement('p');
      const b = document.createElement('strong');
      b.textContent = `${label}: `;
      p.append(b, [].concat(value).join(', '));
      body.append(p);
    };
    const kind = document.createElement('small');
    kind.textContent = item.format || 'Libro';
    const title = document.createElement('h3');
    const titleLink = document.createElement('a');
    titleLink.href = bookPath(item);
    titleLink.textContent = item.title;
    title.append(titleLink);
    body.append(kind, title);
    line('Por', item.author);
    line('Colaboradores', item.contributors);
    line('Publicado', [item.publisher, item.year].filter(Boolean).join(', '));
    line('Edición', item.edition);
    line('Materias', item.subjects);
    line('Disponible', item.available);
    const number = document.createElement('span');
    number.className = 'lib-num';
    number.textContent = index + 1;
    li.append(number, icon, body);
    list.append(li);
  });

  Object.keys(LIB_FACETS).forEach((facet) => {
    const ul = document.getElementById(`lib-opt-${facet}`);
    ul.replaceChildren();
    const counts = new Map();
    libraryItems.forEach((item) => libValues(item, facet).forEach((v) => counts.set(v, (counts.get(v) || 0) + 1)));
    if (!counts.size) {
      const li = document.createElement('li');
      li.className = 'lib-none';
      li.textContent = 'Sin opciones';
      ul.append(li);
    }
    [...counts].sort((a, b) => b[1] - a[1]).forEach(([value, total]) => {
      const li = document.createElement('li');
      const label = document.createElement('label');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = Boolean(libSelected.get(facet)?.has(value));
      box.addEventListener('change', () => {
        if (!libSelected.has(facet)) libSelected.set(facet, new Set());
        const set = libSelected.get(facet);
        if (box.checked) set.add(value); else set.delete(value);
        renderLibrary();
      });
      const text = document.createElement('span');
      text.textContent = value;
      const n = document.createElement('em');
      n.textContent = total;
      label.append(box, text, n);
      li.append(label);
      ul.append(li);
    });
  });

  const active = [...libSelected].flatMap(([facet, set]) => [...set].map((value) => [facet, value]));
  document.getElementById('lib-active').hidden = !active.length;
  const activeList = document.getElementById('lib-active-list');
  activeList.replaceChildren();
  active.forEach(([facet, value]) => {
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = `${value} ✕`;
    btn.addEventListener('click', () => { libSelected.get(facet).delete(value); renderLibrary(); });
    li.append(btn);
    activeList.append(li);
  });
  document.getElementById('lib-filter-title').textContent = `Depurar resultados (${active.length})`;
};

libForm.addEventListener('submit', (event) => { event.preventDefault(); renderLibrary(); });
document.getElementById('lib-clear').addEventListener('click', () => { libSelected.clear(); renderLibrary(); });

const pubPath = (pub) => toPath(`publicaciones/${pub.id}`);

// Acepta http(s) o un dominio escrito sin esquema (www.sitio.com); lo demás no es un enlace usable.
const pubUrl = (raw) => {
  const value = String(raw || '').trim();
  if (/^https?:\/\/\S+$/i.test(value)) return value;
  if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(value)) return `https://${value}`;
  return '';
};

const renderPubDetail = (pub) => {
  document.getElementById('pubd-title').textContent = pub.name;
  const desc = document.getElementById('pubd-desc');
  desc.replaceChildren();
  if (pub.description) { const p = document.createElement('p'); p.textContent = pub.description; desc.append(p); }
  const link = document.getElementById('pubd-link');
  link.replaceChildren();
  const href = pubUrl(pub.url);
  if (href) {
    const a = document.createElement('a');
    a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.className = 'service-btn';
    a.textContent = 'Abrir publicación';
    link.append(a);
  }
  const cover = document.getElementById('pubd-cover');
  cover.replaceChildren();
  if (pub.image) {
    const img = document.createElement('img');
    img.src = pub.image; img.alt = `Portada de ${pub.name}`;
    cover.append(img);
  }
  const at = publications.findIndex((p) => p.id === pub.id);
  document.getElementById('pubd-pos').textContent = `${at + 1} de ${publications.length}`;
  const prev = document.getElementById('pubd-prev');
  const next = document.getElementById('pubd-next');
  prev.disabled = at <= 0; next.disabled = at >= publications.length - 1;
  prev.onclick = () => navigate(pubPath(publications[at - 1]));
  next.onclick = () => navigate(pubPath(publications[at + 1]));
};

const renderPublications = () => {
  if (!publications.length) return;
  const body = document.getElementById('pub-body');
  body.replaceChildren();
  publications.forEach((pub) => {
    const row = document.createElement('tr');
    const name = document.createElement('th');
    const detailLink = document.createElement('a');
    detailLink.href = pubPath(pub);
    detailLink.textContent = pub.name;
    name.append(detailLink);
    const linkCell = document.createElement('td');
    const external = pubUrl(pub.url);
    if (external) {
      const a = document.createElement('a');
      a.href = external;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = 'Abrir enlace';
      linkCell.append(a);
    } else {
      linkCell.textContent = '—';
    }
    const desc = document.createElement('td');
    const strong = document.createElement('strong');
    strong.textContent = pub.description || '';
    desc.append(strong);
    if (pub.image) {
      const img = document.createElement('img');
      img.src = pub.image;
      img.alt = `Portada de ${pub.name}`;
      img.className = 'pub-cover';
      desc.append(img);
    }
    row.append(name, linkCell, desc);
    body.append(row);
  });
};

// Convierte lo escrito en el panel (nombre del lugar o enlace de Google Maps) en la dirección del mapa incrustado.
const mapSources = (value) => {
  const v = (value || '').trim();
  const embed = (q) => `https://maps.google.com/maps?q=${encodeURIComponent(q)}&z=16&output=embed`;
  const open = (q) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
  if (!v) return { embed: embed('Universidad Surcolombiana sede Neiva'), open: open('Universidad Surcolombiana sede Neiva') };
  if (!/^https?:/i.test(v)) return { embed: embed(v), open: open(v) };
  let url;
  try { url = new URL(v); } catch { return null; }
  if (!/^(www\.|maps\.)?google\.com$/.test(url.hostname) || !url.pathname.startsWith('/maps')) return null;
  if (url.pathname.startsWith('/maps/embed')) return { embed: v, open: v };
  const place = url.pathname.match(/\/maps\/place\/([^/]+)/);
  const coords = url.pathname.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  const q = url.searchParams.get('q') || url.searchParams.get('query') || (place && decodeURIComponent(place[1].replace(/\+/g, ' '))) || (coords && `${coords[1]},${coords[2]}`);
  return q ? { embed: embed(q), open: v } : null;
};
const setPhoto = (box, src, alt) => {
  if (!src) return;
  const img = document.createElement('img');
  img.src = src;
  img.alt = alt;
  box.replaceChildren(img);
  box.classList.add('has-photo');
};

// Texto con párrafos separados por una línea en blanco: «## » es un subtítulo y «> » una cita destacada.
const richBlocks = (value) => value.split(/\r?\n\s*\r?\n/).map((b) => b.trim()).filter(Boolean)
  .map((b) => (b.startsWith('## ') ? createElement('h4', 'history-heading', b.slice(3)) : b.startsWith('> ') ? createElement('blockquote', '', b.slice(2)) : createElement('p', '', b)));

const applySiteData = () => {
  document.querySelectorAll('[data-setting]').forEach((node) => {
    const value = (siteSettings[node.dataset.setting] || '').trim();
    if (!value) return;
    if (node.dataset.setting === 'history' || node.classList.contains('rich-text')) {
      node.replaceChildren(...richBlocks(value));
      node.classList.remove('pending');
      return;
    }
    node.textContent = value;
    if (node.dataset.setting === 'contactEmail') node.href = `mailto:${value}`;
    node.classList.remove('pending');
  });
  // Tablas que el herbario decide cuándo publicar desde el panel.
  document.getElementById('tariff-block').hidden = siteSettings.tariffsVisible !== '1';
  document.getElementById('nomen-block').hidden = siteSettings.nomenVisible !== '1';
  setPhoto(document.querySelector('[data-setting-photo]'), siteSettings.founderPhoto, 'Fotografía del fundador');
  const tariffRows = (siteSettings.tariffs || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => l.split('|').map((c) => c.trim()));
  const tariffTable = document.getElementById('tariff-table');
  if (tariffTable && tariffRows.length > 1) {
    const [head, ...body] = tariffRows;
    const row = (cells, header) => { const tr = document.createElement('tr'); cells.forEach((c, i) => tr.append(createElement(header || i === 0 ? 'th' : 'td', '', c))); return tr; };
    const thead = document.createElement('thead'); thead.append(row(head, true));
    const tbody = document.createElement('tbody'); body.forEach((cells) => tbody.append(row(cells, false)));
    tariffTable.replaceChildren(thead, tbody);
  }
  const mapBox = document.querySelector('.contact-map-wrap');
  if (mapBox && siteSettings.mapLink) {
    if (siteSettings.mapLink.trim() === '-') mapBox.hidden = true;
    else {
      const src = mapSources(siteSettings.mapLink);
      if (src) {
        mapBox.querySelector('iframe').src = src.embed;
        mapBox.querySelector('.map-link').href = src.open;
      }
    }
  }

  const grid = document.getElementById('member-grid');
  grid.replaceChildren();
  const actuales = siteMembers.filter((m) => !m.former);
  const anteriores = siteMembers.filter((m) => m.former);
  document.getElementById('members-block').hidden = !actuales.length;
  // Integrantes anteriores: tarjeta compacta con nombre, cargo y período.
  document.getElementById('former-block').hidden = !anteriores.length;
  document.getElementById('former-grid').replaceChildren(...anteriores.map((m) => {
    const card = createElement('article', 'former-card');
    if (m.photo) { const ph = createElement('div', 'former-photo'); setPhoto(ph, m.photo, `Fotografía de ${m.name || m.role}`); card.append(ph); }
    const info = createElement('div');
    info.append(createElement('p', 'former-name', m.name || 'Nombre pendiente'), createElement('p', 'former-role', m.role));
    if (m.period) info.append(createElement('p', 'former-period', m.period));
    if (m.functionText) info.append(createElement('p', 'former-text', m.functionText));
    card.append(info);
    return card;
  }));
  actuales.forEach((m) => {
    const card = document.createElement('article');
    card.className = 'member-card';
    const photo = document.createElement('div');
    photo.className = 'member-photo';
    photo.textContent = 'Foto pendiente';
    setPhoto(photo, m.photo, `Fotografía de ${m.name || m.role}`);
    const role = document.createElement('h4');
    role.textContent = m.role;
    const name = document.createElement('p');
    name.className = 'member-name';
    name.textContent = m.name || 'Nombre pendiente';
    const fn = document.createElement('p');
    const label = document.createElement('strong');
    label.textContent = 'Función:';
    fn.append(label, ` ${m.functionText || 'pendiente de definir.'}`);
    card.append(photo, role, name, fn);
    grid.append(card);
  });
};

document.addEventListener('click', (event) => {
  const link = event.target.closest('a[href]');
  if (!link || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || link.target) return;
  const url = new URL(link.href, window.location.href);
  const internal = url.origin === window.location.origin && !url.hash
    && !new RegExp(`^${BASE}/(admin|uploads|assets)(/|$)`).test(url.pathname);
  // Los enlaces con datos en la dirección (por ejemplo /registro/?actividad=1) se abren recargando la página para no perderlos.
  if (!internal || url.search) return;
  event.preventDefault();
  navigate(url.pathname);
});

// Carrusel con imanes (scroll-snap), flechas, puntos, teclado y avance automático cada 4 segundos.
const setupCarousel = ({ track, dots, prev, next, view }) => {
  const slides = [...track.children];
  const visible = () => !view.hidden && !document.hidden;
  const index = () => Math.round(track.scrollLeft / (track.clientWidth || 1));
  const goTo = (i) => track.scrollTo({ left: Math.max(0, Math.min(slides.length - 1, i)) * track.clientWidth, behavior: 'smooth' });
  dots.replaceChildren(...slides.map((_, i) => {
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.setAttribute('aria-label', `Ir a la foto ${i + 1}`);
    dot.addEventListener('click', () => goTo(i));
    return dot;
  }));
  const update = () => { const i = index(); [...dots.children].forEach((d, n) => d.classList.toggle('on', n === i)); };
  const forward = () => goTo(index() === slides.length - 1 ? 0 : index() + 1);
  track.addEventListener('scroll', () => window.requestAnimationFrame(update));
  window.addEventListener('resize', update);
  prev.addEventListener('click', () => goTo(index() === 0 ? slides.length - 1 : index() - 1));
  next.addEventListener('click', forward);
  let timer;
  const stop = () => clearInterval(timer);
  const play = () => { stop(); timer = setInterval(() => { if (visible()) forward(); }, 4000); };
  document.addEventListener('keydown', (e) => {
    if (view.hidden) return;
    if (e.key === 'ArrowLeft') goTo(index() - 1);
    if (e.key === 'ArrowRight') goTo(index() + 1);
    play();
  });
  const area = track.parentElement;
  area.addEventListener('mouseenter', stop);
  area.addEventListener('mouseleave', play);
  area.addEventListener('click', play);
  update();
  play();
};

const slideList = (track, urls, label) => {
  const base = window.SITE_BASE || '';
  track.replaceChildren(...urls.map((src, n) => {
    const li = document.createElement('li');
    li.className = 'tour-slide';
    const img = document.createElement('img');
    img.src = src.startsWith('/') ? base + src : src;
    img.alt = `${label}: foto ${n + 1} de ${urls.length}`;
    if (n) img.loading = 'lazy';
    li.append(img);
    return li;
  }));
};
const lines = (value) => (value || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

// Tour científico: contenido editable desde el panel (Servicios); si está vacío se conserva el de la página.
(() => {
  const track = document.getElementById('tour-track');
  if (!track) return;
  const urls = lines(siteSettings.tourImages);
  if (urls.length) slideList(track, urls, 'Tour científico');
  const info = document.querySelector('.tour-info');
  const blocks = (siteSettings.tourText || '').split(/\r?\n\s*\r?\n/).map((b) => b.trim()).filter(Boolean);
  if (info && blocks.length) {
    info.replaceChildren(...blocks.map((b, n) => {
      const heading = b.startsWith('## ');
      const note = b.startsWith('> ');
      const node = document.createElement(heading ? 'h3' : 'p');
      node.textContent = heading ? b.slice(3) : note ? b.slice(2) : b;
      if (note) node.className = 'tour-note';
      else if (!heading && n === 0) node.className = 'tour-lead';
      return node;
    }));
  }
  setupCarousel({ track, dots: document.getElementById('tour-dots'), prev: document.getElementById('tour-prev'), next: document.getElementById('tour-next'), view: document.getElementById('tour-cientifico') });
})();

// Fotos giratorias del personal en «Acerca» (se agregan desde el panel; sin fotos el bloque no aparece).
(() => {
  const urls = lines(siteSettings.staffImages);
  if (!urls.length) return;
  const track = document.getElementById('staff-track');
  slideList(track, urls, 'Personal del Herbario SURCO');
  document.getElementById('staff-block').hidden = false;
  setupCarousel({ track, dots: document.getElementById('staff-dots'), prev: document.getElementById('staff-prev'), next: document.getElementById('staff-next'), view: document.getElementById('acerca') });
})();

// Repositorio de tesis.
const theses = typeof thesesItems === 'undefined' ? [] : thesesItems;
const renderTheses = () => {
  const term = document.getElementById('thesis-query').value;
  const found = theses.filter((t) => contains([t.title, t.author, t.program, t.level, t.advisor, t.year, ...(t.keywords || [])].join(' '), term));
  document.getElementById('thesis-count').textContent = theses.length
    ? `${found.length} de ${theses.length} ${theses.length === 1 ? 'trabajo' : 'trabajos'}`
    : '';
  const list = document.getElementById('thesis-list');
  if (!theses.length) { list.replaceChildren(createElement('li', 'thesis-empty', 'Aún no hay tesis registradas en el repositorio.')); return; }
  list.replaceChildren(...found.map((t) => {
    const li = createElement('li', 'thesis-item');
    li.append(createElement('h3', '', t.title));
    li.append(createElement('p', 'thesis-meta', [t.author, t.year, [t.level, t.program].filter(Boolean).join(' · ')].filter(Boolean).join(' — ')));
    if (t.advisor) li.append(createElement('p', 'thesis-meta', `Director(a): ${t.advisor}`));
    if (t.abstract) {
      const details = document.createElement('details');
      details.append(createElement('summary', '', 'Resumen'), createElement('p', '', t.abstract));
      li.append(details);
    }
    if (t.keywords?.length) li.append(createElement('p', 'thesis-keys', `Palabras clave: ${t.keywords.join(', ')}`));
    const href = /^\/uploads\//.test(t.file || '') ? (window.SITE_BASE || '') + t.file : /^https?:\/\//i.test(t.file || '') ? t.file : '';
    if (href) {
      const a = createElement('a', 'service-btn thesis-file', /\.pdf$/i.test(href) ? 'Ver documento (PDF)' : 'Ver documento');
      a.href = href;
      a.target = '_blank';
      a.rel = 'noopener';
      li.append(a);
    }
    return li;
  }));
};
document.getElementById('thesis-query').addEventListener('input', renderTheses);

// Registro de asistencia: la página /registro/?actividad=<id> es el formato EV-CAL-FO-03 de la Universidad para llenar en línea.
const regActivity = (() => { const v = new URLSearchParams(window.location.search).get('actividad'); return /^\d{1,9}$/.test(v || '') ? v : ''; })();
const horaCO = (v) => { const m = String(v || '').match(/^(\d{2}):(\d{2})$/); if (!m) return v || ''; const h = Number(m[1]); return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'a. m.' : 'p. m.'}`; };
const regUrl = (id) => `${window.location.origin}${BASE}/registro/${id ? `?actividad=${id}` : ''}`;

// Dibuja un código QR en un canvas (librería qrcode.js, también usada en el panel).
const drawQr = (canvas, text, scale = 5) => {
  if (typeof qrcode === 'undefined') return;
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  canvas.width = canvas.height = (n + 8) * scale;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000';
  for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) if (qr.isDark(r, c)) ctx.fillRect((c + 4) * scale, (r + 4) * scale, scale, scale);
};
const attendanceCard = (act) => {
  const card = createElement('article', 'attendance-card');
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-label', `Código QR del registro de asistencia${act ? ` de ${act.name}` : ''}`);
  drawQr(canvas, regUrl(act?.id));
  const info = createElement('div');
  info.append(createElement('h4', '', act ? act.name : 'Registro de asistencia'), createElement('p', '', act ? [act.place, act.date, horaCO(act.time)].filter(Boolean).join(' · ') : 'Formato EV-CAL-FO-03'));
  const go = createElement('a', 'service-btn', 'Llenar el formato');
  go.href = regUrl(act?.id);
  info.append(go);
  card.append(canvas, info);
  return card;
};

// Servicios: un código QR por cada actividad con el registro abierto (o uno general).
(() => {
  const block = document.getElementById('attendance-block');
  if (window.SITE_STATIC) { block.hidden = true; return; }
  fetch('/api/actividades').then((r) => (r.ok ? r.json() : Promise.reject())).then((acts) => {
    document.getElementById('attendance-qrs').replaceChildren(...(acts.length ? acts.map(attendanceCard) : [attendanceCard(null)]));
    // Página de registro sin actividad: si hay actividades abiertas, se ofrece elegir una.
    if (!regActivity && acts.length) {
      const list = document.getElementById('reg-list');
      list.replaceChildren(createElement('p', '', 'Elija la actividad en la que participa:'), createElement('div', 'attendance-qrs'));
      list.lastChild.append(...acts.map(attendanceCard));
      list.hidden = false;
    }
  }).catch(() => {
    // Sin respuesta del servidor no se muestra el QR general, para no abrir el formato sin la actividad.
    document.getElementById('attendance-qrs').replaceChildren(createElement('p', 'pending', 'No se pudieron cargar las actividades. Recargue la página o pida al herbario el código QR de su actividad.'));
  });
})();

// Encabezado del formato con los datos de la actividad.
if (regActivity && !window.SITE_STATIC) {
  fetch(`/api/actividad/${regActivity}`)
    .then((r) => (r.ok ? r.json() : Promise.reject()))
    .then((act) => {
      const set = (id, v) => { document.getElementById(id).textContent = v || ''; };
      set('reg-act-name', act.name); set('reg-act-place', act.place); set('reg-act-date', act.date); set('reg-act-time', horaCO(act.time));
      set('reg-act-speaker', act.speaker); set('reg-act-obj', act.objective);
      set('reg-act-int', act.speakerType === 'Interno' ? 'X' : ''); set('reg-act-ext', act.speakerType === 'Externo' ? 'X' : '');
      if (act.closed) { document.getElementById('reg-closed').hidden = false; document.getElementById('register-form').hidden = true; }
    })
    .catch(() => {});
}

// Firma con el dedo o el ratón (opcional).
const signCanvas = document.getElementById('reg-sign');
let signed = false;
(() => {
  const ctx = signCanvas.getContext('2d');
  const fit = () => { const r = signCanvas.getBoundingClientRect(); if (r.width) { signCanvas.width = Math.round(r.width * 2); signCanvas.height = Math.round(r.height * 2); } ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.strokeStyle = '#0b2a6b'; signed = false; };
  let drawing = false;
  const pos = (e) => { const r = signCanvas.getBoundingClientRect(); return [(e.clientX - r.left) * (signCanvas.width / r.width), (e.clientY - r.top) * (signCanvas.height / r.height)]; };
  signCanvas.addEventListener('pointerdown', (e) => { if (!signCanvas.width || signCanvas.width < 50) fit(); drawing = true; signCanvas.setPointerCapture(e.pointerId); ctx.beginPath(); ctx.moveTo(...pos(e)); });
  signCanvas.addEventListener('pointermove', (e) => { if (!drawing) return; ctx.lineTo(...pos(e)); ctx.stroke(); signed = true; });
  signCanvas.addEventListener('pointerup', () => { drawing = false; });
  document.getElementById('reg-sign-clear').addEventListener('click', fit);
  window.addEventListener('resize', () => { if (!signed) fit(); });
  new MutationObserver(() => { if (!document.getElementById('registro').hidden) fit(); }).observe(document.getElementById('registro'), { attributes: true, attributeFilter: ['hidden'] });
  fit();
})();

document.getElementById('register-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const msg = document.getElementById('reg-msg');
  const say = (text, ok) => { msg.textContent = text; msg.classList.toggle('ok', Boolean(ok)); msg.hidden = !text; };
  const val = (id) => document.getElementById(id).value.trim();
  const radio = (name) => (document.querySelector(`#register-form input[name="${name}"]:checked`) || {}).value || '';
  const body = {
    firstName: val('reg-first'), lastName: val('reg-last'), documentId: val('reg-doc').replace(/\s/g, ''), entity: val('reg-entity'),
    email: val('reg-email'), phone: val('reg-phone'), attendeeType: radio('attendeeType'), consent: radio('consent'),
    activityId: regActivity || null, signature: signed ? signCanvas.toDataURL('image/png') : '',
  };
  if (body.firstName.length < 2) return say('Escriba sus nombres.');
  if (body.lastName.length < 2) return say('Escriba sus apellidos.');
  if (!/^[A-Za-z0-9.-]{4,20}$/.test(body.documentId)) return say('Escriba su número de documento de identidad.');
  if (body.entity.length < 2) return say('Escriba su entidad, dependencia o programa académico.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) return say('Escriba un correo electrónico válido.');
  if (!body.consent) return say('Marque SI o NO en «¿Autoriza el tratamiento de datos personales y uso de la imagen?».');
  if (!body.attendeeType) return say('Marque su tipo de asistente.');
  if (body.signature.length > 120000) return say('La firma es demasiado grande. Bórrela y firme de nuevo.');
  if (window.SITE_STATIC) {
    const text = Object.entries({ Nombres: body.firstName, Apellidos: body.lastName, Documento: body.documentId, Entidad: body.entity, Correo: body.email, Teléfono: body.phone, 'Tipo de asistente': body.attendeeType, 'Autoriza datos': body.consent }).map(([k, v]) => `${k}: ${v}`).join('\n');
    window.location.href = `mailto:herbario@usco.edu.co?subject=${encodeURIComponent('Registro de asistencia')}&body=${encodeURIComponent(text)}`;
    return say('Se abrió su programa de correo para enviar el registro.', true);
  }
  const send = document.getElementById('reg-send');
  send.disabled = true;
  try {
    const response = await fetch('/api/registro', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'herbario' }, body: JSON.stringify(body) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'No se pudo guardar el registro.');
    event.target.reset();
    document.getElementById('reg-sign-clear').click();
    say(`¡Asistencia guardada! Gracias, ${body.firstName}. El formato quedó listo para la siguiente persona.`, true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  } catch (error) {
    say(error.message);
  } finally {
    send.disabled = false;
  }
});

// Contador de visitantes: una visita por sesión del navegador y un código anónimo por navegador para contar personas.
// El código es un número al azar guardado en este navegador; no contiene datos personales.
(() => {
  if (window.SITE_STATIC) return;
  // Cada carga de página (recargas incluidas) suma una página vista; la primera de la sesión es además una visita.
  let vid = '';
  let newVisit = true;
  try {
    vid = localStorage.getItem('surcoVisitante') || '';
    if (!/^[a-f0-9]{24}$/.test(vid)) {
      vid = [...crypto.getRandomValues(new Uint8Array(12))].map((x) => x.toString(16).padStart(2, '0')).join('');
      localStorage.setItem('surcoVisitante', vid);
    }
    newVisit = !sessionStorage.getItem('surcoVisita');
    sessionStorage.setItem('surcoVisita', '1');
  } catch { /* sin almacenamiento: se cuenta sin código */ }
  // Brave se presenta como Chrome; se reconoce por navigator.brave.
  let browser = '';
  const send = (nueva) => fetch('/api/visita', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'herbario' }, body: JSON.stringify({ vid, browser, newVisit: nueva, path: window.location.pathname }), keepalive: true }).catch(() => {});
  Promise.resolve(navigator.brave?.isBrave?.()).then((b) => { browser = b ? 'Brave' : ''; }, () => {}).then(() => send(newVisit));
  // Las secciones abiertas desde el menú (sin recargar) también cuentan como páginas vistas.
  let lastPath = window.location.pathname;
  window.addEventListener('herbario:vista', () => { if (window.location.pathname !== lastPath) { lastPath = window.location.pathname; send(false); } });
})();
window.addEventListener('popstate', () => { showView(); window.dispatchEvent(new Event('herbario:vista')); });
applySiteData();
renderTheses();
renderPublications();
renderLibrary();
renderStats();
renderResults();
showView();
