// Definición de entidades y validación, compartida por el servidor Node y el Worker de Cloudflare.
// Tipos: text, int (entero), bool, list (texto separado por comas), url (http(s) o /uploads/).
const f = (name, type = 'text', max = 200) => ({ name, type, max });

export const ENTITIES = {
  specimens: {
    table: 'specimens', key: 'catalogNumber', order: 'CAST(catalogNumber AS INTEGER)',
    fields: [
      f('catalogNumber', 'text', 20), f('collectionNumber', 'text', 40), f('identification'), f('scientificName'),
      f('authorship'), f('rank', 'text', 40), f('family', 'text', 100), f('genus', 'text', 100), f('habitat', 'text', 400),
      f('habit', 'text', 100), f('reproductiveCondition', 'text', 100), f('country', 'text', 100), f('department', 'text', 100),
      f('municipality', 'text', 100), f('locality', 'text', 400), f('collectedAt', 'text', 40), f('collectors', 'text', 300),
      f('identifiedBy', 'text', 300), f('originalLatitude', 'text', 40), f('originalLongitude', 'text', 40),
      f('minAltitude', 'text', 20), f('maxAltitude', 'text', 20), f('commonName'), f('isType', 'bool'), f('image', 'url', 500), f('hideImage', 'bool'),
    ],
  },
  publications: {
    table: 'publications', key: 'id', order: 'id DESC',
    fields: [f('name', 'text', 200), f('url', 'url', 500), f('description', 'text', 1000), f('image', 'url', 500)],
  },
  library: {
    table: 'library_items', key: 'id', order: 'title COLLATE NOCASE',
    fields: [
      f('title', 'text', 300), f('author', 'text', 200), f('publisher', 'text', 200), f('year', 'text', 10), f('edition', 'text', 100),
      f('format', 'text', 60), f('location', 'text', 100), f('status', 'text', 60), f('language', 'text', 60),
      f('contributors', 'list', 500), f('subjects', 'list', 500), f('available', 'text', 200),
    ],
  },
  members: {
    table: 'members', key: 'id', order: 'position, id',
    fields: [f('role', 'text', 100), f('name', 'text', 150), f('functionText', 'text', 600), f('photo', 'url', 500), f('position', 'int'), f('hidden', 'bool'),
      f('former', 'bool'), f('period', 'text', 40)],
  },
  theses: {
    table: 'theses', key: 'id', order: 'year DESC, title COLLATE NOCASE',
    fields: [
      f('title', 'text', 300), f('author', 'text', 200), f('year', 'text', 10), f('program', 'text', 150), f('level', 'text', 60),
      f('advisor', 'text', 200), f('abstract', 'text', 3000), f('keywords', 'list', 500), f('file', 'url', 500),
    ],
  },
  // Actividades y eventos del registro de asistencia (formato EV-CAL-FO-03); cada una tiene su código QR.
  activities: {
    table: 'activities', key: 'id', order: 'date DESC, id DESC',
    fields: [
      f('name', 'text', 200), f('objective', 'text', 1000), f('speaker', 'text', 200), f('speakerType', 'text', 20),
      f('place', 'text', 200), f('date', 'text', 10), f('time', 'text', 20), f('closed', 'bool'),
    ],
  },
};

// Tipos de asistente del formato EV-CAL-FO-03 de la Universidad Surcolombiana.
export const ATTENDEE_TYPES = [['DP', 'Docente de planta'], ['DO', 'Docente ocasional'], ['DC', 'Docente de cátedra'], ['DI', 'Docente visitante'],
  ['AD', 'Administrativo'], ['TO', 'Trabajador oficial'], ['ES', 'Estudiante'], ['MR', 'Médico residente'], ['CO', 'Contratista'], ['GR', 'Graduado'], ['EX', 'Externo']];

// Columnas de la tabla registrations agregadas para el formato EV-CAL-FO-03.
export const REGISTRATION_COLUMNS = [['documentId', 'TEXT'], ['entity', 'TEXT'], ['phone', 'TEXT'], ['attendeeType', 'TEXT'], ['consent', 'INTEGER'], ['activityId', 'INTEGER'], ['signature', 'TEXT']];

export const SETTING_KEYS = ['aboutIntro', 'mission', 'vision', 'founderText', 'founderPhoto', 'history', 'terms', 'phone', 'address', 'tourText', 'tourImages', 'mapLink', 'tariffs',
  'tariffsVisible', 'nomenVisible', 'staffImages', 'contactName', 'contactRole', 'contactEmail'];

