# Event Scheduler

Admins keep a list of **clients**, each with an operator and the **requests** they need (e.g. *Tax 1*,
*Registration 2*). The admin schedules a **task** for a request (optionally repeating). At the task
**start**, every client with that request lands in its operator's task list on the **Operator** tab.
At the **end**, open items are flagged incomplete, operators get a reminder and the admin gets a report.

- **Admin** tab — password login; Tasks (scheduling), Clients (requests, per-request operator
  reassignment, CSV/XLSX import), Operators (performance analytics + account management)
- **Operator** tab — operator login; task lists, tick off items, reminders
- **Tools** tab — operator utilities, starting with **GST Filings** (a client's GSTR filing status per
  financial year from the GST portal, CAPTCHA read by OCR; *Fetch all clients* builds a not-filed-first
  report per return period, from which templated emails can be drafted and sent to selected clients).
  Adding tools: [docs/TOOLS_PLAN.md](docs/TOOLS_PLAN.md)
- **Sync database** — a laptop can run an offline copy and merge it both ways with the main server
  ([setup](docs/DEPLOYMENT.md#10-laptop-offline-copy--database-sync))

Stack: `web/` React + Vite + Tailwind + shadcn/ui · `server/` Node.js (Express, built-in SQLite, scheduler) ·
`iis/web.config` reverse proxy. Deployment: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Local development

```powershell
cd server; Copy-Item .env.example .env   # set ADMIN_PASSWORD
npm install; npm run dev                 # http://127.0.0.1:3000

cd ..\web; npm install; npm run dev      # http://localhost:5173 (proxies /api to :3000)
```

## Client file format

| Client Name | Operator | …any other columns |
|---|---|---|
| Acme Corp | `jdoe` (username, full name or email) | shown as task details |

Operators must exist first (Admin → Operators).
