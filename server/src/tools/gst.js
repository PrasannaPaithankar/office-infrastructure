import { Router } from 'express';
import { db } from '../db.js';
import { readCaptcha } from './captcha-ocr.js';
import { filingRows, GSTIN_PATTERN, GSTPortalClient, GSTPortalError } from './gst-portal.js';
import { gstReport, returnPeriod } from './gst-report.js';
import { mailEnabled, sendMail } from '../mail.js';

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** GST Filings tool: fetch a client's return-filing tables from the GST portal. Mounted at /api/tools/gst. */
const r = Router();
const AUTO_ATTEMPTS = 5;
const SESSION_IDLE_MS = 20 * 60 * 1000;

// One portal session (cookies + current CAPTCHA) per signed-in operator.
const sessions = new Map();
function portal(req) {
  const now = Date.now();
  for (const [id, s] of sessions) if (now - s.used > SESSION_IDLE_MS) sessions.delete(id);
  let s = sessions.get(req.operator.id);
  if (!s) sessions.set(req.operator.id, (s = { client: new GSTPortalClient(), captcha: null }));
  s.used = now;
  return s;
}

const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (e) {
    if (e instanceof GSTPortalError) return res.status(502).json({ error: e.message });
    console.error('[gst]', e);
    res.status(500).json({ error: 'Something went wrong while talking to the GST portal.' });
  }
};

r.param('gstin', (req, res, next, value) => {
  req.gstin = String(value).toUpperCase();
  if (!GSTIN_PATTERN.test(req.gstin)) return res.status(400).json({ error: 'Invalid GSTIN' });
  next();
});

r.get('/clients', (req, res) => {
  const me = req.operator.id;
  res.json(db.prepare(`SELECT c.id, c.name, c.gstin, o.name AS operator_name,
      (c.operator_id = ? OR EXISTS (SELECT 1 FROM client_requests cr WHERE cr.client_id = c.id AND cr.operator_id = ?)) AS mine,
      (SELECT COUNT(*) FROM gst_filings g WHERE g.gstin = c.gstin) AS years_saved,
      (SELECT MAX(fetched_at) FROM gst_filings g WHERE g.gstin = c.gstin) AS last_fetched
    FROM clients c JOIN operators o ON o.id = c.operator_id
    WHERE c.active = 1 AND c.gstin != '' ORDER BY mine DESC, c.name`).all(me, me));
});

r.get('/report', (req, res) => res.json({ ...gstReport(req.query.period, req.operator.id), mail_enabled: mailEnabled }));

/** Send operator-drafted emails: { messages: [{ client_id, subject, body }] }. Recipient is the client's saved email. */
r.post('/email', async (req, res) => {
  if (!mailEnabled) return res.status(400).json({ error: 'Email is not set up on the server (SMTP_HOST etc. in server\\.env).' });
  const messages = Array.isArray(req.body?.messages) ? req.body.messages.slice(0, 500) : [];
  if (!messages.length) return res.status(400).json({ error: 'Select at least one client.' });
  const find = db.prepare('SELECT id, name, email FROM clients WHERE id = ?');
  const log = db.prepare('INSERT INTO client_emails (client_id, operator_id, to_addr, subject) VALUES (?, ?, ?, ?)');
  let sent = 0;
  const failed = [];
  for (const m of messages) {
    const c = find.get(Number(m?.client_id));
    const subject = String(m?.subject ?? '').trim().slice(0, 300);
    const body = String(m?.body ?? '').slice(0, 20000);
    const fail = (error) => failed.push({ client_id: c?.id ?? m?.client_id, name: c?.name ?? '?', error });
    if (!c) { fail('Client not found'); continue; }
    if (!c.email) { fail('No email address'); continue; }
    if (!subject || !body.trim()) { fail('Subject and body are required'); continue; }
    try {
      await sendMail(c.email, subject, body, { replyTo: req.operator.email });
      log.run(c.id, req.operator.id, c.email, subject);
      sent++;
    } catch (e) {
      console.error('[mail] client', c.id, e.message);
      fail(e.message || 'Could not send');
    }
  }
  res.json({ sent, failed });
});

const savedFilings = (gstin) =>
  db.prepare('SELECT fy, label, rows, fetched_at FROM gst_filings WHERE gstin = ? ORDER BY fy DESC').all(gstin)
    .map((f) => ({ ...f, rows: JSON.parse(f.rows) }));

async function newCaptcha(s) {
  s.captcha = await s.client.getCaptchaImage();
  return { captcha: `data:image/png;base64,${s.captcha.toString('base64')}`, guess: await readCaptcha(s.captcha).catch(() => '') };
}

r.get('/captcha/new', wrap(async (req, res) => res.json(await newCaptcha(portal(req)))));

/**
 * Fetch one financial year's filing table. Without `captcha` the server reads CAPTCHAs itself
 * (up to AUTO_ATTEMPTS); with `captcha` it submits the operator's answer for the last image shown.
 * If neither works it returns { ok: false, captcha, guess } so the operator can type it in.
 */
