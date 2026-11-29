# Fincrew API (contrato para el front)

Base: `http://localhost:3000` (variable PORT). Todas las rutas de datos van bajo `/api`. JSON en request y response. CORS abierto (CORS_ORIGIN lo restringe). Montos en COP, enteros (sin decimales). Fechas ISO 8601 UTC.
Salvo `/health` y las rutas de registro, inicio de sesión y recuperación de contraseña, las rutas `/api/*` requieren `Authorization: Bearer <token>`.
`POST /api/front/auth/register` con `{ "name":"Sofía", "email":"sofia@example.com", "password":"clave123", "remember":true }` y `POST /api/front/auth/login` con `{ "email":"sofia@example.com", "password":"clave123", "remember":true }` devuelven `{ "token":"...", "user":{ "id":1, "name":"Sofía", "email":"sofia@example.com", "avatarUrl":null } }`. `GET /api/front/auth/me` devuelve `{ "user":{...} }`; `POST /api/front/auth/logout` invalida el token.

`PATCH /api/front/auth/profile` con `{ "avatarUrl":"https://ejemplo.com/foto.jpg" }` guarda la foto del usuario autenticado y devuelve `{ "user":{...} }`. Envía `null` para restaurar la foto predeterminada. Solo acepta URL HTTP o HTTPS.

Recuperación de contraseña (requiere configurar SMTP y `FRONTEND_URL` en el backend):

- `POST /api/front/auth/forgot-password` con `{ "email":"sofia@example.com" }` devuelve `{ "message":"Si existe una cuenta..." }` tanto si el correo está registrado como si no. Si el envío no está configurado o falla, devuelve 503.
- `GET /api/front/auth/reset-password/validate?token=<token>` devuelve `{ "valid":true|false }`.
- `POST /api/front/auth/reset-password` con `{ "token":"...", "password":"nuevaClave123" }` devuelve `{ "message":"Contraseña actualizada. Ya puedes iniciar sesión." }`. El enlace vence en 30 minutos y se consume al usarlo; también se invalidan las sesiones anteriores.
Errores: HTTP 4xx/5xx con `{ "error": "mensaje" }`; en validación (400) `error` es la lista de problemas.
`GET /health` -> `{ "ok": true, "belo": "mock" | "mcp" }`

## Pantalla Inicio
`GET /api/home`
```json
{ "mode":"mock",
  "balances":[{"currency":"COP","amount":1250000}],
  "pots":[{"id":"pot-viaje","name":"Viaje","currency":"COP","balance":200000}],
  "budget":[{"category":"comida","limit":300000,"spent":280000,"percent":93}],
  "pendingApprovals":0,
  "recentActivity":[ /* hasta 5 items de Actividad */ ] }
```
`mode` = "mock" (datos simulados) o "mcp" (Belo real). Úsalo para mostrar un aviso "datos simulados".

## Pantalla Presupuesto
`GET /api/budget`
```json
{ "rules":[{"id":1,"category":"comida","monthly_limit":300000,"alert_at":0.8,"max_transfer":50000,"target_pot":"pot-viaje"}],
  "monthlySavingsGoal":100000 }
```
- `alert_at`: fracción del límite en la que el agente se activa. `max_transfer`: tope por propuesta (el agente nunca propone más). `target_pot`: id de alcancía destino.

`PUT /api/budget/rules` (crea o actualiza por `category`)
Body: `{"category":"comida","monthly_limit":300000,"alert_at":0.8,"max_transfer":50000,"target_pot":"pot-viaje"}` (alert_at, max_transfer, target_pot opcionales) -> `{"ok":true}`
`DELETE /api/budget/rules/:category` -> `{"ok":true}`
`PUT /api/budget/savings-goal` Body `{"amount":100000}` -> `{"ok":true}`

## Pantalla Agentes
`GET /api/agents` -> `[{"id":"savings","name":"Agente de ahorro","kind":"savings","enabled":1},{"id":"payments",...}]` (`enabled` viene como 1/0)
`PATCH /api/agents/:id` Body `{"enabled":false}` (booleano) -> `{"ok":true}`
`POST /api/agents/savings/run` (revisa ahora) -> `{"created":[1]}` ids de propuestas nuevas; `{"created":[]}` si todo va bien o ya hay propuesta del mes; `{"created":[],"skipped":"agente desactivado"}`.

## Pantalla Conversación
`GET /api/chat` -> últimos 50: `[{"id":1,"ts":"...","role":"user"|"agent","text":"..."}]`
`POST /api/chat` Body `{"text":"cuánto gasté en comida"}` (1-500 chars) -> `{"reply":"comida: $280.000 de $300.000 (93%)."}`
Entiende: saldo, alcancías, gasto/presupuesto por categoría, "revisa/propón" (dispara el agente).

