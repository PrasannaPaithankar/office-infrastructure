import { db, tx } from './db.js';
import { sendMail } from './mail.js';

const INTERVAL_MS = Number(process.env.SCHEDULER_INTERVAL_SECONDS || 30) * 1000;
const now = () => new Date().toISOString();
const fmt = (iso) =>
  new Date(iso).toLocaleString('en-US', { timeZone: process.env.APP_TIMEZONE || undefined, dateStyle: 'medium', timeStyle: 'short' });

const notify = db.prepare('INSERT INTO notifications (operator_id, event_id, kind, title, body) VALUES (?, ?, ?, ?, ?)');

function tasksByOperator(eventId, status) {
  return db.prepare(`
    SELECT o.id, o.name, o.email, GROUP_CONCAT(t.client_name, char(10)) AS clients, COUNT(*) AS n
    FROM event_tasks t JOIN operators o ON o.id = t.operator_id
    WHERE t.event_id = ? AND t.status = ? GROUP BY o.id`).all(eventId, status);
}

function mailAll(messages) {
  for (const [to, subject, text] of messages) {
    if (to) sendMail(to, subject, text).catch((e) => console.error(`mail to ${to}:`, e.message));
  }
}

const STEP = { daily: [0, 1], weekly: [0, 7], monthly: [1, 0], quarterly: [3, 0], yearly: [12, 0] };
export const REPEATS = ['none', ...Object.keys(STEP)];

/** Shift a date by months/days; months keep the series' day-of-month (clamped to short months). */
function shift(iso, [months, days], anchorDay) {
  const d = new Date(iso);
  if (days) d.setUTCDate(d.getUTCDate() + days);
  if (months) {
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth() + months;
    d.setUTCFullYear(y, m, Math.min(anchorDay, new Date(Date.UTC(y, m + 1, 0)).getUTCDate()));
  }
  return d.toISOString();
}

function scheduleNext(event) {
  const step = STEP[event.repeat];
  if (!step) return;
  const seriesId = event.series_id ?? event.id;
  const root = db.prepare('SELECT start_at FROM events WHERE id = ?').get(seriesId) ?? event;
  const anchorDay = new Date(root.start_at).getUTCDate();
  const duration = new Date(event.end_at) - new Date(event.start_at);
  let start = shift(event.start_at, step, anchorDay);
  // Skip occurrences that would already be over (e.g. server was down).
  while (new Date(start).getTime() + duration <= Date.now()) start = shift(start, step, anchorDay);
  const end = new Date(new Date(start).getTime() + duration).toISOString();
  db.prepare(`INSERT INTO events (name, description, start_at, end_at, request_id, repeat, series_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(event.name, event.description, start, end, event.request_id, event.repeat, seriesId);
}

/** Clients that currently need this request, with their effective operator. */
export function matchingClients(requestId) {
  return db.prepare(`
    SELECT c.id AS client_id, c.name, c.notes, c.details, COALESCE(cr.operator_id, c.operator_id) AS operator_id
    FROM client_requests cr JOIN clients c ON c.id = cr.client_id
    WHERE cr.request_id = ? AND c.active = 1 ORDER BY c.name`).all(requestId);
}

export const clientDetails = (c) => ({ ...JSON.parse(c.details || '{}'), ...(c.notes ? { Notes: c.notes } : {}) });

/** Start: build the task lists from the clients needing this request and release them to operators. */
export function dispatchEvent(id) {
  const event = db.prepare('SELECT * FROM events WHERE id = ?').get(id);
  if (!event) throw new Error('Task not found');
  if (event.status !== 'scheduled') throw new Error('This task has already started');
  const mails = [];
  tx(() => {
    if (event.request_id) {
      const ins = db.prepare(`INSERT INTO event_tasks (event_id, operator_id, client_id, client_name, details, status)
        VALUES (?, ?, ?, ?, ?, 'open')`);
      for (const c of matchingClients(event.request_id)) ins.run(id, c.operator_id, c.client_id, c.name, JSON.stringify(clientDetails(c)));
    }
    db.prepare(`UPDATE event_tasks SET status = 'open' WHERE event_id = ? AND status = 'pending'`).run(id);
    for (const op of tasksByOperator(id, 'open')) {
      const title = `New task list: ${event.name} (${op.n} client${op.n === 1 ? '' : 's'})`;
      notify.run(op.id, id, 'assigned', title, `Complete by ${fmt(event.end_at)}.`);
      mails.push([op.email, `[Notif] ${title}`, `${title}\nComplete by ${fmt(event.end_at)}.\n\n${op.clients}`]);
    }
    db.prepare(`UPDATE events SET status = 'active', dispatched_at = ? WHERE id = ?`).run(now(), id);
    scheduleNext(event);
  });
  mailAll(mails);
}

/** End: flag open tasks as incomplete, remind operators, report to the admin. */
export function closeEvent(id) {
  const event = db.prepare('SELECT * FROM events WHERE id = ?').get(id);
  if (!event) throw new Error('Task not found');
  if (event.status !== 'active') throw new Error('Only active tasks can be closed');
  const mails = [];
  tx(() => {
    db.prepare(`UPDATE event_tasks SET status = 'incomplete' WHERE event_id = ? AND status = 'open'`).run(id);
    const ops = tasksByOperator(id, 'incomplete');
    for (const op of ops) {
      const title = `Reminder: ${op.n} pending client${op.n === 1 ? '' : 's'} in ${event.name}`;
      const body = `The task list ended on ${fmt(event.end_at)}. Please complete:\n${op.clients}`;
      notify.run(op.id, id, 'reminder', title, body);
      mails.push([op.email, `[Notif] ${title}`, body]);
    }
    const total = ops.reduce((s, o) => s + o.n, 0);
    if (total) {
      const title = `${event.name}: ${total} incomplete task${total === 1 ? '' : 's'}`;
      const body = ops.map((o) => `${o.name}:\n${o.clients.split('\n').map((c) => `  • ${c}`).join('\n')}`).join('\n');
      notify.run(null, id, 'report', title, body);
      mails.push([process.env.ADMIN_EMAIL, `[Notif] ${title}`, `Ended on ${fmt(event.end_at)}.\n\n${body}`]);
    }
    db.prepare(`UPDATE events SET status = 'closed', closed_at = ? WHERE id = ?`).run(now(), id);
  });
  mailAll(mails);
}

function tick() {
  const t = now();
  for (const { id } of db.prepare(`SELECT id FROM events WHERE status = 'scheduled' AND start_at <= ?`).all(t)) {
    try { dispatchEvent(id); } catch (e) { console.error(`dispatch ${id}:`, e.message); }
  }
  for (const { id } of db.prepare(`SELECT id FROM events WHERE status = 'active' AND end_at <= ?`).all(t)) {
    try { closeEvent(id); } catch (e) { console.error(`close ${id}:`, e.message); }
  }
}

export function startScheduler() {
  tick();
  setInterval(tick, INTERVAL_MS);
  console.log(`Scheduler running every ${INTERVAL_MS / 1000}s`);
}
