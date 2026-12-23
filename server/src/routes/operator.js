import { Router } from 'express';
import { db } from '../db.js';
import { operatorLogin, operatorLogout, operatorMe, requireOperator } from '../auth.js';

const r = Router();

r.post('/login', operatorLogin);
r.post('/logout', operatorLogout);
r.get('/me', operatorMe);

r.use(requireOperator);

/** Task lists = started events that contain tasks for this operator. */
r.get('/lists', (req, res) => {
  const events = db.prepare(`
    SELECT e.id, e.name, e.description, e.start_at, e.end_at, e.status
    FROM events e WHERE e.status != 'scheduled'
      AND EXISTS (SELECT 1 FROM event_tasks t WHERE t.event_id = e.id AND t.operator_id = ?)
    ORDER BY (e.status = 'closed'), e.end_at`).all(req.operator.id);
  const tasks = db.prepare(`SELECT id, event_id, client_name, details, status, completed_at FROM event_tasks
    WHERE operator_id = ? AND status != 'pending' ORDER BY client_name`).all(req.operator.id);
  res.json(events.map((e) => ({
    ...e,
    tasks: tasks.filter((t) => t.event_id === e.id).map((t) => ({ ...t, details: JSON.parse(t.details) })),
  })));
});

r.patch('/tasks/:id', (req, res) => {
  const task = db.prepare(`SELECT t.id, e.status AS event_status FROM event_tasks t JOIN events e ON e.id = t.event_id
    WHERE t.id = ? AND t.operator_id = ?`).get(req.params.id, req.operator.id);
  if (!task || task.event_status === 'scheduled') return res.status(404).json({ error: 'Task not found' });
  if (req.body?.completed) {
    db.prepare(`UPDATE event_tasks SET status = 'completed', completed_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).run(task.id);
  } else {
    db.prepare('UPDATE event_tasks SET status = ?, completed_at = NULL WHERE id = ?')
      .run(task.event_status === 'closed' ? 'incomplete' : 'open', task.id);
  }
  res.json({ ok: true });
});

r.get('/notifications', (req, res) => {
  res.json(db.prepare('SELECT * FROM notifications WHERE operator_id = ? AND read_at IS NULL ORDER BY created_at DESC').all(req.operator.id));
});
r.post('/notifications/:id/read', (req, res) => {
  db.prepare(`UPDATE notifications SET read_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND operator_id = ?`)
    .run(req.params.id, req.operator.id);
  res.json({ ok: true });
});

export default r;
