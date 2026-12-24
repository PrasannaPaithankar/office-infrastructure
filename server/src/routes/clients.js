import { Router } from 'express';
import multer from 'multer';
import { db, tx } from '../db.js';
import { readSheet, findColumn, parseEmails, parsePhone, CLIENT_COLS, EMAIL_COLS, GSTIN_COLS, OPERATOR_COLS, PHONE_COLS, REQUEST_COLS } from '../parse.js';
import { GSTIN_PATTERN, normaliseGstin } from '../tools/gst-portal.js';

// Mounted inside the admin router (already behind requireAdmin).
const r = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
const bad = (res, error, extra = {}) => res.status(400).json({ error, ...extra });

// ---- Request types ----
r.get('/requests', (_req, res) => {
  res.json(db.prepare(`SELECT r.id, r.name,
      (SELECT COUNT(*) FROM client_requests cr JOIN clients c ON c.id = cr.client_id WHERE cr.request_id = r.id AND c.active = 1) AS clients,
      (SELECT COUNT(*) FROM events e WHERE e.request_id = r.id AND e.status != 'closed') AS schedules
    FROM requests r ORDER BY r.name`).all());
});

const requestName = (body) => String(body?.name ?? '').trim().replace(/\s+/g, ' ');

r.post('/requests', (req, res) => {
  const name = requestName(req.body);
  if (!name) return bad(res, 'Name is required');
  try {
    const { lastInsertRowid } = db.prepare('INSERT INTO requests (name) VALUES (?)').run(name);
    res.status(201).json({ id: Number(lastInsertRowid), name });
  } catch {
    bad(res, 'This request already exists');
  }
});

r.put('/requests/:id', (req, res) => {
  const name = requestName(req.body);
  if (!name) return bad(res, 'Name is required');
  try {
    db.prepare('UPDATE requests SET name = ? WHERE id = ?').run(name, req.params.id);
    res.json({ ok: true });
  } catch {
    bad(res, 'This request already exists');
  }
});

r.delete('/requests/:id', (req, res) => {
  const used = db.prepare(`SELECT COUNT(*) n FROM events WHERE request_id = ? AND status != 'closed'`).get(req.params.id).n;
  if (used) return bad(res, 'This request is used by scheduled or active tasks. Delete those first.');
  tx(() => {
    db.prepare('UPDATE events SET request_id = NULL WHERE request_id = ?').run(req.params.id);
    db.prepare('DELETE FROM requests WHERE id = ?').run(req.params.id);
  });
  res.json({ ok: true });
});

// ---- Clients ----
function clientRequests(clientId) {
  return db.prepare(`SELECT cr.request_id, r.name, cr.operator_id AS override_operator_id,
      COALESCE(cr.operator_id, c.operator_id) AS operator_id, o.name AS operator_name
    FROM client_requests cr JOIN requests r ON r.id = cr.request_id JOIN clients c ON c.id = cr.client_id
    JOIN operators o ON o.id = COALESCE(cr.operator_id, c.operator_id)
    WHERE cr.client_id = ? ORDER BY r.name`).all(clientId);
}

const CLIENT_SQL = `SELECT c.id, c.name, c.gstin, c.email, c.phone, c.operator_id, o.name AS operator_name, c.notes, c.details, c.active,
    (SELECT COUNT(*) FROM event_tasks t WHERE t.client_id = c.id AND t.status = 'open') AS open_tasks
  FROM clients c JOIN operators o ON o.id = c.operator_id`;
const shapeClient = (c) => ({ ...c, details: JSON.parse(c.details), requests: clientRequests(c.id) });

r.get('/clients', (_req, res) => {
  res.json(db.prepare(`${CLIENT_SQL} ORDER BY c.name`).all().map(shapeClient));
});

r.get('/clients/:id', (req, res) => {
  const c = db.prepare(`${CLIENT_SQL} WHERE c.id = ?`).get(req.params.id);
  if (!c) return res.status(404).json({ error: 'Not found' });
  const history = db.prepare(`SELECT t.id, t.status, t.completed_at, e.name AS task_name, e.end_at, o.name AS operator_name
    FROM event_tasks t JOIN events e ON e.id = t.event_id JOIN operators o ON o.id = t.operator_id
    WHERE t.client_id = ? ORDER BY e.end_at DESC LIMIT 25`).all(c.id);
  res.json({ ...shapeClient(c), history });
});

const operatorExists = (id) => !!db.prepare('SELECT 1 FROM operators WHERE id = ?').get(id);

