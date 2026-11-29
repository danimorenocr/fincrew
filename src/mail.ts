import nodemailer from "nodemailer";

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]!);

let transport: ReturnType<typeof nodemailer.createTransport> | undefined;

export function mailIsConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.MAIL_FROM && process.env.FRONTEND_URL);
}

function getTransport() {
  if (!transport) {
    const port = Number(process.env.SMTP_PORT ?? 587);
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      ...(process.env.SMTP_USER && process.env.SMTP_PASS
        ? { auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } }
        : {}),
    });
  }
  return transport;
}

export function passwordResetUrl(token: string) {
  const url = new URL("/restablecer-contrasena", process.env.FRONTEND_URL);
  url.searchParams.set("token", token);
  return url.toString();
}

export function passwordResetEmail(name: string, url: string) {
  const firstName = escapeHtml(name.trim().split(/\s+/)[0] || "");
  const safeUrl = escapeHtml(url);
  return {
    subject: "Recupera tu acceso a fincrew",
    text: `Hola${firstName ? ` ${name.trim().split(/\s+/)[0]}` : ""},\n\nRecibimos una solicitud para cambiar tu contraseña de fincrew.\n\nCrea una nueva contraseña aquí: ${url}\n\nEste enlace vence en 30 minutos y solo se puede usar una vez. Si no pediste este cambio, puedes ignorar este correo.\n\nEl equipo de fincrew`,
    html: `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f5f2ec;font-family:Arial,Helvetica,sans-serif;color:#13271d">
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#f5f2ec;padding:32px 16px"><tr><td align="center">
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:560px;background:#fffdfa;border:1px solid #e6e5dc;border-radius:24px;overflow:hidden">
      <tr><td style="background:#183d2b;padding:30px 38px;color:#ffffff;font-size:27px;font-weight:800;letter-spacing:-1px"><span style="color:#c6ddc7;font-size:31px;vertical-align:-2px">✦</span>&nbsp; fincrew.</td></tr>
      <tr><td style="padding:44px 38px 16px">
        <p style="margin:0 0 14px;color:#557866;font-size:13px;font-weight:700;letter-spacing:2px;text-transform:uppercase">Tu cuenta, bajo tu control</p>
        <h1 style="margin:0;color:#112b1d;font-size:32px;line-height:1.2;letter-spacing:-1px">Recupera tu acceso</h1>
        <p style="margin:22px 0 0;color:#3d4b42;font-size:17px;line-height:1.65">Hola${firstName ? ` ${firstName}` : ""}, recibimos una solicitud para cambiar tu contraseña. Haz clic en el botón y vuelve a tomar el control de tus finanzas.</p>
      </td></tr>
      <tr><td align="center" style="padding:22px 38px 30px"><a href="${safeUrl}" style="display:block;max-width:350px;padding:17px 20px;border-radius:30px;background:#183d2b;color:#ffffff;font-size:17px;font-weight:700;text-align:center;text-decoration:none">Crear nueva contraseña&nbsp; →</a></td></tr>
      <tr><td style="padding:0 38px 34px"><div style="padding:18px 20px;border-radius:16px;background:#edf3ea;color:#315341;font-size:14px;line-height:1.55">Este enlace vence en <strong>30 minutos</strong> y solo funciona una vez. Si no solicitaste el cambio, ignora este mensaje: tu contraseña sigue igual.</div></td></tr>
      <tr><td style="padding:24px 38px 32px;border-top:1px solid #e9e9e1;color:#69756b;font-size:13px;line-height:1.6">Si el botón no abre, copia este enlace en tu navegador:<br><a href="${safeUrl}" style="color:#225c3e;word-break:break-all">${safeUrl}</a></td></tr>
    </table>
    <p style="margin:22px 0 0;color:#849087;font-size:12px">fincrew · Tu equipo financiero con IA</p>
  </td></tr></table>
</body></html>`,
  };
}

export async function sendPasswordResetEmail(to: string, name: string, token: string) {
  const message = passwordResetEmail(name, passwordResetUrl(token));
  await getTransport().sendMail({ from: process.env.MAIL_FROM, to, ...message });
}
