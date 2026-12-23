import ExcelJS from 'exceljs';
import { parse as parseCsv } from 'csv-parse/sync';

const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

function cellText(v) {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('text' in v) return String(v.text);
    if ('result' in v) return String(v.result ?? '');
    if (Array.isArray(v.richText)) return v.richText.map((r) => r.text).join('');
  }
  return String(v).trim();
}

/** Returns an array of row objects keyed by the original header names. */
export async function readSheet(buffer, filename) {
  if (/\.csv$/i.test(filename)) {
    return parseCsv(buffer, { columns: true, skip_empty_lines: true, trim: true, bom: true });
  }
  if (!/\.xlsx$/i.test(filename)) throw new Error('Only .csv and .xlsx files are supported');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = wb.worksheets[0];
  if (!ws) return [];
  const headers = [];
  ws.getRow(1).eachCell({ includeEmpty: true }, (c, i) => (headers[i] = cellText(c.value)));
  const rows = [];
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const obj = {};
    headers.forEach((h, i) => h && (obj[h] = cellText(row.getCell(i).value)));
    if (Object.values(obj).some(Boolean)) rows.push(obj);
  });
  return rows;
}

export function findColumn(headers, candidates) {
  const wanted = candidates.map(norm);
  return headers.find((h) => wanted.includes(norm(h)));
}

export const CLIENT_COLS = ['client name', 'client', 'customer', 'customer name'];
export const OPERATOR_COLS = ['operator', 'operator username', 'operator email', 'operator name', 'username', 'assigned operator', 'assigned to'];
export const REQUEST_COLS = ['requests', 'request', 'request types', 'services', 'service', 'tasks', 'requirements'];
