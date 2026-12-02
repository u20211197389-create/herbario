'use strict';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) n[k] = v;
  }
  n.append(...kids.flat().filter((x) => x != null));
  return n;
};

const api = async (method, path, body, raw) => {
  const opts = { method, headers: { 'X-Requested-With': 'admin' }, credentials: 'same-origin' };
  if (raw) { opts.body = raw; opts.headers['Content-Type'] = 'application/octet-stream'; }
  else if (body !== undefined) { opts.body = JSON.stringify(body); opts.headers['Content-Type'] = 'application/json'; }
  const res = await fetch(path, opts);
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== '/api/login') { showLogin(); throw new Error('Sesión expirada.'); }
  if (!res.ok) throw new Error(data.error || 'Error en la solicitud.');
  return data;
};

let toastTimer;
const toast = (msg, isError) => {
  const t = $('toast');
  t.textContent = msg;
  t.className = isError ? 'toast err' : 'toast';
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 4500);
};
const fail = (e) => toast(e.message, true);

// Definición de las secciones y sus campos.
const F = (name, label, extra = {}) => ({ name, label, ...extra });
const SECTIONS = {
  specimens: {
    title: 'Especímenes', singular: 'espécimen', key: 'catalogNumber',
    hint: 'Registros de la colección. El número de catálogo es único; al importar un CSV, los existentes se actualizan. En «Importar CSV» puedes elegir también las fotos (archivos llamados con el número de catálogo, por ejemplo 16513.jpg) y se asignan solas.',
    columns: ['catalogNumber', 'scientificName', 'family', 'department', 'collectedAt', 'isType'],
    fields: [
      F('catalogNumber', 'Número de catálogo', { required: true, lockOnEdit: true }), F('collectionNumber', 'Número de colecta'),
      F('scientificName', 'Nombre científico', { required: true }), F('authorship', 'Autoría'), F('identification', 'Identificación'),
      F('rank', 'Rango', { options: ['Especie', 'Género', 'Familia', 'Subespecie', 'Variedad'] }), F('family', 'Familia'), F('genus', 'Género'),
      F('commonName', 'Nombre común'), F('habit', 'Hábito'), F('reproductiveCondition', 'Condición reproductiva'),
      F('country', 'País'), F('department', 'Departamento'), F('municipality', 'Municipio'), F('locality', 'Localidad', { wide: true }),
      F('habitat', 'Hábitat', { wide: true }), F('collectedAt', 'Fecha de colecta (AAAA-MM-DD)'), F('collectors', 'Colectores'),
      F('identifiedBy', 'Identificado por'), F('originalLatitude', 'Latitud'), F('originalLongitude', 'Longitud'),
      F('minAltitude', 'Altitud mínima (m)'), F('maxAltitude', 'Altitud máxima (m)'),
      F('isType', 'Es ejemplar tipo', { type: 'bool' }), F('image', 'Imagen del espécimen', { type: 'image', wide: true }), F('hideImage', 'Ocultar foto al público', { type: 'bool' }),
    ],
  },
  publications: {
    title: 'Novedades', singular: 'novedad', nuevo: 'Nueva', este: 'esta', key: 'id',
    hint: 'Aparecen en la página pública «Novedades» (Servicios → Ver novedades).',
    columns: ['name', 'url', 'description'],
    fields: [F('name', 'Nombre', { required: true, wide: true }), F('url', 'Enlace (https://…)', { wide: true }),
      F('description', 'Descripción', { type: 'area', wide: true }), F('image', 'Portada', { type: 'image', wide: true })],
  },
  library: {
    title: 'Biblioteca', singular: 'libro', key: 'id',
    hint: 'Catálogo bibliográfico. Autores secundarios y materias se separan con comas.',
    columns: ['title', 'author', 'publisher', 'year', 'format', 'status'],
    fields: [F('title', 'Título', { required: true, wide: true }), F('author', 'Autor'), F('publisher', 'Editorial'), F('year', 'Año'),
      F('edition', 'Edición'), F('format', 'Formato', { options: ['', 'Libro', 'Revista', 'Artículo', 'Tesis', 'Mapa', 'Otro'] }),
      F('location', 'Ubicación'), F('status', 'Estado', { options: ['', 'Disponible', 'Prestado', 'Solo consulta'] }), F('language', 'Idioma'),
      F('contributors', 'Colaboradores (separados por comas)', { wide: true }), F('subjects', 'Materias (separadas por comas)', { wide: true }),
      F('available', 'Disponibilidad (texto)', { wide: true })],
  },
  members: {
    title: 'Integrantes', singular: 'integrante', key: 'id',
    hint: 'Aparecen en «Acerca», ordenados por la posición: los actuales en «Integrantes del herbario» y los marcados como «Integrante anterior» en «Integrantes anteriores», con su período. Marque «Ocultar al público» para quitar a alguien del sitio sin borrarlo (por ejemplo, los perfiles rotativos de auxiliares y estudiantes).',
    columns: ['position', 'role', 'name', 'former', 'period', 'hidden'],
    fields: [F('role', 'Cargo', { required: true }), F('name', 'Nombre'), F('position', 'Posición (1, 2, 3…)', { type: 'int' }),
      F('functionText', 'Función', { type: 'area', wide: true }), F('photo', 'Foto', { type: 'image', wide: true }),
      F('former', 'Integrante anterior (ya no hace parte del herbario)', { type: 'bool' }), F('period', 'Período (por ejemplo 1995–2008)'),
      F('hidden', 'Ocultar al público', { type: 'bool' })],
  },
  theses: {
    title: 'Repositorio de tesis', singular: 'trabajo de grado', key: 'id',
    hint: 'Aparecen en la página pública «Repositorio de tesis» (Servicios → Ver las tesis). El documento puede ser un PDF subido aquí (máximo 8 MB) o un enlace al repositorio institucional.',
    columns: ['year', 'title', 'author', 'program'],
    fields: [F('title', 'Título', { required: true, wide: true }), F('author', 'Autor(es)'), F('year', 'Año'),
      F('program', 'Programa académico'), F('level', 'Nivel', { options: ['', 'Pregrado', 'Especialización', 'Maestría', 'Doctorado'] }),
      F('advisor', 'Director(a)'), F('abstract', 'Resumen', { type: 'area', wide: true, max: 3000 }),
      F('keywords', 'Palabras clave (separadas por comas)', { wide: true }), F('file', 'Documento (PDF o enlace)', { type: 'file', wide: true })],
  },
  activities: {
    title: 'Actividades', singular: 'actividad', nuevo: 'Nueva', este: 'esta', key: 'id',
    hint: 'Cada actividad o evento tiene su código QR y su formato EV-CAL-FO-03.',
    columns: ['date', 'name', 'place'],
    fields: [F('name', 'Nombre de la actividad y/o evento', { required: true, wide: true }), F('objective', 'Objetivo de la actividad y/o evento', { type: 'area', wide: true }),
      F('speaker', 'Nombre del expositor'), F('speakerType', 'Expositor', { options: ['Interno', 'Externo'] }),
      F('place', 'Lugar'), F('date', 'Fecha', { type: 'date' }), F('time', 'Hora', { type: 'time' }),
      F('closed', 'Cerrar el registro (el QR deja de recibir asistentes)', { type: 'bool', wide: true })],
  },
};

// CSV mínimo (comillas, saltos de línea y delimitador , o ;).
const parseCsv = (text) => {
  const clean = text.replace(/^\uFEFF/, '');
  const first = clean.split(/\r?\n/, 1)[0];
  const delim = (first.match(/;/g) || []).length > (first.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < clean.length; i += 1) {
    const c = clean[i];
    if (q) {
      if (c === '"' && clean[i + 1] === '"') { cell += '"'; i += 1; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && clean[i + 1] === '\n') i += 1; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...data] = rows.filter((r) => r.some((x) => x.trim()));
  if (!head) return [];
  const keys = head.map((h) => h.trim());
  return data.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? '').trim()])));
};

const csvCell = (v) => (/[",\n;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const download = (name, content) => {
  const a = el('a', { href: URL.createObjectURL(new Blob(['\uFEFF', content], { type: 'text/csv;charset=utf-8' })), download: name });
  document.body.append(a); a.click(); a.remove();
};

const editor = $('editor');
const editorForm = $('editor-form');

const MAX_IMAGE_BYTES = 1_100_000;
// Las imágenes grandes se reducen en el navegador para respetar el límite de almacenamiento del servidor.
const shrinkImage = async (file) => {
  if (file.size <= MAX_IMAGE_BYTES) return file.arrayBuffer();
  const bitmap = await createImageBitmap(file);
  let scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
  for (let quality = 0.85; quality > 0.3; quality -= 0.1) {
    const canvas = el('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (blob && blob.size <= MAX_IMAGE_BYTES) return blob.arrayBuffer();
    scale *= 0.85;
  }
  throw new Error('No se pudo reducir la imagen lo suficiente.');
};

const imageField = (field, value) => {
  const input = el('input', { name: field.name, value: value || '', maxLength: 500, placeholder: '/uploads/… o https://…' });
  const preview = el('img', { class: 'image-preview', alt: 'Vista previa de la imagen', hidden: !value, src: value || '' });
  input.addEventListener('change', () => { preview.src = input.value; preview.hidden = !input.value; });
  preview.addEventListener('click', () => window.open(preview.src, '_blank', 'noopener'));
  const file = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', onchange: async () => {
    const f = file.files[0];
    if (!f) return;
    try {
      const { url } = await api('POST', '/api/admin/upload', undefined, await shrinkImage(f));
      input.value = url; preview.src = url; preview.hidden = false;
    } catch (e) { fail(e); }
  } });
  return el('div', { class: 'wide image-field' }, el('label', {}, field.label, input), file, preview);
};

// Documento PDF: se sube tal cual (sin reducir) o se pega un enlace.
const fileField = (field, value) => {
  const input = el('input', { name: field.name, value: value || '', maxLength: 500, placeholder: '/uploads/… o https://…' });
  const open = el('a', { href: value || '#', target: '_blank', rel: 'noopener', hidden: !value }, 'Abrir documento');
  input.addEventListener('change', () => { open.href = input.value; open.hidden = !input.value; });
  const file = el('input', { type: 'file', accept: 'application/pdf', onchange: async () => {
    const f = file.files[0];
    if (!f) return;
    try {
      if (f.size > 8 * 1024 * 1024) throw new Error('El PDF supera 8 MB. Comprímalo o use un enlace al repositorio institucional.');
      toast('Subiendo documento…');
      const { url } = await api('POST', '/api/admin/upload', undefined, await f.arrayBuffer());
      input.value = url; open.href = url; open.hidden = false; toast('Documento subido. Pulse «Guardar».');
    } catch (e) { fail(e); }
  } });
  return el('div', { class: 'wide image-field' }, el('label', {}, field.label, input), file, open);
};

