import { Router } from "express";
import { z } from "zod";
import { agents as homeAgents, activities as homeActivities, agentProfiles, budgetCategories, approvalExamples, activityEntries } from "./frontData.js";
import { McpBelo, type BeloClient as Belo } from "./belo.js";

// Vistas con la forma exacta que usa el front. Todo simulado y en memoria: ninguna ruta mueve dinero.
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const hhmm = () => new Intl.DateTimeFormat("es-CO", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "America/Bogota" }).format(new Date());


const cop = (n: number) => "$" + new Intl.NumberFormat("es-CO").format(n);
const norm = (t: string) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const pct = (c: any) => Math.round((c.spent / c.limit) * 100);
const catLine = (c: any) => {
  const left = c.limit - c.spent;
  const p = pct(c);
  const state = p >= 90 ? "Estás muy cerca del límite." : p >= 75 ? "Vas bien, pero ojo: ya pasaste el 75%." : "Vas tranquila.";
  return `En ${c.name} llevas ${cop(c.spent)} de ${cop(c.limit)} (${p}%). Te quedan ${cop(left)}. ${state}`;
};

// Respuestas en español, breves, con razón y regla. Plantillas propias: sin LLM, sin claves, sin costo.
function frontReply(text: string, s: any, live: any): string | null {
  const t = norm(text);
  const pending = s.approvals.filter((a: any) => a.status === "pending");
  const cat = s.categories.find((c: any) => t.includes(norm(c.name)) || (c.name === "Suscripciones" && t.includes("suscrip")) || (c.name === "Servicios" && t.includes("servicio")));
  if (/^(hola|buenas|hey|buenos)/.test(t)) return `¡Hola! Soy tu agente de ahorro. Puedo contarte cuánto llevas gastado, qué te falta por aprobar o por qué te propuse algo. ¿Qué quieres ver?`;
  if (/(por que|porque|razon|explica)/.test(t)) {
    const a = pending[0];
    return a ? `Te propuse "${a.title}" (${a.amount}) porque ${a.reason.toLowerCase()}. La regla que lo activó: ${a.rule} Nada se mueve hasta que tú lo apruebes.` : "Ahora no tengo nada pendiente. Cuando proponga algo, te explico la razón y la regla que lo activó.";
  }
  if (/(cuanto puedo|cuanto me queda|me queda|disponible para gastar)/.test(t) && cat) return `En ${cat.name} te quedan ${cop(cat.limit - cat.spent)} de ${cop(cat.limit)} este mes.`;
  if (cat) return catLine(cat);
  if (/(gast|presupuesto|categor)/.test(t)) {
    const top = [...s.categories].sort((x: any, y: any) => pct(y) - pct(x))[0];
    return `Este mes llevas ${cop(s.categories.reduce((n: number, c: any) => n + c.spent, 0))} gastados en total. Lo más cerca del límite es ${top.name} (${pct(top)}%). Pregúntame por cualquier categoría para ver el detalle.`;
  }
  if (/(saldo|cuanto tengo|plata|dinero|belo)/.test(t)) {
    if (live?.connected) {
      const b = live.balances.length ? live.balances.map((x: any) => `${cop(x.amount)} ${x.currency}`).join(", ") : "sin saldos";
      return `En tu cuenta real de Belo (solo lectura) veo: ${b}. Los números del resto de la demo son simulados.`;
    }
    return "Tu saldo total es $8.450.000: $2.300.000 ahorrados y $6.150.000 disponibles (datos de demostración).";
  }
  if (/(pendiente|aprobaci|aprobar)/.test(t)) return pending.length ? `Tienes ${pending.length} por decidir: ${pending.map((a: any) => `${a.title} (${a.amount})`).join(", ")}. Revisa cada una en Aprobaciones. Yo no muevo plata sin tu OK.` : "No tienes nada pendiente. Todo al día.";
  if (/(regla|ahorro|ahorrar|meta)/.test(t)) return `Mi regla de ahorro: separar el ${s.chatRule.percent}% de cada ingreso${s.chatRule.confirmed ? " (confirmada por ti)" : " (falta que la confirmes)"}. Tu meta va en $400.000 de $1.000.000, o sea 40%.`;
  if (/(agente|equipo)/.test(t)) return `Tu equipo: ${s.agents.map((a: any) => `${a.name} (${a.status.toLowerCase()})`).join(", ")}.`;
  if (/(que hiciste|actividad|historial|movimiento)/.test(t)) { const e = s.activity[0]; return `Lo último: ${e.title.toLowerCase()} por ${e.amount}, ${e.status.toLowerCase()}. Mira todo en Actividad.`; }
  if (/(gracias|listo|perfecto|ok)/.test(t)) return "¡Con gusto! Aquí sigo cuidando tus metas.";
  return "No estoy segura de haber entendido. Prueba con: \"¿cuánto gasté en comida?\", \"¿qué tengo pendiente?\", \"¿por qué me propusiste eso?\" o \"¿cuál es mi saldo?\".";
}

