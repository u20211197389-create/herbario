// Texto de los correos de respuesta; lo comparten el servidor Node y el Worker de Cloudflare.
export const buildDecisionMail = ({ kind, email, catalogNumber }, status, token, origin) => {
  const what = kind === 'descarga' ? 'descarga de datos' : `imagen del ejemplar ${catalogNumber}`;
  const sign = '\n\nHerbario SURCO\nUniversidad Surcolombiana\nherbario@usco.edu.co';
  let text;
  if (status === 'aprobada') {
    text = kind === 'imagen'
      ? `Hola,\n\nSu solicitud de ${what} fue aprobada. Puede verla con este enlace personal, válido por 7 días:\n\n${origin}/ejemplar/${encodeURIComponent(catalogNumber)}/?acceso=${token}\n\nPor favor no lo comparta.${sign}`
      : `Hola,\n\nSu solicitud de ${what} (${catalogNumber}) fue aprobada. El herbario le enviará los datos solicitados en un mensaje aparte.${sign}`;
  } else {
    text = `Hola,\n\nLamentamos informarle que su solicitud de ${what} no fue aprobada. Si desea más información, responda a este correo.${sign}`;
  }
  return { to: email, subject: `Herbario SURCO: respuesta a su solicitud de ${kind === 'descarga' ? 'descarga' : 'imagen'}`, text };
};

const SIGN = '\n\nHerbario SURCO\nUniversidad Surcolombiana\nherbario@usco.edu.co';

// Enlace para crear una contraseña nueva (válido 1 hora).
export const buildResetMail = (email, token, origin) => ({
  to: email,
  subject: 'Herbario SURCO: recuperar la contraseña del panel',
  text: `Hola,\n\nRecibimos una solicitud para restablecer la contraseña de su cuenta del panel de administración del Herbario SURCO. Para crear una contraseña nueva, abra este enlace (válido por 1 hora):\n\n${origin}/admin/?restablecer=${token}\n\nSi usted no lo solicitó, ignore este mensaje: su contraseña actual sigue funcionando.${SIGN}`,
});

// Confirmación del registro hecho con el código QR (Formato 02).
export const buildRegistrationMail = ({ firstName, lastName, email }) => ({
  to: email,
  subject: 'Herbario SURCO: registro recibido',
  text: `Hola ${firstName} ${lastName},\n\nSu registro en el Herbario SURCO quedó guardado con estos datos:\n\nNombre: ${firstName}\nApellido: ${lastName}\nCorreo: ${email}\nFecha: ${new Date().toLocaleString('es-CO', { timeZone: 'America/Bogota' })}\n\nGracias por visitarnos.${SIGN}`,
});