// Convierte «9:00 a. m.» o «14:30» al formato HH:MM del selector de hora.
const horaCO = (v) => { const m = String(v || '').match(/^(\d{2}):(\d{2})$/); if (!m) return v || ''; const h = Number(m[1]); return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'a. m.' : 'p. m.'}`; };
const toTime24 = (v) => {
  const m = String(v || '').trim().toLowerCase().match(/^(\d{1,2})(?::(\d{2}))?\s*(a\.?\s*m\.?|p\.?\s*m\.?)?$/);
  if (!m) return '';
  let h = Number(m[1]); const min = m[2] || '00';
  if (m[3] && m[3].startsWith('p') && h < 12) h += 12;
  if (m[3] && m[3].startsWith('a') && h === 12) h = 0;
  return h < 24 && Number(min) < 60 ? `${String(h).padStart(2, '0')}:${min}` : '';
};

const openForm = (section, record, onSaved) => {
  const editing = Boolean(record);
  const inputs = {};
  const grid = el('div', { class: 'grid' });
  for (const f of section.fields) {
    const v = record ? record[f.name] : '';
    let node;
    if (f.type === 'image') { grid.append(imageField(f, v)); inputs[f.name] = () => grid.querySelector(`[name="${f.name}"]`).value; continue; }
    if (f.type === 'file') { grid.append(fileField(f, v)); inputs[f.name] = () => grid.querySelector(`[name="${f.name}"]`).value; continue; }
    if (f.type === 'bool') {
      const cb = el('input', { type: 'checkbox', name: f.name, checked: Boolean(v) });
      node = el('label', { class: 'check' }, cb, f.label); inputs[f.name] = () => cb.checked;
    } else {
      let inp;
      if (f.options) {
        inp = el('select', { name: f.name }, ...(f.options.includes(v) || !v ? f.options : [v, ...f.options]).map((o) => el('option', { value: o, textContent: o || '—' })));
        inp.value = v || f.options[0];
      } else if (f.type === 'area') inp = el('textarea', { name: f.name, value: v ?? '', maxLength: f.max || 1000 });
      else if (f.type === 'date') inp = el('input', { name: f.name, type: 'date', value: /^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : '' });
      else if (f.type === 'time') inp = el('input', { name: f.name, type: 'time', value: toTime24(v) });
      else inp = el('input', { name: f.name, value: v ?? '', type: f.type === 'int' ? 'number' : 'text', maxLength: 500, required: f.required, readOnly: editing && f.lockOnEdit });
      node = el('label', { class: f.wide ? 'wide' : '' }, f.label, inp); inputs[f.name] = () => inp.value;
    }
    if (f.wide && f.type === 'bool') node.classList.add('wide');
    grid.append(node);
  }
  const error = el('p', { class: 'error', role: 'alert' });
  editorForm.replaceChildren(
    el('h3', {}, `${editing ? 'Editar' : section.nuevo || 'Nuevo'} ${section.singular}`), grid, error,
    el('div', { class: 'row' },
      el('button', { class: 'btn ghost', type: 'button', onclick: () => editor.close() }, 'Cancelar'),
      el('button', { class: 'btn', type: 'submit' }, 'Guardar')),
  );
  editorForm.onsubmit = async (ev) => {
    ev.preventDefault();
    const body = Object.fromEntries(section.fields.map((f) => [f.name, inputs[f.name]()]));
    try {
      if (editing) await api('PUT', `/api/admin/${section.entity}/${encodeURIComponent(record[section.key])}`, body);
      else await api('POST', `/api/admin/${section.entity}`, body);
      editor.close(); toast('Guardado.'); onSaved();
    } catch (e) { error.textContent = e.message; }
  };
  editor.showModal();
};

const renderEntity = async (entity) => {
  const section = { ...SECTIONS[entity], entity };
  const panel = $('panel');
  const rows = await api('GET', `/api/admin/${entity}`);
  const search = el('input', { type: 'search', placeholder: 'Buscar…', 'aria-label': 'Buscar' });
  const body = el('tbody');
  const canEdit = canEditEntity(entity);
  const canDelete = canDeleteEntity(entity);
  const label = (name) => section.fields.find((f) => f.name === name)?.label || name;
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    const shown = rows.filter((r) => !q || Object.values(r).join(' ').toLowerCase().includes(q));
    body.replaceChildren(...shown.map((r) => {
      const actions = [];
      if (canEdit) actions.push(el('button', { class: 'btn small ghost', type: 'button', onclick: () => openForm(section, r, () => renderEntity(entity).catch(fail)) }, 'Editar'));
      if (canDelete) actions.push(el('button', { class: 'btn small danger', type: 'button', onclick: async () => {
        if (!confirm(`¿Eliminar ${section.este || 'este'} ${section.singular}? Esta acción no se puede deshacer.`)) return;
        try { await api('DELETE', `/api/admin/${entity}/${encodeURIComponent(r[section.key])}`); toast('Eliminado.'); renderEntity(entity).catch(fail); } catch (e) { fail(e); }
      } }, 'Eliminar'));
      return el('tr', {},
        ...section.columns.map((c) => el('td', {}, section.fields.find((f) => f.name === c)?.type === 'bool' ? (r[c] ? 'Sí' : '') : String(r[c] ?? ''))),
        el('td', { class: 'actions' }, ...actions));
    }));
    if (!shown.length) body.replaceChildren(el('tr', {}, el('td', { colSpan: section.columns.length + 1, class: 'empty' }, 'Sin registros.')));
    count.textContent = `${shown.length} de ${rows.length}`;
  };
  const count = el('span', { class: 'hint' });
  search.addEventListener('input', draw);

  const importInput = el('input', { type: 'file', accept: entity === 'specimens' ? '.csv,text/csv,image/*' : '.csv,text/csv', multiple: entity === 'specimens', hidden: true, onchange: async () => {
    const files = [...importInput.files];
    importInput.value = '';
    if (!files.length) return;
    try {
      const csv = files.find((f) => /\.csv$/i.test(f.name) || f.type === 'text/csv');
      const photos = files.filter((f) => f !== csv && f.type.startsWith('image/'));
      const parsed = csv ? parseCsv(await csv.text()) : [];
      if (!parsed.length && !photos.length) throw new Error('Selecciona un CSV con filas o fotos nombradas con el número de catálogo.');
      const notes = [];
      const known = new Set(rows.map((r) => String(r.catalogNumber)));
      parsed.forEach((r) => known.add(String(r.catalogNumber ?? '').trim()));
      for (const photo of photos) {
        const code = photo.name.replace(/\.[^.]+$/, '').trim();
        if (!known.has(code)) { notes.push(`Foto ${photo.name}: no hay un espécimen con número de catálogo ${code}.`); continue; }
        try {
          const { url } = await api('POST', '/api/admin/upload', undefined, await shrinkImage(photo));
          const row = parsed.find((r) => String(r.catalogNumber ?? '').trim() === code);
          if (row) row.image = url; else parsed.push({ catalogNumber: code, image: url });
        } catch (e) { notes.push(`Foto ${photo.name}: ${e.message}`); }
      }
      const r = parsed.length ? await api('POST', `/api/admin/${entity}/bulk`, { rows: parsed }) : { created: 0, updated: 0, errors: [] };
      const withPhoto = photos.length - notes.filter((n) => n.startsWith('Foto')).length;
      const summary = `Creados: ${r.created}. Actualizados: ${r.updated}.${photos.length ? ` Fotos asignadas: ${withPhoto}.` : ''}${[...r.errors, ...notes].length ? `\nAvisos:\n${[...r.errors, ...notes].join('\n')}` : ''}`
      toast('Importación terminada.'); await renderEntity(entity);
      const shown = panel.querySelector('pre.log');
      if (shown) { shown.textContent = summary; shown.hidden = false; }
    } catch (e) { fail(e); }
  } });
  const log = el('pre', { class: 'log', hidden: true });
  const names = section.fields.map((f) => f.name);
  const toolbar = [search];
  if (canEdit) {
    toolbar.push(el('button', { class: 'btn', type: 'button', onclick: () => openForm(section, null, () => renderEntity(entity).catch(fail)) }, `+ ${section.nuevo || 'Nuevo'} ${section.singular}`));
    toolbar.push(el('button', { class: 'btn ghost', type: 'button', onclick: () => importInput.click() }, 'Importar CSV'));
  }
  toolbar.push(
    el('button', { class: 'btn ghost', type: 'button', onclick: () => download(`${entity}-plantilla.csv`, `${names.join(',')}\n`) }, 'Plantilla CSV'),
    el('button', { class: 'btn ghost', type: 'button', onclick: () => download(`${entity}.csv`, [names.join(','), ...rows.map((r) => names.map((n) => csvCell(String(r[n] ?? ''))).join(','))].join('\n')) }, 'Exportar CSV'),
    importInput, count);
  panel.replaceChildren(
    el('h2', {}, section.title), el('p', { class: 'hint' }, section.hint),
    el('div', { class: 'toolbar' }, ...toolbar),
    el('div', { class: 'table-wrap' }, el('table', {}, el('thead', {}, el('tr', {}, ...section.columns.map((c) => el('th', {}, label(c))), el('th', {}, ''))), body)),
    log,
  );
  draw();
};

const ABOUT_FIELDS = [
  ['aboutIntro', 'Presentación (Acerca del Herbario SURCO)', 'area'],
  ['staffImages', 'Fotos giratorias del personal', 'gallery'],
  ['mission', 'Misión', 'area'], ['vision', 'Visión', 'area'],
  ['history', 'Reseña histórica', 'area'], ['terms', 'Términos de uso', 'area'],
];
const CONTACT_FIELDS = [
  ['contactName', 'Persona de contacto (nombre)', 'text'], ['contactRole', 'Cargo', 'text'], ['contactEmail', 'Correo electrónico', 'text'],
  ['address', 'Dirección', 'text'], ['mapLink', 'Mapa', 'map'],
];

// Galería editable (fotos del tour o del personal): agregar, quitar y ordenar.
const galleryField = (images, emptyText) => {
  const grid = el('div', { class: 'tour-admin-grid' });
  const draw = () => {
    grid.replaceChildren(...images.map((src, i) => el('figure', {},
      el('img', { src, alt: `Foto ${i + 1}`, loading: 'lazy' }),
      isAdmin() ? el('div', { class: 'tour-admin-actions' },
        el('button', { class: 'btn small', type: 'button', title: 'Mover antes', disabled: i === 0, onclick: () => { [images[i - 1], images[i]] = [images[i], images[i - 1]]; draw(); } }, '←'),
        el('button', { class: 'btn small', type: 'button', title: 'Mover después', disabled: i === images.length - 1, onclick: () => { [images[i + 1], images[i]] = [images[i], images[i + 1]]; draw(); } }, '→'),
        el('button', { class: 'btn small danger', type: 'button', onclick: () => { images.splice(i, 1); draw(); } }, 'Eliminar')) : null)));
    if (!images.length) grid.append(el('p', { class: 'hint' }, emptyText));
  };
  const file = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', multiple: true, disabled: !isAdmin(), onchange: async () => {
    try {
      for (const f of file.files) {
        const { url } = await api('POST', '/api/admin/upload', undefined, await shrinkImage(f));
        images.push(url);
      }
      draw();
    } catch (e) { fail(e); }
    file.value = '';
  } });
  draw();
  return { wrap: el('div', {}, grid, el('label', {}, 'Agregar imágenes', file)), get: () => images.join('\n') };
};

// Texto de la página pública con párrafos (<p>) y subtítulos (<h4>) convertido al formato del panel.
const nodeToText = (n) => (n.querySelector('p, h4, blockquote')
  ? [...n.children].map((c) => (c.tagName === 'H4' ? '## ' : c.tagName === 'BLOCKQUOTE' ? '> ' : '') + c.textContent.trim().replace(/\s+/g, ' ')).join('\n\n')
  : n.textContent.trim());

const mapPreviewSrc = (value) => {
  const v = (value || '').trim() || 'Universidad Surcolombiana sede Neiva';
  const embed = (q) => `https://maps.google.com/maps?q=${encodeURIComponent(q)}&z=16&output=embed`;
  if (!/^https?:/i.test(v)) return embed(v);
  try {
    const url = new URL(v);
    if (!/^(www\.|maps\.)?google\.com$/.test(url.hostname) || !url.pathname.startsWith('/maps')) return '';
    if (url.pathname.startsWith('/maps/embed')) return v;
    const place = url.pathname.match(/\/maps\/place\/([^/]+)/);
    const coords = url.pathname.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
    const q = url.searchParams.get('q') || url.searchParams.get('query') || (place && decodeURIComponent(place[1].replace(/\+/g, ' '))) || (coords && `${coords[1]},${coords[2]}`);
    return q ? embed(q) : '';
  } catch { return ''; }
};
const mapField = (key, label, value) => {
  const input = el('input', { value: value && value !== '-' ? value : '', maxLength: 500, placeholder: 'Nombre del lugar o enlace de Google Maps' });
  const hidden = el('p', { class: 'hint' }, 'El mapa está oculto en la página «Contacto».');
  const frame = el('iframe', { class: 'map-preview', title: 'Vista previa del mapa', referrerpolicy: 'no-referrer-when-downgrade' });
  const state = { off: value === '-' };
  const sync = () => {
    const src = state.off ? '' : mapPreviewSrc(input.value);
    frame.hidden = !src; hidden.hidden = !state.off;
    if (src && frame.src !== src) frame.src = src;
    if (!state.off && !src) toast('Ese enlace no se reconoce: use un enlace largo de google.com/maps o escriba el nombre del lugar.');
  };
  input.addEventListener('change', () => { state.off = false; sync(); });
  // Sugerencias de lugares mientras se escribe (si hay varios con el mismo nombre, se elige uno).
  const list = el('ul', { class: 'place-list', hidden: true });
  let timer; let seq = 0;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 3 || /^https?:/i.test(q)) { list.hidden = true; return; }
    timer = setTimeout(async () => {
      const mine = ++seq;
      try {
        const places = await api('GET', `/api/admin/places?q=${encodeURIComponent(q)}`);
        if (mine !== seq) return;
        list.replaceChildren(...(places.length ? places.map((p) => el('li', {}, el('button', { type: 'button', onclick: () => {
          input.value = `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lon}`;
          list.hidden = true; state.off = false; sync();
          toast('Lugar seleccionado. Pulse «Guardar» para publicarlo.');
        } }, p.name))) : [el('li', { class: 'hint' }, 'Sin resultados. Pruebe con otro nombre o agregue la ciudad.')]));
        list.hidden = false;
      } catch { list.hidden = true; }
    }, 450);
  });
  const wrap = el('div', { class: 'map-field' },
    el('label', {}, label, input), list,
    el('p', { class: 'hint' }, 'Escriba el nombre del lugar y elija uno de la lista, o pegue un enlace de Google Maps (google.com/maps…). Vacío = mapa de la Universidad. Los enlaces cortos (maps.app.goo.gl) no funcionan: ábralo y copie la dirección larga.'),
    el('div', { class: 'row' },
      el('button', { class: 'btn small', type: 'button', onclick: () => { state.off = false; input.value = ''; sync(); } }, 'Restablecer mapa original'),
      el('button', { class: 'btn small danger', type: 'button', onclick: () => { state.off = true; sync(); } }, 'Quitar mapa')),
    hidden, frame);
  sync();
  return { wrap, get: () => (state.off ? '-' : input.value.trim()) };
};// Cada formulario guarda solo sus propios campos; el servidor no toca los demás.
const renderSettings = (title, hint, fields, extra) => async () => {
  const data = await api('GET', '/api/admin/settings');
  if (fields.some(([k]) => !data[k])) {
    // Los campos vacíos se rellenan con el texto que el sitio público muestra por defecto.
    try {
      const doc = new DOMParser().parseFromString(await (await fetch('/')).text(), 'text/html');
      for (const [k] of fields) {
        const n = doc.querySelector('[data-setting="' + k + '"]');
        if (!data[k] && n && !n.classList.contains('pending')) data[k] = nodeToText(n);
      }
    } catch { /* se deja vacío */ }
  }
  if (!isAdmin()) {
    const cards = fields.filter(([, , type]) => type !== 'gallery').map(([key, label]) => el('div', { class: 'card' }, el('h3', {}, label), el('p', { class: 'pre' }, data[key] || 'Sin información.')));
    $('panel').replaceChildren(el('h2', {}, title), el('p', { class: 'hint' }, hint), extra ? extra() : '', ...cards);
    return;
  }
  const inputs = {};
  const form = el('form', { class: 'card' });
  for (const [key, label, type] of fields) {
    if (type === 'map') { const m = mapField(key, label, data[key]); form.append(m.wrap); inputs[key] = m.get; continue; }
    if (type === 'image') { form.append(imageField({ name: key, label }, data[key])); inputs[key] = () => form.querySelector(`[name="${key}"]`).value; continue; }
    if (type === 'gallery') {
      const g = galleryField((data[key] || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean), 'Sin fotos: el carrusel no aparece en la página pública.');
      form.append(el('div', { class: 'gallery-field' }, el('h3', {}, label), el('p', { class: 'hint' }, 'Se muestran como fotos giratorias en «Acerca», igual que en el Tour científico. Agregue, quite u ordene las fotos y pulse «Guardar».'), g.wrap));
      inputs[key] = g.get; continue;
    }
    const inp = type === 'area' ? el('textarea', { value: data[key] || '', maxLength: 6000, rows: 8 }) : el('input', { value: data[key] || '', maxLength: 500 });
    form.append(el('label', {}, label, inp)); inputs[key] = () => inp.value;
  }
  if (fields.some(([, , type]) => type === 'area')) form.prepend(el('p', { class: 'hint' }, 'En los textos largos, separe los párrafos con una línea en blanco. Una línea que empiece con «## » es un subtítulo y una que empiece con «> » es un recuadro destacado.'));
  form.append(el('div', { class: 'row' }, el('button', { class: 'btn', type: 'submit' }, 'Guardar')));
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    try { await api('PUT', '/api/admin/settings', Object.fromEntries(fields.map(([k]) => [k, inputs[k]()]))); toast('Guardado.'); } catch (e) { fail(e); }
  };
  $('panel').replaceChildren(el('h2', {}, title), el('p', { class: 'hint' }, hint), extra ? extra() : '', form);
};
const isCoord = (v) => /^\s*-?\d+(?:[.,]\d+)?\s*°/.test(v || '') || /^-?\d+[.,]\d+$/.test((v || '').trim());
const renderCifras = async () => {
  const [rows, visits] = await Promise.all([api('GET', '/api/admin/specimens'), api('GET', '/api/admin/visitas').catch(() => null)]);
  const pct = (n) => (rows.length ? `${Math.round((n / rows.length) * 100)}%` : '0%');
  const distinct = (k) => new Set(rows.map((r) => r[k]).filter(Boolean)).size;
  const stat = (n, label) => el('div', { class: 'stat' }, el('b', {}, String(n)), label);
  $('panel').replaceChildren(el('h2', {}, 'Cifras'),
    el('p', { class: 'hint' }, 'Las cifras públicas se calculan solas a partir de los especímenes; no se editan a mano. Para cambiarlas, agregue, edite o elimine especímenes (por ejemplo, marque «Es ejemplar tipo»).'),
    el('div', { class: 'stats' },
      stat(rows.length, 'Registros'), stat(distinct('family'), 'Familias'), stat(distinct('genus'), 'Géneros'),
      stat(distinct('scientificName'), 'Nombres científicos'), stat(rows.filter((r) => r.isType).length, 'Ejemplares tipo'),
      stat(pct(rows.filter((r) => r.rank === 'Especie').length), 'Determinados'),
      stat(pct(rows.filter((r) => isCoord(r.originalLatitude) && isCoord(r.originalLongitude)).length), 'Georreferenciados')),
    visits ? visitsCard(visits) : '');
};

