import { Router } from 'express';
import multer from 'multer';
import { db, tx } from '../db.js';
import { hashPassword, requireAdmin } from '../auth.js';
import { readSheet, findColumn, parsePhone, PHONE_COLS } from '../parse.js';
import { dispatchEvent, closeEvent, matchingClients, clientDetails, REPEATS } from '../scheduler.js';
import clients from './clients.js';
import { isReplica, runSync, syncStatus } from '../sync.js';
import { gstSummary } from '../tools/gst-report.js';

const r = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
const bad = (res, error, extra = {}) => res.status(400).json({ error, ...extra });
const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const USERNAME_RE = /^[a-zA-Z0-9._-]{3,40}$/;

r.use(requireAdmin);
r.use(clients);

// ---- Operators ----
function validateOperator(body, { requirePassword }) {
  const name = String(body?.name ?? '').trim();
  const username = String(body?.username ?? '').trim().toLowerCase();
  const email = String(body?.email ?? '').trim().toLowerCase() || null;
  const password = String(body?.password ?? '');
  const phone = parsePhone(body?.phone);
  if (!name) return { error: 'Name is required' };
  if (!USERNAME_RE.test(username)) return { error: 'Username must be 3-40 letters, numbers, dot, dash or underscore' };
  if (email && !isEmail(email)) return { error: 'Email is not valid' };
  if (phone.error) return { error: `Phone: ${phone.error}` };
  if ((requirePassword || password) && password.length < 6) return { error: 'Password must be at least 6 characters' };
  return { name, username, email, phone: phone.value || null, password };
}

r.get('/operators', (_req, res) => {
  res.json(db.prepare(`SELECT o.id, o.name, o.username, o.email, o.phone, o.active,
    (SELECT COUNT(*) FROM event_tasks t WHERE t.operator_id = o.id AND t.status = 'open') AS open_tasks,
    (SELECT COUNT(*) FROM clients c WHERE c.operator_id = o.id) AS clients
    FROM operators o ORDER BY o.name`).all());
});

r.post('/operators', (req, res) => {
  const v = validateOperator(req.body, { requirePassword: true });
  if (v.error) return bad(res, v.error);
  try {
    db.prepare('INSERT INTO operators (name, username, email, phone, password_hash) VALUES (?, ?, ?, ?, ?)')
      .run(v.name, v.username, v.email, v.phone, hashPassword(v.password));
    res.status(201).json({ ok: true });
  } catch {
    bad(res, 'This username is already taken');
  }
});

r.put('/operators/:id', (req, res) => {
  const v = validateOperator(req.body, { requirePassword: false });
  if (v.error) return bad(res, v.error);
  try {
    db.prepare('UPDATE operators SET name = ?, username = ?, email = ?, phone = ?, active = ? WHERE id = ?')
      .run(v.name, v.username, v.email, v.phone, req.body?.active === false ? 0 : 1, req.params.id);
    if (v.password) db.prepare('UPDATE operators SET password_hash = ? WHERE id = ?').run(hashPassword(v.password), req.params.id);
    res.json({ ok: true });
  } catch {
    bad(res, 'This username is already taken');
  }
});

