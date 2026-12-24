import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const file = path.resolve(process.env.DB_PATH || './data/notif.db');
fs.mkdirSync(path.dirname(file), { recursive: true });

export const db = new DatabaseSync(file);
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS operators (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email TEXT,
  password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  -- scheduled -> active (visible to operators) -> closed (end check done)
  status TEXT NOT NULL DEFAULT 'scheduled',
  dispatched_at TEXT,
  closed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS event_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  operator_id INTEGER NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
  client_name TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '{}',
  -- pending (before start) | open | completed | incomplete (not done by end)
  status TEXT NOT NULL DEFAULT 'pending',
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_event_tasks_event ON event_tasks(event_id);
CREATE INDEX IF NOT EXISTS ix_event_tasks_operator ON event_tasks(operator_id);

-- Request types a client can need, e.g. "Tax 1", "Registration 2"
CREATE TABLE IF NOT EXISTS requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE
);

CREATE TABLE IF NOT EXISTS clients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  operator_id INTEGER NOT NULL REFERENCES operators(id),
  notes TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '{}',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- operator_id NULL = use the client's operator
CREATE TABLE IF NOT EXISTS client_requests (
  client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  request_id INTEGER NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
  operator_id INTEGER REFERENCES operators(id),
  PRIMARY KEY (client_id, request_id)
);

-- operator_id NULL = notification for the admin
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  operator_id INTEGER REFERENCES operators(id) ON DELETE CASCADE,
  event_id INTEGER REFERENCES events(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS ix_notifications_operator ON notifications(operator_id, read_at);
`);

function ensureColumn(table, column, def) {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${def}`);
  }
}
ensureColumn('events', 'request_id', 'INTEGER REFERENCES requests(id)');
// none | daily | weekly | monthly | quarterly | yearly
ensureColumn('events', 'repeat', "TEXT NOT NULL DEFAULT 'none'");
// id of the first occurrence of a repeating series (NULL on the first one)
ensureColumn('events', 'series_id', 'INTEGER');
ensureColumn('event_tasks', 'client_id', 'INTEGER REFERENCES clients(id) ON DELETE SET NULL');
db.exec('CREATE INDEX IF NOT EXISTS ix_event_tasks_client ON event_tasks(client_id)');
ensureColumn('clients', 'gstin', "TEXT NOT NULL DEFAULT ''");
ensureColumn('clients', 'email', "TEXT NOT NULL DEFAULT ''");
ensureColumn('clients', 'phone', "TEXT NOT NULL DEFAULT ''");
ensureColumn('operators', 'phone', 'TEXT');

// Emails sent to clients from the tools (a local log, not synced).
db.exec(`CREATE TABLE IF NOT EXISTS client_emails (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
  operator_id INTEGER,
  to_addr TEXT NOT NULL,
  subject TEXT NOT NULL,
  sent_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
)`);
db.exec('CREATE INDEX IF NOT EXISTS ix_client_emails_client ON client_emails(client_id, sent_at)');

// Filing tables fetched by the GST Filings tool (a local cache, not synced).
db.exec(`CREATE TABLE IF NOT EXISTS gst_filings (
  gstin TEXT NOT NULL,
  fy TEXT NOT NULL,
  label TEXT NOT NULL,
  rows TEXT NOT NULL,
  fetched_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (gstin, fy)
)`);

export function tx(fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
