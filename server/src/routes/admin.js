import { Router } from 'express';
import multer from 'multer';
import { db, tx } from '../db.js';
import { hashPassword, requireAdmin } from '../auth.js';
import { readSheet, findColumn, CLIENT_COLS, OPERATOR_COLS } from '../parse.js';
import { dispatchEvent, closeEvent } from '../scheduler.js';

const r = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
const bad = (res, error, extra = {}) => res.status(400).json({ error, ...extra });
const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const USERNAME_RE = /^[a-zA-Z0-9._-]{3,40}$/;

r.use(requireAdmin);

// ---- Operators ----
function validateOperator(body, { requirePassword }) {
  const name = String(body?.name ?? '').trim();
  const username = String(body?.username ?? '').trim().toLowerCase();
  const email = String(body?.email ?? '').trim().toLowerCase() || null;
  const password = String(body?.password ?? '');
  if (!name) return { error: 'Name is required' };
  if (!USERNAME_RE.test(username)) return { error: 'Username must be 3-40 letters, numbers, dot, dash or underscore' };
  if (email && !isEmail(email)) return { error: 'Email is not valid' };
  if ((requirePassword || password) && password.length < 6) return { error: 'Password must be at least 6 characters' };
  return { name, username, email, password };
}

r.get('/operators', (_req, res) => {
  res.json(db.prepare(`SELECT o.id, o.name, o.username, o.email, o.active,
    (SELECT COUNT(*) FROM event_tasks t WHERE t.operator_id = o.id AND t.status = 'open') AS open_tasks
    FROM operators o ORDER BY o.name`).all());
});

r.post('/operators', (req, res) => {
  const v = validateOperator(req.body, { requirePassword: true });
  if (v.error) return bad(res, v.error);
  try {
    db.prepare('INSERT INTO operators (name, username, email, password_hash) VALUES (?, ?, ?, ?)')
      .run(v.name, v.username, v.email, hashPassword(v.password));
    res.status(201).json({ ok: true });
  } catch {
    bad(res, 'This username is already taken');
  }
});

r.put('/operators/:id', (req, res) => {
  const v = validateOperator(req.body, { requirePassword: false });
  if (v.error) return bad(res, v.error);
  try {
    db.prepare('UPDATE operators SET name = ?, username = ?, email = ?, active = ? WHERE id = ?')
      .run(v.name, v.username, v.email, req.body?.active === false ? 0 : 1, req.params.id);
    if (v.password) db.prepare('UPDATE operators SET password_hash = ? WHERE id = ?').run(hashPassword(v.password), req.params.id);
    res.json({ ok: true });
  } catch {
    bad(res, 'This username is already taken');
  }
});

r.delete('/operators/:id', (req, res) => {
  const used = db.prepare('SELECT COUNT(*) n FROM event_tasks WHERE operator_id = ?').get(req.params.id).n;
  if (used) return bad(res, 'Operator has assigned tasks. Deactivate them instead.');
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
    password: findColumn(headers, ['password']),
  };
  if (!col.name || !col.username) return bad(res, 'File must have "name" and "username" columns (plus "password" for new operators)');
  const errors = [];
  let imported = 0;
  tx(() => {
    rows.forEach((row, i) => {
      const v = validateOperator(
        { name: row[col.name], username: row[col.username], email: col.email && row[col.email], password: col.password && row[col.password] },
        { requirePassword: false },
      );
      const existing = !v.error && db.prepare('SELECT id FROM operators WHERE username = ?').get(v.username);
      if (!v.error && !existing && !v.password) v.error = 'Password is required for new operators';
      if (v.error) return errors.push(`Row ${i + 2}: ${v.error}`);
      if (existing) {
        db.prepare('UPDATE operators SET name = ?, email = COALESCE(?, email) WHERE id = ?').run(v.name, v.email, existing.id);
        if (v.password) db.prepare('UPDATE operators SET password_hash = ? WHERE id = ?').run(hashPassword(v.password), existing.id);
      } else {
        db.prepare('INSERT INTO operators (name, username, email, password_hash) VALUES (?, ?, ?, ?)')
          .run(v.name, v.username, v.email, hashPassword(v.password));
      }
      imported++;
    });
  });
  res.json({ imported, errors: errors.slice(0, 50) });
});

// ---- Events ----
const EVENT_LIST_SQL = `
  SELECT e.*, COUNT(t.id) AS total,
    COALESCE(SUM(t.status = 'open'), 0) AS open,
    COALESCE(SUM(t.status = 'completed'), 0) AS completed,
    COALESCE(SUM(t.status = 'incomplete'), 0) AS incomplete,
    COUNT(DISTINCT t.operator_id) AS operators
  FROM events e LEFT JOIN event_tasks t ON t.event_id = e.id`;

function validateEvent(body) {
  const name = String(body?.name ?? '').trim();
  const description = String(body?.description ?? '').trim();
  const start = new Date(body?.start_at);
  const end = new Date(body?.end_at);
  if (!name) return { error: 'Name is required' };
  if (isNaN(start) || isNaN(end)) return { error: 'Valid start and end date/time are required' };
  if (end <= start) return { error: 'End must be after start' };
  return { name, description, start_at: start.toISOString(), end_at: end.toISOString() };
}