// Nombre de una sección del sitio a partir de su ruta («ejemplar/10999» → «Ficha del ejemplar 10999»).
const PAGE_NAMES = { inicio: 'Inicio', especimenes: 'Especímenes', 'busqueda-avanzada': 'Búsqueda avanzada', acerca: 'Acerca', coleccion: 'Colección', cifras: 'Cifras', servicios: 'Servicios',
  biblioteca: 'Biblioteca', publicaciones: 'Novedades', contacto: 'Contacto', 'tour-cientifico': 'Tour científico', 'consulta-coleccion': 'Normas de consulta', apoyo: 'Apoyo a la colección', tesis: 'Repositorio de tesis', registro: 'Registro de asistencia' };
const pageName = (p) => {
  const [a, b] = String(p).split('/');
  if (a === 'ejemplar' && b) return `Ficha del ejemplar ${b}`;
  if (a === 'biblioteca' && b) return `Ficha de la biblioteca n.º ${b}`;
  if (a === 'publicaciones' && b) return `Ficha de novedad n.º ${b}`;
  return PAGE_NAMES[a] || p;
};
const visitorName = (t) => (t.number ? `Visitante n.º ${t.number}` : `Visitante ${String(t.code).slice(0, 8)}`);

// Ventana con la información de un visitante: resumen, historial por día y secciones que vio.
const showVisitor = async (code) => {
  try {
    const v = await api('GET', `/api/admin/visitantes/${code.toLowerCase()}`);
    const visits = v.days.reduce((a, d) => a + d.visits, 0);
    const views = v.days.reduce((a, d) => a + Math.max(d.views || 0, d.visits || 0), 0);
    const first = v.days[v.days.length - 1].day; const last = v.days[0].day;
    const row = (label, value) => el('div', { class: 'att-row' }, el('dt', {}, label), el('dd', {}, value || '—'));
    const table = (head, rows) => el('div', { class: 'table-wrap' }, el('table', {}, el('thead', {}, el('tr', {}, ...head.map((h) => el('th', {}, h)))), el('tbody', {}, ...rows)));
    editorForm.onsubmit = (ev) => { ev.preventDefault(); editor.close(); };
    editorForm.replaceChildren(
      el('h3', {}, visitorName(v)),
      el('p', { class: 'hint' }, 'Visitante anónimo del sitio público: no se guardan nombres ni datos personales.'),
      el('div', { class: 'att-card' }, el('h4', {}, 'Resumen'), el('dl', {},
        row('Dispositivo', v.device), row('Código anónimo', v.code), row('Primera visita', first), row('Última visita', last),
        row('Visitas', String(visits)), row('Páginas vistas', String(views)), row('Días distintos', String(v.days.length)),
        row('Promedio', `${Math.round((views / Math.max(1, visits)) * 10) / 10} páginas por visita`))),
      el('div', { class: 'att-card' }, el('h4', {}, 'Secciones que vio'),
        v.pages.length ? table(['Sección', 'Veces', 'Última vez'], v.pages.map((p) => el('tr', {}, el('td', {}, pageName(p.path)), el('td', {}, String(p.count)), el('td', {}, p.last))))
          : el('p', { class: 'hint' }, 'Sin datos: las secciones se registran desde esta versión del contador.')),
      el('div', { class: 'att-card' }, el('h4', {}, 'Historial por día'),
        table(['Día', 'Visitas', 'Páginas vistas'], v.days.map((d) => el('tr', {}, el('td', {}, d.day), el('td', {}, String(d.visits)), el('td', {}, String(Math.max(d.views || 0, d.visits || 0))))))),
      el('div', { class: 'row' }, el('button', { class: 'btn', type: 'submit' }, 'Cerrar')));
    editor.showModal();
  } catch (e) { fail(e); }
};

