import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { db, ROOT, UPLOAD_DIR, ENTITIES, insert, update, remove, list, clean, getSettings, saveSettings, publicData } from './db.js';
import { mailConfigured, sendMail, noticeAddress } from './mailer.js';
import { buildNewRequestMail, buildDecisionMail, buildResetMail, buildResetCodeMail, buildRegistrationMail } from './mailtext.js';
import { parseAccountRequest, parseRegistration, todayCO, daysBefore, visitorSummary, deviceLabel, cleanVisitPath, VISITORS_SQL, visitorRow } from './entities.js';
import { hashPassword, verifyPassword, newToken, hashToken, passwordProblem } from './security.js';

const PUBLIC_DIR = path.join(ROOT, 'public');
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 5173);
const SECURE = process.env.HERBARIO_SECURE === '1';
const SESSION_MS = 8 * 60 * 60 * 1000;
// Rutas limpias del sitio público; todas entregan index.html y el navegador elige la vista.
const PAGE_ROUTES = /^(especimenes|busqueda-avanzada|acerca|coleccion|cifras|servicios|tour-cientifico|biblioteca|publicaciones|contacto|consulta-coleccion|apoyo|tesis|registro|publicaciones\/\d{1,9}|biblioteca\/\d{1,9}|ejemplar\/[\w.-]{1,20})$/;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.pdf': 'application/pdf',
};

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; frame-src https://maps.google.com https://www.google.com; connect-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