function validateClient(body) {
  const name = String(body?.name ?? '').trim();
  const operatorId = Number(body?.operator_id);
  const requestIds = [...new Set((body?.requests ?? []).map(Number).filter(Boolean))];
  const gstin = normaliseGstin(body?.gstin);
  const email = parseEmails(body?.email);
  const phone = parsePhone(body?.phone);
  if (!name) return { error: 'Client name is required' };
  if (gstin && !GSTIN_PATTERN.test(gstin)) return { error: 'GSTIN must be a valid 15-character GSTIN' };
  if (email.error) return { error: `Email: ${email.error}` };
  if (phone.error) return { error: `Phone: ${phone.error}` };
  if (!operatorExists(operatorId)) return { error: 'Please choose an operator' };
  return { name, gstin, email: email.value, phone: phone.value, operatorId, notes: String(body?.notes ?? '').trim(), active: body?.active === false ? 0 : 1, requestIds };
}

/** Replace the client's request set, keeping operator overrides for requests that stay. */
function setRequests(clientId, requestIds) {
  const keep = new Set(requestIds);
  for (const { request_id } of db.prepare('SELECT request_id FROM client_requests WHERE client_id = ?').all(clientId)) {
    if (!keep.has(request_id)) db.prepare('DELETE FROM client_requests WHERE client_id = ? AND request_id = ?').run(clientId, request_id);
  }
  const ins = db.prepare('INSERT OR IGNORE INTO client_requests (client_id, request_id) SELECT ?, id FROM requests WHERE id = ?');
  for (const id of requestIds) ins.run(clientId, id);
}

/** Move the client's open tasks to whoever is now responsible for that request. Returns tasks moved. */
function syncOpenTasks(clientId) {
  const tasks = db.prepare(`SELECT t.id, t.operator_id, t.client_name, e.id AS event_id, e.name AS event_name,
      (SELECT COALESCE(cr.operator_id, c.operator_id) FROM client_requests cr JOIN clients c ON c.id = cr.client_id
        WHERE cr.client_id = t.client_id AND cr.request_id = e.request_id) AS target
    FROM event_tasks t JOIN events e ON e.id = t.event_id
    WHERE t.client_id = ? AND t.status = 'open' AND e.status = 'active'`).all(clientId);
  let moved = 0;
  for (const t of tasks) {
    if (!t.target || t.target === t.operator_id) continue;
    db.prepare('UPDATE event_tasks SET operator_id = ? WHERE id = ?').run(t.target, t.id);
    db.prepare(`INSERT INTO notifications (operator_id, event_id, kind, title, body) VALUES (?, ?, 'assigned', ?, '')`)
      .run(t.target, t.event_id, `${t.client_name} was assigned to you in ${t.event_name}`);
    moved++;
  }
  return moved;
}

