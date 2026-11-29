import { createServer } from "node:net";

process.env.DB_PATH = ":memory:";
process.env.SMTP_HOST = "127.0.0.1";
process.env.MAIL_FROM = "fincrew <hola@fincrew.test>";
process.env.FRONTEND_URL = "http://localhost:5173";

const emails: string[] = [];
const smtp = createServer((socket) => {
  let buffer = "";
  let receiving = false;
  let lines: string[] = [];
  socket.write("220 fincrew.test ESMTP\r\n");
  socket.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    let end: number;
    while ((end = buffer.indexOf("\r\n")) !== -1) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      if (receiving) {
        if (line === ".") {
          emails.push(lines.join("\r\n"));
          lines = [];
          receiving = false;
          socket.write("250 queued\r\n");
        } else lines.push(line.startsWith("..") ? line.slice(1) : line);
      } else if (/^EHLO /i.test(line)) socket.write("250-fincrew.test\r\n250 8BITMIME\r\n");
      else if (/^DATA$/i.test(line)) { receiving = true; socket.write("354 End data with <CR><LF>.<CR><LF>\r\n"); }
      else if (/^QUIT$/i.test(line)) { socket.write("221 Bye\r\n"); socket.end(); }
      else socket.write("250 OK\r\n");
    }
  });
});
await new Promise<void>((resolve) => smtp.listen(0, "127.0.0.1", resolve));
process.env.SMTP_PORT = String((smtp.address() as { port: number }).port);

const { app } = await import("./server.js");
const { db } = await import("./db.js");
const server = app.listen(0, "127.0.0.1");
await new Promise<void>((resolve) => server.on("listening", resolve));
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const request = async (path: string, body?: unknown, token?: string, method?: "POST" | "PATCH") => {
  const response = await fetch(`${base}/api/front/auth${path}`, {
    method: method ?? (body ? "POST" : "GET"),
    headers: { ...(body ? { "content-type": "application/json" } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: response.status, data: await response.json() as any };
};
const check = (condition: boolean, label: string) => {
  console.log(`${condition ? "OK" : "FAIL"} ${label}`);
  if (!condition) process.exitCode = 1;
};

try {
  const registered = await request("/register", { name: "Sofía", email: "sofia@example.com", password: "antes123" });
  const oldSession = registered.data.token;
  check(Boolean(oldSession), "registro y sesión inicial");

  const avatarUrl = "https://example.com/avatar.jpg";
  const changedProfile = await request("/profile", { avatarUrl }, oldSession, "PATCH");
  check(changedProfile.status === 200 && changedProfile.data.user.avatarUrl === avatarUrl, "foto de perfil actualizada");
  check((await request("/me", undefined, oldSession)).data.user.avatarUrl === avatarUrl, "la foto persiste en la cuenta");
  check((await request("/profile", { avatarUrl: "javascript:alert(1)" }, oldSession, "PATCH")).status === 400, "solo se aceptan URL http o https");

  const unknown = await request("/forgot-password", { email: "nadie@example.com" });
  check(unknown.status === 200 && emails.length === 0, "correo desconocido recibe respuesta genérica sin envío");

  const requested = await request("/forgot-password", { email: "sofia@example.com" });
  check(requested.status === 200 && requested.data.message === unknown.data.message && emails.length === 1, "se envía un correo sin revelar si existe la cuenta");
  check(emails[0].includes("multipart/alternative") && emails[0].includes("Recupera tu acceso"), "correo incluye HTML y texto");

  const decoded = emails[0].replace(/=\r\n/g, "").replace(/=3D/gi, "=");
  const resetToken = decoded.match(/token=([a-f0-9]{64})/i)?.[1];
  check(Boolean(resetToken), "el correo contiene el enlace de recuperación");
  if (!resetToken) throw new Error("No se encontró el token en el correo");

  const repeated = await request("/forgot-password", { email: "sofia@example.com" });
  check(repeated.status === 200 && emails.length === 1, "una segunda solicitud inmediata no duplica el correo");
  check((await request(`/reset-password/validate?token=${resetToken}`)).data.valid === true, "el enlace nuevo es válido");

  const changed = await request("/reset-password", { token: resetToken, password: "despues456" });
  check(changed.status === 200, "cambio de contraseña correcto");
  check((await request(`/reset-password/validate?token=${resetToken}`)).data.valid === false, "el enlace queda consumido");
  check((await request("/reset-password", { token: resetToken, password: "otra456" })).status === 400, "el enlace no se reutiliza");
  check((await request("/me", undefined, oldSession)).status === 401, "las sesiones anteriores se invalidan");
  check((await request("/login", { email: "sofia@example.com", password: "antes123" })).status === 401, "la contraseña antigua deja de servir");
  check((await request("/login", { email: "sofia@example.com", password: "despues456" })).status === 200, "la contraseña nueva permite entrar");

  await request("/forgot-password", { email: "sofia@example.com" });
  const nextToken = emails[1]?.replace(/=\r\n/g, "").replace(/=3D/gi, "=").match(/token=([a-f0-9]{64})/i)?.[1];
  // Un enlace consumido ya no deja un token pendiente; el siguiente sí debe expirar.
  if (!nextToken) throw new Error("No se encontró el segundo token en el correo");
  db.prepare("UPDATE password_reset_tokens SET expires_at = ?").run(Date.now() - 1);
  check((await request("/reset-password", { token: nextToken, password: "otra456" })).status === 400, "un enlace vencido se rechaza");
} finally {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await new Promise<void>((resolve) => smtp.close(() => resolve()));
}