const send = (res, status, body, headers = {}) => {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  res.end(body);
};
const json = (res, status, obj, headers = {}) =>
  send(res, status, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const readBody = (req, limit) => new Promise((resolve, reject) => {
  const chunks = [];
  let size = 0;
  req.on('data', (c) => {
    size += c.length;
    if (size > limit) { reject(new HttpError(413, 'El contenido es demasiado grande.')); req.destroy(); return; }
    chunks.push(c);
  });
  req.on('end', () => resolve(Buffer.concat(chunks)));
  req.on('error', reject);
});

const readJson = async (req, limit = 5 * 1024 * 1024) => {
  const raw = await readBody(req, limit);
  try { const v = JSON.parse(raw.toString('utf8') || '{}'); return v && typeof v === 'object' ? v : {}; }
  catch { throw new HttpError(400, 'JSON no válido.'); }
};

const parseCookies = (req) => Object.fromEntries(String(req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => [k, v.join('=')]));

const currentUser = (req) => {
  const token = parseCookies(req).sid;
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const row = db.prepare('SELECT u.id, u.username, u.displayName, u.email, u.avatar, u.role, s.expiresAt FROM sessions s JOIN users u ON u.id = s.userId WHERE s.tokenHash = ?').get(hashToken(token));
  if (!row) return null;
  if (row.expiresAt < Date.now()) { db.prepare('DELETE FROM sessions WHERE tokenHash = ?').run(hashToken(token)); return null; }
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

const cookie = (value, maxAge) => `sid=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${SECURE ? '; Secure' : ''}`;

const attempts = new Map();
const lockedFor = (ip) => {
  const a = attempts.get(ip);
  return a && a.until > Date.now() ? Math.ceil((a.until - Date.now()) / 60000) : 0;
};
const failLogin = (ip) => {
  const a = attempts.get(ip) || { fails: 0, until: 0 };
  a.fails += 1;
  if (a.fails >= 5) { a.until = Date.now() + 15 * 60 * 1000; a.fails = 0; }
  attempts.set(ip, a);
};

const imageType = (buf) => {
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return '.png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return '.jpg';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return '.webp';
  if (buf.length > 5 && buf.toString('ascii', 0, 5) === '%PDF-') return '.pdf';
  return null;
};

// Límite de intentos en memoria: como máximo «max» veces por IP dentro de «windowMs».
const counters = new Map();
const tooMany = (key, max, windowMs) => {
  const now = Date.now();
  const recent = (counters.get(key) || []).filter((t) => now - t < windowMs);
  if (recent.length >= max) { counters.set(key, recent); return true; }
  recent.push(now); counters.set(key, recent);
  return false;
};
const RESET_MS = 60 * 60 * 1000;
const CODE_MS = 15 * 60 * 1000;

const parseId = (entity, raw) => {
  const id = decodeURIComponent(raw);
  if (entity === 'specimens') return /^[\w.-]{1,20}$/.test(id) ? id : null;
  return /^\d+$/.test(id) ? Number(id) : null;
};

const imageRequestAttempts = new Map();
const IMAGE_ACCESS_MS = 7 * 24 * 60 * 60 * 1000;
// Enlace privado de una solicitud de imagen aprobada y vigente para esa imagen.
const validImageToken = (token, image) => /^[a-f0-9]{64}$/.test(token || '')
  && Boolean(db.prepare("SELECT 1 FROM image_requests r JOIN specimens s ON s.catalogNumber = r.catalogNumber WHERE r.token = ? AND r.status = 'aprobada' AND r.kind = 'imagen' AND r.expiresAt > ? AND s.image = ?").get(token, Date.now(), image));

// En hosting sin terminal, el primer administrador se crea con ADMIN_USER y ADMIN_PASSWORD (solo si no hay usuarios).
if (!db.prepare('SELECT 1 FROM users LIMIT 1').get() && process.env.ADMIN_USER && process.env.ADMIN_PASSWORD) {
  const problem = passwordProblem(process.env.ADMIN_PASSWORD);
  if (problem || !/^[\w.@-]{3,60}$/.test(process.env.ADMIN_USER)) console.error('ADMIN_USER/ADMIN_PASSWORD no válidos:', problem || 'usuario no válido');
  else {
    db.prepare('INSERT INTO users (username, passwordHash) VALUES (?, ?)').run(process.env.ADMIN_USER, hashPassword(process.env.ADMIN_PASSWORD));
    console.log(`Administrador "${process.env.ADMIN_USER}" creado.`);
  }
}

const handleApi = async (req, res, url) => {
  const method = req.method;
  const route = url.pathname;
  const ip = (SECURE && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || 'x';

  if (method !== 'GET' && method !== 'HEAD' && !req.headers['x-requested-with']) throw new HttpError(403, 'Solicitud no permitida.');

  if (route === '/api/solicitudes-imagen' && method === 'POST') {
    const now = Date.now();
    const recent = (imageRequestAttempts.get(ip) || []).filter((t) => now - t < 60 * 60 * 1000);
    if (recent.length >= 5) throw new HttpError(429, 'Demasiadas solicitudes. Intente de nuevo más tarde.');
    const body = await readJson(req, 10_000);
    const kind = body.kind === 'descarga' ? 'descarga' : 'imagen';
    const catalogNumber = String(body.catalogNumber || '').slice(0, kind === 'descarga' ? 200 : 20);
    const email = String(body.email || '').trim();
    const reason = String(body.reason || '').trim();
    if (email.length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new HttpError(400, 'Indique un correo electrónico válido.');
    if (reason.length < 5 || reason.length > 1000) throw new HttpError(400, 'Indique el motivo de la solicitud (entre 5 y 1000 caracteres).');
    if (!catalogNumber) throw new HttpError(400, 'Falta el ejemplar.');
    if (kind === 'imagen') {
      const specimen = db.prepare('SELECT image FROM specimens WHERE catalogNumber = ?').get(catalogNumber);
      if (!specimen || !specimen.image) throw new HttpError(404, 'Este ejemplar no tiene imagen disponible.');
    }
    db.prepare('INSERT INTO image_requests (catalogNumber, email, reason, kind) VALUES (?, ?, ?, ?)').run(catalogNumber, email, reason, kind);
    recent.push(now);
    imageRequestAttempts.set(ip, recent);
    if (mailConfigured() && noticeAddress()) {
      const site = (process.env.PUBLIC_URL || `${SECURE ? 'https' : 'http'}://${req.headers.host || `${HOST}:${PORT}`}`).replace(/\/+$/, '');
      sendMail(buildNewRequestMail(noticeAddress(), { kind, catalogNumber, email, reason }, site)).catch((e) => console.error('Error enviando aviso de solicitud:', e.message));
    }
    return json(res, 201, { ok: true });
  }

  const origin = (process.env.PUBLIC_URL || `${SECURE ? 'https' : 'http'}://${req.headers.host || `${HOST}:${PORT}`}`).replace(/\/+$/, '');

  // Contador de visitas: el sitio lo llama una vez por sesión del navegador.
  if (route === '/api/visita' && method === 'POST') {
    // vid: código anónimo al azar que el navegador guarda para distinguir personas (no es un dato personal).
    const visitBody = await readJson(req, 1_000);
    const vid = String(visitBody.vid || '');
    // newVisit: primera página de la visita (sesión del navegador); cada carga suma una página vista.
    const nv = visitBody.newVisit === false ? 0 : 1;
    if (!tooMany(`visit:${ip}`, 1500, 60 * 60 * 1000)) {
      const day = todayCO();
      db.prepare('INSERT INTO visits (day, count, views) VALUES (?, ?, 1) ON CONFLICT(day) DO UPDATE SET count = count + excluded.count, views = views + 1').run(day, nv);
      if (/^[a-f0-9]{16,40}$/.test(vid)) {
        db.prepare('INSERT INTO visitor_days (day, vid, count, views) VALUES (?, ?, ?, 1) ON CONFLICT(day, vid) DO UPDATE SET count = count + excluded.count, views = views + 1').run(day, vid, nv);
        db.prepare('INSERT INTO visitors (vid, device, firstDay) VALUES (?, ?, ?) ON CONFLICT(vid) DO UPDATE SET device = excluded.device').run(vid, deviceLabel(req.headers['user-agent'], visitBody.browser), day);
        const path = cleanVisitPath(visitBody.path);
        if (path) db.prepare('INSERT INTO visitor_pages (vid, path, count, last) VALUES (?, ?, 1, ?) ON CONFLICT(vid, path) DO UPDATE SET count = count + 1, last = excluded.last').run(vid, path, day);
      }
    }
    return json(res, 200, { ok: true });
  }

  // Registro de estudiantes desde el código QR (Formato 02).
  if (route === '/api/registro' && method === 'POST') {
    if (tooMany(`reg:${ip}`, 200, 60 * 60 * 1000)) throw new HttpError(429, 'Demasiados registros desde este equipo. Intente más tarde.');
    const { value, error } = parseRegistration(await readJson(req, 150_000));
    if (error) throw new HttpError(400, error);
    const act = value.activityId ? db.prepare('SELECT name, closed FROM activities WHERE id = ?').get(value.activityId) : null;
    if (value.activityId && (!act || act.closed)) throw new HttpError(400, 'Esta actividad no existe o ya cerró el registro.');
    db.prepare('INSERT INTO registrations (firstName, lastName, documentId, entity, email, phone, attendeeType, consent, activityId, signature) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(value.firstName, value.lastName, value.documentId, value.entity, value.email, value.phone, value.attendeeType, value.consent, value.activityId, value.signature);
    if (mailConfigured()) sendMail(buildRegistrationMail(value, act?.name, origin)).catch((e) => console.error('Error enviando correo:', e.message));
    return json(res, 201, { ok: true });
  }

  // Actividades con el registro abierto, para la página pública de registro.
  if (route === '/api/actividades' && method === 'GET') {
    return json(res, 200, db.prepare('SELECT id, name, place, date, time FROM activities WHERE closed IS NOT 1 ORDER BY date DESC, id DESC LIMIT 50').all().map((r) => ({ ...r })));
  }

  // Datos públicos de una actividad, para el encabezado del formulario de registro.
  const actMatch = route.match(/^\/api\/actividad\/(\d{1,9})$/);
  if (actMatch && method === 'GET') {
    const act = db.prepare('SELECT id, name, objective, speaker, speakerType, place, date, time, closed FROM activities WHERE id = ?').get(Number(actMatch[1]));
    if (!act) throw new HttpError(404, 'La actividad no existe.');
    return json(res, 200, { ...act, closed: Boolean(act.closed) });
  }

  // Olvidé mi contraseña: se envía un enlace de 1 hora al correo de la cuenta. La respuesta no revela si existe.
  if (route === '/api/password/olvido' && method === 'POST') {
    if (tooMany(`forgot:${ip}`, 5, 60 * 60 * 1000)) throw new HttpError(429, 'Demasiados intentos. Intente de nuevo más tarde.');
    const body = await readJson(req, 2_000);
    const who = String(body.email || '').trim().toLowerCase().slice(0, 150);
    const row = who && db.prepare('SELECT id, username, email FROM users WHERE lower(email) = ? OR lower(username) = ?').get(who, who);
    // Sin correo configurado no se puede enviar el código: la solicitud le llega al administrador (Usuarios → Solicitudes de acceso).
    if (!mailConfigured()) {
      if (row && !db.prepare("SELECT 1 FROM account_requests WHERE kind = 'contraseña' AND userId = ? AND status = 'pendiente'").get(row.id)) {
        db.prepare("INSERT INTO account_requests (kind, email, userId) VALUES ('contraseña', ?, ?)").run(who, row.id);
      }
      return json(res, 200, { ok: true, viaAdmin: true });
    }
    // El panel es interno: se avisa claramente si el correo no tiene cuenta o la cuenta no tiene correo.
    if (!row) throw new HttpError(404, 'No hay ninguna cuenta del panel con ese correo. Revise que esté bien escrito o cree una cuenta.');
    // Código de 6 dígitos al correo registrado de la cuenta; vence en 15 minutos.
    const to = [row.email, row.username].find((x) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x || ''));
    if (!to) throw new HttpError(400, 'Esa cuenta no tiene un correo registrado. Pídale a un administrador que se lo agregue en Usuarios.');
    {
      const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
      db.prepare('DELETE FROM password_resets WHERE userId = ? OR expiresAt < ?').run(row.id, Date.now());
      db.prepare('INSERT INTO password_resets (tokenHash, userId, expiresAt) VALUES (?, ?, ?)').run(hashToken(`${row.id}:${code}`), row.id, Date.now() + CODE_MS);
      try { await sendMail(buildResetCodeMail(to, code, origin)); } catch (e) {
        console.error('Error enviando correo:', e.message);
        throw new HttpError(502, 'No se pudo enviar el correo con el código. Intente de nuevo en unos minutos.');
      }
    }
    return json(res, 200, { ok: true, codeSent: true });
  }

  // Segundo paso: correo + código recibido + contraseña nueva.
  if (route === '/api/password/codigo' && method === 'POST') {
    if (tooMany(`code:${ip}`, 15, 60 * 60 * 1000)) throw new HttpError(429, 'Demasiados intentos. Intente de nuevo más tarde.');
    const body = await readJson(req, 2_000);
    const who = String(body.email || '').trim().toLowerCase().slice(0, 150);
    const code = String(body.code || '').replace(/\D/g, '');
    const user = who && db.prepare('SELECT id FROM users WHERE lower(email) = ? OR lower(username) = ?').get(who, who);
    if (user && tooMany(`code-user:${user.id}`, 5, 15 * 60 * 1000)) {
      db.prepare('DELETE FROM password_resets WHERE userId = ?').run(user.id);
      throw new HttpError(429, 'Demasiados códigos equivocados. Pida un código nuevo en unos minutos.');
    }
    const ok = user && code.length === 6 && db.prepare('SELECT 1 FROM password_resets WHERE tokenHash = ? AND userId = ? AND expiresAt > ?').get(hashToken(`${user.id}:${code}`), user.id, Date.now());
    if (!ok) throw new HttpError(400, 'El código no es correcto o ya venció. Revise el correo o pida uno nuevo.');
    const problem = passwordProblem(body.password);
    if (problem) throw new HttpError(400, problem);
    db.prepare('UPDATE users SET passwordHash = ? WHERE id = ?').run(hashPassword(body.password), user.id);
    db.prepare('DELETE FROM password_resets WHERE userId = ?').run(user.id);
    db.prepare('DELETE FROM sessions WHERE userId = ?').run(user.id);
    db.prepare("UPDATE account_requests SET status = 'atendida', decidedAt = CURRENT_TIMESTAMP WHERE kind = 'contraseña' AND userId = ? AND status = 'pendiente'").run(user.id);
    db.prepare("INSERT INTO account_requests (kind, email, userId, reason, status, decidedAt) VALUES ('contraseña', ?, ?, 'Cambiada con el código enviado al correo', 'cambiada', CURRENT_TIMESTAMP)").run(who, user.id);
    return json(res, 200, { ok: true });
  }

  // Solicitud de cuenta del panel: queda pendiente hasta que un administrador la apruebe y elija el tipo de usuario.
  if (route === '/api/cuenta/solicitud' && method === 'POST') {
    if (tooMany(`acct:${ip}`, 5, 60 * 60 * 1000)) throw new HttpError(429, 'Demasiadas solicitudes. Intente de nuevo más tarde.');
    const { value, error } = parseAccountRequest(await readJson(req, 5_000));
    if (error) throw new HttpError(400, error);
    if (db.prepare('SELECT 1 FROM users WHERE lower(username) = ? OR lower(email) = ?').get(value.email, value.email)) throw new HttpError(409, 'Ya existe una cuenta con ese correo. Si no recuerda la contraseña, use «¿Olvidó su contraseña?».');
    // La cuenta se crea de inmediato; queda anotada en el historial de Usuarios para que el administrador la vea.
    db.prepare('INSERT INTO users (username, passwordHash, role, displayName, email) VALUES (?, ?, ?, ?, ?)').run(value.email, hashPassword(value.password), value.role, value.name, value.email);
    db.prepare("UPDATE account_requests SET status = 'aprobada', passwordHash = NULL, decidedAt = CURRENT_TIMESTAMP WHERE kind = 'cuenta' AND email = ? AND status = 'pendiente'").run(value.email);
    db.prepare("INSERT INTO account_requests (kind, name, email, reason, status, decidedAt) VALUES ('cuenta', ?, ?, ?, 'creada', CURRENT_TIMESTAMP)").run(value.name, value.email, `${value.reason} (tipo: ${value.role})`);
    return json(res, 201, { ok: true });
  }

  if (route === '/api/password/restablecer' && method === 'POST') {
    if (tooMany(`reset:${ip}`, 10, 60 * 60 * 1000)) throw new HttpError(429, 'Demasiados intentos. Intente de nuevo más tarde.');
    const { token, password } = await readJson(req, 2_000);
    const row = /^[a-f0-9]{64}$/.test(String(token || '')) && db.prepare('SELECT userId FROM password_resets WHERE tokenHash = ? AND expiresAt > ?').get(hashToken(token), Date.now());
    if (!row) throw new HttpError(400, 'El enlace no es válido o ya venció. Solicite uno nuevo.');
    const problem = passwordProblem(password);
    if (problem) throw new HttpError(400, problem);
    db.prepare('UPDATE users SET passwordHash = ? WHERE id = ?').run(hashPassword(password), row.userId);
    db.prepare('DELETE FROM password_resets WHERE userId = ?').run(row.userId);
    db.prepare('DELETE FROM sessions WHERE userId = ?').run(row.userId);
    return json(res, 200, { ok: true });
  }

  if (route === '/api/imagen-acceso' && method === 'GET') {
    const token = url.searchParams.get('token') || '';
    const row = /^[a-f0-9]{64}$/.test(token)
      ? db.prepare("SELECT r.catalogNumber, s.image FROM image_requests r JOIN specimens s ON s.catalogNumber = r.catalogNumber WHERE r.token = ? AND r.status = 'aprobada' AND r.expiresAt > ?").get(token, Date.now())
      : null;
    if (!row || !row.image) throw new HttpError(404, 'El enlace no es válido o ya venció.');
    return json(res, 200, { catalogNumber: row.catalogNumber, image: `${row.image}?t=${token}` });
  }

  if (route === '/api/login' && method === 'POST') {
    const wait = lockedFor(ip);
    if (wait) throw new HttpError(429, `Demasiados intentos. Intente de nuevo en ${wait} minuto(s).`);
    const { username, password } = await readJson(req, 10_000);
    const row = db.prepare('SELECT id, passwordHash FROM users WHERE username = ?').get(String(username || '').slice(0, 100));
    const ok = verifyPassword(String(password || '').slice(0, 200), row?.passwordHash);
    if (!ok) { failLogin(ip); throw new HttpError(401, 'Usuario o contraseña incorrectos.'); }
    attempts.delete(ip);
    const token = newToken();
    db.prepare('DELETE FROM sessions WHERE expiresAt < ?').run(Date.now());
    db.prepare('INSERT INTO sessions (tokenHash, userId, expiresAt) VALUES (?, ?, ?)').run(hashToken(token), row.id, Date.now() + SESSION_MS);
    return json(res, 200, { ok: true }, { 'Set-Cookie': cookie(token, SESSION_MS / 1000) });
  }

  if (route === '/api/logout' && method === 'POST') {
    const token = parseCookies(req).sid;
    if (token) db.prepare('DELETE FROM sessions WHERE tokenHash = ?').run(hashToken(token));
    return json(res, 200, { ok: true }, { 'Set-Cookie': cookie('', 0) });
  }

  const user = currentUser(req);
  if (route === '/api/me') return user ? json(res, 200, user) : json(res, 401, { error: 'No autenticado.' });
  if (!user) throw new HttpError(401, 'Debe iniciar sesión.');

  if (route === '/api/admin/profile' && method === 'PUT') {
    const p = parseProfile(await readJson(req, 100_000));
    if (db.prepare('SELECT id FROM users WHERE username = ? AND id <> ?').get(p.username, user.id)) throw new HttpError(409, 'Ese usuario ya existe.');
    db.prepare('UPDATE users SET username = ?, displayName = ?, email = ?, avatar = ? WHERE id = ?').run(p.username, p.displayName, p.email, p.avatar, user.id);
    return json(res, 200, { id: user.id, ...p });
  }

  if (route === '/api/admin/places' && method === 'GET') {
    if (user.role !== 'administrador') throw new HttpError(403, 'No tiene permiso para esta acción.');
    const q = (url.searchParams.get('q') || '').trim().slice(0, 120);
    if (q.length < 3) return json(res, 200, []);
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=8&accept-language=es&viewbox=-79.1,13.5,-66.8,-4.3&q=${encodeURIComponent(q)}`, { headers: { 'User-Agent': 'HerbarioSURCO/1.0 (herbario@usco.edu.co)' }, signal: AbortSignal.timeout(6000) }).catch(() => null);
    if (!r || !r.ok) throw new HttpError(502, 'No se pudo consultar el buscador de lugares.');
    const found = await r.json();
    return json(res, 200, found.map((p) => ({ name: String(p.display_name || '').slice(0, 200), lat: Number(p.lat), lon: Number(p.lon) })).filter((p) => p.name && Number.isFinite(p.lat) && Number.isFinite(p.lon)));
  }
  if (route === '/api/admin/settings') {
    if (method === 'GET') {
      if (!['administrador', 'curador'].includes(user.role)) throw new HttpError(403, 'No tiene permiso para consultar esta sección.');
      return json(res, 200, getSettings());
    }
    if (method === 'PUT') {
      if (user.role !== 'administrador') throw new HttpError(403, 'Solo un administrador puede modificar esta sección.');
      try { saveSettings(await readJson(req, 100_000)); } catch (e) { throw e instanceof HttpError ? e : new HttpError(400, e.message); }
      return json(res, 200, getSettings());
    }
  }

  if (route === '/api/admin/password' && method === 'POST') {
    const { current, next } = await readJson(req, 10_000);
    const row = db.prepare('SELECT passwordHash FROM users WHERE id = ?').get(user.id);
    if (!verifyPassword(String(current || ''), row.passwordHash)) throw new HttpError(400, 'La contraseña actual no es correcta.');
    const problem = passwordProblem(next);
    if (problem) throw new HttpError(400, problem);
    db.prepare('UPDATE users SET passwordHash = ? WHERE id = ?').run(hashPassword(next), user.id);
    return json(res, 200, { ok: true });
  }

  if (route === '/api/admin/visitas' && method === 'GET') {
    if (!['administrador', 'curador'].includes(user.role)) throw new HttpError(403, 'No tiene permiso para consultar esta sección.');
    const today = todayCO();
    const days = db.prepare('SELECT v.day, v.count, v.views, (SELECT COUNT(*) FROM visitor_days d WHERE d.day = v.day) AS people FROM visits v ORDER BY v.day DESC LIMIT 365').all().map((r) => ({ ...r }));
    const total = db.prepare('SELECT COALESCE(SUM(count), 0) AS n FROM visits').get().n;
    const totalViews = db.prepare('SELECT COALESCE(SUM(views), 0) AS n FROM visits').get().n;
    const peopleSince = (day) => db.prepare('SELECT COUNT(DISTINCT vid) AS n FROM visitor_days WHERE day >= ?').get(day).n;
    const people = db.prepare('SELECT d.vid, SUM(d.count) AS visits, SUM(d.views) AS views, COUNT(*) AS days, MIN(d.day) AS first, MAX(d.day) AS last, v.n AS number, v.device FROM visitor_days d LEFT JOIN visitors v ON v.vid = d.vid GROUP BY d.vid').all().map((r) => ({ ...r }));
    const since = db.prepare('SELECT MIN(day) AS d FROM visitor_days').get().d;
    return json(res, 200, { total, today, days, since, peopleToday: peopleSince(today), people7: peopleSince(daysBefore(today, 6)), people30: peopleSince(daysBefore(today, 29)), peopleMonth: peopleSince(`${today.slice(0, 7)}-01`), ...visitorSummary(people), visits: undefined, totalViews, peopleTotal: people.length });
  }


  // Lista de todos los visitantes y detalle de uno (historial por día y secciones vistas).
  const visMatch = route.match(/^\/api\/admin\/visitantes(?:\/([a-f0-9]{16,40}))?$/i);
  if (visMatch && method === 'GET') {
    if (!['administrador', 'curador'].includes(user.role)) throw new HttpError(403, 'No tiene permiso para consultar esta sección.');
    if (!visMatch[1]) {
      const rows = db.prepare(VISITORS_SQL).all();
      return json(res, 200, rows.map(visitorRow));
    }
    const vid = visMatch[1].toLowerCase();
    const info = db.prepare('SELECT n AS number, device FROM visitors WHERE vid = ?').get(vid) || {};
    const days = db.prepare('SELECT day, count AS visits, views FROM visitor_days WHERE vid = ? ORDER BY day DESC').all(vid).map((r) => ({ ...r }));
    if (!days.length) throw new HttpError(404, 'Visitante no encontrado.');
    const pages = db.prepare('SELECT path, count, last FROM visitor_pages WHERE vid = ? ORDER BY count DESC, last DESC LIMIT 100').all(vid).map((r) => ({ ...r }));
    return json(res, 200, { code: vid.toUpperCase(), number: info.number || null, device: info.device || '', days, pages });
  }

  const regMatch = route.match(/^\/api\/admin\/registros(?:\/(\d+))?$/);
  if (regMatch) {
    if (!['administrador', 'curador'].includes(user.role)) throw new HttpError(403, 'No tiene permiso para consultar los registros.');
    if (!regMatch[1] && method === 'GET') return json(res, 200, db.prepare('SELECT id, firstName, lastName, documentId, entity, email, phone, attendeeType, consent, activityId, signature, createdAt FROM registrations ORDER BY id').all().map((r) => ({ ...r })));
    if (regMatch[1] && method === 'DELETE') {
      if (user.role !== 'administrador') throw new HttpError(403, 'Solo un administrador puede eliminar registros.');
      db.prepare('DELETE FROM registrations WHERE id = ?').run(Number(regMatch[1]));
      return json(res, 200, { ok: true });
    }
  }

  if (route === '/api/admin/upload' && method === 'POST') {
    if (!['administrador', 'curador', 'pasante', 'auxiliar'].includes(user.role)) throw new HttpError(403, 'No tiene permiso para subir imágenes.');
    const body = await readBody(req, 10 * 1024 * 1024);
    const ext = imageType(body);
    if (!ext) throw new HttpError(400, 'Solo se permiten imágenes PNG, JPG o WEBP, o documentos PDF.');
    if (ext === '.pdf' && user.role !== 'administrador') throw new HttpError(403, 'Solo un administrador puede subir documentos PDF.');
    if (ext !== '.pdf' && body.length > 3 * 1024 * 1024) throw new HttpError(413, 'La imagen supera 3 MB.');
    const name = `${crypto.randomBytes(12).toString('hex')}${ext}`;
    fs.writeFileSync(path.join(UPLOAD_DIR, name), body);
    return json(res, 201, { url: `/uploads/${name}` });
  }

  const requestMatch = route.match(/^\/api\/admin\/solicitudes(?:\/(\d+))?$/);
  if (requestMatch) {
    const id = requestMatch[1] ? Number(requestMatch[1]) : null;
    if (!['administrador', 'curador'].includes(user.role)) throw new HttpError(403, 'No tiene permiso para consultar solicitudes.');
    if (method !== 'GET' && user.role !== 'administrador') throw new HttpError(403, 'Solo un administrador puede gestionar solicitudes.');
    if (!id && method === 'GET') return json(res, 200, db.prepare('SELECT id, catalogNumber, email, reason, status, token, expiresAt, createdAt, decidedAt, kind, mailStatus FROM image_requests ORDER BY id DESC').all().map((r) => ({ ...r })));
    if (id && method === 'PATCH') {
      const { status, resend } = await readJson(req, 1_000);
      const row = db.prepare('SELECT kind, email, catalogNumber, status, token FROM image_requests WHERE id = ?').get(id);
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
        db.prepare("UPDATE image_requests SET status = ?, token = ?, expiresAt = ?, decidedAt = CURRENT_TIMESTAMP WHERE id = ?").run(status, token, expiresAt, id);
        mail = buildDecisionMail(row, status, token, origin);
      }
      let mailSent = false;
      let mailError = '';
      if (mailConfigured()) {
        try { await sendMail(mail); mailSent = true; } catch (e) { mailError = e.message; console.error('Error enviando correo:', e.message); }
      }
      const mailStatus = mailSent ? 'enviado' : mailConfigured() ? `error: ${mailError}`.slice(0, 300) : 'sin configurar';
      db.prepare('UPDATE image_requests SET mailStatus = ? WHERE id = ?').run(mailStatus, id);
      return json(res, 200, { ok: true, mailSent, mailError, mailStatus, mail });
    }
    if (id && method === 'DELETE') {
      db.prepare('DELETE FROM image_requests WHERE id = ?').run(id);
      return json(res, 200, { ok: true });
    }
  }

  // Solicitudes de acceso: cuentas nuevas y contraseñas olvidadas (solo el administrador).
  const acctMatch = route.match(/^\/api\/admin\/solicitudes-cuenta(?:\/(\d+))?$/);
  if (acctMatch) {
    if (user.role !== 'administrador') throw new HttpError(403, 'Solo un administrador puede gestionar las solicitudes de acceso.');
    const id = acctMatch[1] ? Number(acctMatch[1]) : null;
    if (!id && method === 'GET') return json(res, 200, db.prepare('SELECT id, kind, name, email, reason, userId, status, createdAt, decidedAt FROM account_requests ORDER BY (status = \'pendiente\') DESC, id DESC LIMIT 300').all().map((r) => ({ ...r })));
    const r = id && db.prepare('SELECT * FROM account_requests WHERE id = ?').get(id);
    if (!r) throw new HttpError(404, 'Solicitud no encontrada.');
    if (method === 'DELETE') { db.prepare('DELETE FROM account_requests WHERE id = ?').run(id); return json(res, 200, { ok: true }); }
    if (method !== 'POST') throw new HttpError(405, 'Método no permitido.');
    if (r.status !== 'pendiente') throw new HttpError(400, 'Esta solicitud ya fue atendida.');
    const b = await readJson(req, 5_000);
    const close = (status) => db.prepare('UPDATE account_requests SET status = ?, passwordHash = NULL, decidedAt = CURRENT_TIMESTAMP WHERE id = ?').run(status, id);
    if (b.action === 'rechazar') { close('rechazada'); return json(res, 200, { ok: true }); }
    if (r.kind === 'cuenta' && b.action === 'aprobar') {
      if (!['administrador', 'curador', 'pasante', 'auxiliar', 'monitor'].includes(b.role)) throw new HttpError(400, 'Seleccione un tipo de usuario válido.');
      if (db.prepare('SELECT 1 FROM users WHERE lower(username) = ? OR lower(email) = ?').get(r.email, r.email)) throw new HttpError(409, 'Ya existe un usuario con ese correo.');
      db.prepare('INSERT INTO users (username, passwordHash, role, displayName, email) VALUES (?, ?, ?, ?, ?)').run(r.email, r.passwordHash, b.role, r.name, r.email);
      close('aprobada');
      return json(res, 200, { ok: true });
    }
    if (r.kind === 'contraseña' && b.action === 'restablecer') {
      const problem = passwordProblem(b.password);
      if (problem) throw new HttpError(400, problem);
      if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(r.userId)) throw new HttpError(404, 'El usuario ya no existe.');
      db.prepare('UPDATE users SET passwordHash = ? WHERE id = ?').run(hashPassword(b.password), r.userId);
      db.prepare('DELETE FROM sessions WHERE userId = ?').run(r.userId);
      close('atendida');
      return json(res, 200, { ok: true });
    }
    throw new HttpError(400, 'Acción no válida.');
  }

  if (route === '/api/admin/users') {
    if (user.role !== 'administrador') throw new HttpError(403, 'Solo un administrador puede gestionar usuarios.');
    if (method === 'GET') return json(res, 200, db.prepare('SELECT id, username, displayName, email, avatar, role, createdAt FROM users ORDER BY id').all().map((r) => ({ ...r })));
    if (method === 'POST') {
      const { username, password, role } = await readJson(req, 10_000);
      const name = String(username || '').trim();
      const userRole = String(role || '');
      if (!['administrador', 'curador', 'pasante', 'auxiliar', 'monitor'].includes(userRole)) throw new HttpError(400, 'Seleccione un tipo de usuario válido.');
      if (!/^[\w.@-]{3,60}$/.test(name)) throw new HttpError(400, 'Usuario no válido (3 a 60 caracteres: letras, números, . _ - @).');
      const problem = passwordProblem(password);
      if (problem) throw new HttpError(400, problem);
      if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(name)) throw new HttpError(409, 'Ese usuario ya existe.');
      db.prepare('INSERT INTO users (username, passwordHash, role) VALUES (?, ?, ?)').run(name, hashPassword(password), userRole);
      return json(res, 201, { ok: true });
    }
  }
  const userMatch = route.match(/^\/api\/admin\/users\/(\d+)$/);
  if (userMatch && method === 'PUT') {
    if (user.role !== 'administrador') throw new HttpError(403, 'Solo un administrador puede gestionar usuarios.');
    const id = Number(userMatch[1]);
    const target = db.prepare('SELECT role FROM users WHERE id = ?').get(id);
    if (!target) throw new HttpError(404, 'Usuario no encontrado.');
    const b = await readJson(req, 100_000);
    const p = parseProfile(b);
    const newRole = String(b.role || target.role);
    if (!['administrador', 'curador', 'pasante', 'auxiliar', 'monitor'].includes(newRole)) throw new HttpError(400, 'Seleccione un tipo de usuario válido.');
    if (target.role === 'administrador' && newRole !== 'administrador' && db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'administrador'").get().n <= 1) throw new HttpError(400, 'Debe quedar al menos un administrador.');
    if (db.prepare('SELECT id FROM users WHERE username = ? AND id <> ?').get(p.username, id)) throw new HttpError(409, 'Ese usuario ya existe.');
    const pass = String(b.password || '');
    if (pass) { const problem = passwordProblem(pass); if (problem) throw new HttpError(400, problem); }
    db.prepare('UPDATE users SET username = ?, displayName = ?, email = ?, avatar = ?, role = ? WHERE id = ?').run(p.username, p.displayName, p.email, p.avatar, newRole, id);
    if (pass) db.prepare('UPDATE users SET passwordHash = ? WHERE id = ?').run(hashPassword(pass), id);
    return json(res, 200, { ok: true });
  }
  if (userMatch && method === 'DELETE') {
    if (user.role !== 'administrador') throw new HttpError(403, 'Solo un administrador puede gestionar usuarios.');
    const id = Number(userMatch[1]);
    if (id === user.id) throw new HttpError(400, 'No puede eliminar su propio usuario.');
    if (db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'administrador'").get().n <= 1
      && db.prepare('SELECT role FROM users WHERE id = ?').get(id)?.role === 'administrador') throw new HttpError(400, 'Debe quedar al menos un administrador.');
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
    return json(res, 200, { ok: true });
  }

  const m = route.match(/^\/api\/admin\/(specimens|publications|library|members|theses|activities)(?:\/(bulk|[^/]+))?$/);
  if (m) {
    const entity = m[1];
    const sub = m[2];
    if (method === 'GET' && entity !== 'specimens' && !['administrador', 'curador'].includes(user.role)) throw new HttpError(403, 'No tiene permiso para consultar esta sección.');
    if (method !== 'GET') {
      if (entity === 'specimens') {
        if (!['administrador', 'curador', 'pasante', 'auxiliar'].includes(user.role)) throw new HttpError(403, 'No tiene permiso para modificar especímenes.');
        if (method === 'DELETE' && !['administrador', 'curador'].includes(user.role)) throw new HttpError(403, 'Solo el administrador o el curador pueden eliminar especímenes.');
      } else if (user.role !== 'administrador') throw new HttpError(403, 'No tiene permiso para modificar esta sección.');
    }
    if (!sub) {
      if (method === 'GET') return json(res, 200, list(entity));
      if (method === 'POST') {
        const body = await readJson(req, 200_000);
        try { const id = insert(entity, body); return json(res, 201, { id }); }
        catch (e) {
          if (/UNIQUE|PRIMARY/i.test(e.message)) throw new HttpError(409, 'Ya existe un registro con ese identificador.');
          throw new HttpError(400, e.message);
        }
      }
    } else if (sub === 'bulk' && method === 'POST') {
      const { rows } = await readJson(req);
      if (!Array.isArray(rows) || rows.length > 3000) throw new HttpError(400, 'Se esperaba una lista de hasta 3000 filas.');
      const result = { created: 0, updated: 0, errors: [] };
      db.exec('BEGIN');
      try {
        rows.forEach((row, i) => {
          try {
            if (entity === 'specimens') {
              const prev = db.prepare('SELECT * FROM specimens WHERE catalogNumber = ?').get(String(row.catalogNumber ?? '').trim());
              const { value, error } = clean(entity, prev ? { ...prev, ...row } : row);
              if (error) throw new Error(error);
              const exists = Boolean(prev);
              if (exists) { update(entity, value.catalogNumber, value); result.updated += 1; } else { insert(entity, value); result.created += 1; }
            } else { insert(entity, row); result.created += 1; }
          } catch (e) { result.errors.push(`Fila ${i + 1}: ${e.message}`); }
        });
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      return json(res, 200, result);
    } else {
      const id = parseId(entity, sub);
      if (id === null) throw new HttpError(400, 'Identificador no válido.');
      if (method === 'PUT') {
        const body = await readJson(req, 200_000);
        if (entity === 'specimens') body.catalogNumber = String(id);
        try { if (!update(entity, id, body)) throw new HttpError(404, 'No encontrado.'); }
        catch (e) { throw e instanceof HttpError ? e : new HttpError(400, e.message); }
        return json(res, 200, { ok: true });
      }
      if (method === 'DELETE') {
        if (!remove(entity, id)) throw new HttpError(404, 'No encontrado.');
        return json(res, 200, { ok: true });
      }
    }
  }
  throw new HttpError(404, 'Ruta no encontrada.');
};

const serveFile = (res, req, file, extraHeaders = {}) => {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'No encontrado', { 'Content-Type': 'text/plain; charset=utf-8' });
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': type, 'Content-Length': st.size, 'Cache-Control': 'no-cache', ...extraHeaders });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
};

const safeJoin = (base, rel) => {
  let decoded;
  try { decoded = decodeURIComponent(rel); } catch { return null; }
  if (decoded.includes('\0') || decoded.split(/[\\/]/).some((p) => p.startsWith('.'))) return null;
  const full = path.resolve(base, `.${path.sep}${decoded}`);
  return full.startsWith(base + path.sep) || full === base ? full : null;
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Método no permitido.');

    if (url.pathname === '/assets/js/data.js') {
      const d = publicData();
      const js = `'use strict';\nconst herbariumSpecimens = ${JSON.stringify(d.specimens)};\nconst libraryItems = ${JSON.stringify(d.libraryItems)};\nconst publications = ${JSON.stringify(d.publications)};\nconst siteMembers = ${JSON.stringify(d.siteMembers)};\nconst siteSettings = ${JSON.stringify(d.siteSettings)};\nconst thesesItems = ${JSON.stringify(d.theses)};\n`
        .replace(/</g, '\\u003c');
      return send(res, 200, js, { 'Content-Type': MIME['.js'], 'Cache-Control': 'no-store' });
    }
    if (url.pathname.startsWith('/uploads/')) {
      const file = safeJoin(UPLOAD_DIR, url.pathname.slice('/uploads/'.length));
      if (!file) return send(res, 404, 'No encontrado');
      const imagePath = `/uploads/${path.basename(file)}`;
      if (db.prepare('SELECT 1 FROM specimens WHERE image = ? AND hideImage = 1').get(imagePath) && !currentUser(req) && !validImageToken(url.searchParams.get('t'), imagePath)) return send(res, 404, 'No encontrado');
      return serveFile(res, req, file);
    }
    let rel = url.pathname === '/' ? '/index.html' : url.pathname;
    if (rel === '/admin') return send(res, 301, '', { Location: '/admin/' });
    const section = rel.replace(/^\/|\/$/g, '');
    if (PAGE_ROUTES.test(section) && !path.extname(section)) {
      if (!rel.endsWith('/')) return send(res, 301, '', { Location: `${rel}/` });
      return serveFile(res, req, path.join(PUBLIC_DIR, 'index.html'));
    }
    if (rel.endsWith('/')) rel += 'index.html';
    const file = safeJoin(PUBLIC_DIR, rel);
    if (!file) return send(res, 404, 'No encontrado');
    return serveFile(res, req, file);
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error(e);
    if (!res.headersSent) json(res, status, { error: status === 500 ? 'Error interno del servidor.' : e.message });
  }
});

server.listen(PORT, HOST, () => console.log(`Herbario SURCO en http://${HOST}:${PORT}  (administración: /admin/)`));
