import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import { ENTITIES, SETTING_KEYS, DEFAULT_MEMBERS, ROTATING_ROLES, REGISTRATION_COLUMNS, columns, clean, requiredError, settingProblem } from './entities.js';
export { ENTITIES, SETTING_KEYS, clean };

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = process.env.HERBARIO_DATA || path.join(ROOT, 'data');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

export const db = new DatabaseSync(process.env.HERBARIO_DB || path.join(DATA_DIR, 'herbario.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  passwordHash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'administrador',
  createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS sessions (
  tokenHash TEXT PRIMARY KEY, userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expiresAt INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS specimens (${columns(ENTITIES.specimens).join(', ').replace('"catalogNumber" TEXT', '"catalogNumber" TEXT PRIMARY KEY')});
CREATE TABLE IF NOT EXISTS publications (id INTEGER PRIMARY KEY AUTOINCREMENT, ${columns(ENTITIES.publications).join(', ')});
CREATE TABLE IF NOT EXISTS library_items (id INTEGER PRIMARY KEY AUTOINCREMENT, ${columns(ENTITIES.library).join(', ')});
CREATE TABLE IF NOT EXISTS members (id INTEGER PRIMARY KEY AUTOINCREMENT, ${columns(ENTITIES.members).join(', ')});
CREATE TABLE IF NOT EXISTS image_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT, catalogNumber TEXT NOT NULL, email TEXT NOT NULL, reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendiente', token TEXT, expiresAt INTEGER,
  createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, decidedAt TEXT);
CREATE TABLE IF NOT EXISTS theses (id INTEGER PRIMARY KEY AUTOINCREMENT, ${columns(ENTITIES.theses).join(', ')});
CREATE TABLE IF NOT EXISTS activities (id INTEGER PRIMARY KEY AUTOINCREMENT, ${columns(ENTITIES.activities).join(', ')});
CREATE TABLE IF NOT EXISTS visits (day TEXT PRIMARY KEY, count INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS visitor_days (day TEXT NOT NULL, vid TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, vid));
CREATE TABLE IF NOT EXISTS visitor_pages (vid TEXT NOT NULL, path TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 0, last TEXT NOT NULL, PRIMARY KEY (vid, path));
CREATE TABLE IF NOT EXISTS visitors (n INTEGER PRIMARY KEY AUTOINCREMENT, vid TEXT NOT NULL UNIQUE, device TEXT NOT NULL DEFAULT '', firstDay TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS registrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT, firstName TEXT NOT NULL, lastName TEXT NOT NULL, email TEXT NOT NULL,
  createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS account_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', email TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', passwordHash TEXT, userId INTEGER, status TEXT NOT NULL DEFAULT 'pendiente', createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, decidedAt TEXT);
CREATE TABLE IF NOT EXISTS password_resets (
  tokenHash TEXT PRIMARY KEY, userId INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expiresAt INTEGER NOT NULL);
`);
if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'displayName')) {
  db.exec("ALTER TABLE users ADD COLUMN displayName TEXT NOT NULL DEFAULT ''; ALTER TABLE users ADD COLUMN email TEXT NOT NULL DEFAULT ''; ALTER TABLE users ADD COLUMN avatar TEXT NOT NULL DEFAULT '';");
}
if (!db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'role')) {
  db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'administrador'");
}
// Páginas vistas (cada carga de página, recargas incluidas).
for (const t of ['visits', 'visitor_days']) if (!db.prepare(`PRAGMA table_info(${t})`).all().some((c) => c.name === 'views')) db.exec(`ALTER TABLE ${t} ADD COLUMN views INTEGER NOT NULL DEFAULT 0`);
// Personas contadas antes de existir la tabla visitors: reciben su número por orden de primera visita.
db.exec("INSERT OR IGNORE INTO visitors (vid, device, firstDay) SELECT vid, '', MIN(day) FROM visitor_days GROUP BY vid ORDER BY MIN(day), vid");
{
  const have = new Set(db.prepare('PRAGMA table_info(registrations)').all().map((c) => c.name));
  for (const [name, type] of REGISTRATION_COLUMNS) if (!have.has(name)) db.exec(`ALTER TABLE registrations ADD COLUMN ${name} ${type}`);
}
// Resultado del correo de respuesta al solicitante: 'enviado', 'error: …' o 'sin configurar'.
if (!db.prepare('PRAGMA table_info(image_requests)').all().some((c) => c.name === 'mailStatus')) db.exec("ALTER TABLE image_requests ADD COLUMN mailStatus TEXT NOT NULL DEFAULT ''");
if (!db.prepare('PRAGMA table_info(image_requests)').all().some((c) => c.name === 'kind')) {
  db.exec("ALTER TABLE image_requests ADD COLUMN kind TEXT NOT NULL DEFAULT 'imagen'");
}

// Migración: bases creadas antes de existir ciertas columnas.
for (const e of Object.values(ENTITIES)) {
  const have = new Set(db.prepare(`PRAGMA table_info(${e.table})`).all().map((c) => c.name));
  for (const fld of e.fields) {
    if (have.has(fld.name)) continue;
    db.exec(`ALTER TABLE ${e.table} ADD COLUMN "${fld.name}" ${fld.type === 'int' || fld.type === 'bool' ? 'INTEGER' : 'TEXT'}`);
    // Al aparecer la opción de ocultar integrantes, los perfiles rotativos quedan ocultos.
    if (e.table === 'members' && fld.name === 'hidden') db.prepare(`UPDATE members SET hidden = 1 WHERE role IN (${ROTATING_ROLES.map(() => '?').join(',')})`).run(...ROTATING_ROLES);
  }
}

const seed = () => {
  const seedFile = path.join(ROOT, 'server', 'seed', 'specimens.seed.js');
  if (!db.prepare('SELECT 1 FROM specimens LIMIT 1').get() && fs.existsSync(seedFile)) {
    const ctx = vm.createContext({});
    const list = vm.runInContext(`${fs.readFileSync(seedFile, 'utf8')}\nherbariumSpecimens`, ctx);
    for (const s of list) insert('specimens', s);
  }
  if (!db.prepare('SELECT 1 FROM library_items LIMIT 1').get()) {
    const libFile = path.join(ROOT, 'server', 'seed', 'library.seed.json');
    if (fs.existsSync(libFile)) for (const item of JSON.parse(fs.readFileSync(libFile, 'utf8'))) insert('library', item);
  }
  if (!db.prepare('SELECT 1 FROM members LIMIT 1').get()) {
    DEFAULT_MEMBERS.forEach(([role, name, functionText], i) => insert('members', { role, name, functionText, position: i + 1, hidden: ROTATING_ROLES.includes(role) }));
  }
};

const names = (e) => e.fields.map((x) => x.name);

export function insert(entityName, record) {
  const e = ENTITIES[entityName];
  const { value, error } = clean(entityName, record);
  if (error) throw new Error(error);
  const missing = requiredError(entityName, value);
  if (missing) throw new Error(missing);
  const cols = names(e);
  const info = db.prepare(`INSERT INTO ${e.table} (${cols.map((c) => `"${c}"`).join(',')}) VALUES (${cols.map(() => '?').join(',')})`)
    .run(...cols.map((c) => value[c]));
  return entityName === 'specimens' ? value.catalogNumber : Number(info.lastInsertRowid);
}

export function update(entityName, id, record) {
  const e = ENTITIES[entityName];
  const { value, error } = clean(entityName, record);
  if (error) throw new Error(error);
  const cols = names(e).filter((c) => c !== e.key);
  const missing = requiredError(entityName, value);
  if (missing) throw new Error(missing);
  return db.prepare(`UPDATE ${e.table} SET ${cols.map((c) => `"${c}"=?`).join(',')} WHERE "${e.key}"=?`)
    .run(...cols.map((c) => value[c]), id).changes;
}

export const remove = (entityName, id) => {
  const e = ENTITIES[entityName];
  return db.prepare(`DELETE FROM ${e.table} WHERE "${e.key}"=?`).run(id).changes;
};

export const list = (entityName) => {
  const e = ENTITIES[entityName];
  const rows = db.prepare(`SELECT ${e.key === 'id' ? 'id,' : ''}${names(e).map((c) => `"${c}"`).join(',')} FROM ${e.table} ORDER BY ${e.order}`).all();
  return rows.map((r) => ({ ...r }));
};

export const getSettings = () => {
  const out = Object.fromEntries(SETTING_KEYS.map((k) => [k, '']));
  for (const r of db.prepare('SELECT key, value FROM settings').all()) if (r.key in out) out[r.key] = r.value;
  return out;
};

export const saveSettings = (input) => {
  const stmt = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  // Primero se valida todo y luego se guarda, para no dejar cambios a medias.
  const values = SETTING_KEYS.filter((k) => k in input).map((k) => [k, String(input[k] ?? '').trim()]);
  for (const [k, v] of values) { const problem = settingProblem(k, v); if (problem) throw new Error(problem); }
  for (const [k, v] of values) stmt.run(k, v);
};

// Datos públicos en el formato que espera app.js.
export const publicData = () => {
  const specimens = list('specimens').map(({ hideImage, ...s }) => { const image = hideImage ? '' : s.image; return { ...s, image, hasImage: Boolean(s.image), isType: Boolean(s.isType) }; });
  const libraryItems =   list('library').map(({ contributors, subjects, ...r }) => ({
    ...r,
    contributors: contributors ? contributors.split(',').map((x) => x.trim()).filter(Boolean) : [],
    subjects: subjects ? subjects.split(',').map((x) => x.trim()).filter(Boolean) : [],
  }));
  const publications = list('publications');
  const siteMembers = list('members').filter((m) => !m.hidden).map(({ id, position, hidden, former, ...r }) => ({ ...r, former: Boolean(former) }));
  const theses = list('theses').map(({ keywords, ...r }) => ({ ...r, keywords: keywords ? keywords.split(',').map((x) => x.trim()).filter(Boolean) : [] }));
  return { specimens, libraryItems, publications, siteMembers, theses, siteSettings: getSettings() };
};

seed();
