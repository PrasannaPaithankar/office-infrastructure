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

/** Start: make the event's tasks visible to their operators. */
export function dispatchEvent(id) {
  const event = db.prepare('SELECT * FROM events WHERE id = ?').get(id);
  if (!event) throw new Error('Event not found');
  if (event.status !== 'scheduled') throw new Error('Event has already started');
  const mails = [];
  tx(() => {
    for (const op of tasksByOperator(id, 'pending')) {
      const title = `New task list: ${event.name} (${op.n} client${op.n === 1 ? '' : 's'})`;
      notify.run(op.id, id, 'assigned', title, `Complete by ${fmt(event.end_at)}.`);
      mails.push([op.email, `[Notif] ${title}`, `${title}\nComplete by ${fmt(event.end_at)}.\n\n${op.clients}`]);
    }
    db.prepare(`UPDATE event_tasks SET status = 'open' WHERE event_id = ? AND status = 'pending'`).run(id);
    db.prepare(`UPDATE events SET status = 'active', dispatched_at = ? WHERE id = ?`).run(now(), id);
  });
  mailAll(mails);
}

/** End: flag open tasks as incomplete, remind operators, report to the admin. */
export function closeEvent(id) {
  const event = db.prepare('SELECT * FROM events WHERE id = ?').get(id);
  if (!event) throw new Error('Event not found');
  if (event.status !== 'active') throw new Error('Only active events can be closed');
  const mails = [];
  tx(() => {
    db.prepare(`UPDATE event_tasks SET status = 'incomplete' WHERE event_id = ? AND status = 'open'`).run(id);
    const ops = tasksByOperator(id, 'incomplete');
    for (const op of ops) {
      const title = `Reminder: ${op.n} pending client${op.n === 1 ? '' : 's'} in ${event.name}`;
      const body = `The event ended on ${fmt(event.end_at)}. Please complete:\n${op.clients}`;
      notify.run(op.id, id, 'reminder', title, body);
      mails.push([op.email, `[Notif] ${title}`, body]);
    }
    const total = ops.reduce((s, o) => s + o.n, 0);
    if (total) {
      const title = `${event.name}: ${total} incomplete task${total === 1 ? '' : 's'}`;
      const body = ops.map((o) => `${o.name}:\n${o.clients.split('\n').map((c) => `  • ${c}`).join('\n')}`).join('\n');
      notify.run(null, id, 'report', title, body);
      mails.push([process.env.ADMIN_EMAIL, `[Notif] ${title}`, `Event ended on ${fmt(event.end_at)}.\n\n${body}`]);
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
