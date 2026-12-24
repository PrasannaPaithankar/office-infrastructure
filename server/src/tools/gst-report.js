import { db } from '../db.js';

/** Per-client GSTR-1 / GSTR-3B status for one return period, from the gst_filings cache. */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const RETURNS = [{ key: 'gstr1', type: 'GSTR1' }, { key: 'gstr3b', type: 'GSTR3B' }];
const ORDER = { not_filed: 0, not_checked: 1, filed: 2 };

/** `YYYY-MM` → period info. Defaults to last month: a month's returns are due during the next month. */
export function returnPeriod(key) {
  let [y, m] = /^\d{4}-(0[1-9]|1[0-2])$/.test(key ?? '') ? key.split('-').map(Number) : [];
  if (!y) {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - 1);
    [y, m] = [d.getFullYear(), d.getMonth() + 1];
  }
  const fy = String(m >= 4 ? y : y - 1);
  return { key: `${y}-${String(m).padStart(2, '0')}`, month: MONTHS[m - 1], label: `${MONTHS[m - 1]} ${y}`, fy, fy_label: `${fy}-${Number(fy) + 1}` };
}

const norm = (s) => String(s ?? '').replace(/[^a-z0-9]/gi, '').toUpperCase();

function returnStatus(rows, type, month) {
  const r = rows.find((x) => norm(x.rtntype) === type && String(x.taxp ?? '').toLowerCase().includes(month.toLowerCase()));
  if (!r) return { filed: false, status: 'Not filed' };
  return { filed: String(r.status).toLowerCase() === 'filed', status: r.status || 'Unknown', dof: r.dof || null };
}

/** Active clients with a GSTIN, sorted not filed → not checked → filed, then operator and name. */
export function gstReport(periodKey, meId = null) {
  const period = returnPeriod(periodKey);
  const clients = db.prepare(`SELECT c.id, c.name, c.gstin, c.email, c.phone, c.operator_id, o.name AS operator_name,
      o.email AS operator_email, o.phone AS operator_phone,
      (c.operator_id = ? OR EXISTS (SELECT 1 FROM client_requests cr WHERE cr.client_id = c.id AND cr.operator_id = ?)) AS mine,
      (SELECT MAX(sent_at) FROM client_emails ce WHERE ce.client_id = c.id) AS emailed_at,
      g.rows, g.fetched_at
    FROM clients c JOIN operators o ON o.id = c.operator_id
    LEFT JOIN gst_filings g ON g.gstin = c.gstin AND g.fy = ?
    WHERE c.active = 1 AND c.gstin != ''`).all(meId, meId, period.fy);

  const rows = clients.map(({ rows: json, ...c }) => {
    if (!json) return { ...c, state: 'not_checked', gstr1: null, gstr3b: null };
    const filings = JSON.parse(json);
    const st = Object.fromEntries(RETURNS.map((r) => [r.key, returnStatus(filings, r.type, period.month)]));
    return { ...c, state: RETURNS.every((r) => st[r.key].filed) ? 'filed' : 'not_filed', ...st };
  });
  rows.sort((a, b) => ORDER[a.state] - ORDER[b.state] || a.operator_name.localeCompare(b.operator_name) || a.name.localeCompare(b.name));
  return { period, rows };
}

/** Counts per operator id plus totals, for admin analytics. */
export function gstSummary(periodKey) {
  const { period, rows } = gstReport(periodKey);
  const blank = () => ({ clients: 0, filed: 0, not_filed: 0, not_checked: 0 });
  const totals = blank();
  const byOperator = {};
  let checked = null;
  for (const r of rows) {
    for (const s of [totals, (byOperator[r.operator_id] ??= blank())]) {
      s.clients++;
      s[r.state]++;
    }
    if (r.fetched_at && (!checked || r.fetched_at > checked)) checked = r.fetched_at;
  }
  return { period, totals, operators: byOperator, last_checked: checked };
}
