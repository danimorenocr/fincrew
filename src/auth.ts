import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { db } from "./db.js";
import { mailIsConfigured, sendPasswordResetEmail } from "./mail.js";

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );
  CREATE TABLE IF NOT EXISTS password_reset_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );
`);
if (!(db.pragma("table_info(users)") as { name: string }[]).some((column) => column.name === "avatar_url")) {
  db.exec("ALTER TABLE users ADD COLUMN avatar_url TEXT");
}

type User = { id: number; name: string; email: string; avatarUrl: string | null };
type StoredUser = User & { password_hash: string };
const credentials = z.object({
  email: z.email().max(254).transform((value) => value.trim().toLowerCase()),
  password: z.string().min(6).max(200),
  remember: z.boolean().optional(),
});
const registration = credentials.extend({ name: z.string().trim().min(1).max(80) });
const resetRequest = z.object({ email: z.email().max(254).transform((value) => value.trim().toLowerCase()) });
const resetPassword = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/i), password: z.string().min(6).max(200) });
const profileUpdate = z.object({
  avatarUrl: z.union([z.url().max(2048).refine((value) => /^https?:\/\//i.test(value)), z.null()]),
});
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const resetMessage = "Si existe una cuenta con ese correo, te enviaremos un enlace para recuperar tu contraseña.";
const publicUser = (user: StoredUser): User => ({ id: user.id, name: user.name, email: user.email, avatarUrl: user.avatarUrl });

function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
}

function passwordMatches(password: string, stored: string) {
  const [salt, hex] = stored.split(":");
  if (!salt || !hex) return false;
  const expected = Buffer.from(hex, "hex");
  const actual = scryptSync(password, salt, expected.length);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

function createSession(user: User, remember = false) {
  const token = randomBytes(32).toString("hex");
  const duration = remember ? 30 * 24 * 60 * 60 * 1000 : 12 * 60 * 60 * 1000;
  db.prepare("INSERT INTO sessions (token_hash,user_id,expires_at) VALUES (?,?,?)")
    .run(hashToken(token), user.id, Date.now() + duration);
  return { token, user };
}

export const requireAuth: RequestHandler = (req, res, next) => {
  const token = req.header("authorization")?.match(/^Bearer ([a-f0-9]{64})$/i)?.[1];
  if (!token) { res.status(401).json({ error: "Inicia sesión para continuar." }); return; }
  const user = db.prepare(`SELECT users.id, users.name, users.email, users.avatar_url AS avatarUrl FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?`)
    .get(hashToken(token), Date.now()) as User | undefined;
  if (!user) { res.status(401).json({ error: "Tu sesión terminó. Inicia sesión de nuevo." }); return; }
  res.locals.authUser = user;
  next();
};

export const authRouter = Router();

authRouter.post("/register", (req, res) => {
  const parsed = registration.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Revisa tu nombre, correo y contraseña (mínimo 6 caracteres)." }); return; }
  const { name, email, password, remember } = parsed.data;
  if (db.prepare("SELECT id FROM users WHERE email = ?").get(email)) {
    res.status(409).json({ error: "Este correo ya tiene una cuenta." }); return;
  }
  try {
    const result = db.prepare("INSERT INTO users (name,email,password_hash,created_at) VALUES (?,?,?,?)")
      .run(name, email, hashPassword(password), new Date().toISOString());
    res.status(201).json(createSession({ id: Number(result.lastInsertRowid), name, email, avatarUrl: null }, remember));
  } catch (error) {
    if ((error as { code?: string }).code?.startsWith("SQLITE_CONSTRAINT")) {
      res.status(409).json({ error: "Este correo ya tiene una cuenta." }); return;
    }
    throw error;
  }
});

authRouter.post("/login", (req, res) => {
  const parsed = credentials.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Escribe un correo y una contraseña válidos." }); return; }
  const { email, password, remember } = parsed.data;
  const user = db.prepare("SELECT id,name,email,password_hash,avatar_url AS avatarUrl FROM users WHERE email = ?").get(email) as StoredUser | undefined;
  if (!user || !passwordMatches(password, user.password_hash)) {
    res.status(401).json({ error: "Correo o contraseña incorrectos." }); return;
  }
  res.json(createSession(publicUser(user), remember));
});

authRouter.post("/forgot-password", async (req, res) => {
  const parsed = resetRequest.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Escribe un correo electrónico válido." }); return; }
  if (!mailIsConfigured()) { res.status(503).json({ error: "El envío de correo aún no está configurado. Intenta más tarde." }); return; }

  const user = db.prepare("SELECT id,name,email FROM users WHERE email = ?").get(parsed.data.email) as User | undefined;
  if (!user) { res.json({ message: resetMessage }); return; }

  const now = Date.now();
  const previous = db.prepare("SELECT created_at FROM password_reset_tokens WHERE user_id = ?").get(user.id) as { created_at: number } | undefined;
  if (previous && now - previous.created_at < 60_000) { res.json({ message: resetMessage }); return; }

  const token = randomBytes(32).toString("hex");
  const tokenHash = hashToken(token);
  db.prepare("DELETE FROM password_reset_tokens WHERE user_id = ? OR expires_at <= ?").run(user.id, now);
  db.prepare("INSERT INTO password_reset_tokens (token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)")
    .run(tokenHash, user.id, now + 30 * 60_000, now);

  try {
    await sendPasswordResetEmail(user.email, user.name, token);
    res.json({ message: resetMessage });
  } catch (error) {
    db.prepare("DELETE FROM password_reset_tokens WHERE token_hash = ?").run(tokenHash);
    console.error("No se pudo enviar el correo de recuperación:", error);
    res.status(503).json({ error: "No pudimos enviar el correo. Intenta de nuevo en unos minutos." });
  }
});

authRouter.get("/reset-password/validate", (req, res) => {
  const token = typeof req.query.token === "string" ? req.query.token : "";
  if (!/^[a-f0-9]{64}$/i.test(token)) { res.json({ valid: false }); return; }
  const match = db.prepare("SELECT 1 FROM password_reset_tokens WHERE token_hash = ? AND expires_at > ?")
    .get(hashToken(token), Date.now());
  res.json({ valid: Boolean(match) });
});

authRouter.post("/reset-password", (req, res) => {
  const parsed = resetPassword.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Revisa el enlace y la contraseña (mínimo 6 caracteres)." }); return; }
  const { token, password } = parsed.data;
  const updated = db.transaction(() => {
    const reset = db.prepare("SELECT user_id FROM password_reset_tokens WHERE token_hash = ? AND expires_at > ?")
      .get(hashToken(token), Date.now()) as { user_id: number } | undefined;
    if (!reset) return false;
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hashPassword(password), reset.user_id);
    db.prepare("DELETE FROM password_reset_tokens WHERE user_id = ?").run(reset.user_id);
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(reset.user_id);
    return true;
  })();
  if (!updated) { res.status(400).json({ error: "Este enlace venció o ya se usó. Solicita uno nuevo." }); return; }
  res.json({ message: "Contraseña actualizada. Ya puedes iniciar sesión." });
});

authRouter.get("/me", requireAuth, (_req, res) => res.json({ user: res.locals.authUser }));
authRouter.patch("/profile", requireAuth, (req, res) => {
  const parsed = profileUpdate.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Escribe una URL http o https válida para la foto." }); return; }
  const user = res.locals.authUser as User;
  db.prepare("UPDATE users SET avatar_url = ? WHERE id = ?").run(parsed.data.avatarUrl, user.id);
  res.json({ user: { ...user, avatarUrl: parsed.data.avatarUrl } });
});
authRouter.post("/logout", requireAuth, (req, res) => {
  const token = req.header("authorization")!.slice(7);
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashToken(token));
  res.json({ ok: true });
});