// Ventana con todos los visitantes (los más recientes primero).
const showAllVisitors = async () => {
  try {
    const all = await api('GET', '/api/admin/visitantes');
    const search = el('input', { type: 'search', placeholder: 'Buscar por número, dispositivo o fecha…' });
    const body = el('tbody');
    const draw = () => {
      const q = search.value.trim().toLowerCase();
      const rows = all.filter((t) => !q || `${visitorName(t)} ${t.device} ${t.first} ${t.last}`.toLowerCase().includes(q));
      body.replaceChildren(...rows.map((t) => el('tr', { class: 'clickable', onclick: () => showVisitor(t.code) },
        el('td', {}, visitorName(t)), el('td', {}, t.device || '—'), el('td', {}, String(t.views)), el('td', {}, String(t.visits)), el('td', {}, String(t.days)), el('td', {}, t.first), el('td', {}, t.last))));
      if (!rows.length) body.replaceChildren(el('tr', {}, el('td', { colSpan: 7, class: 'empty' }, 'Sin visitantes.')));
    };
    search.addEventListener('input', draw);
    editorForm.onsubmit = (ev) => { ev.preventDefault(); editor.close(); };
    editorForm.replaceChildren(el('h3', {}, `Todos los visitantes (${all.length})`), el('p', { class: 'hint' }, 'Pulse un visitante para ver su información.'), search,
      el('div', { class: 'table-wrap visitors-all' }, el('table', {}, el('thead', {}, el('tr', {}, ...['Visitante', 'Dispositivo', 'Páginas vistas', 'Visitas', 'Días', 'Primera', 'Última'].map((h) => el('th', {}, h)))), body)),
      el('div', { class: 'row' }, el('button', { class: 'btn', type: 'submit' }, 'Cerrar')));
    draw();
    editor.showModal();
  } catch (e) { fail(e); }
};