r.delete('/operators/:id', (req, res) => {
  const used = db.prepare('SELECT COUNT(*) n FROM event_tasks WHERE operator_id = ?').get(req.params.id).n;
  if (used) return bad(res, 'Operator has assigned tasks. Deactivate them instead.');
  const owns = db.prepare(`SELECT (SELECT COUNT(*) FROM clients WHERE operator_id = ?)
    + (SELECT COUNT(*) FROM client_requests WHERE operator_id = ?) AS n`).get(req.params.id, req.params.id).n;
  if (owns) return bad(res, 'Operator still has clients. Reassign them first.');
  db.prepare('DELETE FROM operators WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

r.post('/operators/import', upload.single('file'), async (req, res) => {
  if (!req.file) return bad(res, 'File is required');
  const rows = await readSheet(req.file.buffer, req.file.originalname);
  const headers = Object.keys(rows[0] ?? {});
  const col = {
    name: findColumn(headers, ['name', 'operator name', 'full name']),
    username: findColumn(headers, ['username', 'user name', 'login']),
    email: findColumn(headers, ['email', 'mail']),
    phone: findColumn(headers, PHONE_COLS),
    password: findColumn(headers, ['password']),
  };
  if (!col.name || !col.username) return bad(res, 'File must have "name" and "username" columns (plus "password" for new operators)');
  const errors = [];
  let imported = 0;
  tx(() => {
    rows.forEach((row, i) => {
      const v = validateOperator(
        { name: row[col.name], username: row[col.username], email: col.email && row[col.email], phone: col.phone && row[col.phone], password: col.password && row[col.password] },
        { requirePassword: false },
      );
      const existing = !v.error && db.prepare('SELECT id FROM operators WHERE username = ?').get(v.username);
      if (!v.error && !existing && !v.password) v.error = 'Password is required for new operators';
      if (v.error) return errors.push(`Row ${i + 2}: ${v.error}`);
      if (existing) {
        db.prepare('UPDATE operators SET name = ?, email = COALESCE(?, email), phone = COALESCE(?, phone) WHERE id = ?').run(v.name, v.email, v.phone, existing.id);
        if (v.password) db.prepare('UPDATE operators SET password_hash = ? WHERE id = ?').run(hashPassword(v.password), existing.id);
      } else {
        db.prepare('INSERT INTO operators (name, username, email, phone, password_hash) VALUES (?, ?, ?, ?, ?)')
          .run(v.name, v.username, v.email, v.phone, hashPassword(v.password));
      }
      imported++;
    });
  });
  res.json({ imported, errors: errors.slice(0, 50) });
});

// ---- Tasks (stored as "events": one row per occurrence) ----
const EVENT_LIST_SQL = `
  SELECT e.*, rq.name AS request_name, COUNT(t.id) AS total,
    COALESCE(SUM(t.status = 'open'), 0) AS open,
    COALESCE(SUM(t.status = 'completed'), 0) AS completed,
    COALESCE(SUM(t.status = 'incomplete'), 0) AS incomplete,
    COUNT(DISTINCT t.operator_id) AS operators
  FROM events e LEFT JOIN event_tasks t ON t.event_id = e.id LEFT JOIN requests rq ON rq.id = e.request_id`;

/** Before start, the task list is a live preview of the clients needing this request. */
function withPreview(e) {
  if (e.status !== 'scheduled' || !e.request_id) return e;
  const p = db.prepare(`SELECT COUNT(*) AS total, COUNT(DISTINCT COALESCE(cr.operator_id, c.operator_id)) AS operators
    FROM client_requests cr JOIN clients c ON c.id = cr.client_id WHERE cr.request_id = ? AND c.active = 1`).get(e.request_id);
  return { ...e, ...p };
}

function validateEvent(body) {
  const name = String(body?.name ?? '').trim();
  const description = String(body?.description ?? '').trim();
  const start = new Date(body?.start_at);
  const end = new Date(body?.end_at);
  const requestId = Number(body?.request_id);
  const repeat = REPEATS.includes(body?.repeat) ? body.repeat : 'none';
  if (!db.prepare('SELECT 1 FROM requests WHERE id = ?').get(requestId)) return { error: 'Please choose a request' };
  if (!name) return { error: 'Name is required' };
  if (isNaN(start) || isNaN(end)) return { error: 'Valid start and end date/time are required' };
  if (end <= start) return { error: 'End must be after start' };
  return { name, description, start_at: start.toISOString(), end_at: end.toISOString(), request_id: requestId, repeat };
}

r.get('/events', (_req, res) => {
  res.json(db.prepare(`${EVENT_LIST_SQL} GROUP BY e.id ORDER BY (e.status = 'closed'), e.start_at DESC`).all().map(withPreview));
});

r.get('/events/:id', (req, res) => {
  const event = db.prepare(`${EVENT_LIST_SQL} WHERE e.id = ? GROUP BY e.id`).get(req.params.id);
  if (!event) return res.status(404).json({ error: 'Not found' });
  if (event.status === 'scheduled' && event.request_id) {
    const names = new Map(db.prepare('SELECT id, name, username FROM operators').all().map((o) => [o.id, o]));
    const tasks = matchingClients(event.request_id).map((c) => ({
      id: -c.client_id, client_name: c.name, details: clientDetails(c), status: 'pending', completed_at: null,
      operator_name: names.get(c.operator_id)?.name, operator_username: names.get(c.operator_id)?.username,
    }));
    return res.json({ ...withPreview(event), tasks });
  }
  const tasks = db.prepare(`SELECT t.*, o.name AS operator_name, o.username AS operator_username
    FROM event_tasks t JOIN operators o ON o.id = t.operator_id
    WHERE t.event_id = ? ORDER BY o.name, t.client_name`).all(req.params.id);
  res.json({ ...event, tasks: tasks.map((t) => ({ ...t, details: JSON.parse(t.details) })) });
});

r.post('/events', (req, res) => {
  const v = validateEvent(req.body);
  if (v.error) return bad(res, v.error);
  const result = db.prepare('INSERT INTO events (name, description, start_at, end_at, request_id, repeat) VALUES (?, ?, ?, ?, ?, ?)')
    .run(v.name, v.description, v.start_at, v.end_at, v.request_id, v.repeat);
  res.status(201).json({ id: Number(result.lastInsertRowid) });
});

r.put('/events/:id', (req, res) => {
  const event = db.prepare('SELECT * FROM events WHERE id = ?').get(req.params.id);
  if (!event) return res.status(404).json({ error: 'Not found' });
  if (event.status === 'closed') return bad(res, 'Closed tasks cannot be edited');
  const v = validateEvent(req.body);
  if (v.error) return bad(res, v.error);
  if (event.status !== 'scheduled') {
    if (v.start_at !== event.start_at) return bad(res, 'Start time cannot change after the task has started');
    if (v.request_id !== event.request_id) return bad(res, 'Request cannot change after the task has started');
  }
  db.prepare('UPDATE events SET name = ?, description = ?, start_at = ?, end_at = ?, request_id = ?, repeat = ? WHERE id = ?')
    .run(v.name, v.description, v.start_at, v.end_at, v.request_id, v.repeat, req.params.id);
  res.json({ ok: true });
});

r.delete('/events/:id', (req, res) => {
  db.prepare('DELETE FROM events WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

const action = (fn) => (req, res) => {
  if (isReplica) return bad(res, 'Starting/ending tasks only happens on the main server. Sync to apply it there.');
  try {
    fn(Number(req.params.id));
    res.json({ ok: true });
  } catch (e) {
    bad(res, e.message);
  }
};
r.post('/events/:id/dispatch', action(dispatchEvent));
r.post('/events/:id/close', action(closeEvent));

// ---- Analytics ----
const AGG = `COUNT(t.id) AS assigned,
  COALESCE(SUM(t.status = 'completed'), 0) AS completed,
  COALESCE(SUM(t.status = 'completed' AND t.completed_at <= e.end_at), 0) AS on_time,
  COALESCE(SUM(t.status = 'completed' AND t.completed_at > e.end_at), 0) AS late,
  COALESCE(SUM(t.status = 'open'), 0) AS open,
  COALESCE(SUM(t.status = 'incomplete'), 0) AS incomplete,
  AVG(CASE WHEN t.status = 'completed' THEN (julianday(t.completed_at) - julianday(e.dispatched_at)) * 24 END) AS avg_hours`;
const STARTED = `e.status != 'scheduled' AND e.dispatched_at >= ?`;

r.get('/analytics', (req, res) => {
  const days = Number(req.query.days) || 0;
  const since = days ? new Date(Date.now() - days * 864e5).toISOString() : '';
  const totals = db.prepare(`SELECT ${AGG} FROM event_tasks t JOIN events e ON e.id = t.event_id WHERE ${STARTED}`).get(since);
  const operators = db.prepare(`SELECT o.id, o.name, o.username, o.active,
      (SELECT COUNT(DISTINCT c.id) FROM clients c LEFT JOIN client_requests cr ON cr.client_id = c.id
        WHERE c.active = 1 AND (c.operator_id = o.id OR cr.operator_id = o.id)) AS clients, ${AGG}
    FROM operators o LEFT JOIN (event_tasks t JOIN events e ON e.id = t.event_id AND ${STARTED}) ON t.operator_id = o.id
    GROUP BY o.id ORDER BY o.name`).all(since);
  const requests = db.prepare(`SELECT COALESCE(rq.name, '(no request)') AS name, ${AGG}
    FROM event_tasks t JOIN events e ON e.id = t.event_id LEFT JOIN requests rq ON rq.id = e.request_id
    WHERE ${STARTED} GROUP BY e.request_id ORDER BY assigned DESC`).all(since);
  // Weekly buckets (Monday) by due date, most recent 12 weeks.
  const weeks = db.prepare(`SELECT date(e.end_at, '-6 days', 'weekday 1') AS week, ${AGG}
    FROM event_tasks t JOIN events e ON e.id = t.event_id WHERE ${STARTED}
    GROUP BY week ORDER BY week DESC LIMIT 12`).all(since).reverse();
  res.json({ totals, operators, requests, weeks, gst: gstSummary(req.query.gst_period) });
});

// ---- Database sync (laptop copy <-> main server) ----
r.get('/sync', (_req, res) => res.json(syncStatus()));
r.post('/sync', async (_req, res) => {
  try {
    res.json(await runSync());
  } catch (e) {
    bad(res, e.message);
  }
});

// ---- Admin notifications (incomplete-task reports) ----
r.get('/notifications', (_req, res) => {
  res.json(db.prepare(`SELECT * FROM notifications WHERE operator_id IS NULL AND read_at IS NULL ORDER BY created_at DESC`).all());
});
r.post('/notifications/:id/read', (req, res) => {
  db.prepare(`UPDATE notifications SET read_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND operator_id IS NULL`).run(req.params.id);
  res.json({ ok: true });
});

export default r;
