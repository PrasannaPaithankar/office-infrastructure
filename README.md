# Event Scheduler

Admins create events with a client list (CSV/XLSX). At the event **start**, each assigned operator
sees a task list (named after the event) with one task per client on the **Operator** tab. At the
**end**, open tasks are flagged incomplete, operators get a reminder and the admin gets a report.

- **Admin** tab — password login; manage events and operators (username/password accounts)
- **Operator** tab — operator login; task lists, tick off tasks, reminders
- **Tools** tab — operator utilities (see [docs/TOOLS_PLAN.md](docs/TOOLS_PLAN.md))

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