r.get('/events', (_req, res) => {
  res.json(db.prepare(`${EVENT_LIST_SQL} GROUP BY e.id ORDER BY e.start_at DESC`).all());
});

r.get('/events/:id', (req, res) => {
  const event = db.prepare(`${EVENT_LIST_SQL} WHERE e.id = ? GROUP BY e.id`).get(req.params.id);
  if (!event) return res.status(404).json({ error: 'Not found' });
  const tasks = db.prepare(`SELECT t.*, o.name AS operator_name, o.username AS operator_username
    FROM event_tasks t JOIN operators o ON o.id = t.operator_id
    WHERE t.event_id = ? ORDER BY o.name, t.client_name`).all(req.params.id);
  res.json({ ...event, tasks: tasks.map((t) => ({ ...t, details: JSON.parse(t.details) })) });
});

r.post('/events', (req, res) => {
  const v = validateEvent(req.body);
  if (v.error) return bad(res, v.error);
  const result = db.prepare('INSERT INTO events (name, description, start_at, end_at) VALUES (?, ?, ?, ?)')
    .run(v.name, v.description, v.start_at, v.end_at);
  res.status(201).json({ id: Number(result.lastInsertRowid) });
});

r.put('/events/:id', (req, res) => {
  const event = db.prepare('SELECT * FROM events WHERE id = ?').get(req.params.id);
  if (!event) return res.status(404).json({ error: 'Not found' });
  if (event.status === 'closed') return bad(res, 'Closed events cannot be edited');
  const v = validateEvent(req.body);
  if (v.error) return bad(res, v.error);
  if (event.status !== 'scheduled' && v.start_at !== event.start_at) return bad(res, 'Start time cannot change after the event has started');
  db.prepare('UPDATE events SET name = ?, description = ?, start_at = ?, end_at = ? WHERE id = ?')
    .run(v.name, v.description, v.start_at, v.end_at, req.params.id);
  res.json({ ok: true });
});

r.delete('/events/:id', (req, res) => {
  db.prepare('DELETE FROM events WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

r.post('/events/:id/upload', upload.single('file'), async (req, res) => {
  const event = db.prepare('SELECT * FROM events WHERE id = ?').get(req.params.id);
  if (!event) return res.status(404).json({ error: 'Not found' });
  if (event.status !== 'scheduled') return bad(res, 'Clients can only be replaced before the event starts');
  if (!req.file) return bad(res, 'File is required');

  let rows;
  try {
    rows = await readSheet(req.file.buffer, req.file.originalname);
  } catch (e) {
    return bad(res, `Could not read file: ${e.message}`);
  }
  if (!rows.length) return bad(res, 'The file has no data rows');
  const headers = Object.keys(rows[0]);
  const clientCol = findColumn(headers, CLIENT_COLS);
  const opCol = findColumn(headers, OPERATOR_COLS);
  if (!clientCol || !opCol) return bad(res, 'File must contain "Client Name" and "Operator" columns');

  const lookup = new Map();
  for (const o of db.prepare('SELECT id, name, username, email FROM operators WHERE active = 1').all()) {
    for (const key of [o.username, o.name, o.email]) if (key) lookup.set(key.toLowerCase(), o.id);
  }

  const errors = [];
  const items = rows.map((row, i) => {
    const client = String(row[clientCol] ?? '').trim();
    const opRaw = String(row[opCol] ?? '').trim();
    const operatorId = lookup.get(opRaw.toLowerCase());
    if (!client) errors.push(`Row ${i + 2}: client name is empty`);
    else if (!operatorId) errors.push(`Row ${i + 2}: unknown operator "${opRaw}"`);
    const details = Object.fromEntries(Object.entries(row).filter(([k]) => k !== clientCol && k !== opCol));
    return { client, operatorId, details };
  });
  if (errors.length) return bad(res, `${errors.length} row(s) have problems`, { details: errors.slice(0, 50) });

  tx(() => {
    db.prepare('DELETE FROM event_tasks WHERE event_id = ?').run(event.id);
    const ins = db.prepare('INSERT INTO event_tasks (event_id, operator_id, client_name, details) VALUES (?, ?, ?, ?)');
    for (const it of items) ins.run(event.id, it.operatorId, it.client, JSON.stringify(it.details));
  });
  res.json({ imported: items.length, operators: new Set(items.map((i) => i.operatorId)).size });
});

const action = (fn) => (req, res) => {
  try {
    fn(Number(req.params.id));
    res.json({ ok: true });
  } catch (e) {
    bad(res, e.message);
  }
};
r.post('/events/:id/dispatch', action(dispatchEvent));
r.post('/events/:id/close', action(closeEvent));

// ---- Admin notifications (incomplete-task reports) ----
r.get('/notifications', (_req, res) => {
  res.json(db.prepare(`SELECT * FROM notifications WHERE operator_id IS NULL AND read_at IS NULL ORDER BY created_at DESC`).all());
});
r.post('/notifications/:id/read', (req, res) => {
  db.prepare(`UPDATE notifications SET read_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND operator_id IS NULL`).run(req.params.id);
  res.json({ ok: true });
});

export default r;
