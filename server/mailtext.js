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

// Código de 6 dígitos para cambiar la contraseña olvidada desde la pantalla de ingreso.
export const buildResetCodeMail = (email, code) => ({
  to: email,
  subject: `Herbario SURCO: su código de recuperación es ${code}`,
  text: `Hola,\n\nRecibimos una solicitud para cambiar la contraseña de su cuenta del panel de administración del Herbario SURCO.\n\nSu código de recuperación es:\n\n    ${code}\n\nEscríbalo en la pantalla «Recuperar contraseña» junto con su contraseña nueva. El código vence en 15 minutos y solo sirve una vez.\n\nSi usted no lo solicitó, ignore este mensaje: su contraseña actual sigue funcionando y nadie puede cambiarla sin este código.${SIGN}`,
});

// Confirmación del registro hecho con el código QR (Formato 02).
export const buildRegistrationMail = ({ firstName, lastName, email, documentId, entity }, activity) => ({
  to: email,
  subject: 'Herbario SURCO: registro de asistencia recibido',
  text: `Hola ${firstName} ${lastName},\n\nSu asistencia quedó registrada en el Herbario SURCO con estos datos:\n\n${activity ? `Actividad: ${activity}\n` : ''}Nombres y apellidos: ${firstName} ${lastName}\nDocumento: ${documentId}\nEntidad o programa: ${entity}\nCorreo: ${email}\nFecha: ${new Date().toLocaleString('es-CO', { timeZone: 'America/Bogota' })}\n\nGracias por participar.${SIGN}`,
});