// Contador de visitantes del sitio público: visitas (una por sesión del navegador) y personas (navegadores distintos).
const visitsCard = (v) => {
  const { total, today, days } = v;
  const byDay = new Map(days.map((d) => [d.day, d]));
  const shift = (n) => { const d = new Date(`${today}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
  const sumLast = (n) => Array.from({ length: n }, (_, i) => byDay.get(shift(i))?.count || 0).reduce((a, b) => a + b, 0);
  const thisMonth = days.filter((d) => d.day.startsWith(today.slice(0, 7))).reduce((a, d) => a + d.count, 0);
  const last30 = Array.from({ length: 30 }, (_, i) => shift(29 - i));
  const max = Math.max(1, ...last30.map((d) => byDay.get(d)?.count || 0));
  const viewsLast = (n) => Array.from({ length: n }, (_, i) => byDay.get(shift(i))?.views || 0).reduce((a, b) => a + b, 0);
  const viewsMonth = days.filter((d) => d.day.startsWith(today.slice(0, 7))).reduce((a, d) => a + (d.views || 0), 0);
  const par = (label, visitas, personas, vistas) => el('div', { class: 'stat' }, el('b', {}, String(visitas)), `${label}`, el('small', { class: 'stat-sub' }, `${personas} persona${personas === 1 ? '' : 's'} · ${vistas} página${vistas === 1 ? '' : 's'} vista${vistas === 1 ? '' : 's'}`));
  const chart = el('div', { class: 'visit-chart', role: 'img', ariaLabel: 'Visitas y personas de los últimos 30 días' }, ...last30.map((d) => {
    const n = byDay.get(d)?.count || 0; const p = byDay.get(d)?.people || 0;
    const col = el('div', { class: 'visit-col', title: `${d}: ${n} visita${n === 1 ? '' : 's'} · ${p} persona${p === 1 ? '' : 's'}` });
    const bar = el('span', { class: 'bar-v' }); bar.style.height = `${Math.max(2, Math.round((n / max) * 100))}%`;
    const barP = el('span', { class: 'bar-p' }); barP.style.height = `${Math.round((p / max) * 100)}%`;
    col.append(bar, barP);
    return col;
  }));
  const table = (head, rows) => el('div', { class: 'table-wrap' }, el('table', {}, el('thead', {}, el('tr', {}, ...head.map((h) => el('th', {}, h)))), el('tbody', {}, ...rows)));
  return el('div', { class: 'card' }, el('h3', {}, 'Contador de visitantes'),
    el('p', { class: 'hint' }, 'Visitas: cada vez que alguien llega al sitio público. Páginas vistas: cada vez que se carga una página, recargas incluidas. Personas: navegadores distintos; a cada uno se le asigna un código anónimo al azar, sin datos personales. Si una persona usa otro celular o borra los datos del navegador, cuenta como otra. Las visitas a la copia de GitHub Pages no se cuentan.'),
    el('div', { class: 'stats' }, par('Visitas hoy', sumLast(1), v.peopleToday || 0, viewsLast(1)), par('Visitas últimos 7 días', sumLast(7), v.people7 || 0, viewsLast(7)), par('Visitas este mes', thisMonth, v.peopleMonth || 0, viewsMonth),
      par('Visitas últimos 30 días', sumLast(30), v.people30 || 0, viewsLast(30)), par('Total de visitas', total, v.people || 0, v.totalViews || 0)),
    el('div', { class: 'stats' },
      el('div', { class: 'stat' }, el('b', {}, String(v.people || 0)), 'Personas distintas'),
      el('div', { class: 'stat' }, el('b', {}, String(v.average || 0)), 'Visitas por persona (promedio)'),
      el('div', { class: 'stat' }, el('b', {}, String(v.returning || 0)), 'Personas que regresaron otro día')),
    el('p', { class: 'hint' }, `Últimos 30 días (del ${last30[0]} al ${today}). `, el('span', { class: 'legend-v' }, '■'), ' visitas · ', el('span', { class: 'legend-p' }, '■'), ' personas'),
    chart,
    el('div', { class: 'visit-tables' },
      el('div', {}, el('h4', {}, '¿Cuántas veces ve el sitio cada persona?'), el('p', { class: 'hint' }, 'Según las páginas vistas, recargas incluidas.'),
        table(['Veces', 'Personas'], (v.buckets || []).map((b) => el('tr', {}, el('td', {}, b.label), el('td', {}, String(b.people)))))),
      el('div', {}, el('div', { class: 'card-head' }, el('h4', {}, 'Visitantes más frecuentes'), el('button', { class: 'btn small ghost', type: 'button', onclick: showAllVisitors }, 'Ver todos los visitantes')),
        el('p', { class: 'hint' }, 'Pulse un visitante para ver su información.'),
        (v.top || []).length ? table(['Visitante', 'Dispositivo', 'Páginas vistas', 'Visitas', 'Días distintos', 'Primera', 'Última'], v.top.map((t) => el('tr', { class: 'clickable', title: 'Ver la información del visitante', onclick: () => showVisitor(t.code) },
          el('td', {}, visitorName(t)), el('td', {}, t.device || '—'),
          el('td', {}, String(t.views)), el('td', {}, String(t.visits)), el('td', {}, String(t.days)), el('td', {}, t.first), el('td', {}, t.last))))
          : el('p', { class: 'hint' }, 'Todavía no hay visitantes con código.'))),
    v.since ? el('p', { class: 'hint' }, `El conteo de personas empezó el ${v.since}; las visitas anteriores a esa fecha solo suman en el total de visitas.`) : '');
};

const setUsersBadge = (n) => {
  const b = document.querySelector('#tabs button[data-tab="users"]');
  if (!b) return;
  b.querySelector('.tab-badge')?.remove();
  if (n) b.append(el('span', { class: 'tab-badge', title: 'Solicitudes de acceso pendientes' }, String(n)));
};
// Solicitudes de acceso: cuentas pedidas desde la pantalla de ingreso y contraseñas olvidadas sin correo configurado.
const accessRequestsCard = (reqs) => {
  const pending = reqs.filter((r) => r.status === 'pendiente');
  setUsersBadge(pending.length);
  const done = reqs.filter((r) => r.status !== 'pendiente').slice(0, 20);
  const reload = () => renderUsers().catch(fail);
  const act = async (r, body, ok) => { try { await api('POST', `/api/admin/solicitudes-cuenta/${r.id}`, body); toast(ok); reload(); } catch (e) { fail(e); } };
  const rows = pending.map((r) => {
    const role = el('select', { class: 'compact' }, ...Object.entries(ROLE_LABELS).filter(([k]) => k !== 'administrador').map(([value, label]) => el('option', { value, selected: value === 'monitor' }, label)), el('option', { value: 'administrador' }, 'Administrador'));
    const pass = el('input', { type: 'password', placeholder: 'Contraseña nueva', maxLength: 200, autocomplete: 'new-password' });
    const actions = r.kind === 'cuenta'
      ? [role, el('button', { class: 'btn small', type: 'button', onclick: () => act(r, { action: 'aprobar', role: role.value }, 'Cuenta creada. Avísele a la persona que ya puede entrar.') }, 'Aprobar')]
      : [pass, el('button', { class: 'btn small', type: 'button', onclick: () => act(r, { action: 'restablecer', password: pass.value }, 'Contraseña asignada. Comuníquesela a la persona por un medio seguro.') }, 'Asignar')];
    return el('tr', {}, el('td', {}, fmtDate(r.createdAt)), el('td', {}, r.kind === 'cuenta' ? 'Cuenta nueva' : 'Olvidó la contraseña'),
      el('td', {}, r.name || '—'), el('td', {}, r.email), el('td', {}, r.reason || '—'),
      el('td', { class: 'request-actions' }, ...actions, el('button', { class: 'btn small danger', type: 'button', onclick: () => { if (confirm('¿Rechazar esta solicitud?')) act(r, { action: 'rechazar' }, 'Solicitud rechazada.'); } }, 'Rechazar')));
  });
  return el('div', { class: 'card' }, el('h3', {}, `Solicitudes de acceso${pending.length ? ` (${pending.length} pendiente${pending.length === 1 ? '' : 's'})` : ''}`),
    el('p', { class: 'hint' }, 'Aquí quedan anotadas las cuentas que las personas crean desde la pantalla de ingreso y las contraseñas que cambian con el código enviado al correo (ver «Solicitudes atendidas»). Si el envío de correos no está configurado, «¿Olvidó su contraseña?» llega aquí para que usted asigne la contraseña. Para darle más permisos a alguien, use Editar en la lista de usuarios.'),
    pending.length ? el('div', { class: 'table-wrap' }, el('table', {}, el('thead', {}, el('tr', {}, ...['Fecha', 'Tipo', 'Nombre', 'Correo', 'Cargo o motivo', ''].map((h) => el('th', {}, h)))), el('tbody', {}, ...rows)))
      : el('p', {}, 'No hay solicitudes pendientes.'),
    done.length ? el('details', {}, el('summary', {}, 'Solicitudes atendidas'), el('ul', { class: 'done-list' }, ...done.map((r) => el('li', {}, `${fmtDate(r.createdAt)} · ${r.kind === 'cuenta' ? 'Cuenta' : 'Contraseña'} · ${r.email} · ${r.status}`)))) : '');
};

const renderUsers = async () => {
  const [users, reqs] = await Promise.all([api('GET', '/api/admin/users'), api('GET', '/api/admin/solicitudes-cuenta').catch(() => [])]);
  const body = el('tbody', {}, ...users.map((u) => el('tr', {}, el('td', {}, u.displayName ? u.displayName + ' (' + u.username + ')' : u.username), el('td', {}, ROLE_LABELS[u.role] || 'Administrador'), el('td', {}, u.createdAt),
    el('td', { class: 'actions' }, el('button', { class: 'btn small', type: 'button', onclick: () => openProfile(u, true) }, 'Editar'), ' ', el('button', { class: 'btn small danger', type: 'button', onclick: async () => {
      if (!confirm(`¿Eliminar al usuario ${u.username}?`)) return;
      try { await api('DELETE', `/api/admin/users/${u.id}`); toast('Usuario eliminado.'); renderUsers().catch(fail); } catch (e) { fail(e); }
    } }, 'Eliminar')))));
  const nu = el('input', { required: true, maxLength: 60, autocomplete: 'off' });
  const np = el('input', { type: 'password', required: true, maxLength: 200, autocomplete: 'new-password' });
  const role = el('select', {}, ...Object.entries(ROLE_LABELS).map(([value, label]) => el('option', { value }, label)));
  const addForm = el('form', { class: 'card' }, el('h3', {}, 'Nuevo usuario'),
    el('div', { class: 'grid' }, el('label', {}, 'Correo o nombre de usuario', nu), el('label', {}, 'Tipo de usuario', role), el('label', {}, 'Contraseña (mín. 10, letras y números)', np)),
    el('div', { class: 'row' }, el('button', { class: 'btn', type: 'submit' }, 'Crear')));
  addForm.onsubmit = async (ev) => {
    ev.preventDefault();
    try { await api('POST', '/api/admin/users', { username: nu.value, password: np.value, role: role.value }); toast('Usuario creado.'); renderUsers().catch(fail); } catch (e) { fail(e); }
  };
  const cur = el('input', { type: 'password', required: true, maxLength: 200, autocomplete: 'current-password' });
  const nxt = el('input', { type: 'password', required: true, maxLength: 200, autocomplete: 'new-password' });
  const pwForm = el('form', { class: 'card' }, el('h3', {}, 'Cambiar mi contraseña'),
    el('div', { class: 'grid' }, el('label', {}, 'Contraseña actual', cur), el('label', {}, 'Contraseña nueva', nxt)),
    el('div', { class: 'row' }, el('button', { class: 'btn', type: 'submit' }, 'Cambiar')));
  pwForm.onsubmit = async (ev) => {
    ev.preventDefault();
    try { await api('POST', '/api/admin/password', { current: cur.value, next: nxt.value }); cur.value = ''; nxt.value = ''; toast('Contraseña cambiada.'); } catch (e) { fail(e); }
  };
  $('panel').replaceChildren(el('h2', {}, 'Usuarios'),
    accessRequestsCard(reqs),
    el('div', { class: 'table-wrap' }, el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, 'Correo o usuario'), el('th', {}, 'Tipo'), el('th', {}, 'Creado'), el('th', {}, ''))), body)),
    el('br'), addForm, pwForm);
};

let requestFilter = 'todas';
const renderRequests = async () => {
  const editable = isAdmin();
  const all = await api('GET', '/api/admin/solicitudes');
  const rows = requestFilter === 'todas' ? all : all.filter((r) => r.kind === requestFilter);
  const pending = all.filter((r) => r.status === 'pendiente').length;
  const decide = async (id, status, resend = false) => {
    try {
      const out = await api('PATCH', `/api/admin/solicitudes/${id}`, resend ? { resend: true } : { status });
      const decision = resend ? 'Respuesta reenviada' : status === 'aprobada' ? 'Solicitud aprobada' : 'Solicitud rechazada';
      if (out.mailSent) toast(resend ? `Se volvió a enviar el correo a ${out.mail.to}.` : `${decision}. Se envió el correo a ${out.mail.to}.`);
      else alert(`${resend ? 'No se pudo reenviar' : `${decision}, pero no se pudo enviar`} el correo al solicitante.\n\n${out.mailError ? `Motivo: ${out.mailError}` : 'El envío de correos no está configurado en este servidor (npm run configurar-correo).'}\n\nPuede intentarlo de nuevo con «Reenviar correo».`);
      renderRequests().catch(fail);
    } catch (e) { fail(e); }
  };
  // Columna «Respuesta»: si el correo al solicitante salió o no.
  const mailCell = (r) => {
    if (r.status === 'pendiente') return el('td', {}, '—');
    const m = r.mailStatus || '';
    if (m === 'enviado') return el('td', {}, el('span', { class: 'mail-ok' }, '✓ Enviada'));
    if (!m) return el('td', {}, el('span', { class: 'mail-unknown' }, 'Sin registro'));
    return el('td', {}, el('span', { class: 'mail-bad', title: m }, m === 'sin configurar' ? '✗ Correo sin configurar' : '✗ No se envió'));
  };
  const linkCell = (r) => {
    if (r.status !== 'aprobada' || !r.token) return el('td', {}, '—');
    const expired = r.expiresAt < Date.now();
    const link = `${location.origin}/ejemplar/${encodeURIComponent(r.catalogNumber)}/?acceso=${r.token}`;
    const input = el('input', { readOnly: true, value: link });
    const copy = el('button', { class: 'btn small', type: 'button', onclick: async () => {
      try { await navigator.clipboard.writeText(link); } catch { input.select(); document.execCommand('copy'); }
      toast('Enlace copiado.');
    } }, 'Copiar');
    return el('td', {}, expired ? `Venció ${new Date(r.expiresAt).toLocaleDateString()}` : el('div', { class: 'row' }, input, copy));
  };
  const body = el('tbody', {}, ...rows.map((r) => {
    const actions = editable ? [
      ...(r.status === 'pendiente' ? [el('button', { class: 'btn small', type: 'button', onclick: () => decide(r.id, 'aprobada') }, 'Aprobar'), el('button', { class: 'btn small danger', type: 'button', onclick: () => decide(r.id, 'rechazada') }, 'Rechazar')]
        : [el('button', { class: 'btn small ghost', type: 'button', title: 'Volver a enviar la respuesta al solicitante', onclick: () => decide(r.id, r.status, true) }, 'Reenviar correo')]),
      el('button', { class: 'btn small danger', type: 'button', onclick: async () => {
        if (!confirm('¿Eliminar esta solicitud?')) return;
        try { await api('DELETE', `/api/admin/solicitudes/${r.id}`); renderRequests().catch(fail); } catch (e) { fail(e); }
      } }, 'Eliminar'),
    ] : [];
    return el('tr', {}, el('td', {}, r.createdAt), el('td', {}, `${r.kind === 'descarga' ? 'Descarga: ' : 'Imagen: '}${r.catalogNumber}`), el('td', {}, r.email), el('td', {}, r.reason),
      el('td', {}, r.status), mailCell(r), linkCell(r), el('td', { class: 'actions' }, ...actions));
  }));
  $('panel').replaceChildren(el('h2', {}, 'Solicitudes de imagen y descarga'),
    el('div', { class: 'row' },
      el('label', {}, 'Mostrar ', el('select', { onchange: (ev) => { requestFilter = ev.target.value; renderRequests().catch(fail); } },
        ...[['todas', 'Todas'], ['descarga', 'Solicitudes de descarga'], ['imagen', 'Solicitudes de imagen']].map(([v, l]) => el('option', { value: v, selected: v === requestFilter }, l)))),
      el('strong', {}, `Pendientes: ${pending} · Total: ${all.length}`),
      el('button', { class: 'btn ghost', type: 'button', disabled: !rows.length, onclick: () => {
        const head = ['Fecha', 'Tipo', 'Ejemplar', 'Correo', 'Motivo', 'Estado', 'Fecha de respuesta'];
        const data = rows.map((r) => [r.createdAt, r.kind === 'descarga' ? 'Descarga' : 'Imagen', r.catalogNumber, r.email, r.reason, r.status, r.decidedAt || '']);
        download(`solicitudes-${new Date().toISOString().slice(0, 10)}.csv`, [head, ...data].map((row) => row.map((v) => csvCell(String(v ?? ''))).join(',')).join('\n'));
      } }, 'Descargar solicitudes (CSV)')),
      el('p', {}, 'Al aprobar o rechazar, el sistema envía un correo al solicitante (si el SMTP está configurado; si no, se abre su programa de correo con el mensaje listo). Imagen: el correo incluye un enlace privado válido 7 días. Descarga: envíe usted el archivo en un mensaje aparte.'),
    rows.length ? el('div', { class: 'table-wrap' }, el('table', {}, el('thead', {}, el('tr', {}, ...['Fecha', 'Ejemplar', 'Correo', 'Motivo', 'Estado', 'Respuesta', 'Enlace', ''].map((h) => el('th', {}, h)))), body)) : el('p', {}, 'No hay solicitudes.'));
};

const renderServices = async () => {
  const data = await api('GET', '/api/admin/settings');
  let text = data.tourText || '';
  let images = (data.tourImages || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!text || !images.length) {
    // Si aún no se ha personalizado, se parte del contenido actual de la página pública.
    try {
      const doc = new DOMParser().parseFromString(await (await fetch('/tour-cientifico/')).text(), 'text/html');
      if (!text) text = [...doc.querySelectorAll('.tour-info > *')].map((n) => (n.tagName === 'H3' ? '## ' : n.classList.contains('tour-note') ? '> ' : '') + n.textContent.trim()).join('\n\n');
      if (!images.length) images = [...doc.querySelectorAll('#tour-track img')].map((i) => i.getAttribute('src'));
    } catch { /* sin contenido inicial */ }
  }
  const area = el('textarea', { class: 'tour-text', value: text, maxLength: 20000, rows: 18 });
  if (!isAdmin()) area.disabled = true;
  let tariffs = data.tariffs || '';
  if (!tariffs) {
    // Si aún no se han escrito, se parte de la tabla que muestra hoy la página pública.
    try {
      const doc = new DOMParser().parseFromString(await (await fetch('/servicios/')).text(), 'text/html');
      tariffs = [...doc.querySelectorAll('#tariff-table tr')].map((tr) => [...tr.children].map((c) => c.textContent.trim()).join(' | ')).join('\n');
    } catch { /* sin contenido inicial */ }
  }
  const tariffArea = el('textarea', { class: 'tour-text tariff-text', value: tariffs, maxLength: 5000, rows: 8, disabled: !isAdmin() });
  const gallery = galleryField(images, 'Sin imágenes: la página pública mostrará las fotos originales del tour.');
  const check = (key, label) => {
    const cb = el('input', { type: 'checkbox', checked: data[key] === '1', disabled: !isAdmin() });
    return { node: el('label', { class: 'check' }, cb, label), get: () => (cb.checked ? '1' : '') };
  };
  const showTariffs = check('tariffsVisible', 'Mostrar la tabla de tarifas en la página «Servicios»');
  const showNomen = check('nomenVisible', 'Mostrar la «Actualización nomenclatural» en la página «Colección»');
  const save = isAdmin() ? el('button', { class: 'btn', type: 'button', onclick: async () => {
    try {
      await api('PUT', '/api/admin/settings', { tourText: area.value, tourImages: gallery.get(), tariffs: tariffArea.value, tariffsVisible: showTariffs.get(), nomenVisible: showNomen.get() });
      toast('Guardado.');
    } catch (e) { fail(e); }
  } }, 'Guardar cambios') : null;
  $('panel').replaceChildren(el('h2', {}, 'Servicios'),
    el('p', { class: 'hint' }, 'Visibilidad de las tablas, tarifas de la página «Servicios» y contenido de la página «Tour científico» (Servicios → Ver el tour).'),
    el('div', { class: 'card' },
      el('h3', {}, 'Visibilidad en el sitio público'),
      el('p', { class: 'hint' }, 'Las tablas quedan ocultas mientras no se marquen. Marque la de tarifas cuando se definan los valores.'),
      showTariffs.node, showNomen.node),
    el('div', { class: 'card' },
      el('h3', {}, 'Tarifas'),
      el('p', { class: 'hint' }, 'Una fila por línea y las columnas separadas con «|». La primera línea son los encabezados (la primera columna puede quedar vacía). Ejemplo: «Consulta de la colección (por día) | $10.000 | $15.000». Si se deja vacío, la página muestra la tabla original.'),
      tariffArea),
    el('div', { class: 'card' },
      el('h3', {}, 'Texto'),
      el('p', { class: 'hint' }, 'Separe los párrafos con una línea en blanco. Una línea que empiece con «## » es un subtítulo y una que empiece con «> » es un recuadro destacado. El primer párrafo se muestra como frase de introducción.'),
      area),
    el('div', { class: 'card' },
      el('h3', {}, 'Imágenes del carrusel'),
      el('p', { class: 'hint' }, 'Agregue fotos, elimine las que no quiera y cambie el orden con las flechas. Recuerde pulsar «Guardar cambios».'),
      gallery.wrap),
    el('div', { class: 'row' }, save));
};
// ---------- Registro de asistencia con código QR (formato EV-CAL-FO-03) ----------
const fmtDate = (v) => (v ? new Date(`${String(v).replace(' ', 'T')}Z`).toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'short', timeStyle: 'short' }) : '');
const ATTENDEE = { DP: 'Docente de planta', DO: 'Docente ocasional', DC: 'Docente de cátedra', DI: 'Docente visitante', AD: 'Administrativo', TO: 'Trabajador oficial', ES: 'Estudiante', MR: 'Médico residente', CO: 'Contratista', GR: 'Graduado', EX: 'Externo' };

// Dibuja el código QR en un canvas (librería qrcode.js incluida en el panel).
const qrCanvas = (text, scale = 8) => {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  const margin = 4;
  const canvas = el('canvas', { class: 'qr-canvas', width: (n + margin * 2) * scale, height: (n + margin * 2) * scale });
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000';
  for (let r = 0; r < n; r += 1) for (let c = 0; c < n; c += 1) if (qr.isDark(r, c)) ctx.fillRect((c + margin) * scale, (r + margin) * scale, scale, scale);
  return canvas;
};
const openFo03 = (query) => window.open(`/admin/fo03.html?${query}`, '_blank', 'noopener');

let regActivity = 'todas';
const renderRegistros = async () => {
  const [all, acts] = await Promise.all([api('GET', '/api/admin/registros'), api('GET', '/api/admin/activities')]);
  const actName = (id) => acts.find((a) => a.id === id)?.name || 'Registro general';
  const count = (id) => all.filter((r) => (r.activityId ?? null) === id).length;
  if (regActivity !== 'todas' && regActivity !== 'general' && !acts.some((a) => String(a.id) === regActivity)) regActivity = 'todas';
  const reload = () => renderRegistros().catch(fail);
  const section = { ...SECTIONS.activities, entity: 'activities' };

  // Código QR de la actividad elegida (o del registro general).
  const qrBox = el('div', { class: 'card qr-card' });
  const showQr = (act) => {
    const url = `${location.origin}/registro/${act ? `?actividad=${act.id}` : ''}`;
    const canvas = qrCanvas(url);
    const name = act ? act.name : 'Registro general (sin actividad)';
    qrBox.replaceChildren(el('div', {}, canvas), el('div', {},
      el('h3', {}, `Código QR: ${name}`),
      el('p', {}, 'Dirige a: ', el('a', { href: url, target: '_blank', rel: 'noopener' }, url)),
      act && act.closed ? el('p', { class: 'error' }, 'El registro de esta actividad está cerrado: el QR muestra un aviso y no recibe asistentes.') : '',
      location.hostname === 'localhost' || location.hostname === '127.0.0.1' ? el('p', { class: 'error' }, 'Está en el servidor local: este código solo funciona en este equipo. Genere el QR desde el sitio en línea para imprimirlo.') : '',
      el('div', { class: 'row' },
        el('button', { class: 'btn', type: 'button', onclick: () => { const a = el('a', { href: canvas.toDataURL('image/png'), download: `QR-registro-${act ? act.id : 'general'}.png` }); document.body.append(a); a.click(); a.remove(); } }, 'Descargar QR (PNG)'),
        el('button', { class: 'btn ghost', type: 'button', onclick: () => openFo03(act ? `actividad=${act.id}` : 'actividad=general') }, 'Ver formato EV-CAL-FO-03'),
        el('button', { class: 'btn ghost', type: 'button', onclick: () => openFo03(act ? `actividad=${act.id}&vacio=1` : 'vacio=1') }, 'Plantilla vacía'))));
  };

  // Lista de actividades.
  const actRows = acts.map((a) => el('tr', {},
    el('td', {}, a.date || ''), el('td', {}, a.name), el('td', {}, a.place || ''), el('td', {}, String(count(a.id))), el('td', {}, a.closed ? 'Cerrado' : 'Abierto'),
    el('td', { class: 'actions' },
      el('button', { class: 'btn small', type: 'button', onclick: () => { showQr(a); qrBox.scrollIntoView({ behavior: 'smooth' }); } }, 'QR'),
      el('button', { class: 'btn small ghost', type: 'button', onclick: () => openFo03(`actividad=${a.id}`) }, 'Formato'),
      isAdmin() ? el('button', { class: 'btn small ghost', type: 'button', onclick: () => openForm(section, a, reload) }, 'Editar') : null,
      isAdmin() ? el('button', { class: 'btn small danger', type: 'button', onclick: async () => {
        if (!confirm(`¿Eliminar la actividad «${a.name}»? Sus registros quedan como «Registro general».`)) return;
        try { await api('DELETE', `/api/admin/activities/${a.id}`); toast('Actividad eliminada.'); reload(); } catch (e) { fail(e); }
      } }, 'Eliminar') : null)));
  const actTable = acts.length
    ? el('div', { class: 'table-wrap' }, el('table', {}, el('thead', {}, el('tr', {}, ...['Fecha', 'Actividad', 'Lugar', 'Registros', 'Estado', ''].map((h) => el('th', {}, h)))), el('tbody', {}, ...actRows)))
    : el('p', { class: 'hint' }, 'Aún no hay actividades. Cree una para tener su código QR y su formato.');

  // Registros de asistencia.
  const filter = el('select', { class: 'compact', onchange: () => { regActivity = filter.value; draw(); } },
    el('option', { value: 'todas' }, 'Todas las actividades'), el('option', { value: 'general' }, `Registro general (${count(null)})`),
    ...acts.map((a) => el('option', { value: String(a.id) }, `${a.name} (${count(a.id)})`)));
  filter.value = regActivity;
  const search = el('input', { type: 'search', placeholder: 'Buscar por nombre, documento o correo…' });
  const body = el('tbody');
  const counter = el('span', { class: 'hint' });
  const shown = () => {
    const q = search.value.trim().toLowerCase();
    return all.filter((r) => (regActivity === 'todas' || (regActivity === 'general' ? r.activityId == null : String(r.activityId) === regActivity))
      && (!q || `${r.firstName} ${r.lastName} ${r.documentId || ''} ${r.email}`.toLowerCase().includes(q)));
  };
  const draw = () => {
    const rows = shown();
    body.replaceChildren(...[...rows].reverse().map((r) => el('tr', { class: 'clickable', title: 'Ver la asistencia completa', onclick: (ev) => { if (!ev.target.closest('button')) showAttendance(r); } },
      el('td', {}, fmtDate(r.createdAt)), el('td', {}, el('div', { class: 'col-activity' }, actName(r.activityId ?? null))), el('td', {}, `${r.firstName} ${r.lastName}`), el('td', {}, r.documentId || ''), el('td', {}, r.entity || ''),
      el('td', {}, r.email), el('td', {}, r.phone || ''), el('td', { title: ATTENDEE[r.attendeeType] || '' }, r.attendeeType || ''),
      el('td', {}, r.consent === 1 ? 'Sí' : r.consent === 0 ? 'No' : ''), el('td', {}, r.signature ? 'Sí' : ''),
      el('td', { class: 'actions' }, el('button', { class: 'btn small', type: 'button', onclick: () => showAttendance(r) }, 'Ver'), isAdmin() ? el('button', { class: 'btn small danger', type: 'button', onclick: async () => {
        if (!confirm(`¿Eliminar el registro de ${r.firstName} ${r.lastName}?`)) return;
        try { await api('DELETE', `/api/admin/registros/${r.id}`); toast('Registro eliminado.'); reload(); } catch (e) { fail(e); }
      } }, 'Eliminar') : ''))));
    if (!rows.length) body.replaceChildren(el('tr', {}, el('td', { colSpan: 11, class: 'empty' }, 'Sin registros.')));
    counter.textContent = `${rows.length} de ${all.length}`;
  };
  // Ventana con la asistencia completa de una persona.
  const showAttendance = (r) => {
    const act = acts.find((a) => a.id === r.activityId) || null;
    const row = (label, value) => el('div', { class: 'att-row' }, el('dt', {}, label), el('dd', {}, value || '—'));
    editorForm.onsubmit = (ev) => { ev.preventDefault(); editor.close(); };
    editorForm.replaceChildren(
      el('h3', {}, 'Asistencia registrada'),
      el('p', { class: 'hint' }, `Formato EV-CAL-FO-03 · registrada el ${fmtDate(r.createdAt)}`),
      el('div', { class: 'att-card' }, el('h4', {}, 'Actividad'), el('dl', {},
        row('Nombre de la actividad', act ? act.name : 'Registro general (sin actividad)'),
        act ? row('Expositor', [act.speaker, act.speakerType && `(${act.speakerType})`].filter(Boolean).join(' ')) : null,
        act ? row('Lugar, fecha y hora', [act.place, act.date, horaCO(act.time)].filter(Boolean).join(' · ')) : null)),
      el('div', { class: 'att-card' }, el('h4', {}, 'Datos del asistente'), el('dl', {},
        row('Nombres y apellidos', `${r.firstName} ${r.lastName}`),
        row('No. documento de identidad', r.documentId),
        row('Entidad / dependencia / programa académico', r.entity),
        row('Correo electrónico', r.email),
        row('Teléfono de contacto', r.phone),
        row('Tipo de asistente', r.attendeeType ? `${r.attendeeType} · ${ATTENDEE[r.attendeeType] || ''}` : ''),
        row('¿Autoriza el tratamiento de datos personales y uso de la imagen?', r.consent === 1 ? 'Sí' : r.consent === 0 ? 'No' : ''))),
      el('div', { class: 'att-card' }, el('h4', {}, 'Firma'),
        r.signature ? el('img', { class: 'att-sign', src: r.signature, alt: `Firma de ${r.firstName} ${r.lastName}` }) : el('p', { class: 'hint' }, 'El asistente no firmó en línea; puede firmar en el formato impreso.')),
      el('div', { class: 'row' },
        el('button', { class: 'btn ghost', type: 'button', onclick: () => openFo03(`actividad=${r.activityId ?? 'general'}`) }, 'Ver en el formato EV-CAL-FO-03'),
        el('button', { class: 'btn', type: 'submit' }, 'Cerrar')));
    editor.showModal();
  };
  search.addEventListener('input', draw);
  const today = new Date().toISOString().slice(0, 10);
  const csv = () => download(`registros-asistencia-${today}.csv`, [['Fecha', 'Nombres', 'Apellidos', 'Documento', 'Entidad / programa', 'Correo', 'Teléfono', 'Tipo de asistente', 'Autoriza datos', 'Actividad'],
    ...shown().map((r) => [fmtDate(r.createdAt), r.firstName, r.lastName, r.documentId || '', r.entity || '', r.email, r.phone || '', r.attendeeType || '', r.consent === 1 ? 'Sí' : r.consent === 0 ? 'No' : '', actName(r.activityId ?? null)])]
    .map((row) => row.map((v) => csvCell(String(v ?? ''))).join(',')).join('\n'));

  $('panel').replaceChildren(el('h2', {}, 'Registro de asistencia (código QR)'),
    el('p', { class: 'hint' }, 'Cree la actividad o evento, descargue su código QR e imprímalo. Los asistentes lo escanean, llenan los datos del formato EV-CAL-FO-03 de la Universidad (nombres, documento, programa, correo, teléfono, tipo de asistente y autorización de datos) y quedan registrados automáticamente. El formato se abre listo para imprimir o guardar como PDF, con la columna de firma.'),
    el('div', { class: 'card' },
      el('div', { class: 'card-head' }, el('h3', {}, 'Actividades y eventos'),
        isAdmin() ? el('button', { class: 'btn', type: 'button', onclick: () => openForm(section, null, reload) }, '+ Nueva actividad') : null),
      actTable),
    qrBox,
    el('div', { class: 'toolbar' }, filter, search,
      el('button', { class: 'btn', type: 'button', onclick: () => openFo03(`actividad=${regActivity}`) }, 'Ver formato EV-CAL-FO-03'),
      el('button', { class: 'btn ghost', type: 'button', onclick: csv }, 'Exportar CSV'), counter),
    el('div', { class: 'table-wrap' }, el('table', { class: 'wide-table' }, el('thead', {}, el('tr', {}, ...['Fecha', 'Actividad', 'Nombres y apellidos', 'Documento', 'Entidad / programa', 'Correo', 'Teléfono', 'Tipo', 'Autoriza', 'Firma', ''].map((h) => el('th', {}, h)))), body)));
  showQr(acts.find((a) => String(a.id) === regActivity) || acts.find((a) => !a.closed) || null);
  draw();
};

const TABS = [
  ['specimens', 'Especímenes', () => renderEntity('specimens')], ['publications', 'Novedades', () => renderEntity('publications')],
  ['library', 'Biblioteca', () => renderEntity('library')], ['members', 'Integrantes', () => renderEntity('members')],
  ['about', 'Acerca', renderSettings('Acerca', 'Textos de la página «Acerca». Las personas se editan en la pestaña «Integrantes». Si un campo queda vacío, el sitio muestra «pendiente de definir».', ABOUT_FIELDS, () => el('p', {}, el('button', { class: 'btn', type: 'button', onclick: () => openTab('members') }, 'Editar, agregar o eliminar integrantes (personas)')))], ['services', 'Servicios', renderServices], ['contact', 'Contacto', renderSettings('Contacto', 'Datos de la página «Contacto». Si un campo queda vacío, el sitio muestra «pendiente de definir».', CONTACT_FIELDS)], ['theses', 'Tesis', () => renderEntity('theses')], ['requests', 'Solicitudes', renderRequests], ['registros', 'Registro QR', renderRegistros], ['cifras', 'Cifras', renderCifras], ['users', 'Usuarios', renderUsers],
];

const openTab = (id) => {
  const available = visibleTabs();
  const tab = available.find((t) => t[0] === id) || available[0];
  if (!tab) return;
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab[0]));
  sessionStorage.setItem('adminTab', tab[0]);
  tab[2]().catch(fail);
};

const showLogin = () => { $('app-view').hidden = true; $('login-view').hidden = false; $('login-pass').value = ''; };
let me = {};
const ROLE_LABELS = { administrador: 'Administrador', curador: 'Curador', pasante: 'Pasante', auxiliar: 'Auxiliar', monitor: 'Monitor' };
const isAdmin = () => me.role === 'administrador';
const canEditEntity = (entity) => isAdmin() || (entity === 'specimens' && ['curador', 'pasante', 'auxiliar'].includes(me.role));
const canDeleteEntity = (entity) => isAdmin() || (entity === 'specimens' && me.role === 'curador');
const visibleTabs = () => TABS.filter(([id]) => isAdmin()
  || me.role === 'curador' && id !== 'users'
  || ['pasante', 'auxiliar', 'monitor'].includes(me.role) && id === 'specimens');
const paintAvatar = (node, text) => {
  node.replaceChildren(me.avatar ? el('img', { src: me.avatar, alt: '' }) : text);
};
const applyProfile = () => {
  const shown = me.displayName || me.username || '?';
  $('who').textContent = shown;
  $('role-label').textContent = ROLE_LABELS[me.role] || 'Administrador';
  const ini = shown.charAt(0).toUpperCase();
  paintAvatar($('avatar'), ini); paintAvatar($('avatar2'), ini);
};
const showApp = (profile) => {
  me = profile;
  if (!ROLE_LABELS[me.role]) me.role = 'administrador';
  $('login-view').hidden = true; $('app-view').hidden = false;
  applyProfile();
  const tabs = visibleTabs().map(([id, label]) => {
    const button = el('button', { type: 'button', textContent: label, onclick: () => openTab(id) });
    button.dataset.tab = id;
    return button;
  });
  $('tabs').replaceChildren(...tabs);
  openTab(sessionStorage.getItem('adminTab'));
  if (isAdmin()) api('GET', '/api/admin/solicitudes-cuenta').then((reqs) => setUsersBadge(reqs.filter((r) => r.status === 'pendiente').length)).catch(() => {});
};

$('login-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  $('login-error').className = 'error'; $('login-error').textContent = '';
  try {
    await api('POST', '/api/login', { username: $('login-user').value, password: $('login-pass').value });
    showApp(await api('GET', '/api/me'));
  } catch (e) { $('login-error').textContent = e.message; }
});

// La foto se recorta a un cuadrado de 160 px y se guarda dentro del perfil (unos 10 KB).
const avatarFromFile = async (file) => {
  const bmp = await createImageBitmap(file);
  const side = Math.min(bmp.width, bmp.height);
  const canvas = el('canvas');
  canvas.width = canvas.height = 160;
  canvas.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 160, 160);
  return canvas.toDataURL('image/jpeg', 0.85);
};

const openProfile = (target = me, managed = false) => {
  let avatar = target.avatar || '';
  const preview = el('span', { class: 'avatar xl' });
  const refresh = () => {
    const name = (user.value || target.username || '?').charAt(0).toUpperCase();
    preview.replaceChildren(avatar ? el('img', { src: avatar, alt: '' }) : name);
    remove.hidden = !avatar;
  };
  const file = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
  const remove = el('button', { class: 'btn ghost', type: 'button', onclick: () => { avatar = ''; file.value = ''; refresh(); } }, 'Quitar foto');
  file.addEventListener('change', async () => {
    if (!file.files[0]) return;
    try { avatar = await avatarFromFile(file.files[0]); refresh(); } catch { toast('No se pudo leer la imagen.', true); }
  });
  const user = el('input', { name: 'username', type: 'email', value: target.username, required: true, maxLength: 60, autocomplete: 'username', placeholder: 'correo@usco.edu.co' });
  const dname = el('input', { name: 'displayName', value: target.displayName || '', maxLength: 80, placeholder: 'Ej: Juan Pérez' });
  user.addEventListener('input', refresh);
  const roleSel = el('select', {}, ...Object.entries(ROLE_LABELS).map(([value, label]) => el('option', { value, selected: value === target.role }, label)));
  const curPass = el('input', { type: 'password', maxLength: 200, autocomplete: 'current-password' });
  const newPass = el('input', { type: 'password', maxLength: 200, autocomplete: 'new-password' });
  const passFields = managed
    ? [el('label', {}, 'Tipo de usuario', roleSel), el('label', {}, 'Nueva contraseña (dejar vacío para no cambiarla)', newPass)]
    : [el('label', {}, 'Contraseña actual (solo si desea cambiarla)', curPass), el('label', {}, 'Contraseña nueva (mín. 10, letras y números)', newPass)];
  editorForm.replaceChildren(
    el('h2', {}, managed ? 'Editar usuario' : 'Editar perfil'),
    el('div', { class: 'profile-photo' }, preview, el('div', {}, el('button', { class: 'btn', type: 'button', onclick: () => file.click() }, 'Cambiar foto'), ' ', remove, el('small', {}, 'Se recorta en cuadrado. PNG, JPG o WEBP.')), file),
    el('label', {}, 'Nombre para mostrar', dname),
    el('label', {}, 'Correo (para ingresar)', user),
    ...passFields,
    el('div', { class: 'actions' },
      el('button', { class: 'btn ghost', type: 'button', onclick: () => editor.close() }, 'Cancelar'),
      el('button', { class: 'btn', type: 'submit' }, 'Guardar')),
  );
  editorForm.onsubmit = async (ev) => {
    ev.preventDefault();
    try {
      const data = { username: user.value, displayName: dname.value, email: user.value, avatar };
      if (managed) {
        await api('PUT', `/api/admin/users/${target.id}`, { ...data, role: roleSel.value, password: newPass.value });
        editor.close(); toast('Usuario actualizado.'); renderUsers().catch(fail); return;
      }
      if (newPass.value && !curPass.value) throw new Error('Escriba su contraseña actual para cambiarla.');
      const saved = await api('PUT', '/api/admin/profile', data);
      if (newPass.value) await api('POST', '/api/admin/password', { current: curPass.value, next: newPass.value });
      me = { ...me, ...saved }; applyProfile(); editor.close(); toast('Perfil actualizado.');
    } catch (e) { fail(e); }
  };
  refresh();
  editor.showModal();
};
$('menu-profile').addEventListener('click', () => { closeUserMenu(); openProfile(); });
const closeUserMenu = () => { $('user-pop').hidden = true; $('user-btn').setAttribute('aria-expanded', 'false'); };
$('user-btn').addEventListener('click', (e) => { e.stopPropagation(); const open = $('user-pop').hidden; $('user-pop').hidden = !open; $('user-btn').setAttribute('aria-expanded', String(open)); });
document.addEventListener('click', (e) => { if (!e.target.closest('.usermenu')) closeUserMenu(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeUserMenu(); });
$('menu-pass').addEventListener('click', () => { closeUserMenu(); openProfile(); });
$('logout').addEventListener('click', async () => { closeUserMenu(); try { await api('POST', '/api/logout'); } catch { /* sesión ya cerrada */ } showLogin(); });

function addPasswordToggles(root) {
  root.querySelectorAll('input[type="password"]:not([data-toggle])').forEach((inp) => {
    inp.dataset.toggle = '1';
    const wrap = document.createElement('span');
    wrap.className = 'pass-wrap';
    inp.parentNode.insertBefore(wrap, inp);
    wrap.appendChild(inp);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pass-toggle';
    const EYE = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>';
    const EYE_OFF = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';
    const sync = () => {
      const show = inp.type === 'text';
      btn.innerHTML = show ? EYE : EYE_OFF;
      btn.title = show ? 'Ocultar contraseña' : 'Mostrar contraseña';
      btn.setAttribute('aria-label', btn.title);
      btn.hidden = inp.value === '';
      if (inp.value === '') inp.type = 'password';
    };
    btn.addEventListener('click', () => { inp.type = inp.type === 'password' ? 'text' : 'password'; sync(); inp.focus(); });
    inp.addEventListener('input', sync);
    wrap.appendChild(btn);
    sync();
  });
}
addPasswordToggles(document);
new MutationObserver(() => addPasswordToggles(document)).observe(document.body, { childList: true, subtree: true });

// ---------- Recuperar la contraseña ----------
const loginPanels = (id) => ['login-form', 'forgot-form', 'reset-form', 'signup-form'].forEach((p) => { $(p).hidden = p !== id; });
$('signup-link').addEventListener('click', () => { loginPanels('signup-form'); $('signup-msg').textContent = ''; $('signup-name').focus(); });
$('signup-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const msg = $('signup-msg');
  msg.className = 'error'; msg.textContent = '';
  if ($('signup-pass').value !== $('signup-pass2').value) { msg.textContent = 'Las dos contraseñas no coinciden.'; return; }
  try {
    const email = $('signup-email').value.trim();
    await api('POST', '/api/cuenta/solicitud', { name: $('signup-name').value, email, reason: $('signup-reason').value, role: $('signup-role').value, password: $('signup-pass').value });
    $('signup-form').reset();
    loginPanels('login-form');
    $('login-user').value = email;
    $('login-pass').focus();
    const lm = $('login-error');
    if (lm) { lm.className = 'ok-msg'; lm.textContent = 'Cuenta creada. Escriba su contraseña para entrar.'; }
  } catch (e) { msg.textContent = e.message; }
});
$('forgot-link').addEventListener('click', () => { loginPanels('forgot-form'); forgotStep(false); $('forgot-msg').textContent = ''; $('forgot-email').value = $('login-user').value; $('forgot-email').focus(); });
document.querySelectorAll('.back-login').forEach((b) => b.addEventListener('click', () => { loginPanels('login-form'); history.replaceState({}, '', '/admin/'); }));
// Recuperar contraseña: 1) se envía un código al correo registrado; 2) código + contraseña nueva.
const forgotStep = (two) => {
  $('forgot-step2').hidden = !two;
  $('forgot-resend').hidden = !two;
  $('forgot-email').readOnly = two;
  ['forgot-code', 'forgot-pass', 'forgot-pass2'].forEach((id) => { $(id).required = two; });
  $('forgot-submit').textContent = two ? 'Cambiar contraseña' : 'Enviar código';
};
const sendForgotCode = async () => {
  const msg = $('forgot-msg');
  msg.className = 'error'; msg.textContent = '';
  try {
    const r = await api('POST', '/api/password/olvido', { email: $('forgot-email').value });
    msg.className = 'ok-msg';
    if (r.viaAdmin) {
      msg.textContent = 'El envío de correos aún no está configurado, así que su solicitud se le envió al administrador del herbario; él le asignará una contraseña nueva.';
      return;
    }
    forgotStep(true);
    msg.textContent = `Le enviamos un código de 6 dígitos a ${$('forgot-email').value.trim()}. Puede tardar un par de minutos; revise también la carpeta de spam.`;
    $('forgot-code').focus();
  } catch (e) { msg.textContent = e.message; }
};
$('forgot-resend').addEventListener('click', () => { forgotStep(false); sendForgotCode(); });
$('forgot-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if ($('forgot-step2').hidden) return sendForgotCode();
  const msg = $('forgot-msg');
  msg.className = 'error'; msg.textContent = '';
  if ($('forgot-pass').value !== $('forgot-pass2').value) { msg.textContent = 'Las dos contraseñas no coinciden.'; return; }
  try {
    const email = $('forgot-email').value.trim();
    await api('POST', '/api/password/codigo', { email, code: $('forgot-code').value, password: $('forgot-pass').value });
    $('forgot-form').reset();
    forgotStep(false);
    loginPanels('login-form');
    $('login-user').value = email;
    $('login-pass').value = '';
    $('login-pass').focus();
    $('login-error').className = 'ok-msg';
    $('login-error').textContent = 'Contraseña cambiada. Entre con la contraseña nueva.';
  } catch (e) { msg.textContent = e.message; }
});
$('reset-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const msg = $('reset-msg');
  msg.className = 'error'; msg.textContent = '';
  if ($('reset-pass').value !== $('reset-pass2').value) { msg.textContent = 'Las dos contraseñas no coinciden.'; return; }
  try {
    await api('POST', '/api/password/restablecer', { token: new URLSearchParams(location.search).get('restablecer'), password: $('reset-pass').value });
    history.replaceState({}, '', '/admin/');
    loginPanels('login-form');
    $('login-error').className = 'ok-msg';
    $('login-error').textContent = 'Contraseña cambiada. Ya puede entrar con la contraseña nueva.';
  } catch (e) { msg.textContent = e.message; }
});

if (new URLSearchParams(location.search).get('restablecer')) { showLogin(); loginPanels('reset-form'); }
else api('GET', '/api/me').then((p) => showApp(p)).catch(showLogin);
