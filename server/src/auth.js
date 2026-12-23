import crypto from 'node:crypto';
import { db } from './db.js';

const TTL_MS = 12 * 60 * 60 * 1000;
const secret = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const COOKIES = { admin: 'notif_admin', operator: 'notif_operator' };

const sign = (v) => crypto.createHmac('sha256', secret).update(v).digest('base64url');

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('base64url');
  return `scrypt$${salt}$${crypto.scryptSync(password, salt, 64).toString('base64url')}`;
}

function verifyPassword(password, stored) {
  const [, salt, hash] = String(stored).split('$');
  if (!salt || !hash) return false;
  return safeEqual(crypto.scryptSync(password, salt, 64).toString('base64url'), hash);
}

function readCookie(req, name) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

/** Token format: <subject>.<expiresAt>.<signature> */
function readSession(req, role) {
  const token = readCookie(req, COOKIES[role]);
  if (!token) return null;
  const [sub, exp, sig] = token.split('.');
  if (!sub || !exp || !sig || !safeEqual(sig, sign(`${role}.${sub}.${exp}`)) || Number(exp) < Date.now()) return null;
  return sub;
}

const cookieOpts = () => ({ httpOnly: true, sameSite: 'lax', secure: process.env.COOKIE_SECURE === 'true', path: '/' });

function startSession(res, role, sub) {
  const exp = String(Date.now() + TTL_MS);
  res.cookie(COOKIES[role], `${sub}.${exp}.${sign(`${role}.${sub}.${exp}`)}`, { ...cookieOpts(), maxAge: TTL_MS });
}

const endSession = (role) => (_req, res) => {
  res.clearCookie(COOKIES[role], cookieOpts());
  res.json({ ok: true });
};

// ---- Admin ----
export function adminLogin(req, res) {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected) return res.status(500).json({ error: 'ADMIN_PASSWORD is not configured' });
  if (!safeEqual(req.body?.password ?? '', expected)) return res.status(401).json({ error: 'Invalid password' });
  startSession(res, 'admin', 'admin');
  res.json({ ok: true });
}
export const adminLogout = endSession('admin');
export const adminMe = (req, res) => res.json({ authenticated: readSession(req, 'admin') === 'admin' });
export function requireAdmin(req, res, next) {
  if (readSession(req, 'admin') === 'admin') return next();
  res.status(401).json({ error: 'Unauthorized' });
}

// ---- Operator ----
const publicOperator = (o) => ({ id: o.id, name: o.name, username: o.username, email: o.email });
const findActiveOperator = (id) => db.prepare('SELECT * FROM operators WHERE id = ? AND active = 1').get(id);

export function operatorLogin(req, res) {
  const username = String(req.body?.username ?? '').trim();
  const op = db.prepare('SELECT * FROM operators WHERE username = ? AND active = 1').get(username);
  if (!op || !verifyPassword(String(req.body?.password ?? ''), op.password_hash)) {
    return res.status(401).json({ error: 'Invalid username or password' });
  }
  startSession(res, 'operator', String(op.id));
  res.json(publicOperator(op));
}
export const operatorLogout = endSession('operator');
export function operatorMe(req, res) {
  const id = readSession(req, 'operator');
  const op = id && findActiveOperator(id);
  res.json(op ? { authenticated: true, operator: publicOperator(op) } : { authenticated: false });
}
export function requireOperator(req, res, next) {
  const id = readSession(req, 'operator');
  const op = id && findActiveOperator(id);
  if (!op) return res.status(401).json({ error: 'Unauthorized' });
  req.operator = op;
  next();
}
