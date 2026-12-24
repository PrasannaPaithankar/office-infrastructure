# Deployment Guide (Windows Server + IIS)

## Architecture

```
Browser ──HTTPS──> IIS site (URL Rewrite + ARR reverse proxy)
                      │
                      └──> Node.js app on 127.0.0.1:3000  (Windows service)
                              ├─ REST API (/api/*) + built React UI (web/dist)
                              ├─ Scheduler (checks every 30s for task start/end)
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
| `ADMIN_EMAIL`, `SMTP_*` | Optional. Also emails assignments/reminders to operators (if they have an email) and the incomplete-task report to the admin. Required for **Draft email → Send mails** to clients in the GST tool (sent from `SMTP_FROM`, replies go to the sending operator's email) |
| `HTTPS_PROXY`, `NO_PROXY` | Only if the server reaches the internet through a proxy (needed by the **GST Filings** tool for `services.gst.gov.in`). Put intranet hosts in `NO_PROXY` |

Smoke test: `npm start` → should print `Notif listening on http://127.0.0.1:3000`. Stop with Ctrl+C.

## 4. Run as a Windows service (NSSM)

```powershell
New-Item -ItemType Directory C:\notif\logs -Force
nssm install Notif "C:\Program Files\nodejs\node.exe" "--use-env-proxy --env-file=.env src\index.js"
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
`node.exe --use-env-proxy --env-file=.env src\index.js`, "Start in" `C:\notif\server`, "Run whether user is logged on or not".

## 5. IIS site

1. **Enable ARR proxy** (once per server): IIS Manager → server node → **Application Request Routing Cache**
   → *Server Proxy Settings* → check **Enable proxy** → Apply.
2. Create folder `C:\inetpub\notif` and copy `iis\web.config` into it.
3. IIS Manager → **Sites → Add Website**: physical path `C:\inetpub\notif`, binding host name
   (e.g. `notif.yourcompany.com`), HTTPS with your certificate (recommended).
4. App pool: **No Managed Code** (it only proxies requests).
5. Browse to the site → **Admin** tab → sign in.

## 6. First run checklist

1. Admin → **Operators → Add operator**: name, username, password (email and phone optional). Or *Import* a
   CSV/XLSX with `name`, `username`, `password`, `email`, `phone` columns. Share the credentials with operators.
2. Admin → **Clients**: add clients with their GSTIN (optional), email (several allowed, comma-separated),
   phone, operator and requests (e.g. *Tax 1*, *Registration 2*), or *Import* a CSV/XLSX with
   `Client Name`, `GSTIN`, `Email`, `Phone`, `Operator`, `Requests`
   (separated by `;` or `,`), `Notes` and any other columns (*Import template* downloads a sample).
   `Operator` may be the username, full name or email. Unknown request names are created automatically.
3. Admin → **Tasks → New task**: pick a request, name, start/end and repeat (none, daily, weekly,
   monthly, quarterly, yearly). Open it → **Start now** to test immediately, then sign in on the
   **Operator** tab as that operator (admin and operator sessions are separate, so both can be signed
   in in the same browser).

## 7. How it works

| Time | What happens |
|------|--------------|
| Before start | Task is *scheduled*; operators don't see it. Its detail view previews the clients that currently need the request. |
| Start | The task list is built from every active client with that request, each going to the client's operator (or the per-request operator set in the client view). Operators get a "New task list" notification. If the task repeats, the next occurrence is scheduled (same duration; monthly dates keep the original day, clamped to short months). |
| During | Operators tick items off on the **Operator** tab. Changing a client's operator moves its open items and notifies the new operator. |
| End | Open items become *incomplete*. Each affected operator gets a **reminder** notification; the admin gets an **incomplete-task report** (top of the Admin page). Emails are also sent if SMTP is configured. Operators can still complete items late. |

To stop a repeating task, edit the upcoming occurrence and set **Repeat** to *Does not repeat*, or
delete it. **Operators → Performance** shows completion and on-time rates, turnaround, a weekly trend
and a per-request breakdown.

State lives in SQLite, so restarts are safe: missed start/end times are processed on the next tick.

**Tools → GST Filings** lists clients that have a GSTIN (the operator's own first). Picking one loads
its financial years from the public GST portal search; **Fetch missing years** downloads each year's
return-filing table (GSTR-1, GSTR-3B, … by month), solving the portal CAPTCHA with built-in OCR (up to
5 tries per year). If OCR can't read it, a dialog shows the image with the best guess for the operator
to confirm. Fetched tables are cached in the database (shown instantly next time, refresh any year by
clicking it) and can be downloaded as CSV. The server needs outbound HTTPS to `services.gst.gov.in`.

The tool opens on **All clients**: pick a return period (default: last month, whose returns are due
this month) and click **Fetch all clients**. A background job (one at a time, shared by all operators,
keeps running if the page is closed) fetches that period's financial year for every client with a
GSTIN. The report lists each client's GSTR-1 and GSTR-3B status with the operator, **not filed first**,
then not checked, then filed; failed clients can be retried, and the list exported as CSV. Admin →
**Operators → Performance** shows the same filed / not filed / not checked counts per operator.

To email clients, tick them in the report (or just click **Draft email** — not-filed clients with an
email are pre-selected), write a subject/body and insert fields such as *Client name*, *GSTIN*,
*GSTR-3B status* or *Operator phone*, which are filled in per client. While drafting, clicking a client
opens their personalised email for editing. **Send mails** sends to the ticked clients (needs `SMTP_*`);
each row then shows when it was last emailed. The template is remembered in the browser.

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
- **Sync fails with a certificate error** → the laptop's Node doesn't trust the intranet CA; set
  `NODE_EXTRA_CA_CERTS=C:\path\to\corp-root-ca.pem` in the laptop's environment.
- **GST Filings: "Could not reach the GST portal"** → the server has no internet route. Set
  `HTTPS_PROXY=http://proxy:port` (and `NO_PROXY=localhost,127.0.0.1,<intranet hosts>`) in `.env` and
  make sure Node starts with `--use-env-proxy` (as in section 4). Behind TLS inspection, also set
  `NODE_EXTRA_CA_CERTS`. To find the proxy, run `netsh winhttp show proxy` or check the browser's
  proxy settings on that machine; `ECONNRESET` usually means a firewall blocked a direct connection.
  The error message and `logs\err.log` (`[gst]` lines) say which case applies.

