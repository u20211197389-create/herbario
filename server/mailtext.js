// Correos del herbario; lo comparten el servidor Node y el Worker de Cloudflare.
// Cada correo lleva texto plano (para lectores que no muestran HTML) y una versión HTML
// con los colores del herbario, hecha con tablas y estilos en línea para que se vea bien en Gmail y Outlook.

const MAROON = '#8b1a1a';
const GOLD = '#f5b800';
const INK = '#2b2b2b';
const MUTED = '#6b6b6b';
const SIGN = '\n\nHerbario SURCO\nUniversidad Surcolombiana\nherbario@usco.edu.co';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const p = (html) => `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:${INK};">${html}</p>`;
const small = (html) => `<p style="margin:0 0 12px;font-size:13px;line-height:1.5;color:${MUTED};">${html}</p>`;
const button = (href, label) => `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 20px;"><tr><td style="border-radius:8px;background:${MAROON};">
  <a href="${esc(href)}" style="display:inline-block;padding:12px 26px;font-size:15px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:8px;">${esc(label)}</a></td></tr></table>`;
const dataTable = (rows) => `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:4px 0 20px;border:1px solid #eadfd5;border-radius:8px;border-collapse:separate;">
  ${rows.map(([k, v], i) => `<tr><td style="padding:10px 14px;font-size:13px;color:${MUTED};width:42%;${i ? 'border-top:1px solid #f1e9e1;' : ''}">${esc(k)}</td>
  <td style="padding:10px 14px;font-size:14px;color:${INK};font-weight:bold;${i ? 'border-top:1px solid #f1e9e1;' : ''}">${esc(v)}</td></tr>`).join('')}</table>`;