## Pantalla Aprobaciones
`GET /api/approvals?status=pending` (default) | `executed` | `approved` | `rejected` | `failed` | `all`
```json
[{"id":1,"agent_id":"savings","category":"comida","period":"2026-11","amount":50000,"currency":"COP",
  "to_pot_id":"pot-viaje","to_pot_name":"Viaje",
  "reason":"Ya llevas $280.000 de $300.000 en comida (93%). ... Solo se mueve si tú dices que sí.",
  "status":"pending","created_at":"...","decided_at":null,"result":null}]
```
Estados: `pending` (espera a la persona), `executed` (plata movida), `approved` (aprobada, falta el código de Belo al correo; modo mcp), `rejected`, `failed` (`result` dice por qué).
`POST /api/approvals/:id/approve` -> `{"status":"executed"}` | `{"status":"approved","message":"Belo envió un código a tu correo..."}` | `{"status":"failed","message":"Saldo insuficiente."}`
`POST /api/approvals/:id/reject` -> `{"status":"rejected"}`
Aprobar/rechazar una propuesta que ya no está `pending` -> 409 `{"error":"La propuesta ya está executed"}`. Propuesta inexistente -> 404.

## Pantalla Actividad
`GET /api/activity` -> últimos 100, más nuevo primero:
`[{"id":2,"ts":"...","agent_id":"savings","kind":"approved","message":"Se movieron $50.000 a Viaje. Aprobado por ti.","proposal_id":1}]`
`kind`: `proposal_created`, `approved`, `rejected`, `failed`, `check`.

## Flujo de la demo
1. `PUT /api/budget/rules` (comida 300000) -> 2. `POST /api/agents/savings/run` -> 3. `GET /api/approvals` -> 4. `POST /api/approvals/1/approve` -> 5. `GET /api/activity` y `GET /api/home`.

---

# Vistas para el front de Sofi (`/api/front/*`)

Base demo: `https://fincrew-b4u7.onrender.com/api/front`. Devuelven EXACTAMENTE los objetos que hoy están fijos en `src/data/dashboard.js` y `src/data/finance.js` del front (mismos nombres de campo, montos como texto "$300.000 COP"). Todo simulado y en memoria (se reinicia al dormirse el servicio). Ninguna ruta mueve dinero: aprobar solo registra la decisión. La primera llamada tras dormirse tarda ~50 s.

| Pantalla / archivo del front | Reemplaza | Llamada |
|---|---|---|
| Home (`dashboard.js`) | `agents`, `activities` | `GET /home` -> `{mode, agents[], activities[], pendingApprovals}` |
| Agentes (`agentProfiles`) | `agentProfiles` | `GET /agents` -> array con `id,name,icon,tone,status,description,metaLabel,metaValue,metaTotal?,progress?,tags,detail` |
| Agentes: cambiar estado | `useState` | `PATCH /agents/:id` `{"status":"Activo"|"Pendiente"|"Pausado"}` -> agente |
| Presupuesto (`budgetCategories`, `initialRules`) | ambos | `GET /budget` -> `{categories:[{name,icon,tone,spent,limit,color}], rules:[{id,icon,tone,title,description,enabled}]}` |
| Presupuesto: guardar límite | `saveLimits` | `PUT /budget/categories/:name` `{"limit":600000}` (name = "Comida", "Transporte", ...) |
| Presupuesto: activar regla | toggle | `PATCH /budget/rules/:id` `{"enabled":false}` (ids: saving, approval, limit, alerts) |
| Aprobaciones (`approvalExamples`, `recentHistory`) | ambos + `statuses` | `GET /approvals` -> `{pending:[{id,title,amount,agent,agentIcon,icon,tone,reason,rule,time,limit,account,description,status}], history:[{title,amount,date,decision}]}` |
| Aprobar / Rechazar | `decide()` | `POST /approvals/:id/approve` o `/reject` (ids: transfer, shopping, subscription) -> `{ok,id,status}`; 409 si ya decidida. Crea entrada en Actividad |
| Actividad (`activityEntries`) | array y resumen | `GET /activity?category=Ahorro\|Pagos\|Auditoría` -> `{entries:[{id,agent,icon,tone,title,description,amount,time,status,category}], summary:{month,total,rows:[{label,amount,delta}]}}` |
| Chat (`initialMessages`) | mensajes | `GET /chat` -> `{messages:[{id,from:"user"|"agent",text,time}], rule:{percent,confirmed}}` |
| Chat: enviar | `sendMessage` | `POST /chat` `{"text":"..."}` -> `{user:{...}, agent:{...}}` (mismos campos de mensaje; la respuesta del agente sale del motor de Fincrew: saldo, presupuesto, etc.) |
| Chat: Confirmar / Editar % | `confirmed`, `percent` | `PUT /chat/rule` `{"percent":25}` o `{"confirmed":true}` -> `{percent,confirmed}` |

Notas: `status` de Actividad puede ser Completado, Pendiente, Aprobado o Rechazado (el front ya maneja los tres primeros; Rechazado se mostrará como badge "active" salvo que Sofi agregue estilo). Errores: `{error}` con 400/404/409. CORS abierto. Ejemplo de cableado:
```js
const API = 'https://fincrew-b4u7.onrender.com/api/front'
const approvals = await fetch(`${API}/approvals`).then(r => r.json())
await fetch(`${API}/approvals/transfer/approve`, { method: 'POST' })
```
Las rutas `/api/*` anteriores (home, budget, approvals, savings agent) siguen funcionando para el motor real.
