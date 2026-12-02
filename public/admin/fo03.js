'use strict';
// Formato EV-CAL-FO-03 (Registro y control asistencia de actividad y/o evento) con los registros del código QR.
// Uso: fo03.html?actividad=<id | general | todas>[&vacio=1]
const FILAS = 15;
const horaCO = (v) => { const m = String(v || '').match(/^(\d{2}):(\d{2})$/); if (!m) return v || ''; const h = Number(m[1]); return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'a. m.' : 'p. m.'}`; };

const TIPOS = ['DP', 'DO', 'DC', 'DI', 'AD', 'TO', 'ES', 'MR', 'CO', 'GR', 'EX'];
const LEGAL = '“En mi calidad de titular de los datos personales y de mi imagen, autorizo de manera libre, previa, expresa e informada a la Universidad Surcolombiana para el tratamiento de mis datos personales y el uso de mi imagen (fotografías, grabaciones de audio o video) con la finalidad de ser utilizados en el desarrollo de actividades académicas, administrativas, institucionales, promocionales o de divulgación propias de la Universidad. Igualmente, autorizo que mis datos puedan ser utilizados para el contacto y la invitación a otros eventos o servicios ofrecidos por la Universidad. La Universidad Surcolombiana protegerá los datos aquí diligenciados de conformidad con lo previsto en la Ley 1581 de 2012, el Decreto 1377 de 2013, y su Política de Privacidad de Datos Personales, disponible en www.usco.edu.co”.';

const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) { if (k === 'class') n.className = v; else n.setAttribute(k, v); }
  n.append(...kids.filter((x) => x != null));
  return n;
};
const cols = (...anchos) => el('colgroup', {}, ...anchos.map((w) => { const c = el('col'); c.style.width = `${w}%`; return c; }));
const getJson = async (ruta) => {
  const r = await fetch(ruta, { credentials: 'same-origin' });
  if (r.status === 401) throw new Error('Debe iniciar sesión en el panel (/admin/) para ver los registros.');
  if (!r.ok) throw new Error('No se pudieron cargar los datos.');
  return r.json();
};

const hoja = (act, filas, pagina, total) => {
  const td = (texto, props = {}) => el('td', props, texto ?? '');
  const cab = el('table', { class: 'cab' }, cols(11, 13, 10, 20, 9, 9, 9, 9, 10),
    el('tr', {}, el('td', { class: 'logo', rowspan: '3' }, el('img', { src: '/assets/img/fo03/escudo.png', alt: 'Universidad Surcolombiana' })),
      td('UNIVERSIDAD SURCOLOMBIANA', { class: 'rojo titulo', colspan: '6' }), el('td', { class: 'logo', rowspan: '3', colspan: '2' }, el('img', { src: '/assets/img/fo03/certificaciones.png', alt: 'Certificaciones ICONTEC e IQNet' }))),
    el('tr', {}, td('GESTIÓN DE LA CALIDAD', { class: 'rojo titulo', colspan: '6' })),
    el('tr', {}, td('REGISTRO Y CONTROL ASISTENCIA DE ACTIVIDAD Y/O EVENTO', { class: 'titulo marca', colspan: '6' })),
    el('tr', {}, td('CÓDIGO', { class: 'rojo' }), td('EV-CAL-FO-03', { class: 'marca' }), td('VERSIÓN', { class: 'rojo' }), td('7', { class: 'marca' }),
      td('VIGENCIA', { class: 'rojo' }), td('2025', { class: 'marca' }), td('Página', { class: 'rojo' }), td(`${pagina} De ${total}`, { class: 'marca', colspan: '2' })));
  const interno = act?.speakerType === 'Interno' ? 'X' : '';
  const externo = act?.speakerType === 'Externo' ? 'X' : '';
  const bloque = el('table', { class: 'bloque' }, cols(11, 42, 10, 25, 8, 4),
    el('tr', {}, td('NOMBRE DE LA ACTIVIDAD Y/O EVENTO', { class: 'rojo', rowspan: '2' }), td(act?.name, { class: 'valor', rowspan: '2' }),
      td('NOMBRE DEL EXPOSITOR', { class: 'rojo', rowspan: '2' }), td(act?.speaker, { class: 'valor', rowspan: '2' }), td('INTERNO', { class: 'rojo' }), td(interno, { class: 'marca' })),
    el('tr', {}, td('EXTERNO', { class: 'rojo' }), td(externo, { class: 'marca' })));
  const bloque2 = el('table', { class: 'bloque' }, cols(11, 89), el('tr', {}, td('OBJETIVO DE LA ACTIVIDAD Y/O EVENTO', { class: 'rojo' }), td(act?.objective, { class: 'valor' })));
  const bloque3 = el('table', { class: 'bloque' }, cols(11, 42, 7, 18, 7, 15),
    el('tr', {}, td('LUGAR', { class: 'rojo' }), td(act?.place, { class: 'valor' }), td('FECHA', { class: 'rojo' }), td(act?.date, { class: 'valor' }), td('HORA', { class: 'rojo' }), td(horaCO(act?.time), { class: 'valor' })));
  const lista = el('table', { class: 'lista' }, cols(3, 15, 8, 12, 15, 4, 4, 9, ...TIPOS.map(() => 1.8), 10.2),
    el('tr', {}, el('th', { rowspan: '2' }, 'N°'), el('th', { rowspan: '2' }, 'NOMBRES Y APELLIDOS'), el('th', { rowspan: '2' }, 'No. DOCUMENTO DE IDENTIDAD'),
      el('th', { rowspan: '2' }, 'ENTIDAD/DEPENDENCIA/ PROGRAMA ACADÉMICO'), el('th', { rowspan: '2' }, 'CORREO ELECTRÓNICO'),
      el('th', { colspan: '2', class: 'mini' }, '¿AUTORIZA EL TRATAMIENTO DE DATOS PERSONALES Y USO DE LA IMAGEN?'), el('th', { rowspan: '2' }, 'TELÉFONO DE CONTACTO'),
      el('th', { colspan: String(TIPOS.length) }, '* TIPO DE ASISTENTE'), el('th', { rowspan: '2' }, 'FIRMA')),
    el('tr', {}, el('th', {}, 'SI'), el('th', {}, 'NO'), ...TIPOS.map((t) => el('th', { class: 'mini' }, t))),
    ...Array.from({ length: FILAS }, (_, i) => {
      const r = filas[i];
      const n = (pagina - 1) * FILAS + i + 1;
      return el('tr', {}, td(String(n), { class: 'c' }), td(r ? `${r.firstName} ${r.lastName}` : ''), td(r?.documentId), td(r?.entity), td(r?.email),
        td(r && r.consent === 1 ? 'X' : '', { class: 'c' }), td(r && r.consent === 0 ? 'X' : '', { class: 'c' }), td(r?.phone),
        ...TIPOS.map((t) => td(r && r.attendeeType === t ? 'X' : '', { class: 'c' })), el('td', { class: 'firma' }, r?.signature ? el('img', { src: r.signature, alt: 'Firma' }) : ''));
    }));
  return el('section', { class: 'hoja' }, cab, bloque, bloque2, bloque3, el('div', { class: 'legal' }, LEGAL), lista,
    el('div', { class: 'pie' }, '* Tipo de asistente: DP: Docente Planta, DO: Docente Ocasional, DC: Docente Cátedra, DI: Docente Visitante, AD: Administrativo, TO: Trabajador Oficial, ES: Estudiante, MR: Médico Residente, CO: Contratista, EX: Externo, GR: Graduados'),
    el('div', { class: 'vigilado' }, 'Vigilado Mineducación'),
    el('div', { class: 'aviso' }, 'La versión vigente y controlada de este documento, solo podrá ser consultada a través del sitio web Institucional www.usco.edu.co, link Sistema Gestión de Calidad. La copia o impresión diferente a la publicada, será considerada como documento no controlado y su uso indebido no es de responsabilidad de la Universidad Surcolombiana.'));
};

(async () => {
  const q = new URLSearchParams(location.search);
  const cual = q.get('actividad') || 'todas';
  const vacio = q.get('vacio') === '1';
  const hojas = document.getElementById('hojas');
  document.getElementById('print').addEventListener('click', () => window.print());
  try {
    let act = null;
    let filas = [];
    if (/^\d+$/.test(cual)) act = (await getJson('/api/admin/activities')).find((a) => String(a.id) === cual) || null;
    if (!vacio) {
      const todos = await getJson('/api/admin/registros');
      filas = todos.filter((r) => cual === 'todas' || (cual === 'general' ? r.activityId == null : String(r.activityId) === cual));
    }
    const total = Math.max(1, Math.ceil(filas.length / FILAS));
    for (let p = 1; p <= total; p += 1) hojas.append(hoja(act, filas.slice((p - 1) * FILAS, p * FILAS), p, total));
    document.getElementById('info').textContent = vacio ? 'Plantilla vacía' : `${act ? act.name : cual === 'general' ? 'Registro general' : 'Todas las actividades'} · ${filas.length} registro${filas.length === 1 ? '' : 's'} · ${total} página${total === 1 ? '' : 's'}`;
    document.title = `EV-CAL-FO-03 ${act ? act.name : ''}`.trim();
  } catch (e) {
    hojas.append(el('p', { class: 'tip' }, e.message));
  }
})();