// Plantilla común: franja vino tinto con el nombre, línea dorada, contenido y pie institucional.
const layout = ({ title, preheader = '', body, origin = '' }) => {
  const logo = /^https:\/\//.test(origin)
    ? `<img src="${esc(origin)}/assets/img/logo-herbario-surco.png" width="117" height="36" alt="Herbario SURCO" style="display:block;border:0;">`
    : '';
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#f4efe9;">
<span style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4efe9;"><tr><td align="center" style="padding:28px 12px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;">
    <tr><td style="background:${MAROON};padding:20px 28px;">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        ${logo ? `<td style="padding-right:16px;"><div style="background:#ffffff;border-radius:8px;padding:6px 8px;">${logo}</div></td>` : ''}
        <td><div style="font-family:Georgia,'Times New Roman',serif;font-size:22px;color:#ffffff;">Herbario SURCO</div>
        <div style="font-size:12px;color:#f3dede;letter-spacing:.4px;">Universidad Surcolombiana · Neiva, Huila</div></td>
      </tr></table>
    </td></tr>
    <tr><td style="height:4px;background:${GOLD};line-height:4px;font-size:0;">&nbsp;</td></tr>
    <tr><td style="padding:30px 28px 10px;">
      <h1 style="margin:0 0 18px;font-family:Georgia,'Times New Roman',serif;font-size:22px;font-weight:normal;color:${MAROON};">${esc(title)}</h1>
      ${body}
    </td></tr>
    <tr><td style="padding:18px 28px 24px;border-top:1px solid #f1e9e1;">
      <div style="font-size:13px;line-height:1.6;color:${MUTED};"><strong style="color:${INK};">Herbario SURCO</strong><br>Universidad Surcolombiana<br>
      <a href="mailto:herbario@usco.edu.co" style="color:${MAROON};">herbario@usco.edu.co</a></div>
    </td></tr>
  </table>
  <div style="max-width:560px;padding:14px 8px 0;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:11px;line-height:1.5;color:#9a8f86;">Este es un mensaje automático del sitio web del Herbario SURCO.</div>
</td></tr></table>
</body></html>`;
};

// Respuesta a una solicitud de imagen o de descarga de datos.
export const buildDecisionMail = ({ kind, email, catalogNumber }, status, token, origin) => {
  const what = kind === 'descarga' ? 'descarga de datos' : `imagen del ejemplar ${catalogNumber}`;
  const subject = `Herbario SURCO: respuesta a su solicitud de ${kind === 'descarga' ? 'descarga' : 'imagen'}`;
  const link = `${origin}/ejemplar/${encodeURIComponent(catalogNumber)}/?acceso=${token}`;
  let text; let body; let title;
  if (status === 'aprobada') {
    title = 'Su solicitud fue aprobada';
    if (kind === 'imagen') {
      text = `Hola,\n\nSu solicitud de ${what} fue aprobada. Puede verla con este enlace personal, válido por 7 días:\n\n${link}\n\nPor favor no lo comparta.${SIGN}`;
      body = p('Hola,') + p(`Su solicitud de <strong>${esc(what)}</strong> fue aprobada. Puede verla con este enlace personal:`)
        + button(link, 'Ver la imagen') + small('El enlace es válido por 7 días. Por favor no lo comparta.')
        + small(`Si el botón no funciona, copie esta dirección en el navegador:<br><span style="word-break:break-all;">${esc(link)}</span>`);
    } else {
      text = `Hola,\n\nSu solicitud de ${what} (${catalogNumber}) fue aprobada. El herbario le enviará los datos solicitados en un mensaje aparte.${SIGN}`;
      body = p('Hola,') + p(`Su solicitud de <strong>${esc(what)}</strong> (${esc(catalogNumber)}) fue aprobada.`) + p('El herbario le enviará los datos solicitados en un mensaje aparte.');
    }
  } else {
    title = 'Respuesta a su solicitud';
    text = `Hola,\n\nLamentamos informarle que su solicitud de ${what} no fue aprobada. Si desea más información, responda a este correo.${SIGN}`;
    body = p('Hola,') + p(`Lamentamos informarle que su solicitud de <strong>${esc(what)}</strong> no fue aprobada.`) + p('Si desea más información, responda a este correo.');
  }
  return { to: email, subject, text, html: layout({ title, preheader: subject, body, origin }) };
};

// Aviso al correo del herbario cuando alguien pide ver una imagen o descargar datos.
export const buildNewRequestMail = (to, { kind, catalogNumber, email, reason }, origin = '') => {
  const what = kind === 'descarga' ? 'descarga de datos' : 'imagen';
  const when = new Date().toLocaleString('es-CO', { timeZone: 'America/Bogota' });
  const rows = [['Tipo', kind === 'descarga' ? 'Descarga de datos' : 'Ver imagen'], [kind === 'descarga' ? 'Ejemplares' : 'Ejemplar', catalogNumber], ['Correo del solicitante', email], ['Motivo', reason], ['Fecha', when]];
  const panel = `${origin}/admin/`;
  return {
    to,
    replyTo: email,
    subject: `Herbario SURCO: nueva solicitud de ${what}${kind === 'imagen' ? ` (${catalogNumber})` : ''}`,
    text: `Nueva solicitud de ${what} en el sitio del Herbario SURCO:\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nPara aprobarla o rechazarla entre al panel (pestaña Solicitudes):\n${panel}\n\nSi responde este correo, la respuesta le llega al solicitante.${SIGN}`,
    html: layout({
      title: `Nueva solicitud de ${what}`,
      preheader: `${email} pidió ${kind === 'descarga' ? 'una descarga de datos' : `ver la imagen de ${catalogNumber}`}.`,
      origin,
      body: p('Alguien hizo una solicitud desde el sitio web:') + dataTable(rows)
        + p('Para aprobarla o rechazarla, entre al panel, pestaña <strong>Solicitudes</strong>. Al decidir, al solicitante le llega la respuesta automáticamente.')
        + button(panel, 'Revisar en el panel') + small('Si responde este correo, la respuesta le llega directamente al solicitante.'),
    }),
  };
};

// Enlace para crear una contraseña nueva (válido 1 hora).
export const buildResetMail = (email, token, origin) => {
  const link = `${origin}/admin/?restablecer=${token}`;
  return {
    to: email,
    subject: 'Herbario SURCO: recuperar la contraseña del panel',
    text: `Hola,\n\nRecibimos una solicitud para restablecer la contraseña de su cuenta del panel de administración del Herbario SURCO. Para crear una contraseña nueva, abra este enlace (válido por 1 hora):\n\n${link}\n\nSi usted no lo solicitó, ignore este mensaje: su contraseña actual sigue funcionando.${SIGN}`,
    html: layout({ title: 'Recuperar contraseña', origin, body: p('Hola,') + p('Recibimos una solicitud para restablecer la contraseña de su cuenta del panel de administración.')
      + button(link, 'Crear contraseña nueva') + small('El enlace es válido por 1 hora. Si usted no lo solicitó, ignore este mensaje: su contraseña actual sigue funcionando.') }),
  };
};

// Código de 6 dígitos para cambiar la contraseña olvidada desde la pantalla de ingreso.
export const buildResetCodeMail = (email, code, origin = '') => {
  const spaced = `${code.slice(0, 3)} ${code.slice(3)}`;
  return {
    to: email,
    subject: `Herbario SURCO: su código de recuperación es ${code}`,
    text: `Hola,\n\nRecibimos una solicitud para cambiar la contraseña de su cuenta del panel de administración del Herbario SURCO.\n\nSu código de recuperación es:\n\n    ${code}\n\nEscríbalo en la pantalla «Recuperar contraseña» junto con su contraseña nueva. El código vence en 15 minutos y solo sirve una vez.\n\nSi usted no lo solicitó, ignore este mensaje: su contraseña actual sigue funcionando y nadie puede cambiarla sin este código.${SIGN}`,
    html: layout({
      title: 'Código de recuperación',
      preheader: `Su código es ${code}. Vence en 15 minutos.`,
      origin,
      body: p('Hola,') + p('Recibimos una solicitud para cambiar la contraseña de su cuenta del <strong>panel de administración</strong>. Su código es:')
        + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:6px 0 22px;"><tr><td align="center" style="background:#fbf6ee;border:2px dashed ${GOLD};border-radius:12px;padding:22px 10px;">
          <div style="font-family:Consolas,'Courier New',monospace;font-size:38px;font-weight:bold;letter-spacing:10px;color:${MAROON};">${esc(spaced)}</div>
          <div style="margin-top:8px;font-size:13px;color:${MUTED};">Vence en <strong>15 minutos</strong> · solo sirve una vez</div></td></tr></table>`
        + p('Escríbalo en la pantalla <strong>«Recuperar contraseña»</strong> junto con su contraseña nueva.')
        + small('¿No lo solicitó? Ignore este mensaje: su contraseña actual sigue funcionando y nadie puede cambiarla sin este código. No comparta el código con nadie.'),
    }),
  };
};

// Confirmación del registro hecho con el código QR (formato EV-CAL-FO-03).
export const buildRegistrationMail = ({ firstName, lastName, email, documentId, entity }, activity, origin = '') => {
  const when = new Date().toLocaleString('es-CO', { timeZone: 'America/Bogota' });
  const rows = [...(activity ? [['Actividad', activity]] : []), ['Nombres y apellidos', `${firstName} ${lastName}`], ['Documento', documentId], ['Entidad o programa', entity], ['Correo', email], ['Fecha', when]];
  return {
    to: email,
    subject: 'Herbario SURCO: registro de asistencia recibido',
    text: `Hola ${firstName} ${lastName},\n\nSu asistencia quedó registrada en el Herbario SURCO con estos datos:\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nGracias por participar.${SIGN}`,
    html: layout({
      title: 'Asistencia registrada',
      preheader: activity ? `Su asistencia a «${activity}» quedó registrada.` : 'Su asistencia quedó registrada.',
      origin,
      body: p(`Hola <strong>${esc(firstName)} ${esc(lastName)}</strong>,`) + p('Su asistencia quedó registrada en el Herbario SURCO con estos datos:') + dataTable(rows) + p('¡Gracias por participar!'),
    }),
  };
};
