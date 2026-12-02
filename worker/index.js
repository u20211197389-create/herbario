import { parseAccountRequest, ENTITIES, SETTING_KEYS, ROTATING_ROLES, REGISTRATION_COLUMNS, columns, clean, requiredError, passwordProblem, settingProblem, parseRegistration, todayCO, daysBefore, visitorSummary, deviceLabel, cleanVisitPath, VISITORS_SQL, visitorRow } from '../server/entities.js';
import { buildNewRequestMail, buildDecisionMail, buildResetMail, buildResetCodeMail, buildRegistrationMail } from '../server/mailtext.js';
import { mailConfigured, sendMail, noticeAddress } from './mailer.js';

const SESSION_MS = 8 * 60 * 60 * 1000;
const IMAGE_ACCESS_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_UPLOAD = 1_200_000;
const MAX_PDF = 8 * 1024 * 1024;
const RESET_MS = 60 * 60 * 1000;
const CODE_MS = 15 * 60 * 1000;
const CHUNK = 300_000; // caracteres base64 por fila (múltiplo de 4)
const PBKDF2_ITERATIONS = 100_000;

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; frame-src https://maps.google.com https://www.google.com; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const respond = (body, status = 200, headers = {}) => new Response(body, { status, headers: { ...SECURITY_HEADERS, ...headers } });
const json = (status, obj, headers = {}) => respond(JSON.stringify(obj), status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const unhex = (h) => Uint8Array.from(String(h).match(/../g) || [], (x) => parseInt(x, 16));
const newToken = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const hashToken = async (t) => hex(await crypto.subtle.digest('SHA-256', enc.encode(t)));

const pbkdf2 = async (password, salt) => {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITERATIONS }, key, 256));
};
const hashPassword = async (password) => {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${hex(salt)}$${hex(await pbkdf2(password, salt))}`;
};
// Con hash nulo se hace igualmente el cálculo para no revelar si el usuario existe.
const verifyPassword = async (password, stored) => {
  const [scheme, saltHex, hashHex] = String(stored || 'pbkdf2$00$00').split('$');
  const actual = await pbkdf2(password, unhex(saltHex || '00'));
  const expected = unhex(hashHex || '00');
  let diff = actual.length ^ expected.length;
  for (let i = 0; i < actual.length; i += 1) diff |= actual[i] ^ (expected[i] ?? 0);
  return Boolean(stored) && scheme === 'pbkdf2' && diff === 0;
};

const parseCookies = (request) => Object.fromEntries(String(request.headers.get('Cookie') || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => [k, v.join('=')]));
const cookie = (value, maxAge) => `sid=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}; Secure`;

const readJson = async (request, limit = 5 * 1024 * 1024) => {
  const raw = await request.arrayBuffer();
  if (raw.byteLength > limit) throw new HttpError(413, 'El contenido es demasiado grande.');
  try { const v = JSON.parse(new TextDecoder().decode(raw) || '{}'); return v && typeof v === 'object' ? v : {}; }
  catch { throw new HttpError(400, 'JSON no válido.'); }
};

// Límite de intentos por clave, guardado en D1 (el Worker no conserva memoria entre peticiones).
const blockedMinutes = async (env, key, max) => {
  const r = await env.DB.prepare('SELECT count, resetAt FROM rate_limits WHERE key = ?').bind(key).first();
  return r && r.resetAt > Date.now() && r.count >= max ? Math.ceil((r.resetAt - Date.now()) / 60000) : 0;
};
const hit = async (env, key, windowMs) => {
  const now = Date.now();
  await env.DB.prepare(`INSERT INTO rate_limits (key, count, resetAt) VALUES (?, 1, ?)
    ON CONFLICT(key) DO UPDATE SET count = CASE WHEN resetAt <= ? THEN 1 ELSE count + 1 END,
    resetAt = CASE WHEN resetAt <= ? THEN ? ELSE resetAt END`).bind(key, now + windowMs, now, now, now + windowMs).run();
};

const currentUser = async (request, env) => {
  const token = parseCookies(request).sid;
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const th = await hashToken(token);
  const row = await env.DB.prepare('SELECT u.id, u.username, u.displayName, u.email, u.avatar, u.role, s.expiresAt FROM sessions s JOIN users u ON u.id = s.userId WHERE s.tokenHash = ?').bind(th).first();
  if (!row) return null;
  if (row.expiresAt < Date.now()) { await env.DB.prepare('DELETE FROM sessions WHERE tokenHash = ?').bind(th).run(); return null; }
  return { id: row.id, username: row.username, displayName: row.displayName || '', email: row.email || '', avatar: row.avatar || '', role: row.role || 'administrador' };
};

const AVATAR_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
const parseProfile = (b) => {
  const username = String(b.username || '').trim();
  if (!/^[\w.@-]{3,60}$/.test(username)) throw new HttpError(400, 'Usuario no válido (3 a 60 caracteres: letras, números, . _ - @).');
  const displayName = String(b.displayName || '').trim().slice(0, 80);
  const email = String(b.email || '').trim().slice(0, 120);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Correo no válido.');
  const avatar = String(b.avatar || '');
  if (avatar && (avatar.length > 80_000 || !AVATAR_RE.test(avatar))) throw new HttpError(400, 'Imagen de perfil no válida.');
  return { username, displayName, email, avatar };
};

// El primer administrador se crea con los secretos ADMIN_USER y ADMIN_PASSWORD (solo si aún no hay usuarios).
const ensureAdmin = async (env) => {
  if (!env.ADMIN_USER || !env.ADMIN_PASSWORD) return;
  if (await env.DB.prepare('SELECT 1 FROM users LIMIT 1').first()) return;
  if (passwordProblem(env.ADMIN_PASSWORD) || !/^[\w.@-]{3,60}$/.test(env.ADMIN_USER)) return;
  await env.DB.prepare('INSERT INTO users (username, passwordHash) VALUES (?, ?)').bind(env.ADMIN_USER, await hashPassword(env.ADMIN_PASSWORD)).run();
};

const names = (e) => e.fields.map((x) => x.name);
const insertStmt = (env, entityName, value) => {
  const e = ENTITIES[entityName];
  const cols = names(e);
  return env.DB.prepare(`INSERT INTO ${e.table} (${cols.map((c) => `"${c}"`).join(',')}) VALUES (${cols.map(() => '?').join(',')})`).bind(...cols.map((c) => value[c]));
};
const updateStmt = (env, entityName, id, value) => {
  const e = ENTITIES[entityName];
  const cols = names(e).filter((c) => c !== e.key);
  return env.DB.prepare(`UPDATE ${e.table} SET ${cols.map((c) => `"${c}"=?`).join(',')} WHERE "${e.key}"=?`).bind(...cols.map((c) => value[c]), id);
};
const prepare = (entityName, record) => {
  const { value, error } = clean(entityName, record);
  if (error) throw new Error(error);
  const missing = requiredError(entityName, value);
  if (missing) throw new Error(missing);
  return value;
};

const list = async (env, entityName) => {
  const e = ENTITIES[entityName];
  const { results } = await env.DB.prepare(`SELECT ${e.key === 'id' ? 'id,' : ''}${names(e).map((c) => `"${c}"`).join(',')} FROM ${e.table} ORDER BY ${e.order}`).all();
  return results;
};

const getSettings = async (env) => {
  const out = Object.fromEntries(SETTING_KEYS.map((k) => [k, '']));
  const { results } = await env.DB.prepare('SELECT key, value FROM settings').all();
  for (const r of results) if (r.key in out) out[r.key] = r.value;
  return out;
};

const saveSettings = async (env, input) => {
  const stmts = [];
  for (const k of SETTING_KEYS) {
    if (!(k in input)) continue;
    const v = String(input[k] ?? '').trim();
    const problem = settingProblem(k, v);
    if (problem) throw new HttpError(400, problem);
    if (k === 'founderPhoto' && v && !/^(https?:\/\/[^\s]+|\/uploads\/[A-Za-z0-9._-]+)$/i.test(v)) throw new HttpError(400, 'La foto debe ser un enlace http(s) o una imagen subida.');
    if (k === 'tourImages' && v && v.split(/\r?\n/).some((l) => !/^(https?:\/\/[^\s]+|\/uploads\/[A-Za-z0-9._-]+|\/assets\/img\/tour\/[A-Za-z0-9._-]+)$/i.test(l.trim()))) throw new HttpError(400, 'Cada imagen debe ser un enlace http(s) o una imagen subida.');
    if (k === 'mapLink' && v && v !== '-' && /^https?:/i.test(v) && !/^https:\/\/(www\.|maps\.)?google\.com\/maps/i.test(v)) throw new HttpError(400, 'El mapa debe ser un enlace de Google Maps (google.com/maps) o el nombre del lugar. Los enlaces cortos (maps.app.goo.gl) no sirven: abra el enlace y copie la dirección larga.');
    stmts.push(env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(k, v));
  }
  if (stmts.length) await env.DB.batch(stmts);
};

const publicData = async (env) => {
  const [specs, lib, publications, members, theses, siteSettings] = await Promise.all([
    list(env, 'specimens'), list(env, 'library'), list(env, 'publications'), list(env, 'members'), list(env, 'theses'), getSettings(env)]);
  const split = (v) => (v ? v.split(',').map((x) => x.trim()).filter(Boolean) : []);
  return {
    specimens: specs.map(({ hideImage, ...s }) => { const image = hideImage ? '' : s.image; return { ...s, image, hasImage: Boolean(s.image), isType: Boolean(s.isType) }; }),
    libraryItems: lib.map(({ contributors, subjects, ...r }) => ({ ...r, contributors: split(contributors), subjects: split(subjects) })),
    publications: publications,
    siteMembers: members.filter((m) => !m.hidden).map(({ id, position, hidden, former, ...r }) => ({ ...r, former: Boolean(former) })),
    theses: theses.map(({ keywords, ...r }) => ({ ...r, keywords: split(keywords) })),
    siteSettings,
  };
};

const imageType = (b) => {
  if (b.length > 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)) return ['.png', 'image/png'];
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return ['.jpg', 'image/jpeg'];
  if (b.length > 12 && String.fromCharCode(...b.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...b.subarray(8, 12)) === 'WEBP') return ['.webp', 'image/webp'];
  if (b.length > 5 && String.fromCharCode(...b.subarray(0, 5)) === '%PDF-') return ['.pdf', 'application/pdf'];
  return null;
};

const toBase64 = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

const parseId = (entity, raw) => {
  let id;
  try { id = decodeURIComponent(raw); } catch { return null; }
  if (entity === 'specimens') return /^[\w.-]{1,20}$/.test(id) ? id : null;
  return /^\d+$/.test(id) ? Number(id) : null;
};

const serveUpload = async (request, env, url) => {
  const name = decodeURIComponent(url.pathname.slice('/uploads/'.length));
  if (!/^[A-Za-z0-9._-]{1,80}$/.test(name)) return respond('No encontrado', 404);
  const meta = await env.DB.prepare('SELECT type FROM uploads WHERE name = ?').bind(name).first();
  if (!meta) return respond('No encontrado', 404);
  const hidden = await env.DB.prepare('SELECT 1 FROM specimens WHERE image = ? AND hideImage = 1').bind(`/uploads/${name}`).first();
  if (hidden && !(await currentUser(request, env))) {
    // Sin sesión, una foto oculta solo se entrega con el enlace de una solicitud aprobada y vigente.
    const token = url.searchParams.get('t') || '';
    const ok = /^[a-f0-9]{64}$/.test(token) && await env.DB.prepare("SELECT 1 FROM image_requests r JOIN specimens s ON s.catalogNumber = r.catalogNumber WHERE r.token = ? AND r.status = 'aprobada' AND r.kind = 'imagen' AND r.expiresAt > ? AND s.image = ?").bind(token, Date.now(), `/uploads/${name}`).first();
    if (!ok) return respond('No encontrado', 404);
  }
  const { results } = await env.DB.prepare('SELECT data FROM upload_chunks WHERE name = ? ORDER BY idx').bind(name).all();
  const bin = atob(results.map((r) => r.data).join(''));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return respond(bytes, 200, { 'Content-Type': meta.type, 'Cache-Control': hidden ? 'private, no-store' : 'public, max-age=31536000, immutable' });
};

// Tablas y columnas agregadas después de la primera publicación: se crean solas una vez por instancia del Worker.
let schemaReady = null;
const ensureSchema = (env) => {
  schemaReady ??= (async () => {
    await env.DB.batch([
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS theses (id INTEGER PRIMARY KEY AUTOINCREMENT, ${columns(ENTITIES.theses).join(', ')})`),
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS activities (id INTEGER PRIMARY KEY AUTOINCREMENT, ${columns(ENTITIES.activities).join(', ')})`),
      env.DB.prepare('CREATE TABLE IF NOT EXISTS visits (day TEXT PRIMARY KEY, count INTEGER NOT NULL DEFAULT 0)'),
      env.DB.prepare('CREATE TABLE IF NOT EXISTS visitor_days (day TEXT NOT NULL, vid TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, vid))'),
      env.DB.prepare('CREATE TABLE IF NOT EXISTS visitor_pages (vid TEXT NOT NULL, path TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, last TEXT NOT NULL, PRIMARY KEY (vid, path))'),
      env.DB.prepare("CREATE TABLE IF NOT EXISTS visitors (n INTEGER PRIMARY KEY AUTOINCREMENT, vid TEXT NOT NULL UNIQUE, device TEXT NOT NULL DEFAULT '', firstDay TEXT NOT NULL)"),
      env.DB.prepare('CREATE TABLE IF NOT EXISTS registrations (id INTEGER PRIMARY KEY AUTOINCREMENT, firstName TEXT NOT NULL, lastName TEXT NOT NULL, email TEXT NOT NULL, createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)'),
      env.DB.prepare("CREATE TABLE IF NOT EXISTS account_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', email TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', passwordHash TEXT, userId INTEGER, status TEXT NOT NULL DEFAULT 'pendiente', createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, decidedAt TEXT)"),
      env.DB.prepare('CREATE TABLE IF NOT EXISTS password_resets (tokenHash TEXT PRIMARY KEY, userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expiresAt INTEGER NOT NULL)'),
    ]);
    for (const t of ['visits', 'visitor_days']) {
      const cols = (await env.DB.prepare(`PRAGMA table_info(${t})`).all()).results;
      if (!cols.some((c) => c.name === 'views')) await env.DB.prepare(`ALTER TABLE ${t} ADD COLUMN views INTEGER NOT NULL DEFAULT 0`).run();
    }
    await env.DB.prepare("INSERT OR IGNORE INTO visitors (vid, device, firstDay) SELECT vid, '', MIN(day) FROM visitor_days GROUP BY vid ORDER BY MIN(day), vid").run();
    const reqCols = (await env.DB.prepare('PRAGMA table_info(image_requests)').all()).results;
    if (!reqCols.some((c) => c.name === 'mailStatus')) await env.DB.prepare("ALTER TABLE image_requests ADD COLUMN mailStatus TEXT NOT NULL DEFAULT ''").run();
    const regCols = new Set((await env.DB.prepare('PRAGMA table_info(registrations)').all()).results.map((c) => c.name));
    for (const [name, type] of REGISTRATION_COLUMNS) if (!regCols.has(name)) await env.DB.prepare(`ALTER TABLE registrations ADD COLUMN ${name} ${type}`).run();
    for (const e of Object.values(ENTITIES)) {
      const have = new Set((await env.DB.prepare(`PRAGMA table_info(${e.table})`).all()).results.map((c) => c.name));
      for (const fld of e.fields) {
        if (have.has(fld.name)) continue;
        await env.DB.prepare(`ALTER TABLE ${e.table} ADD COLUMN "${fld.name}" ${fld.type === 'int' || fld.type === 'bool' ? 'INTEGER' : 'TEXT'}`).run();
        // Al aparecer la opción de ocultar integrantes, los perfiles rotativos quedan ocultos.
        if (e.table === 'members' && fld.name === 'hidden') await env.DB.prepare(`UPDATE members SET hidden = 1 WHERE role IN (${ROTATING_ROLES.map(() => '?').join(',')})`).bind(...ROTATING_ROLES).run();
      }
    }
  })().catch((e) => { schemaReady = null; throw e; });
  return schemaReady;
};

const handleApi = async (request, env, url, ctx) => {
  const method = request.method;
  const route = url.pathname;
  const ip = request.headers.get('CF-Connecting-IP') || 'x';

  if (method !== 'GET' && method !== 'HEAD' && !request.headers.get('X-Requested-With')) throw new HttpError(403, 'Solicitud no permitida.');

  if (route === '/api/solicitudes-imagen' && method === 'POST') {
    if (await blockedMinutes(env, `req:${ip}`, 5)) throw new HttpError(429, 'Demasiadas solicitudes. Intente de nuevo más tarde.');
    const body = await readJson(request, 10_000);
    const kind = body.kind === 'descarga' ? 'descarga' : 'imagen';
    const catalogNumber = String(body.catalogNumber || '').slice(0, kind === 'descarga' ? 200 : 20);
    const email = String(body.email || '').trim();
    const reason = String(body.reason || '').trim();
    if (email.length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new HttpError(400, 'Indique un correo electrónico válido.');
    if (reason.length < 5 || reason.length > 1000) throw new HttpError(400, 'Indique el motivo de la solicitud (entre 5 y 1000 caracteres).');
    if (!catalogNumber) throw new HttpError(400, 'Falta el ejemplar.');
    if (kind === 'imagen') {
      const specimen = await env.DB.prepare('SELECT image FROM specimens WHERE catalogNumber = ?').bind(catalogNumber).first();
      if (!specimen || !specimen.image) throw new HttpError(404, 'Este ejemplar no tiene imagen disponible.');
    }
    await env.DB.prepare('INSERT INTO image_requests (catalogNumber, email, reason, kind) VALUES (?, ?, ?, ?)').bind(catalogNumber, email, reason, kind).run();
    await hit(env, `req:${ip}`, 60 * 60 * 1000);
    if (mailConfigured(env) && noticeAddress(env)) {
      const site = (env.PUBLIC_URL || url.origin).replace(/\/+$/, '');
      ctx?.waitUntil(sendMail(env, buildNewRequestMail(noticeAddress(env), { kind, catalogNumber, email, reason }, site)).catch((e) => console.error('Error enviando aviso de solicitud:', e.message)));
    }
    return json(201, { ok: true });
  }

  const origin = (env.PUBLIC_URL || url.origin).replace(/\/+$/, '');

  // Contador de visitas: el sitio lo llama una vez por sesión del navegador.
  if (route === '/api/visita' && method === 'POST') {
    // vid: código anónimo al azar que el navegador guarda para distinguir personas (no es un dato personal).
    const visitBody = await readJson(request, 1_000);
    const vid = String(visitBody.vid || '');
    // newVisit: primera página de la visita (sesión del navegador); cada carga suma una página vista.
    const nv = visitBody.newVisit === false ? 0 : 1;
    if (!(await blockedMinutes(env, `visit:${ip}`, 1500))) {
      const day = todayCO();
      const stmts = [env.DB.prepare('INSERT INTO visits (day, count, views) VALUES (?, ?, 1) ON CONFLICT(day) DO UPDATE SET count = count + excluded.count, views = views + 1').bind(day, nv)];
      if (/^[a-f0-9]{16,40}$/.test(vid)) {
        stmts.push(env.DB.prepare('INSERT INTO visitor_days (day, vid, count, views) VALUES (?, ?, ?, 1) ON CONFLICT(day, vid) DO UPDATE SET count = count + excluded.count, views = views + 1').bind(day, vid, nv));
        stmts.push(env.DB.prepare('INSERT INTO visitors (vid, device, firstDay) VALUES (?, ?, ?) ON CONFLICT(vid) DO UPDATE SET device = excluded.device').bind(vid, deviceLabel(request.headers.get('User-Agent'), visitBody.browser), day));
        const path = cleanVisitPath(visitBody.path);
        if (path) stmts.push(env.DB.prepare('INSERT INTO visitor_pages (vid, path, count, last) VALUES (?, ?, 1, ?) ON CONFLICT(vid, path) DO UPDATE SET count = count + 1, last = excluded.last').bind(vid, path, day));
      }
      await env.DB.batch(stmts);
      await hit(env, `visit:${ip}`, 60 * 60 * 1000);
    }
    return json(200, { ok: true });
  }

  // Registro de estudiantes desde el código QR (Formato 02).
  if (route === '/api/registro' && method === 'POST') {
    if (await blockedMinutes(env, `reg:${ip}`, 200)) throw new HttpError(429, 'Demasiados registros desde este equipo. Intente más tarde.');
    const { value, error } = parseRegistration(await readJson(request, 150_000));
    if (error) throw new HttpError(400, error);
    const act = value.activityId ? await env.DB.prepare('SELECT name, closed FROM activities WHERE id = ?').bind(value.activityId).first() : null;
    if (value.activityId && (!act || act.closed)) throw new HttpError(400, 'Esta actividad no existe o ya cerró el registro.');
    await env.DB.prepare('INSERT INTO registrations (firstName, lastName, documentId, entity, email, phone, attendeeType, consent, activityId, signature) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(value.firstName, value.lastName, value.documentId, value.entity, value.email, value.phone, value.attendeeType, value.consent, value.activityId, value.signature).run();
    await hit(env, `reg:${ip}`, 60 * 60 * 1000);
    if (mailConfigured(env)) ctx?.waitUntil(sendMail(env, buildRegistrationMail(value, act?.name, origin)).catch((e) => console.error('Error enviando correo:', e.message)));
    return json(201, { ok: true });
  }

  // Actividades con el registro abierto, para la página pública de registro.
  if (route === '/api/actividades' && method === 'GET') {
    return json(200, (await env.DB.prepare('SELECT id, name, place, date, time FROM activities WHERE closed IS NOT 1 ORDER BY date DESC, id DESC LIMIT 50').all()).results);
  }

  // Datos públicos de una actividad, para el encabezado del formulario de registro.
  const actMatch = route.match(/^\/api\/actividad\/(\d{1,9})$/);
  if (actMatch && method === 'GET') {
    const act = await env.DB.prepare('SELECT id, name, objective, speaker, speakerType, place, date, time, closed FROM activities WHERE id = ?').bind(Number(actMatch[1])).first();
    if (!act) throw new HttpError(404, 'La actividad no existe.');
    return json(200, { ...act, closed: Boolean(act.closed) });
  }

  // Olvidé mi contraseña: se envía un enlace de 1 hora al correo de la cuenta. La respuesta no revela si existe.
  if (route === '/api/password/olvido' && method === 'POST') {
    if (await blockedMinutes(env, `forgot:${ip}`, 5)) throw new HttpError(429, 'Demasiados intentos. Intente de nuevo más tarde.');
    await hit(env, `forgot:${ip}`, 60 * 60 * 1000);
    const body = await readJson(request, 2_000);
    const who = String(body.email || '').trim().toLowerCase().slice(0, 150);
    const row = who ? await env.DB.prepare('SELECT id, username, email FROM users WHERE lower(email) = ? OR lower(username) = ?').bind(who, who).first() : null;
    // Sin correo configurado no se puede enviar el código: la solicitud le llega al administrador (Usuarios → Solicitudes de acceso).
    if (!mailConfigured(env)) {
      if (row && !(await env.DB.prepare("SELECT 1 FROM account_requests WHERE kind = 'contraseña' AND userId = ? AND status = 'pendiente'").bind(row.id).first())) {
        await env.DB.prepare("INSERT INTO account_requests (kind, email, userId) VALUES ('contraseña', ?, ?)").bind(who, row.id).run();
      }
      return json(200, { ok: true, viaAdmin: true });
    }
    // El panel es interno: se avisa claramente si el correo no tiene cuenta o la cuenta no tiene correo.
    if (!row) throw new HttpError(404, 'No hay ninguna cuenta del panel con ese correo. Revise que esté bien escrito o cree una cuenta.');
    // Código de 6 dígitos al correo registrado de la cuenta; vence en 15 minutos.
    const to = [row.email, row.username].find((x) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x || ''));
    if (!to) throw new HttpError(400, 'Esa cuenta no tiene un correo registrado. Pídale a un administrador que se lo agregue en Usuarios.');
    {
      const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0');
      await env.DB.batch([
        env.DB.prepare('DELETE FROM password_resets WHERE userId = ? OR expiresAt < ?').bind(row.id, Date.now()),
        env.DB.prepare('INSERT INTO password_resets (tokenHash, userId, expiresAt) VALUES (?, ?, ?)').bind(await hashToken(`${row.id}:${code}`), row.id, Date.now() + CODE_MS),
      ]);
      try { await sendMail(env, buildResetCodeMail(to, code, origin)); } catch (e) {
        console.error('Error enviando correo:', e.message);
        throw new HttpError(502, 'No se pudo enviar el correo con el código. Intente de nuevo en unos minutos.');
      }
    }
    return json(200, { ok: true, codeSent: true });
  }

  // Segundo paso: correo + código recibido + contraseña nueva.
  if (route === '/api/password/codigo' && method === 'POST') {
    if (await blockedMinutes(env, `code:${ip}`, 15)) throw new HttpError(429, 'Demasiados intentos. Intente de nuevo más tarde.');
    await hit(env, `code:${ip}`, 60 * 60 * 1000);
    const body = await readJson(request, 2_000);
    const who = String(body.email || '').trim().toLowerCase().slice(0, 150);
    const code = String(body.code || '').replace(/\D/g, '');
    const user = who ? await env.DB.prepare('SELECT id FROM users WHERE lower(email) = ? OR lower(username) = ?').bind(who, who).first() : null;
    if (user) {
      if (await blockedMinutes(env, `code-user:${user.id}`, 5)) {
        await env.DB.prepare('DELETE FROM password_resets WHERE userId = ?').bind(user.id).run();
        throw new HttpError(429, 'Demasiados códigos equivocados. Pida un código nuevo en unos minutos.');
      }
      await hit(env, `code-user:${user.id}`, 15 * 60 * 1000);
    }
    const ok = user && code.length === 6 && await env.DB.prepare('SELECT 1 FROM password_resets WHERE tokenHash = ? AND userId = ? AND expiresAt > ?').bind(await hashToken(`${user.id}:${code}`), user.id, Date.now()).first();
    if (!ok) throw new HttpError(400, 'El código no es correcto o ya venció. Revise el correo o pida uno nuevo.');
    const problem = passwordProblem(body.password);
    if (problem) throw new HttpError(400, problem);
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET passwordHash = ? WHERE id = ?').bind(await hashPassword(body.password), user.id),
      env.DB.prepare('DELETE FROM password_resets WHERE userId = ?').bind(user.id),
      env.DB.prepare('DELETE FROM sessions WHERE userId = ?').bind(user.id),
      env.DB.prepare("UPDATE account_requests SET status = 'atendida', decidedAt = CURRENT_TIMESTAMP WHERE kind = 'contraseña' AND userId = ? AND status = 'pendiente'").bind(user.id),
      env.DB.prepare("INSERT INTO account_requests (kind, email, userId, reason, status, decidedAt) VALUES ('contraseña', ?, ?, 'Cambiada con el código enviado al correo', 'cambiada', CURRENT_TIMESTAMP)").bind(who, user.id),
    ]);
    return json(200, { ok: true });
  }

  // Solicitud de cuenta del panel: queda pendiente hasta que un administrador la apruebe y elija el tipo de usuario.
  if (route === '/api/cuenta/solicitud' && method === 'POST') {
    if (await blockedMinutes(env, `acct:${ip}`, 5)) throw new HttpError(429, 'Demasiadas solicitudes. Intente de nuevo más tarde.');
    await hit(env, `acct:${ip}`, 60 * 60 * 1000);
    const { value, error } = parseAccountRequest(await readJson(request, 5_000));
    if (error) throw new HttpError(400, error);
    if (await env.DB.prepare('SELECT 1 FROM users WHERE lower(username) = ? OR lower(email) = ?').bind(value.email, value.email).first()) throw new HttpError(409, 'Ya existe una cuenta con ese correo. Si no recuerda la contraseña, use «¿Olvidó su contraseña?».');
    // La cuenta se crea de inmediato; queda anotada en el historial de Usuarios para que el administrador la vea.
    await env.DB.batch([
      env.DB.prepare('INSERT INTO users (username, passwordHash, role, displayName, email) VALUES (?, ?, ?, ?, ?)').bind(value.email, await hashPassword(value.password), value.role, value.name, value.email),
      env.DB.prepare("UPDATE account_requests SET status = 'aprobada', passwordHash = NULL, decidedAt = CURRENT_TIMESTAMP WHERE kind = 'cuenta' AND email = ? AND status = 'pendiente'").bind(value.email),
      env.DB.prepare("INSERT INTO account_requests (kind, name, email, reason, status, decidedAt) VALUES ('cuenta', ?, ?, ?, 'creada', CURRENT_TIMESTAMP)").bind(value.name, value.email, `${value.reason} (tipo: ${value.role})`),
    ]);
    return json(201, { ok: true });
  }

  if (route === '/api/password/restablecer' && method === 'POST') {
    if (await blockedMinutes(env, `reset:${ip}`, 10)) throw new HttpError(429, 'Demasiados intentos. Intente de nuevo más tarde.');
    await hit(env, `reset:${ip}`, 60 * 60 * 1000);
    const { token, password } = await readJson(request, 2_000);
    const row = /^[a-f0-9]{64}$/.test(String(token || '')) ? await env.DB.prepare('SELECT userId FROM password_resets WHERE tokenHash = ? AND expiresAt > ?').bind(await hashToken(token), Date.now()).first() : null;
    if (!row) throw new HttpError(400, 'El enlace no es válido o ya venció. Solicite uno nuevo.');
    const problem = passwordProblem(password);
    if (problem) throw new HttpError(400, problem);
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET passwordHash = ? WHERE id = ?').bind(await hashPassword(password), row.userId),
      env.DB.prepare('DELETE FROM password_resets WHERE userId = ?').bind(row.userId),
      env.DB.prepare('DELETE FROM sessions WHERE userId = ?').bind(row.userId),
    ]);
    return json(200, { ok: true });
  }

  if (route === '/api/imagen-acceso' && method === 'GET') {
    const token = url.searchParams.get('token') || '';
    const row = /^[a-f0-9]{64}$/.test(token)
      ? await env.DB.prepare("SELECT r.catalogNumber, s.image FROM image_requests r JOIN specimens s ON s.catalogNumber = r.catalogNumber WHERE r.token = ? AND r.status = 'aprobada' AND r.expiresAt > ?").bind(token, Date.now()).first()
      : null;
    if (!row || !row.image) throw new HttpError(404, 'El enlace no es válido o ya venció.');
    return json(200, { catalogNumber: row.catalogNumber, image: `${row.image}?t=${token}` });
  }

  if (route === '/api/login' && method === 'POST') {
    const wait = await blockedMinutes(env, `login:${ip}`, 5);
    if (wait) throw new HttpError(429, `Demasiados intentos. Intente de nuevo en ${wait} minuto(s).`);
    await ensureAdmin(env);
    const { username, password } = await readJson(request, 10_000);
    const row = await env.DB.prepare('SELECT id, passwordHash FROM users WHERE username = ?').bind(String(username || '').slice(0, 100)).first();
    const ok = await verifyPassword(String(password || '').slice(0, 200), row?.passwordHash);
    if (!ok) { await hit(env, `login:${ip}`, 15 * 60 * 1000); throw new HttpError(401, 'Usuario o contraseña incorrectos.'); }
    await env.DB.prepare('DELETE FROM rate_limits WHERE key = ?').bind(`login:${ip}`).run();
    const token = newToken();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sessions WHERE expiresAt < ?').bind(Date.now()),
      env.DB.prepare('INSERT INTO sessions (tokenHash, userId, expiresAt) VALUES (?, ?, ?)').bind(await hashToken(token), row.id, Date.now() + SESSION_MS),
    ]);
    return json(200, { ok: true }, { 'Set-Cookie': cookie(token, SESSION_MS / 1000) });
  }

  if (route === '/api/logout' && method === 'POST') {
    const token = parseCookies(request).sid;
    if (token) await env.DB.prepare('DELETE FROM sessions WHERE tokenHash = ?').bind(await hashToken(token)).run();
    return json(200, { ok: true }, { 'Set-Cookie': cookie('', 0) });
  }

  const user = await currentUser(request, env);
  if (route === '/api/me') return user ? json(200, user) : json(401, { error: 'No autenticado.' });
  if (!user) throw new HttpError(401, 'Debe iniciar sesión.');

  if (route === '/api/admin/profile' && method === 'PUT') {
    const p = parseProfile(await readJson(request, 100_000));
    const clash = await env.DB.prepare('SELECT id FROM users WHERE username = ? AND id <> ?').bind(p.username, user.id).first();
    if (clash) throw new HttpError(409, 'Ese usuario ya existe.');
    await env.DB.prepare('UPDATE users SET username = ?, displayName = ?, email = ?, avatar = ? WHERE id = ?').bind(p.username, p.displayName, p.email, p.avatar, user.id).run();
    return json(200, { id: user.id, ...p });
  }

  if (route === '/api/admin/places' && method === 'GET') {
    if (user.role !== 'administrador') throw new HttpError(403, 'No tiene permiso para esta acción.');
    const q = (url.searchParams.get('q') || '').trim().slice(0, 120);
    if (q.length < 3) return json(200, []);
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=8&accept-language=es&viewbox=-79.1,13.5,-66.8,-4.3&q=${encodeURIComponent(q)}`, { headers: { 'User-Agent': 'HerbarioSURCO/1.0 (herbario@usco.edu.co)' }, signal: AbortSignal.timeout(6000) }).catch(() => null);
    if (!r || !r.ok) throw new HttpError(502, 'No se pudo consultar el buscador de lugares.');
    const found = await r.json();
    return json(200, found.map((p) => ({ name: String(p.display_name || '').slice(0, 200), lat: Number(p.lat), lon: Number(p.lon) })).filter((p) => p.name && Number.isFinite(p.lat) && Number.isFinite(p.lon)));
  }
  if (route === '/api/admin/settings') {
    if (method === 'GET') {
      if (!['administrador', 'curador'].includes(user.role)) throw new HttpError(403, 'No tiene permiso para consultar esta sección.');
      return json(200, await getSettings(env));
    }
    if (method === 'PUT') {
      if (user.role !== 'administrador') throw new HttpError(403, 'Solo un administrador puede modificar esta sección.');
      await saveSettings(env, await readJson(request, 100_000)); return json(200, await getSettings(env));
    }
  }

  if (route === '/api/admin/password' && method === 'POST') {
    const { current, next } = await readJson(request, 10_000);
    const row = await env.DB.prepare('SELECT passwordHash FROM users WHERE id = ?').bind(user.id).first();
    if (!(await verifyPassword(String(current || ''), row.passwordHash))) throw new HttpError(400, 'La contraseña actual no es correcta.');
    const problem = passwordProblem(next);
    if (problem) throw new HttpError(400, problem);
    await env.DB.prepare('UPDATE users SET passwordHash = ? WHERE id = ?').bind(await hashPassword(next), user.id).run();
    return json(200, { ok: true });
  }

  if (route === '/api/admin/visitas' && method === 'GET') {
    if (!['administrador', 'curador'].includes(user.role)) throw new HttpError(403, 'No tiene permiso para consultar esta sección.');
    const today = todayCO();
    const { results: days } = await env.DB.prepare('SELECT v.day, v.count, v.views, (SELECT COUNT(*) FROM visitor_days d WHERE d.day = v.day) AS people FROM visits v ORDER BY v.day DESC LIMIT 365').all();
    const sum = await env.DB.prepare('SELECT COALESCE(SUM(count), 0) AS n, COALESCE(SUM(views), 0) AS v FROM visits').first();
    const peopleSince = async (day) => (await env.DB.prepare('SELECT COUNT(DISTINCT vid) AS n FROM visitor_days WHERE day >= ?').bind(day).first()).n;
    const { results: people } = await env.DB.prepare('SELECT d.vid, SUM(d.count) AS visits, SUM(d.views) AS views, COUNT(*) AS days, MIN(d.day) AS first, MAX(d.day) AS last, v.n AS number, v.device FROM visitor_days d LEFT JOIN visitors v ON v.vid = d.vid GROUP BY d.vid').all();
    const since = (await env.DB.prepare('SELECT MIN(day) AS d FROM visitor_days').first()).d;
    return json(200, { total: sum.n, today, days, since, peopleToday: await peopleSince(today), people7: await peopleSince(daysBefore(today, 6)), people30: await peopleSince(daysBefore(today, 29)), peopleMonth: await peopleSince(`${today.slice(0, 7)}-01`), ...visitorSummary(people), visits: undefined, totalViews: sum.v, peopleTotal: people.length });
  }


  // Lista de todos los visitantes y detalle de uno (historial por día y secciones vistas).
  const visMatch = route.match(/^\/api\/admin\/visitantes(?:\/([a-f0-9]{16,40}))?$/i);
  if (visMatch && method === 'GET') {
    if (!['administrador', 'curador'].includes(user.role)) throw new HttpError(403, 'No tiene permiso para consultar esta sección.');
    if (!visMatch[1]) return json(200, (await env.DB.prepare(VISITORS_SQL).all()).results.map(visitorRow));
    const vid = visMatch[1].toLowerCase();
    const info = (await env.DB.prepare('SELECT n AS number, device FROM visitors WHERE vid = ?').bind(vid).first()) || {};
    const days = (await env.DB.prepare('SELECT day, count AS visits, views FROM visitor_days WHERE vid = ? ORDER BY day DESC').bind(vid).all()).results;
    if (!days.length) throw new HttpError(404, 'Visitante no encontrado.');
    const pages = (await env.DB.prepare('SELECT path, count, last FROM visitor_pages WHERE vid = ? ORDER BY count DESC, last DESC LIMIT 100').bind(vid).all()).results;
    return json(200, { code: vid.toUpperCase(), number: info.number || null, device: info.device || '', days, pages });
  }

  const regMatch = route.match(/^\/api\/admin\/registros(?:\/(\d+))?$/);
  if (regMatch) {
    if (!['administrador', 'curador'].includes(user.role)) throw new HttpError(403, 'No tiene permiso para consultar los registros.');
    if (!regMatch[1] && method === 'GET') return json(200, (await env.DB.prepare('SELECT id, firstName, lastName, documentId, entity, email, phone, attendeeType, consent, activityId, signature, createdAt FROM registrations ORDER BY id').all()).results);
    if (regMatch[1] && method === 'DELETE') {
      if (user.role !== 'administrador') throw new HttpError(403, 'Solo un administrador puede eliminar registros.');
      await env.DB.prepare('DELETE FROM registrations WHERE id = ?').bind(Number(regMatch[1])).run();
      return json(200, { ok: true });
    }
  }

  if (route === '/api/admin/upload' && method === 'POST') {
    if (!['administrador', 'curador', 'pasante', 'auxiliar'].includes(user.role)) throw new HttpError(403, 'No tiene permiso para subir imágenes.');
    const raw = await request.arrayBuffer();
    if (raw.byteLength > MAX_PDF) throw new HttpError(413, 'El archivo supera 8 MB.');
    const bytes = new Uint8Array(raw);
    const kind = imageType(bytes);
    if (!kind) throw new HttpError(400, 'Solo se permiten imágenes PNG, JPG o WEBP, o documentos PDF.');
    if (kind[0] === '.pdf' && user.role !== 'administrador') throw new HttpError(403, 'Solo un administrador puede subir documentos PDF.');
    if (kind[0] !== '.pdf' && raw.byteLength > MAX_UPLOAD) throw new HttpError(413, 'La imagen supera 1,2 MB.');
    const name = `${hex(crypto.getRandomValues(new Uint8Array(12)))}${kind[0]}`;
    const b64 = toBase64(bytes);
    const stmts = [env.DB.prepare('INSERT INTO uploads (name, type) VALUES (?, ?)').bind(name, kind[1])];
    for (let i = 0, idx = 0; i < b64.length; i += CHUNK, idx += 1) stmts.push(env.DB.prepare('INSERT INTO upload_chunks (name, idx, data) VALUES (?, ?, ?)').bind(name, idx, b64.slice(i, i + CHUNK)));
    await env.DB.batch(stmts);
    return json(201, { url: `/uploads/${name}` });
  }

  const requestMatch = route.match(/^\/api\/admin\/solicitudes(?:\/(\d+))?$/);
  if (requestMatch) {
    const id = requestMatch[1] ? Number(requestMatch[1]) : null;
    if (!['administrador', 'curador'].includes(user.role)) throw new HttpError(403, 'No tiene permiso para consultar solicitudes.');
    if (method !== 'GET' && user.role !== 'administrador') throw new HttpError(403, 'Solo un administrador puede gestionar solicitudes.');
    if (!id && method === 'GET') return json(200, (await env.DB.prepare('SELECT id, catalogNumber, email, reason, status, token, expiresAt, createdAt, decidedAt, kind, mailStatus FROM image_requests ORDER BY id DESC').all()).results);
    if (id && method === 'PATCH') {
      const { status, resend } = await readJson(request, 1_000);
      const row = await env.DB.prepare('SELECT kind, email, catalogNumber, status, token FROM image_requests WHERE id = ?').bind(id).first();
      if (!row) throw new HttpError(404, 'Solicitud no encontrada.');
      let mail;
      if (resend) {
        // Reenviar la respuesta de una solicitud ya decidida, con el mismo enlace.
        if (row.status === 'pendiente') throw new HttpError(400, 'Primero apruebe o rechace la solicitud.');
        mail = buildDecisionMail(row, row.status, row.token, origin);
      } else {
        if (status !== 'aprobada' && status !== 'rechazada') throw new HttpError(400, 'Estado no válido.');
        const grant = status === 'aprobada' && row.kind === 'imagen';
        const token = grant ? newToken() : null;
        const expiresAt = grant ? Date.now() + IMAGE_ACCESS_MS : null;
        await env.DB.prepare('UPDATE image_requests SET status = ?, token = ?, expiresAt = ?, decidedAt = CURRENT_TIMESTAMP WHERE id = ?').bind(status, token, expiresAt, id).run();
        mail = buildDecisionMail(row, status, token, origin);
      }
      let mailSent = false;
      let mailError = '';
      if (mailConfigured(env)) {
        try { await sendMail(env, mail); mailSent = true; } catch (e) { mailError = e.message; console.error('Error enviando correo:', e.message); }
      }
      const mailStatus = mailSent ? 'enviado' : mailConfigured(env) ? `error: ${mailError}`.slice(0, 300) : 'sin configurar';
      await env.DB.prepare('UPDATE image_requests SET mailStatus = ? WHERE id = ?').bind(mailStatus, id).run();
      return json(200, { ok: true, mailSent, mailError, mailStatus, mail });
    }
    if (id && method === 'DELETE') {
      await env.DB.prepare('DELETE FROM image_requests WHERE id = ?').bind(id).run();
      return json(200, { ok: true });
    }
  }

  // Solicitudes de acceso: cuentas nuevas y contraseñas olvidadas (solo el administrador).
  const acctMatch = route.match(/^\/api\/admin\/solicitudes-cuenta(?:\/(\d+))?$/);
  if (acctMatch) {
    if (user.role !== 'administrador') throw new HttpError(403, 'Solo un administrador puede gestionar las solicitudes de acceso.');
    const id = acctMatch[1] ? Number(acctMatch[1]) : null;
    if (!id && method === 'GET') return json(200, (await env.DB.prepare("SELECT id, kind, name, email, reason, userId, status, createdAt, decidedAt FROM account_requests ORDER BY (status = 'pendiente') DESC, id DESC LIMIT 300").all()).results);
    const r = id ? await env.DB.prepare('SELECT * FROM account_requests WHERE id = ?').bind(id).first() : null;
    if (!r) throw new HttpError(404, 'Solicitud no encontrada.');
    if (method === 'DELETE') { await env.DB.prepare('DELETE FROM account_requests WHERE id = ?').bind(id).run(); return json(200, { ok: true }); }
    if (method !== 'POST') throw new HttpError(405, 'Método no permitido.');
    if (r.status !== 'pendiente') throw new HttpError(400, 'Esta solicitud ya fue atendida.');
    const b = await readJson(request, 5_000);
    const close = (status) => env.DB.prepare('UPDATE account_requests SET status = ?, passwordHash = NULL, decidedAt = CURRENT_TIMESTAMP WHERE id = ?').bind(status, id);
    if (b.action === 'rechazar') { await close('rechazada').run(); return json(200, { ok: true }); }
    if (r.kind === 'cuenta' && b.action === 'aprobar') {
      if (!['administrador', 'curador', 'pasante', 'auxiliar', 'monitor'].includes(b.role)) throw new HttpError(400, 'Seleccione un tipo de usuario válido.');
      if (await env.DB.prepare('SELECT 1 FROM users WHERE lower(username) = ? OR lower(email) = ?').bind(r.email, r.email).first()) throw new HttpError(409, 'Ya existe un usuario con ese correo.');
      await env.DB.batch([
        env.DB.prepare('INSERT INTO users (username, passwordHash, role, displayName, email) VALUES (?, ?, ?, ?, ?)').bind(r.email, r.passwordHash, b.role, r.name, r.email),
        close('aprobada'),
      ]);
      return json(200, { ok: true });
    }
    if (r.kind === 'contraseña' && b.action === 'restablecer') {
      const problem = passwordProblem(b.password);
      if (problem) throw new HttpError(400, problem);
      if (!(await env.DB.prepare('SELECT 1 FROM users WHERE id = ?').bind(r.userId).first())) throw new HttpError(404, 'El usuario ya no existe.');
      await env.DB.batch([
        env.DB.prepare('UPDATE users SET passwordHash = ? WHERE id = ?').bind(await hashPassword(b.password), r.userId),
        env.DB.prepare('DELETE FROM sessions WHERE userId = ?').bind(r.userId),
        close('atendida'),
      ]);
      return json(200, { ok: true });
    }
    throw new HttpError(400, 'Acción no válida.');
  }

  if (route === '/api/admin/users') {
    if (user.role !== 'administrador') throw new HttpError(403, 'Solo un administrador puede gestionar usuarios.');
    if (method === 'GET') return json(200, (await env.DB.prepare('SELECT id, username, displayName, email, avatar, role, createdAt FROM users ORDER BY id').all()).results);
    if (method === 'POST') {
      const { username, password, role } = await readJson(request, 10_000);
      const name = String(username || '').trim();
      const userRole = String(role || '');
      if (!['administrador', 'curador', 'pasante', 'auxiliar', 'monitor'].includes(userRole)) throw new HttpError(400, 'Seleccione un tipo de usuario válido.');
      if (!/^[\w.@-]{3,60}$/.test(name)) throw new HttpError(400, 'Usuario no válido (3 a 60 caracteres: letras, números, . _ - @).');
      const problem = passwordProblem(password);
      if (problem) throw new HttpError(400, problem);
      if (await env.DB.prepare('SELECT 1 FROM users WHERE username = ?').bind(name).first()) throw new HttpError(409, 'Ese usuario ya existe.');
      await env.DB.prepare('INSERT INTO users (username, passwordHash, role) VALUES (?, ?, ?)').bind(name, await hashPassword(password), userRole).run();
      return json(201, { ok: true });
    }
  }
  const userMatch = route.match(/^\/api\/admin\/users\/(\d+)$/);
  if (userMatch && method === 'PUT') {
    if (user.role !== 'administrador') throw new HttpError(403, 'Solo un administrador puede gestionar usuarios.');
    const id = Number(userMatch[1]);
    const target = await env.DB.prepare('SELECT role FROM users WHERE id = ?').bind(id).first();
    if (!target) throw new HttpError(404, 'Usuario no encontrado.');
    const b = await readJson(request, 100_000);
    const p = parseProfile(b);
    const newRole = String(b.role || target.role);
    if (!['administrador', 'curador', 'pasante', 'auxiliar', 'monitor'].includes(newRole)) throw new HttpError(400, 'Seleccione un tipo de usuario válido.');
    if (target.role === 'administrador' && newRole !== 'administrador' && (await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'administrador'").first()).n <= 1) throw new HttpError(400, 'Debe quedar al menos un administrador.');
    if (await env.DB.prepare('SELECT id FROM users WHERE username = ? AND id <> ?').bind(p.username, id).first()) throw new HttpError(409, 'Ese usuario ya existe.');
    const pass = String(b.password || '');
    if (pass) { const problem = passwordProblem(pass); if (problem) throw new HttpError(400, problem); }
    await env.DB.prepare('UPDATE users SET username = ?, displayName = ?, email = ?, avatar = ?, role = ? WHERE id = ?').bind(p.username, p.displayName, p.email, p.avatar, newRole, id).run();
    if (pass) await env.DB.prepare('UPDATE users SET passwordHash = ? WHERE id = ?').bind(await hashPassword(pass), id).run();
    return json(200, { ok: true });
  }
  if (userMatch && method === 'DELETE') {
    if (user.role !== 'administrador') throw new HttpError(403, 'Solo un administrador puede gestionar usuarios.');
    const id = Number(userMatch[1]);
    if (id === user.id) throw new HttpError(400, 'No puede eliminar su propio usuario.');
    const target = await env.DB.prepare('SELECT role FROM users WHERE id = ?').bind(id).first();
    if (target?.role === 'administrador' && (await env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'administrador'").first()).n <= 1) throw new HttpError(400, 'Debe quedar al menos un administrador.');
    await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(id).run();
    return json(200, { ok: true });
  }

  const m = route.match(/^\/api\/admin\/(specimens|publications|library|members|theses|activities)(?:\/(bulk|[^/]+))?$/);
  if (m) {
    const entity = m[1];
    const sub = m[2];
    const e = ENTITIES[entity];
    if (method === 'GET' && entity !== 'specimens' && !['administrador', 'curador'].includes(user.role)) throw new HttpError(403, 'No tiene permiso para consultar esta sección.');
    if (method !== 'GET') {
      if (entity === 'specimens') {
        if (!['administrador', 'curador', 'pasante', 'auxiliar'].includes(user.role)) throw new HttpError(403, 'No tiene permiso para modificar especímenes.');
        if (method === 'DELETE' && !['administrador', 'curador'].includes(user.role)) throw new HttpError(403, 'Solo el administrador o el curador pueden eliminar especímenes.');
      } else if (user.role !== 'administrador') throw new HttpError(403, 'No tiene permiso para modificar esta sección.');
    }
    if (!sub) {
      if (method === 'GET') return json(200, await list(env, entity));
      if (method === 'POST') {
        const body = await readJson(request, 200_000);
        let value;
        try { value = prepare(entity, body); } catch (err) { throw new HttpError(400, err.message); }
        try {
          const info = await insertStmt(env, entity, value).run();
          return json(201, { id: entity === 'specimens' ? value.catalogNumber : info.meta.last_row_id });
        } catch (err) {
          if (/UNIQUE|PRIMARY/i.test(err.message)) throw new HttpError(409, 'Ya existe un registro con ese identificador.');
          throw new HttpError(400, err.message);
        }
      }
    } else if (sub === 'bulk' && method === 'POST') {
      const { rows } = await readJson(request);
      if (!Array.isArray(rows) || rows.length > 3000) throw new HttpError(400, 'Se esperaba una lista de hasta 3000 filas.');
      const result = { created: 0, updated: 0, errors: [] };
      const previous = entity === 'specimens'
        ? new Map((await env.DB.prepare('SELECT * FROM specimens').all()).results.map((r) => [r.catalogNumber, r]))
        : null;
        const existing = previous ? new Set(previous.keys()) : null;
      const stmts = [];
      rows.forEach((row, i) => {
        try {
          const prev = previous?.get(String(row.catalogNumber ?? '').trim());
          const value = prepare(entity, prev ? { ...prev, ...row } : row);
          if (existing && existing.has(value.catalogNumber)) { stmts.push(updateStmt(env, entity, value.catalogNumber, value)); result.updated += 1; }
          else { stmts.push(insertStmt(env, entity, value)); result.created += 1; existing?.add(value.catalogNumber); }
        } catch (err) { result.errors.push(`Fila ${i + 1}: ${err.message}`); }
      });
      for (let i = 0; i < stmts.length; i += 100) await env.DB.batch(stmts.slice(i, i + 100));
      return json(200, result);
    } else {
      const id = parseId(entity, sub);
      if (id === null) throw new HttpError(400, 'Identificador no válido.');
      if (method === 'PUT') {
        const body = await readJson(request, 200_000);
        if (entity === 'specimens') body.catalogNumber = String(id);
        let value;
        try { value = prepare(entity, body); } catch (err) { throw new HttpError(400, err.message); }
        const info = await updateStmt(env, entity, id, value).run();
        if (!info.meta.changes) throw new HttpError(404, 'No encontrado.');
        return json(200, { ok: true });
      }
      if (method === 'DELETE') {
        const info = await env.DB.prepare(`DELETE FROM ${e.table} WHERE "${e.key}"=?`).bind(id).run();
        if (!info.meta.changes) throw new HttpError(404, 'No encontrado.');
        return json(200, { ok: true });
      }
    }
  }
  throw new HttpError(404, 'Ruta no encontrada.');
};

export default {
  async fetch(request, env, ctx) {
    try {
      const url = new URL(request.url);
      if (url.pathname.startsWith('/api/') || url.pathname === '/assets/js/data.js') await ensureSchema(env);
      if (url.pathname.startsWith('/api/')) return await handleApi(request, env, url, ctx);
      if (request.method !== 'GET' && request.method !== 'HEAD') throw new HttpError(405, 'Método no permitido.');
      if (url.pathname === '/assets/js/data.js') {
        const d = await publicData(env);
        const js = `'use strict';\nconst herbariumSpecimens = ${JSON.stringify(d.specimens)};\nconst libraryItems = ${JSON.stringify(d.libraryItems)};\nconst publications = ${JSON.stringify(d.publications)};\nconst siteMembers = ${JSON.stringify(d.siteMembers)};\nconst siteSettings = ${JSON.stringify(d.siteSettings)};\nconst thesesItems = ${JSON.stringify(d.theses)};\n`
          .replace(/</g, '\\u003c');
        return respond(js, 200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
      }
      if (url.pathname.startsWith('/uploads/')) return await serveUpload(request, env, url);
      return await env.ASSETS.fetch(request);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(e);
      return json(status, { error: status === 500 ? 'Error interno del servidor.' : e.message });
    }
  },
};
