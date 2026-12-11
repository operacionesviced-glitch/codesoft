// Vercel Serverless Function: recibe los formularios de la web y los envía por email con Resend.
//
// Variables de entorno (Vercel → Project → Settings → Environment Variables):
//   RESEND_API_KEY  (obligatoria) clave de https://resend.com/api-keys
//   CONTACT_TO      (opcional)    destino de los avisos. Por defecto victor@codesoftapp.com
//   CONTACT_FROM    (opcional)    remitente. Por defecto "CodeSoft <noreply@codesoftapp.com>"
//                                 (el dominio tiene que estar verificado en Resend)

const DEFAULT_TO = 'victor@codesoftapp.com';
const DEFAULT_FROM = 'CodeSoft <noreply@codesoftapp.com>';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const TIPOS_PROYECTO = ['Desarrollo Web', 'App Móvil', 'Software a Medida', 'Cloud & DevOps', 'Otro'];

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function clean(v, max) {
  return String(v ?? '').trim().slice(0, max);
}

function fila(label, valor) {
  if (!valor) return '';
  return `<tr><td style="padding:8px 14px 8px 0;color:#6b6b6b;font-size:13px;vertical-align:top;white-space:nowrap">${esc(label)}</td>`
    + `<td style="padding:8px 0;color:#111;font-size:14px">${esc(valor).replace(/\n/g, '<br>')}</td></tr>`;
}

function plantilla(titulo, intro, filas) {
  return `<!doctype html><html><body style="margin:0;background:#f4f4f5;font-family:Arial,Helvetica,sans-serif">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:32px 12px"><tr><td align="center">
<table width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:14px;overflow:hidden;border:1px solid #e4e4e7">
<tr><td style="background:#000;color:#fff;padding:20px 28px;font-size:18px;font-weight:bold">CodeSoft</td></tr>
<tr><td style="padding:28px">
<h1 style="margin:0 0 10px;font-size:20px;color:#111">${esc(titulo)}</h1>
<p style="margin:0 0 20px;color:#444;font-size:14px;line-height:1.55">${intro}</p>
${filas ? `<table cellpadding="0" cellspacing="0" style="width:100%;border-top:1px solid #eee">${filas}</table>` : ''}
</td></tr>
<tr><td style="padding:16px 28px;border-top:1px solid #eee;color:#999;font-size:12px">codesoftapp.com · WhatsApp +591 5783-7764</td></tr>
</table></td></tr></table></body></html>`;
}

// Invitación .ics para que la reunión se pueda agregar al calendario con un clic.
function invitacionIcs({ nombre, email, fecha, hora, mensaje }, organizer) {
  const [y, m, d] = fecha.split('-').map(Number);
  const [hh, mm] = hora.split(':').map(Number);
  // Bolivia es GMT-4 todo el año (sin horario de verano) → se pasa a UTC sumando 4 horas.
  const inicio = new Date(Date.UTC(y, m - 1, d, hh + 4, mm));
  const fin = new Date(inicio.getTime() + 30 * 60 * 1000);
  const f = (dt) => dt.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const txt = (s) => String(s).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, (c) => '\\' + c);
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//CodeSoft//Web//ES', 'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${Date.now()}-${Math.random().toString(36).slice(2)}@codesoftapp.com`,
    `DTSTAMP:${f(new Date())}`, `DTSTART:${f(inicio)}`, `DTEND:${f(fin)}`,
    `SUMMARY:${txt(`Reunión CodeSoft — ${nombre}`)}`,
    `DESCRIPTION:${txt(`Email: ${email}${mensaje ? `\nTema: ${mensaje}` : ''}`)}`,
    `ORGANIZER;CN=CodeSoft:mailto:${organizer}`,
    'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');
}