r.post('/:gstin/fetch', wrap(async (req, res) => {
  const fy = String(req.body?.fy ?? '');
  const label = String(req.body?.label || fy);
  if (!/^\d{4}$/.test(fy)) return res.status(400).json({ error: 'Invalid financial year' });
  const s = portal(req);

  let rows = null;
  const manual = String(req.body?.captcha ?? '').trim();
  if (manual) {
    if (!/^\d{6}$/.test(manual)) return res.status(400).json({ error: 'Enter the 6-digit CAPTCHA.' });
    if (!s.captcha) return res.status(400).json({ error: 'That CAPTCHA has expired. Load a new one.' });
    rows = await submitCaptcha(s, req.gstin, fy, manual);
  } else {
    rows = await autoFetch(s, req.gstin, fy);
  }

  if (!rows) return res.json({ ok: false, ...(await newCaptcha(s)) });
  saveFiling(req.gstin, fy, label, rows);
  res.json({ ok: true, filing: savedFilings(req.gstin).find((f) => f.fy === fy) });
}));

/** null = wrong CAPTCHA. */
async function submitCaptcha(s, gstin, fy, answer) {
  const payload = await s.client.getFilings(gstin, fy, answer);
  s.captcha = null;
  if (payload.errorCode === 'SWEB_9000') return null;
  if (payload.errorCode) throw new GSTPortalError(`The GST portal rejected this request (error ${payload.errorCode}).`);
  return filingRows(payload);
}

async function autoFetch(s, gstin, fy) {
  for (let i = 0; i < AUTO_ATTEMPTS; i++) {
    if (i) await sleep(1000);
    const { guess } = await newCaptcha(s);
    const rows = guess && (await submitCaptcha(s, gstin, fy, guess));
    if (rows) return rows;
  }
  return null;
}

function saveFiling(gstin, fy, label, rows) {
  db.prepare(`INSERT INTO gst_filings (gstin, fy, label, rows) VALUES (?, ?, ?, ?)
    ON CONFLICT (gstin, fy) DO UPDATE SET label = excluded.label, rows = excluded.rows, fetched_at = excluded.fetched_at`)
    .run(gstin, fy, label, JSON.stringify(rows));
}

// ---- Fetch all clients: one background job at a time, shared by all operators ----
let job = null;
const jobView = () => job && (({ cancelled, ...j }) => j)(job);

async function runJob(j, list) {
  let s;
  let unreachable = 0;
  for (const [i, c] of list.entries()) {
    if (j.cancelled) break;
    // Fresh portal session every 25 clients so cookies don't go stale on long runs.
    if (i % 25 === 0) s = { client: new GSTPortalClient(), captcha: null };
    j.current = c.name;
    try {
      const years = await s.client.getFilingYears(c.gstin);
      if (!years.some((y) => y.value === j.period.fy)) throw new GSTPortalError(`${j.period.fy_label} is not listed on the portal for this GSTIN.`);
      const rows = await autoFetch(s, c.gstin, j.period.fy);
      if (!rows) throw new GSTPortalError(`CAPTCHA could not be read in ${AUTO_ATTEMPTS} tries.`);
      saveFiling(c.gstin, j.period.fy, j.period.fy_label, rows);
      j.saved++;
      unreachable = 0;
    } catch (e) {
      const error = e instanceof GSTPortalError ? e.message : 'Unexpected error.';
      if (!(e instanceof GSTPortalError)) console.error('[gst] bulk', c.gstin, e);
      j.failed.push({ gstin: c.gstin, name: c.name, error });
      if (error.startsWith('Could not reach') && ++unreachable >= 3) {
        j.error = `Stopped: ${error}`;
        break;
      }
    }
    j.done++;
    await sleep(1000);
  }
  Object.assign(j, { running: false, current: null, finished_at: new Date().toISOString() });
}

r.get('/bulk', (_req, res) => res.json(jobView()));

r.post('/bulk', (req, res) => {
  if (job?.running) return res.status(409).json({ error: `Already fetching all clients (started by ${job.started_by}).` });
  const period = returnPeriod(req.body?.period);
  const only = Array.isArray(req.body?.gstins) ? new Set(req.body.gstins.map((g) => String(g).toUpperCase())) : null;
  const list = db.prepare(`SELECT gstin, MIN(name) AS name FROM clients WHERE active = 1 AND gstin != '' GROUP BY gstin ORDER BY name`)
    .all().filter((c) => !only || only.has(c.gstin));
  if (!list.length) return res.status(400).json({ error: 'No clients with a GSTIN to fetch.' });
  const j = (job = {
    running: true, period, total: list.length, done: 0, saved: 0, failed: [], current: null, error: null,
    started_by: req.operator.name, started_at: new Date().toISOString(), finished_at: null, cancelled: false,
  });
  runJob(j, list).catch((e) => {
    console.error('[gst] bulk', e);
    Object.assign(j, { running: false, error: 'Unexpected error.', finished_at: new Date().toISOString() });
  });
  res.json(jobView());
});

r.post('/bulk/cancel', (_req, res) => {
  if (job?.running) job.cancelled = true;
  res.json(jobView());
});

// Last, so /bulk, /report etc. are not taken as a GSTIN.
r.get('/:gstin', (req, res) => res.json(savedFilings(req.gstin)));

r.get('/:gstin/years', wrap(async (req, res) => {
  res.json(await portal(req).client.getFilingYears(req.gstin));
}));

export default r;
