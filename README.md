# Fincrew backend

Agente de presupuesto y ahorro sobre el MCP de Belo (reto Banca agéntica, 30X x Makers).
El agente propone, la persona decide: nada mueve plata sin aprobación.

## Correr
    npm install
    npm run dev          # :3000, Belo simulado
    npm run smoke        # prueba de punta a punta en memoria

Variables: PORT, DB_PATH, CORS_ORIGIN, BELO_MODE=mock|mcp, BELO_MCP_URL, BELO_MCP_TOKEN (solo modo mcp; nunca en el repo).

## Recuperar contraseña por correo

1. Copia `.env.example` a `.env` y configura `FRONTEND_URL`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` y `MAIL_FROM` con los datos de tu proveedor SMTP. El backend carga `.env` al arrancar; en Render configura las mismas variables en el servicio. No subas `.env` al repositorio.
2. Inicia backend y frontend, abre `/login` y pulsa «¿Olvidaste tu contraseña?». El enlace del correo abre `/restablecer-contrasena` en el frontend.
3. El enlace dura 30 minutos, solo se puede usar una vez y el cambio cierra todas las sesiones anteriores. Si SMTP no está configurado, la solicitud informa que el envío no está disponible.

El correo usa HTML con la identidad visual de fincrew y una versión de texto. Para comprobar el flujo sin enviar correos reales: `npm run auth:smoke` (usa un servidor SMTP local de prueba).

**Si usas Render Free:** su sistema de archivos es temporal; la base SQLite local y las cuentas desaparecen cuando el servicio se detiene o reinicia. Para conservar cuentas necesitas una base de datos persistente o un disco persistente en un plan que lo admita. Render Free también bloquea el tráfico SMTP saliente por los puertos 25, 465 y 587: usa un proveedor que admita otro puerto permitido (configurándolo en `SMTP_PORT`) o un servicio de correo por HTTPS. Consulta las [limitaciones oficiales de Render Free](https://render.com/docs/free) y la [documentación de discos persistentes](https://render.com/docs/disks).

## API (ver API.md para request/response)
- POST /api/front/auth/register y /login: crean cuenta o sesión; GET /me y POST /logout: consultan o cierran la sesión.
- POST /api/front/auth/forgot-password, GET /reset-password/validate y POST /reset-password: recuperan el acceso por correo.
- Las demás rutas `/api/*` requieren `Authorization: Bearer <token>`. Las contraseñas se guardan con scrypt y las sesiones en SQLite.
- GET /home: saldos, alcancías, gasto vs presupuesto, aprobaciones pendientes, actividad reciente
- GET /budget, PUT /budget/rules, DELETE /budget/rules/:category, PUT /budget/savings-goal
- GET /agents, PATCH /agents/:id {enabled}, POST /agents/savings/run
- GET/POST /chat
- GET /approvals?status=pending|all, POST /approvals/:id/approve, POST /approvals/:id/reject
- GET /activity

## Reglas de seguridad
- El agente solo crea propuestas `pending`.
- Al aprobar se revalidan el tope por propuesta (max_transfer) y el saldo.
- Con el MCP real, Belo pide además un código al correo; la propuesta queda `approved` hasta confirmar.

## Conectar el MCP real de Belo (lo hace la persona, en su compu)
1. `npm run belo:login`: abre el navegador, entras con tu cuenta de Belo (Google o código al correo) y apruebas. Por defecto solo lectura. El token queda en `.belo-token.json` (no se sube a git).
2. `npm run belo:tools`: lista las tools del MCP para confirmar nombres.
3. `BELO_MODE=mcp npm run dev`.
Para poder pedir transferencias: `npm run belo:login -- --write` (cada una igual se aprueba con código al correo en Belo).

## Estado del MCP de Belo
La conexión autorizada expone 11 tools de solo lectura (belo_get_balances, belo_list_transactions, belo_list_vaults, etc.). Ninguna mueve plata, así que en modo `mcp` una propuesta aprobada queda en estado `approved` con el aviso de ejecutarla en la app de Belo. La demo con la historia completa usa el modo simulado (la cuenta real está en 0 y sin movimientos).