async function enviar(apiKey, mail) {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(mail),
  });
  if (!res.ok) {
    const detalle = await res.text().catch(() => '');
    throw new Error(`Resend ${res.status}: ${detalle}`);
  }
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Método no permitido' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  body = body || {};

  // Honeypot: campo oculto que solo completan los bots. Respondemos OK sin enviar nada.
  if (clean(body.sitio_web, 200)) return res.status(200).json({ ok: true });

  const tipo = body.tipo_formulario === 'reunion' ? 'reunion' : 'consulta';
  const datos = {
    nombre: clean(body.nombre, 120),
    email: clean(body.email, 160),
    telefono: clean(body.telefono, 40),
    empresa: clean(body.empresa, 120),
    proyecto: TIPOS_PROYECTO.includes(body.proyecto) ? body.proyecto : '',
    mensaje: clean(body.mensaje, 3000),
    fecha: clean(body.fecha, 10),
    hora: clean(body.hora, 5),
  };

  if (datos.nombre.length < 2) return res.status(400).json({ error: 'Escribí tu nombre.' });
  if (!EMAIL_RE.test(datos.email)) return res.status(400).json({ error: 'El email no parece válido.' });
  if (tipo === 'consulta' && datos.mensaje.length < 10) {
    return res.status(400).json({ error: 'Contanos un poco más sobre tu proyecto (mínimo 10 caracteres).' });
  }
  if (tipo === 'reunion') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(datos.fecha) || !/^\d{2}:\d{2}$/.test(datos.hora)) {
      return res.status(400).json({ error: 'Elegí un día y un horario del calendario.' });
    }
    const [y, m, d] = datos.fecha.split('-').map(Number);
    if (new Date(y, m - 1, d).getDay() === 0) return res.status(400).json({ error: 'Solo agendamos de lunes a sábado.' });
    if (datos.hora < '08:00' || datos.hora > '17:30') return res.status(400).json({ error: 'El horario es de 8:00 a 18:00.' });
  }

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.error('Falta la variable de entorno RESEND_API_KEY');
    return res.status(500).json({ error: 'El formulario no está configurado todavía.' });
  }
  const to = process.env.CONTACT_TO || DEFAULT_TO;
  const from = process.env.CONTACT_FROM || DEFAULT_FROM;

  const [y, m, d] = (datos.fecha || '0-0-0').split('-').map(Number);
  const fechaLegible = tipo === 'reunion'
    ? `${new Date(y, m - 1, d).toLocaleDateString('es-BO', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} · ${datos.hora} (hora de Bolivia)`
    : '';

  const filas = fila('Nombre', datos.nombre) + fila('Email', datos.email) + fila('Teléfono', datos.telefono)
    + fila('Empresa', datos.empresa) + fila('Proyecto', datos.proyecto) + fila('Reunión', fechaLegible)
    + fila('Mensaje', datos.mensaje);

  const aviso = {
    from,
    to: [to],
    reply_to: datos.email,
    subject: tipo === 'reunion'
      ? `📅 Nueva reunión: ${datos.nombre} — ${datos.fecha} ${datos.hora}`
      : `✉️ Nueva consulta: ${datos.nombre}${datos.proyecto ? ` (${datos.proyecto})` : ''}`,
    html: plantilla(
      tipo === 'reunion' ? 'Nueva solicitud de reunión' : 'Nueva consulta desde la web',
      'Respondé este email para contestarle directamente al cliente.',
      filas,
    ),
  };
  if (tipo === 'reunion') {
    aviso.attachments = [{
      filename: 'reunion-codesoft.ics',
      content: Buffer.from(invitacionIcs(datos, to)).toString('base64'),
    }];
  }

  const confirmacion = {
    from,
    to: [datos.email],
    reply_to: to,
    subject: tipo === 'reunion' ? 'Recibimos tu solicitud de reunión — CodeSoft' : 'Recibimos tu consulta — CodeSoft',
    html: plantilla(
      `¡Gracias, ${datos.nombre.split(' ')[0]}!`,
      tipo === 'reunion'
        ? `Recibimos tu solicitud de reunión para el <b>${esc(fechaLegible)}</b>. Te vamos a confirmar el horario y el enlace de Google Meet en las próximas horas.`
        : 'Recibimos tu consulta y te vamos a responder con una propuesta en menos de 24 horas hábiles. Si es urgente, escribinos por WhatsApp al +591 5783-7764.',
      '',
    ),
  };

  try {
    await enviar(apiKey, aviso);
  } catch (err) {
    console.error(err);
    return res.status(502).json({ error: 'No pudimos enviar el mensaje. Probá de nuevo o escribinos por WhatsApp.' });
  }
  // La confirmación al cliente es secundaria: si falla, el aviso a CodeSoft ya salió.
  try { await enviar(apiKey, confirmacion); } catch (err) { console.error('Confirmación al cliente falló:', err); }

  return res.status(200).json({ ok: true });
};
