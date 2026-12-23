# Deployment Guide (Windows Server + IIS)

## Architecture

```
Browser ──HTTPS──> IIS site (URL Rewrite + ARR reverse proxy)
                      │
                      └──> Node.js app on 127.0.0.1:3000  (Windows service)
                              ├─ REST API (/api/*) + built React UI (web/dist)
                              ├─ Scheduler (checks every 30s for event start/end)
                              └─ SQLite database (server/data/notif.db)
```

The Node process runs as a **Windows service** rather than inside IIS (iisnode) because the
scheduler must run continuously; IIS app-pool idle timeouts and recycling would stop it.
No external services are required (email is optional).

## 1. Prerequisites

| Item | Notes |
|------|-------|
| Windows Server 2016+ with IIS | |
| Node.js **22.13+** (24 LTS recommended) | Uses the built-in `node:sqlite` module, no native build tools needed |
| IIS **URL Rewrite** module | https://www.iis.net/downloads/microsoft/url-rewrite |
| IIS **Application Request Routing (ARR) 3.0** | https://www.iis.net/downloads/microsoft/application-request-routing |
| [NSSM](https://nssm.cc) (or Task Scheduler) | Runs Node as a service |

## 2. Build

On a build machine (or the server):

```powershell
cd C:\notif\web
npm ci
npm run build          # outputs web\dist

cd C:\notif\server
npm ci --omit=dev
```

Copy the `notif` folder (with `web\dist` and `server\node_modules`) to the server, e.g. `C:\notif`.
`web\node_modules` is not needed on the server.

## 3. Configure

```powershell
cd C:\notif\server
Copy-Item .env.example .env
notepad .env
```

| Variable | Description |
|----------|-------------|
| `PORT` / `HOST` | Keep `3000` / `127.0.0.1` so the app is only reachable through IIS |
| `ADMIN_PASSWORD` | Password for the Admin tab |
| `SESSION_SECRET` | Long random string: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. If empty, everyone is signed out on every restart |
| `COOKIE_SECURE` | `true` when the IIS site uses HTTPS (recommended) |
| `APP_TIMEZONE` | IANA zone used in notification/email text, e.g. `Asia/Kolkata` |
| `SCHEDULER_INTERVAL_SECONDS` | How often start/end times are checked (default 30) |
| `DB_PATH` | SQLite file location (default `./data/notif.db`) |
| `ADMIN_EMAIL`, `SMTP_*` | Optional. Also emails assignments/reminders to operators (if they have an email) and the incomplete-task report to the admin |

Smoke test: `npm start` → should print `Notif listening on http://127.0.0.1:3000`. Stop with Ctrl+C.

## 4. Run as a Windows service (NSSM)

```powershell
New-Item -ItemType Directory C:\notif\logs -Force
nssm install Notif "C:\Program Files\nodejs\node.exe" "--env-file=.env src\index.js"
nssm set Notif AppDirectory C:\notif\server
nssm set Notif AppStdout C:\notif\logs\out.log
nssm set Notif AppStderr C:\notif\logs\err.log
nssm set Notif AppRotateFiles 1
nssm set Notif AppRotateBytes 10485760
nssm set Notif Start SERVICE_AUTO_START
nssm start Notif
```

Grant the service's user **Modify** rights on `C:\notif\server\data`.

*Without NSSM:* create a Task Scheduler task → Trigger "At startup", Action
`node.exe --env-file=.env src\index.js`, "Start in" `C:\notif\server`, "Run whether user is logged on or not".

## 5. IIS site

1. **Enable ARR proxy** (once per server): IIS Manager → server node → **Application Request Routing Cache**
   → *Server Proxy Settings* → check **Enable proxy** → Apply.
2. Create folder `C:\inetpub\notif` and copy `iis\web.config` into it.
3. IIS Manager → **Sites → Add Website**: physical path `C:\inetpub\notif`, binding host name
   (e.g. `notif.yourcompany.com`), HTTPS with your certificate (recommended).
4. App pool: **No Managed Code** (it only proxies requests).
5. Browse to the site → **Admin** tab → sign in.

## 6. First run checklist

1. Admin → **Operators → Add operator**: name, username, password (email optional). Or *Import* a
   CSV/XLSX with `name`, `username`, `password`, `email` columns. Share the credentials with operators.
2. Admin → **Events → New event**: name, start/end, client file (`Client Name`, `Operator` + any other
   columns; *Template* downloads a sample). `Operator` may be the username, full name or email.
3. Open the event → **Start now** to test immediately, then sign in on the **Operator** tab as that
   operator (admin and operator sessions are separate, so both can be signed in in the same browser).

## 7. How it works

| Time | What happens |
|------|--------------|
| Before start | Event is *scheduled*; operators don't see it. Client file can be replaced. |
| Start | Event becomes *active*. Each operator sees a task list (event name) with one task per client and gets a "New task list" notification. |
| During | Operators tick tasks off on the **Operator** tab. Admin sees live progress. |
| End | Open tasks become *incomplete*. Each affected operator gets a **reminder** notification; the admin gets an **incomplete-task report** (top of the Admin page). Emails are also sent if SMTP is configured. Operators can still complete tasks late. |

State lives in SQLite, so restarts are safe: missed start/end times are processed on the next tick.

## 8. Updating

```powershell
nssm stop Notif
# replace web\dist and server\src (keep server\.env and server\data)
cd C:\notif\server; npm ci --omit=dev
nssm start Notif
```

## 9. Backup & troubleshooting

- **Backup** `C:\notif\server\data\` (stop the service, or copy `notif.db`, `-wal`, `-shm` together) and `.env`.
- **502.3 from IIS** → Node service not running: `nssm status Notif`, check `C:\notif\logs\err.log`.
- **Login doesn't stick over HTTP** → set `COOKIE_SECURE=false`, or enable HTTPS.
- **Operator forgot password** → Admin → Operators → Edit → set a new password.