// Integrantes que se ocultan al crear la columna «hidden»: son perfiles rotativos.
export const ROTATING_ROLES = ['Auxiliar de colección', 'Investigadores y estudiantes'];

// Límite y validación de cada texto del sitio; lo usan el servidor Node y el Worker.
const LINK_RE = /^(https?:\/\/[^\s]+|\/uploads\/[A-Za-z0-9._-]+)$/i;
const GALLERY_RE = /^(https?:\/\/[^\s]+|\/uploads\/[A-Za-z0-9._-]+|\/assets\/img\/(tour|personal)\/[A-Za-z0-9._-]+)$/i;
export const settingProblem = (k, v) => {
  const max = ['tourText', 'history'].includes(k) ? 20000
    : ['tourImages', 'staffImages', 'terms', 'mission', 'vision', 'founderText', 'aboutIntro', 'tariffs'].includes(k) ? 6000 : 500;
  if (v.length > max) return `El texto "${k}" es demasiado largo.`;
  if (k === 'founderPhoto' && v && !LINK_RE.test(v)) return 'La foto debe ser un enlace http(s) o una imagen subida.';
  if ((k === 'tourImages' || k === 'staffImages') && v && v.split(/\r?\n/).some((l) => !GALLERY_RE.test(l.trim()))) return 'Cada imagen debe ser un enlace http(s) o una imagen subida.';
  if (k === 'mapLink' && v && v !== '-' && /^https?:/i.test(v) && !/^https:\/\/(www\.|maps\.)?google\.com\/maps/i.test(v)) return 'El mapa debe ser un enlace de Google Maps (google.com/maps) o el nombre del lugar. Los enlaces cortos (maps.app.goo.gl) no sirven: abra el enlace y copie la dirección larga.';
  if (k === 'contactEmail' && v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return 'El correo de contacto no es válido.';
  if ((k === 'tariffsVisible' || k === 'nomenVisible') && v && v !== '1') return 'Valor no válido.';
  return null;
};

// Solicitud de cuenta del panel hecha desde la pantalla de ingreso (la aprueba un administrador).
// Tipos de usuario que una persona puede elegir al crear su propia cuenta; el administrador puede subirlo después.
export const SELF_SIGNUP_ROLES = ['pasante', 'auxiliar', 'monitor'];

export const parseAccountRequest = (b) => {
  const name = String(b.name || '').trim().replace(/\s+/g, ' ');
  const email = String(b.email || '').trim().toLowerCase();
  const reason = String(b.reason || '').trim().replace(/\s+/g, ' ');
  if (name.length < 3 || name.length > 80) return { error: 'Escriba su nombre completo (entre 3 y 80 caracteres).' };
  if (email.length > 60 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { error: 'Escriba un correo electrónico válido (máximo 60 caracteres).' };
  if (reason.length < 5 || reason.length > 300) return { error: 'Cuéntenos su cargo o para qué necesita la cuenta (entre 5 y 300 caracteres).' };
  const role = SELF_SIGNUP_ROLES.includes(b.role) ? b.role : 'monitor';
  const problem = passwordProblem(b.password);
  if (problem) return { error: problem };
  return { value: { name, email, reason, role, password: b.password } };
};

// Registro de asistencia (formulario del código QR, formato EV-CAL-FO-03).
export const parseRegistration = (b) => {
  const txt = (v) => String(v ?? '').trim().replace(/\s+/g, ' ');
  const firstName = txt(b.firstName);
  const lastName = txt(b.lastName);
  const documentId = txt(b.documentId).replace(/\s/g, '');
  const entity = txt(b.entity);
  const email = String(b.email || '').trim().toLowerCase();
  const phone = txt(b.phone);
  const attendeeType = String(b.attendeeType || '');
  const consent = b.consent === 'si' ? 1 : b.consent === 'no' ? 0 : null;
  const signature = String(b.signature || '');
  const activityId = b.activityId === undefined || b.activityId === null || b.activityId === '' ? null : Number.parseInt(b.activityId, 10);
  if (firstName.length < 2 || firstName.length > 80) return { error: 'Escriba sus nombres (entre 2 y 80 caracteres).' };
  if (lastName.length < 2 || lastName.length > 80) return { error: 'Escriba sus apellidos (entre 2 y 80 caracteres).' };
  if (!/^[A-Za-z0-9.-]{4,20}$/.test(documentId)) return { error: 'Escriba su número de documento de identidad (entre 4 y 20 caracteres, sin espacios).' };
  if (entity.length < 2 || entity.length > 150) return { error: 'Escriba su entidad, dependencia o programa académico.' };
  if (email.length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { error: 'Escriba un correo electrónico válido.' };
  if (phone && !/^[0-9+() -]{7,20}$/.test(phone)) return { error: 'El teléfono de contacto no es válido.' };
  if (!ATTENDEE_TYPES.some(([k]) => k === attendeeType)) return { error: 'Elija el tipo de asistente.' };
  if (consent === null) return { error: 'Indique si autoriza el tratamiento de datos personales y el uso de la imagen.' };
  if (activityId !== null && !(activityId > 0)) return { error: 'La actividad no es válida.' };
  if (signature && (signature.length > 120_000 || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(signature))) return { error: 'La firma no es válida. Bórrela y vuelva a firmar.' };
  return { value: { firstName, lastName, documentId, entity, email, phone, attendeeType, consent, activityId, signature } };
};

// Resumen del contador de visitantes a partir de las filas de visitor_days ({ vid, visits, days, first, last }).
export const daysBefore = (day, n) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() - n); return d.toISOString().slice(0, 10); };
export const visitorSummary = (people) => {
  // Cuántas veces ve el sitio cada persona: páginas vistas (si no hay, visitas, para los datos antiguos).
  const seen = (p) => Math.max(p.views || 0, p.visits || 0);
  const buckets = [['1 vez', 1, 1], ['2 a 3 veces', 2, 3], ['4 a 10 veces', 4, 10], ['Más de 10 veces', 11, Infinity]]
    .map(([label, min, max]) => ({ label, people: people.filter((p) => seen(p) >= min && seen(p) <= max).length }));
  const top = [...people].sort((a, b) => seen(b) - seen(a) || b.visits - a.visits || (a.last < b.last ? 1 : -1)).slice(0, 10)
    .map((p) => ({ number: p.number || null, device: p.device || '', code: String(p.vid).toUpperCase(), visits: p.visits, views: seen(p), days: p.days, first: p.first, last: p.last }));
  const visits = people.reduce((a, p) => a + p.visits, 0);
  return { people: people.length, visits, returning: people.filter((p) => p.days > 1).length, average: people.length ? Math.round((visits / people.length) * 10) / 10 : 0, buckets, top };
};

// Tipo de dispositivo y navegador a partir del User-Agent (no identifica a la persona).
// hint: navegador que la página detecta y el User-Agent no muestra (Brave se presenta como Chrome).
export const deviceLabel = (ua, hint) => {
  const u = String(ua || '');
  const os = /Android/i.test(u) ? 'Android' : /iPhone|iPod/i.test(u) ? 'iPhone' : /iPad/i.test(u) ? 'iPad' : /Windows/i.test(u) ? 'Windows' : /Macintosh|Mac OS X/i.test(u) ? 'Mac' : /CrOS/i.test(u) ? 'Chromebook' : /Linux/i.test(u) ? 'Linux' : '';
  const kind = /iPad|Tablet/i.test(u) || (/Android/i.test(u) && !/Mobile/i.test(u)) ? 'Tableta' : /Mobi|iPhone|Android/i.test(u) ? 'Celular' : os ? 'Computador' : 'Dispositivo';
  const browser = /Edg\//.test(u) ? 'Edge' : /OPR\/|Opera/.test(u) ? 'Opera' : /SamsungBrowser/.test(u) ? 'Samsung Internet' : /Firefox|FxiOS/.test(u) ? 'Firefox' : /CriOS|Chrome/.test(u) ? 'Chrome' : /Safari/.test(u) ? 'Safari' : '';
  const name = hint === 'Brave' && (browser === 'Chrome' || !browser) ? 'Brave' : browser;
  return [kind, os].filter(Boolean).join(' ') + (name ? ` · ${name}` : '');
};

// Consulta y formato de la lista completa de visitantes (la usan los dos servidores).
export const VISITORS_SQL = 'SELECT d.vid, SUM(d.count) AS visits, SUM(d.views) AS views, COUNT(*) AS days, MIN(d.day) AS first, MAX(d.day) AS last, v.n AS number, v.device FROM visitor_days d LEFT JOIN visitors v ON v.vid = d.vid GROUP BY d.vid ORDER BY MAX(d.day) DESC, SUM(d.views) DESC LIMIT 2000';
export const visitorRow = (r) => ({ number: r.number || null, device: r.device || '', code: String(r.vid).toUpperCase(), visits: r.visits, views: Math.max(r.views || 0, r.visits || 0), days: r.days, first: r.first, last: r.last });

// Ruta de la página vista, limpia y corta (por ejemplo «ejemplar/10999»); vacía si no es válida.
export const cleanVisitPath = (p) => {
  const v = String(p || '').replace(/^\/herbario(?=\/)/, '').replace(/^\/+|\/+$/g, '');
  return /^[\w./-]{0,80}$/.test(v) && !v.startsWith('admin') && !v.startsWith('api') ? (v || 'inicio') : '';
};

// Fecha de hoy en Colombia (UTC-5), para el contador de visitas.
export const todayCO = (now = Date.now()) => new Date(now - 5 * 3600 * 1000).toISOString().slice(0, 10);

export const DEFAULT_MEMBERS = [
  ['Director(a)', 'Nombre pendiente', 'dirige el herbario, autoriza los servicios y representa a la colección ante la universidad.'],
  ['Curador(a)', 'Nombre pendiente', 'cuida la colección, verifica la identificación taxonómica y revisa los registros de los ejemplares.'],
  ['Auxiliar de colección', 'Nombre pendiente', 'prepara, seca, etiqueta y organiza el material botánico, y registra los datos de colecta.'],
  ['Investigadores y estudiantes', 'Nombres pendientes', 'realizan colectas y proyectos de investigación, y apoyan las actividades del herbario.'],
];

export const columns = (e) => e.fields.map((x) => `"${x.name}" ${x.type === 'int' || x.type === 'bool' ? 'INTEGER' : 'TEXT'}`);

// Normaliza y valida un registro; devuelve { value } o { error }.
export const clean = (entityName, input, { partial = false } = {}) => {
  const e = ENTITIES[entityName];
  const out = {};
  for (const fld of e.fields) {
    if (!(fld.name in input)) { if (!partial) out[fld.name] = fld.type === 'int' || fld.type === 'bool' ? 0 : ''; continue; }
    let v = input[fld.name];
    if (fld.type === 'bool') { out[fld.name] = v === true || v === 1 || v === '1' || /^(s[ií]|true|x)$/i.test(String(v)) ? 1 : 0; continue; }
    if (fld.type === 'int') {
      const n = Number.parseInt(v, 10);
      out[fld.name] = Number.isFinite(n) ? n : 0; continue;
    }
    if (Array.isArray(v)) v = v.join(', ');
    v = String(v ?? '').replace(/\u0000/g, '').trim();
    if (v.length > fld.max) return { error: `El campo "${fld.name}" supera ${fld.max} caracteres.` };
    if (fld.type === 'url' && v && !/^(https?:\/\/[^\s]+|\/uploads\/[A-Za-z0-9._-]+)$/i.test(v)) {
      return { error: `El campo "${fld.name}" debe ser un enlace http(s) o una imagen subida.` };
    }
    out[fld.name] = v;
  }
  return { value: out };
};

export const passwordProblem = (password) => {
  if (typeof password !== 'string' || password.length < 10) return 'La contraseña debe tener al menos 10 caracteres.';
  if (password.length > 200) return 'La contraseña es demasiado larga.';
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return 'La contraseña debe incluir letras y números.';
  return null;
};

export const requiredError = (entityName, value) => {
  if (entityName === 'specimens' && !value.catalogNumber) return 'El número de catálogo es obligatorio.';
  if (entityName === 'publications' && !value.name) return 'El nombre es obligatorio.';
  if (entityName === 'library' && !value.title) return 'El título es obligatorio.';
  if (entityName === 'members' && !value.role) return 'El cargo es obligatorio.';
  if (entityName === 'theses' && !value.title) return 'El título es obligatorio.';
  if (entityName === 'activities' && !value.name) return 'El nombre de la actividad es obligatorio.';
  if (entityName === 'activities' && value.date && !/^\d{4}-\d{2}-\d{2}$/.test(value.date)) return 'La fecha debe tener el formato AAAA-MM-DD.';
  if (entityName === 'activities' && value.speakerType && !['Interno', 'Externo'].includes(value.speakerType)) return 'El expositor debe ser Interno o Externo.';
  return null;
};
