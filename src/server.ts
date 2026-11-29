import "dotenv/config";
import express from "express";
import { z } from "zod";
import { db, seed } from "./db.js";
import { makeBelo } from "./belo.js";
import { frontRouter } from "./front.js";
import { authRouter, requireAuth } from "./auth.js";
import { runSavingsAgent, approveProposal, rejectProposal, chat, spendByCategory } from "./agent.js";

seed();
export const belo = makeBelo();
export const app = express();
app.use(express.json());
app.use((_, res, next) => {
  res.setHeader("access-control-allow-origin", process.env.CORS_ORIGIN ?? "*");
  res.setHeader("access-control-allow-headers", "content-type,authorization");
  res.setHeader("access-control-allow-methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
  next();
});
app.options("/{*any}", (_, res) => res.sendStatus(204));

const wrap = (fn: express.RequestHandler): express.RequestHandler => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

app.get("/health", (_, res) => res.json({ ok: true, belo: belo.mode }));
app.use("/api/front/auth", authRouter);
app.use("/api", requireAuth);
const frontByUser = new Map<number, ReturnType<typeof frontRouter>>();
app.use("/api/front", (req, res, next) => {
  const { id, name } = res.locals.authUser as { id: number; name: string };
  let router = frontByUser.get(id);
  if (!router) { router = frontRouter(belo, name); frontByUser.set(id, router); }
  router(req, res, next);
});

// Inicio: saldos, alcancías, gasto vs presupuesto, últimos eventos
app.get("/api/home", wrap(async (_, res) => {
  const [balances, pots, spent] = await Promise.all([belo.getBalances(), belo.getPots(), spendByCategory(belo)]);
  const rules = db.prepare("SELECT * FROM budget_rules").all() as any[];
  res.json({
    mode: belo.mode, balances, pots,
    budget: rules.map((r) => ({ category: r.category, limit: r.monthly_limit, spent: spent[r.category] ?? 0, percent: Math.round(((spent[r.category] ?? 0) / r.monthly_limit) * 100) })),
    pendingApprovals: (db.prepare("SELECT count(*) c FROM proposals WHERE status='pending'").get() as any).c,
    recentActivity: db.prepare("SELECT * FROM activity ORDER BY id DESC LIMIT 5").all(),
  });
}));

// Presupuesto: the person's rules
app.get("/api/budget", (_, res) => res.json({
  rules: db.prepare("SELECT * FROM budget_rules").all(),
  monthlySavingsGoal: Number((db.prepare("SELECT value FROM settings WHERE key='monthly_savings_goal'").get() as any).value),
}));
const ruleSchema = z.object({
  category: z.string().min(1).transform((s) => s.toLowerCase()),
  monthly_limit: z.number().int().positive(),
  alert_at: z.number().min(0.1).max(1).default(0.8),
  max_transfer: z.number().int().positive().default(50000),
  target_pot: z.string().nullable().optional(),
});
app.put("/api/budget/rules", (req, res) => {
  const r = ruleSchema.parse(req.body);
  db.prepare(`INSERT INTO budget_rules (category,monthly_limit,alert_at,max_transfer,target_pot) VALUES (@category,@monthly_limit,@alert_at,@max_transfer,@target_pot)
    ON CONFLICT(category) DO UPDATE SET monthly_limit=@monthly_limit, alert_at=@alert_at, max_transfer=@max_transfer, target_pot=@target_pot`)
    .run({ ...r, target_pot: r.target_pot ?? null });
  res.json({ ok: true });
});
app.delete("/api/budget/rules/:category", (req, res) => {
  db.prepare("DELETE FROM budget_rules WHERE category=?").run(req.params.category.toLowerCase());
  res.json({ ok: true });
});
app.put("/api/budget/savings-goal", (req, res) => {
  const { amount } = z.object({ amount: z.number().int().nonnegative() }).parse(req.body);
  db.prepare("INSERT INTO settings (key,value) VALUES ('monthly_savings_goal',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(amount));
  res.json({ ok: true });
});

// Agentes
app.get("/api/agents", (_, res) => res.json(db.prepare("SELECT * FROM agents").all()));
app.patch("/api/agents/:id", (req, res) => {
  const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
  db.prepare("UPDATE agents SET enabled=? WHERE id=?").run(enabled ? 1 : 0, req.params.id);
  res.json({ ok: true });
});
app.post("/api/agents/savings/run", wrap(async (_, res) => res.json(await runSavingsAgent(belo))));

// Conversación
app.get("/api/chat", (_, res) => res.json(db.prepare("SELECT * FROM messages ORDER BY id DESC LIMIT 50").all().reverse()));
app.post("/api/chat", wrap(async (req, res) => {
  const { text } = z.object({ text: z.string().min(1).max(500) }).parse(req.body);
  res.json({ reply: await chat(belo, text) });
}));

// Aprobaciones
app.get("/api/approvals", (req, res) => {
  const status = typeof req.query.status === "string" ? req.query.status : "pending";
  res.json(status === "all" ? db.prepare("SELECT * FROM proposals ORDER BY id DESC").all() : db.prepare("SELECT * FROM proposals WHERE status=? ORDER BY id DESC").all(status));
});
app.post("/api/approvals/:id/approve", wrap(async (req, res) => res.json(await approveProposal(belo, Number(req.params.id)))));
app.post("/api/approvals/:id/reject", (req, res) => res.json(rejectProposal(Number(req.params.id))));

// Actividad
app.get("/api/activity", (_, res) => res.json(db.prepare("SELECT * FROM activity ORDER BY id DESC LIMIT 100").all()));

app.use(((err, _req, res, _next) => {
  const status = err instanceof z.ZodError ? 400 : err.status ?? 500;
  res.status(status).json({ error: err instanceof z.ZodError ? err.issues : err.message });
}) as express.ErrorRequestHandler);

if (process.argv[1]?.endsWith("server.ts") || process.argv[1]?.endsWith("server.js")) {
  const port = Number(process.env.PORT ?? 3000);
  app.listen(port, () => console.log(`Fincrew backend en :${port} (Belo: ${belo.mode})`));
}