r.post('/clients', (req, res) => {
  const v = validateClient(req.body);
  if (v.error) return bad(res, v.error);
  try {
    const id = tx(() => {
      const { lastInsertRowid } = db.prepare('INSERT INTO clients (name, gstin, email, phone, operator_id, notes, active) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(v.name, v.gstin, v.email, v.phone, v.operatorId, v.notes, v.active);
      setRequests(Number(lastInsertRowid), v.requestIds);
      return Number(lastInsertRowid);
    });
    res.status(201).json({ id });
  } catch {
    bad(res, 'A client with this name already exists');
  }
});

r.put('/clients/:id', (req, res) => {
  const id = Number(req.params.id);
  const v = validateClient(req.body);
  if (v.error) return bad(res, v.error);
  try {
    const moved = tx(() => {
      db.prepare('UPDATE clients SET name = ?, gstin = ?, email = ?, phone = ?, operator_id = ?, notes = ?, active = ? WHERE id = ?')
        .run(v.name, v.gstin, v.email, v.phone, v.operatorId, v.notes, v.active, id);
      setRequests(id, v.requestIds);
      return syncOpenTasks(id);
    });
    res.json({ ok: true, moved });
  } catch {
    bad(res, 'A client with this name already exists');
  }
});

r.delete('/clients/:id', (req, res) => {
  db.prepare('DELETE FROM clients WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

/** Change who handles one specific request for this client (null = client's operator). */
r.put('/clients/:id/requests/:requestId', (req, res) => {
  const operatorId = req.body?.operator_id == null ? null : Number(req.body.operator_id);
  if (operatorId !== null && !operatorExists(operatorId)) return bad(res, 'Unknown operator');
  const moved = tx(() => {
    const { changes } = db.prepare('UPDATE client_requests SET operator_id = ? WHERE client_id = ? AND request_id = ?')
      .run(operatorId, req.params.id, req.params.requestId);
    return changes ? syncOpenTasks(Number(req.params.id)) : -1;
  });
  if (moved < 0) return res.status(404).json({ error: 'Not found' });
  res.json({ ok: true, moved });
});

r.post('/clients/import', upload.single('file'), async (req, res) => {
  if (!req.file) return bad(res, 'File is required');
  let rows;
  try {
    rows = await readSheet(req.file.buffer, req.file.originalname);
  } catch (e) {
    return bad(res, `Could not read file: ${e.message}`);
  }
  if (!rows.length) return bad(res, 'The file has no data rows');
  const headers = Object.keys(rows[0]);
  const col = {
    client: findColumn(headers, CLIENT_COLS),
    operator: findColumn(headers, OPERATOR_COLS),
    requests: findColumn(headers, REQUEST_COLS),
    gstin: findColumn(headers, GSTIN_COLS),
    email: findColumn(headers, EMAIL_COLS),
    phone: findColumn(headers, PHONE_COLS),
    notes: findColumn(headers, ['notes', 'note', 'remarks', 'comments']),
  };
  if (!col.client || !col.operator) return bad(res, 'File must contain "Client Name" and "Operator" columns');

  const lookup = new Map();
  for (const o of db.prepare('SELECT id, name, username, email FROM operators').all()) {
    for (const key of [o.username, o.name, o.email]) if (key) lookup.set(key.toLowerCase(), o.id);
  }
  const errors = [];
  const items = rows.flatMap((row, i) => {
    const name = String(row[col.client] ?? '').trim();
    const opRaw = String(row[col.operator] ?? '').trim();
    const operatorId = lookup.get(opRaw.toLowerCase());
    if (!name) return errors.push(`Row ${i + 2}: client name is empty`), [];
    if (!operatorId) return errors.push(`Row ${i + 2}: unknown operator "${opRaw}"`), [];
    const gstin = col.gstin ? normaliseGstin(row[col.gstin]) : '';
    if (gstin && !GSTIN_PATTERN.test(gstin)) return errors.push(`Row ${i + 2}: invalid GSTIN "${gstin}"`), [];
    const email = col.email ? parseEmails(row[col.email]) : { value: '' };
    if (email.error) return errors.push(`Row ${i + 2}: ${email.error}`), [];
    const phone = col.phone ? parsePhone(row[col.phone]) : { value: '' };
    if (phone.error) return errors.push(`Row ${i + 2}: ${phone.error}`), [];
    const requests = col.requests ? String(row[col.requests] ?? '').split(/[,;|\n]/).map((s) => s.trim().replace(/\s+/g, ' ')).filter(Boolean) : [];
    const used = new Set(Object.values(col));
    const details = Object.fromEntries(Object.entries(row).filter(([k, v]) => !used.has(k) && v));
    return [{ name, gstin, email: email.value, phone: phone.value, operatorId, requests, notes: col.notes ? String(row[col.notes] ?? '').trim() : '', details }];
  });
  if (errors.length) return bad(res, `${errors.length} row(s) have problems`, { details: errors.slice(0, 50) });

  tx(() => {
    for (const it of items) {
      const reqIds = it.requests.map((n) => {
        db.prepare('INSERT OR IGNORE INTO requests (name) VALUES (?)').run(n);
        return db.prepare('SELECT id FROM requests WHERE name = ?').get(n).id;
      });
      const existing = db.prepare('SELECT id, notes, gstin, email, phone FROM clients WHERE name = ?').get(it.name);
      let id = existing?.id;
      if (existing) {
        db.prepare('UPDATE clients SET operator_id = ?, notes = ?, gstin = ?, email = ?, phone = ?, details = ? WHERE id = ?')
          .run(it.operatorId, it.notes || existing.notes, it.gstin || existing.gstin, it.email || existing.email, it.phone || existing.phone, JSON.stringify(it.details), id);
      } else {
        id = Number(db.prepare('INSERT INTO clients (name, gstin, email, phone, operator_id, notes, details) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(it.name, it.gstin, it.email, it.phone, it.operatorId, it.notes, JSON.stringify(it.details)).lastInsertRowid);
      }
      const ins = db.prepare('INSERT OR IGNORE INTO client_requests (client_id, request_id) VALUES (?, ?)');
      for (const rid of reqIds) ins.run(id, rid);
      syncOpenTasks(id);
    }
  });
  res.json({ imported: items.length });
});

export default r;
