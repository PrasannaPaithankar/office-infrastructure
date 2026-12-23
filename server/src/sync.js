/**
 * Two-way sync between a laptop copy (SYNC_REMOTE_URL set) and the main intranet server.
 *
 * Every synced row gets a global uid in sync_meta. Triggers record each insert/update/delete with a
 * local sequence number and per-column change times. A sync pushes local changes to the main
 * server, which merges them and returns everything the laptop hasn't seen yet. Merge rules:
 * newest value wins per column, deletes win over edits, and rows with the same natural key
 * (username, request name, client name, client+request) created on both sides are merged.
 */
import crypto from 'node:crypto';
import express, { Router } from 'express';
import { db, tx } from './db.js';

const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')";
const SEQ = '(SELECT COALESCE(MAX(seq), 0) + 1 FROM sync_meta)';
const REMOTE = (process.env.SYNC_REMOTE_URL || '').replace(/\/+$/, '');
const TOKEN = process.env.SYNC_TOKEN || '';

export const isReplica = !!REMOTE;

// Parent → child order. fk: column → referenced table. key: natural unique key.
const TABLES = [
  { name: 'operators', key: ['username'] },
  { name: 'requests', key: ['name'] },
  { name: 'clients', fk: { operator_id: 'operators' }, key: ['name'] },
  { name: 'client_requests', fk: { client_id: 'clients', request_id: 'requests', operator_id: 'operators' }, key: ['client_id', 'request_id'] },
  { name: 'events', fk: { request_id: 'requests', series_id: 'events' } },
  { name: 'event_tasks', fk: { event_id: 'events', operator_id: 'operators', client_id: 'clients' } },
  { name: 'notifications', fk: { operator_id: 'operators', event_id: 'events' } },
];
// Clean-ups the app normally does before deleting a row (FKs without ON DELETE actions).
const BEFORE_DELETE = { requests: 'UPDATE events SET request_id = NULL WHERE request_id = ?' };

db.exec(`
CREATE TABLE IF NOT EXISTS sync_meta (
  uid TEXT PRIMARY KEY,
  tbl TEXT NOT NULL,
  rid INTEGER,               -- local rowid; NULL once deleted (tombstone)
  seq INTEGER NOT NULL,      -- local change counter
  ts TEXT NOT NULL,          -- last change time
  cols TEXT NOT NULL DEFAULT '{}'  -- per-column change times
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_sync_meta_row ON sync_meta(tbl, rid);
CREATE INDEX IF NOT EXISTS ix_sync_meta_seq ON sync_meta(seq);
-- uid renamed while merging duplicates -> surviving uid
CREATE TABLE IF NOT EXISTS sync_alias (old_uid TEXT PRIMARY KEY, uid TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sync_state (key TEXT PRIMARY KEY, value TEXT);
`);

const q = (c) => `"${c}"`;
for (const t of TABLES) {
  t.cols = db.prepare(`PRAGMA table_info(${t.name})`).all().map((c) => c.name).filter((c) => c !== 'id');
  t.notNull = new Set(db.prepare(`PRAGMA table_info(${t.name})`).all().filter((c) => c.notnull).map((c) => c.name));
  const allNow = `json_object(${t.cols.map((c) => `'${c}', ${NOW}`).join(', ')})`;
  const changed = t.cols.map((c) => `'$.${c}', CASE WHEN NEW.${q(c)} IS NOT OLD.${q(c)} THEN ${NOW} ELSE json_extract(cols, '$.${c}') END`).join(', ');
  db.exec(`
    DROP TRIGGER IF EXISTS sync_${t.name}_ins;
    DROP TRIGGER IF EXISTS sync_${t.name}_upd;
    DROP TRIGGER IF EXISTS sync_${t.name}_del;
    CREATE TRIGGER sync_${t.name}_ins AFTER INSERT ON ${t.name} BEGIN
      INSERT OR REPLACE INTO sync_meta (uid, tbl, rid, seq, ts, cols)
      VALUES (lower(hex(randomblob(16))), '${t.name}', NEW.rowid, ${SEQ}, ${NOW}, ${allNow});
    END;
    CREATE TRIGGER sync_${t.name}_upd AFTER UPDATE ON ${t.name} BEGIN
      UPDATE sync_meta SET seq = ${SEQ}, ts = ${NOW}, cols = json_set(cols, ${changed})
      WHERE tbl = '${t.name}' AND rid = NEW.rowid;
    END;
    CREATE TRIGGER sync_${t.name}_del AFTER DELETE ON ${t.name} BEGIN
      UPDATE sync_meta SET rid = NULL, seq = ${SEQ}, ts = ${NOW} WHERE tbl = '${t.name}' AND rid = OLD.rowid;
    END;
  `);
  // Rows that existed before sync was added.
  const base = db.prepare('SELECT COALESCE(MAX(seq), 0) AS s FROM sync_meta').get().s;
  db.prepare(`INSERT INTO sync_meta (uid, tbl, rid, seq, ts, cols)
    SELECT lower(hex(randomblob(16))), '${t.name}', x.rowid, ? + x.rowid, ${NOW}, ${allNow} FROM ${t.name} x
    WHERE NOT EXISTS (SELECT 1 FROM sync_meta m WHERE m.tbl = '${t.name}' AND m.rid = x.rowid)`).run(base);
}
const byName = Object.fromEntries(TABLES.map((t) => [t.name, t]));