// Lectura en vivo de Belo (solo lectura). Solo si hay token; si no, connected:false. Cache 60 s.
let liveCache: { at: number; data: any } | null = null;
async function liveBelo() {
  if (liveCache && Date.now() - liveCache.at < 60_000) return liveCache.data;
  let data: any;
  try {
    const m = new McpBelo();
    const [balances, vaults, txs] = await Promise.all([m.getBalances(), m.getPots(), m.getTransactions(new Date(Date.now() - 30 * 864e5).toISOString())]);
    data = { connected: true, readOnly: true, balances, vaults: vaults.map((v) => ({ name: v.name, currency: v.currency, balance: v.balance })), transactions: { count: txs.length, recent: txs.slice(0, 5).map((x) => ({ date: x.date, description: x.description, amount: x.amount, currency: x.currency })) } };
  } catch (e: any) {
    data = { connected: false, reason: /Sin token/.test(String(e?.message)) ? "sin_token" : "error" };
  }
  liveCache = { at: Date.now(), data };
  return data;
}

export function frontRouter(belo: Belo, displayName = "Sofía") {
  const r = Router();
  const s = {
    agents: clone(agentProfiles) as any[],
    categories: clone(budgetCategories) as any[],
    rules: [
      { id: "saving", icon: "savings", tone: "sage", title: "Ahorrar 20% de cada ingreso", description: "Los agentes separan automáticamente el 20% de cada ingreso.", enabled: true },
      { id: "approval", icon: "payment", tone: "blue", title: "Pedir aprobación sobre $200.000", description: "Te notifican para aprobación en gastos mayores a $200.000 COP.", enabled: true },
      { id: "limit", icon: "budget", tone: "green", title: "Límite mensual", description: "Cada agente tiene un límite de $500.000 COP al mes.", enabled: true },
      { id: "alerts", icon: "bell", tone: "blue", title: "Avisar movimientos inusuales", description: "Te alertan sobre transacciones atípicas o fuera de lo normal.", enabled: true },
    ] as any[],
    approvals: clone(approvalExamples).map((a: any) => ({ ...a, status: "pending" })) as any[],
    history: [
      { title: "Ahorro automático", amount: "$250.000 COP", date: "23 de Nov", decision: "approved" },
      { title: "Pago suscripción Spotify", amount: "$19.900 COP", date: "18 de Nov", decision: "approved" },
      { title: "Transferencia a inversión", amount: "$200.000 COP", date: "12 de Nov", decision: "approved" },
    ] as any[],
    activity: clone(activityEntries) as any[],
    chat: [
      { id: 1, from: "user", text: "Separa el 20% de mis próximos ingresos", time: "09:14" },
      { id: 2, from: "agent", text: `¡Listo, ${displayName.split(" ")[0]}! Puedo ayudarte con eso. 🐷\nCrearé una regla para separar automáticamente el 20% de cada ingreso que recibas, y lo moveré a tu cuenta de ahorro.`, time: "09:14" },
      { id: 3, from: "agent", text: "Así tu dinero se ahorra sin que tengas que hacerlo manualmente, y te acercas más rápido a tus metas. ¿Te parece bien?", time: "09:14" },
    ] as any[],
    chatRule: { percent: 20, confirmed: false },
  };
  const find = (list: any[], key: string, v: string) => list.find((x) => String(x[key]) === v);
  const nf = (res: any) => res.status(404).json({ error: "no encontrado" });

  // Belo en vivo (solo lectura). connected:false si no hay token.
  r.get("/belo", async (_, res) => res.json(await liveBelo()));

  // Inicio (dashboard.js)
  r.get("/home", (_, res) => res.json({ mode: belo.mode, agents: homeAgents, activities: homeActivities, pendingApprovals: s.approvals.filter((a) => a.status === "pending").length }));

  // Agentes (agentProfiles)
  r.get("/agents", (_, res) => res.json(s.agents));
  r.patch("/agents/:id", (req, res) => {
    const { status } = z.object({ status: z.enum(["Activo", "Pendiente", "Pausado"]) }).parse(req.body);
    const a = find(s.agents, "id", req.params.id); if (!a) return nf(res);
    a.status = status; res.json(a);
  });

  // Presupuesto (budgetCategories + reglas)
  r.get("/budget", (_, res) => res.json({ categories: s.categories, rules: s.rules }));
  r.put("/budget/categories/:name", (req, res) => {
    const { limit } = z.object({ limit: z.number().int().positive() }).parse(req.body);
    const c = find(s.categories, "name", req.params.name); if (!c) return nf(res);
    c.limit = limit; res.json(c);
  });
  r.patch("/budget/rules/:id", (req, res) => {
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    const x = find(s.rules, "id", req.params.id); if (!x) return nf(res);
    x.enabled = enabled; res.json(x);
  });

  // Aprobaciones (approvalExamples). Aprobar NO mueve dinero: solo registra la decisión.
  r.get("/approvals", (_, res) => res.json({ pending: s.approvals.filter((a) => a.status === "pending"), history: s.history.slice(0, 10) }));
  const decide = (decision: "approved" | "rejected") => (req: any, res: any) => {
    const a = find(s.approvals, "id", req.params.id); if (!a) return nf(res);
    if (a.status !== "pending") return res.status(409).json({ error: "ya decidida" });
    a.status = decision;
    s.history.unshift({ title: a.title, amount: a.amount, date: "Hoy", decision });
    s.activity.unshift({ id: Date.now(), agent: a.agent, icon: a.agentIcon, tone: a.tone, title: a.title, description: decision === "approved" ? "Aprobaste esta solicitud (simulado, no se movió dinero)." : "Rechazaste esta solicitud.", amount: a.amount, time: `Hoy, ${hhmm()}`, status: decision === "approved" ? "Aprobado" : "Rechazado", category: a.agent.startsWith("Savings") ? "Ahorro" : "Pagos" });
    res.json({ ok: true, id: a.id, status: decision });
  };
  r.post("/approvals/:id/approve", decide("approved"));
  r.post("/approvals/:id/reject", decide("rejected"));

  // Actividad (activityEntries); ?category=Ahorro|Pagos|Auditoría
  r.get("/activity", (req, res) => {
    const c = typeof req.query.category === "string" ? req.query.category : "";
    res.json({
      entries: s.activity.filter((e) => !c || c === "Todo" || e.category === c),
      summary: { month: "Noviembre 2026", total: "$2.850.000", rows: [
        { label: "Ahorro", amount: "$2.850.000 COP", delta: "+18%" }, { label: "Pagos", amount: "$1.240.000 COP", delta: "+5%" },
        { label: "Optimización", amount: "$420.000 COP", delta: "+12%" }, { label: "Revisiones", amount: "24 movimientos", delta: "Todo en orden" }] },
    });
  });

  // Conversación con Savings Agent
  r.get("/chat", (_, res) => res.json({ messages: s.chat, rule: s.chatRule }));
  r.post("/chat", async (req, res) => {
    const { text } = z.object({ text: z.string().min(1).max(500) }).parse(req.body);
    const time = hhmm();
    const user = { id: Date.now(), from: "user", text, time };
    let reply: string;
    reply = frontReply(text, s, await liveBelo()) ?? "Tomé nota. Puedo contarte tu saldo, tus categorías de presupuesto, tus reglas de ahorro y tus aprobaciones pendientes.";
    const agent = { id: Date.now() + 1, from: "agent", text: reply, time };
    s.chat.push(user, agent);
    res.json({ user, agent });
  });
  r.put("/chat/rule", (req, res) => {
    const b = z.object({ percent: z.number().int().min(1).max(100).optional(), confirmed: z.boolean().optional() }).parse(req.body);
    if (b.percent !== undefined) { s.chatRule.percent = b.percent; if (b.confirmed === undefined) s.chatRule.confirmed = false; }
    if (b.confirmed !== undefined) s.chatRule.confirmed = b.confirmed;
    res.json(s.chatRule);
  });
  return r;
}