## 10. Laptop offline copy & database sync

A laptop can run its own copy of the app while it's off the network. Once it's back on the
intranet, the admin clicks **Sync database** in the Admin panel and the changes are merged both ways.

**Main server:** add `SYNC_TOKEN=<long random string>` to `server\.env` and restart the service.

**Laptop:**
1. Install Node.js and copy the built app (`server\` + `web\dist\`). Do **not** copy the main
   server's `notif.db`; start with an empty `data` folder.
2. In `server\.env` set the same `SYNC_TOKEN`, plus `SYNC_REMOTE_URL=https://<main-server-url>`,
   its own `ADMIN_PASSWORD` / `SESSION_SECRET`, and `HOST=127.0.0.1`.
3. Run `cd server; npm start`, open `http://127.0.0.1:3000`, sign in as admin, and click
   **Sync database** once (while on the network) to pull everything down.

The admin header on the laptop shows a **Laptop copy** badge, the number of unsynced changes,
and the time of the last sync.

**Merge rules**
- Every insert, edit, and delete (clients, requests, operators, tasks, task items, notifications)
  is tracked. A sync sends only what changed since the last sync, in both directions.
- Records that exist on both sides with the same name are merged into one: operators by username,
  requests and clients by name.
- If both sides edit the same record, each **field** keeps the most recent change. For example, the
  laptop edits a client's notes while the server changes its operator: both changes are kept.
- A delete wins over an edit made on the other side.
- Task **start/end** (dispatching to operators, reminders, repeats) runs **only on the main
  server**. On the laptop you can create and edit tasks, and the main server starts them after
  the sync. Operators keep using the main server.
- "Last change wins" relies on the clocks, so keep the laptop's clock synced with the domain
  (it normally is).
- Anything that can't be applied (e.g. a client that still references a deleted operator) is
  skipped and listed in the toast message after the sync.