const getState = (k, d = null) => db.prepare('SELECT value FROM sync_state WHERE key = ?').get(k)?.value ?? d;
const setState = (k, v) => db.prepare('INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, String(v));
const maxSeq = () => db.prepare('SELECT COALESCE(MAX(seq), 0) AS s FROM sync_meta').get().s;

const uidOf = (tbl, rid) => (rid == null ? null : db.prepare('SELECT uid FROM sync_meta WHERE tbl = ? AND rid = ?').get(tbl, rid)?.uid ?? null);
function findMeta(uid) {
  const m = db.prepare('SELECT * FROM sync_meta WHERE uid = ?').get(uid);
  if (m) return m;
  const a = db.prepare('SELECT uid FROM sync_alias WHERE old_uid = ?').get(uid);
  return a ? db.prepare('SELECT * FROM sync_meta WHERE uid = ?').get(a.uid) : undefined;
}

/** Changes with local seq > since, FK values expressed as uids. */
export function exportChanges(since) {
  const metas = db.prepare('SELECT * FROM sync_meta WHERE seq > ? ORDER BY tbl, rid').all(since);
  const out = [];
  for (const t of TABLES) {
    for (const m of metas.filter((x) => x.tbl === t.name)) {
      if (m.rid == null) {
        out.push({ t: t.name, uid: m.uid, ts: m.ts, deleted: true });
        continue;
      }
      const row = db.prepare(`SELECT * FROM ${t.name} WHERE rowid = ?`).get(m.rid);
      if (!row) continue;
      const data = {};
      for (const c of t.cols) data[c] = t.fk?.[c] ? uidOf(t.fk[c], row[c]) : row[c];
      out.push({ t: t.name, uid: m.uid, ts: m.ts, cols: JSON.parse(m.cols), data });
    }
  }
  return out;
}

/** Merge incoming changes. Returns counts and the changes that could not be applied. */
export function applyChanges(changes) {
  const result = { applied: 0, skipped: [] };
  const seen = new Map(); // `${tbl}:${uid}` -> local rowid within this batch

  const resolve = (tbl, uid) => {
    if (uid == null) return null;
    if (seen.has(`${tbl}:${uid}`)) return seen.get(`${tbl}:${uid}`);
    const m = findMeta(uid);
    return m ? m.rid : undefined; // null = deleted here, undefined = unknown
  };

  const savepoint = (c, fn) => {
    db.exec('SAVEPOINT sync_change');
    try {
      const changed = fn();
      db.exec('RELEASE sync_change');
      if (changed) result.applied++;
      return true;
    } catch (e) {
      db.exec('ROLLBACK TO sync_change');
      db.exec('RELEASE sync_change');
      return e;
    }
  };

  const describe = (c) => {
    const d = c.data ?? {};
    return `${c.t.replace(/_/g, ' ')} ${d.name ?? d.username ?? d.client_name ?? d.title ?? c.uid.slice(0, 8)}`;
  };

  const del = (c) => {
    const m = findMeta(c.uid);
    if (!m) {
      db.prepare('INSERT OR IGNORE INTO sync_meta (uid, tbl, rid, seq, ts) VALUES (?, ?, NULL, ' + SEQ + ', ?)').run(c.uid, c.t, c.ts);
      return false;
    }
    if (m.rid == null) return false;
    if (BEFORE_DELETE[c.t]) db.prepare(BEFORE_DELETE[c.t]).run(m.rid);
    db.prepare(`DELETE FROM ${c.t} WHERE rowid = ?`).run(m.rid);
    return true;
  };

  const upsert = (c) => {
    const t = byName[c.t];
    const meta = findMeta(c.uid);
    if (meta && meta.rid == null) return false; // deleted here: delete wins

    const data = {};
    for (const col of t.cols) {
      const v = c.data[col];
      if (!t.fk?.[col] || v == null) {
        data[col] = v ?? null;
        continue;
      }
      const rid = resolve(t.fk[col], v);
      if (rid == null && t.notNull.has(col)) {
        if (rid === null) return false; // parent deleted here
        throw new Error(`refers to a ${t.fk[col].replace(/s$/, '')} that does not exist here`);
      }
      data[col] = rid ?? null;
    }

    let rid = meta?.rid;
    if (!rid && t.key) {
      const hit = db.prepare(`SELECT rowid AS rid FROM ${t.name} WHERE ${t.key.map((k) => `${q(k)} = ?`).join(' AND ')}`)
        .get(...t.key.map((k) => data[k]));
      if (hit) {
        // Same record created on both sides: keep the smaller uid on both ends.
        rid = hit.rid;
        const localUid = uidOf(t.name, rid);
        if (c.uid < localUid) {
          db.prepare('UPDATE sync_meta SET uid = ?, seq = ' + SEQ + ' WHERE uid = ?').run(c.uid, localUid);
          db.prepare('INSERT OR REPLACE INTO sync_alias (old_uid, uid) VALUES (?, ?)').run(localUid, c.uid);
        } else {
          db.prepare('INSERT OR REPLACE INTO sync_alias (old_uid, uid) VALUES (?, ?)').run(c.uid, localUid);
        }
      }
    }

    if (!rid) {
      const cols = t.cols.filter((col) => col in data);
      const r = db.prepare(`INSERT INTO ${t.name} (${cols.map(q).join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
        .run(...cols.map((col) => data[col]));
      rid = Number(r.lastInsertRowid);
      db.prepare('UPDATE sync_meta SET uid = ?, ts = ?, cols = ? WHERE tbl = ? AND rid = ?')
        .run(c.uid, c.ts, JSON.stringify(c.cols), t.name, rid);
      seen.set(`${t.name}:${c.uid}`, rid);
      return true;
    }
    seen.set(`${t.name}:${c.uid}`, rid);

    // Column-level last-writer-wins. Ties are broken on the uid-space value so both sides agree.
    const local = db.prepare(`SELECT * FROM ${t.name} WHERE rowid = ?`).get(rid);
    const lm = db.prepare('SELECT cols FROM sync_meta WHERE tbl = ? AND rid = ?').get(t.name, rid);
    const lcols = JSON.parse(lm.cols);
    const merged = { ...lcols };
    const set = {};
    for (const col of t.cols) {
      const rts = c.cols?.[col] ?? '';
      const lts = lcols[col] ?? '';
      const lv = local[col];
      const rv = data[col];
      const lCanon = t.fk?.[col] ? uidOf(t.fk[col], lv) : lv;
      const rCanon = c.data[col] ?? null;
      const remoteWins = rts > lts || (rts === lts && rCanon !== lCanon && String(rCanon) > String(lCanon));
      if (!remoteWins) continue;
      merged[col] = rts;
      if (rv !== lv) set[col] = rv;
    }
    const keys = Object.keys(set);
    if (keys.length) {
      db.prepare(`UPDATE ${t.name} SET ${keys.map((k) => `${q(k)} = ?`).join(', ')} WHERE rowid = ?`).run(...keys.map((k) => set[k]), rid);
    }
    if (keys.length || JSON.stringify(merged) !== JSON.stringify(lcols)) {
      const ts = Object.values(merged).reduce((a, b) => (b > a ? b : a), '');
      db.prepare('UPDATE sync_meta SET cols = ?, ts = ?, seq = ' + SEQ + ' WHERE tbl = ? AND rid = ?').run(JSON.stringify(merged), ts, t.name, rid);
    }
    return keys.length > 0;
  };

  const order = (list, reverse) => {
    const idx = (c) => TABLES.findIndex((t) => t.name === c.t);
    return list.filter((c) => byName[c.t]).sort((a, b) => (reverse ? idx(b) - idx(a) : idx(a) - idx(b)));
  };
  const deletes = order(changes.filter((c) => c.deleted), true);
  const upserts = order(changes.filter((c) => !c.deleted), false);

  tx(() => {
    // Deletes first (so re-created duplicates aren't merged into a row that's being removed),
    // then upserts, then retry deletes that were blocked by rows the upserts have since moved.
    const blocked = deletes.filter((c) => savepoint(c, () => del(c)) !== true);
    for (const c of upserts) {
      const r = savepoint(c, () => upsert(c));
      if (r !== true) result.skipped.push(`${describe(c)}: ${r.message}`);
    }
    for (const c of blocked) {
      const r = savepoint(c, () => del(c));
      if (r !== true) result.skipped.push(`Delete ${describe(c)}: ${/FOREIGN KEY/.test(r.message) ? 'still in use here' : r.message}`);
    }
  });
  return result;
}

// ---- Main server side: POST /api/sync/exchange ----
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
export const syncHub = Router();
syncHub.use(express.json({ limit: '50mb' }));
syncHub.post('/exchange', (req, res) => {
  const auth = String(req.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (TOKEN.length < 16 || !crypto.timingSafeEqual(sha(auth), sha(TOKEN))) return res.status(401).json({ error: 'Invalid sync token' });
  if (isReplica) return res.status(400).json({ error: 'This server is itself a laptop copy' });
  const { since = 0, changes = [] } = req.body ?? {};
  if (!Array.isArray(changes)) return res.status(400).json({ error: 'Bad payload' });
  const result = applyChanges(changes);
  setState('last_peer_sync_at', new Date().toISOString());
  res.json({ ...result, changes: exportChanges(Number(since) || 0), seq: maxSeq() });
});

// ---- Laptop side ----
export function syncStatus() {
  const pushSeq = Number(getState('push_seq', 0));
  return {
    mode: isReplica ? 'replica' : 'main',
    enabled: isReplica && TOKEN.length >= 16,
    remote: REMOTE || null,
    last_sync_at: getState(isReplica ? 'last_sync_at' : 'last_peer_sync_at'),
    pending: isReplica ? db.prepare('SELECT COUNT(*) AS n FROM sync_meta WHERE seq > ?').get(pushSeq).n : 0,
  };
}

let running = false;
export async function runSync() {
  if (!isReplica) throw new Error('Sync runs from the laptop copy (SYNC_REMOTE_URL is not set on this server)');
  if (TOKEN.length < 16) throw new Error('SYNC_TOKEN must be set (at least 16 characters) on both servers');
  if (running) throw new Error('A sync is already running');
  running = true;
  try {
    const changes = exportChanges(Number(getState('push_seq', 0)));
    let res;
    try {
      res = await fetch(`${REMOTE}/api/sync/exchange`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ since: Number(getState('pull_seq', 0)), changes }),
        signal: AbortSignal.timeout(120_000),
      });
    } catch (e) {
      throw new Error(`Cannot reach the main server at ${REMOTE}. Connect to the intranet and try again. (${e.cause?.code || e.message})`);
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Main server: ${body.error || res.statusText}`);
    const local = applyChanges(body.changes ?? []);
    setState('push_seq', maxSeq());
    setState('pull_seq', body.seq);
    setState('last_sync_at', new Date().toISOString());
    return {
      sent: changes.length,
      received: body.changes?.length ?? 0,
      updated_remote: body.applied,
      updated_local: local.applied,
      skipped: [...(body.skipped ?? []).map((s) => `Main server – ${s}`), ...local.skipped.map((s) => `This laptop – ${s}`)],
    };
  } finally {
    running = false;
  }
}
