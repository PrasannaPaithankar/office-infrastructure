import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { adminLogin, adminLogout, adminMe } from './auth.js';
import adminRoutes from './routes/admin.js';
import operatorRoutes from './routes/operator.js';
import tools from './tools/index.js';
import { startScheduler } from './scheduler.js';
import { isReplica, syncHub } from './sync.js';

const app = express();
app.set('trust proxy', true);
app.use('/api/sync', syncHub);
app.use(express.json());

app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.post('/api/auth/login', adminLogin);
app.post('/api/auth/logout', adminLogout);
app.get('/api/auth/me', adminMe);
app.use('/api/admin', adminRoutes);
app.use('/api/operator', operatorRoutes);
app.use('/api/tools', tools);
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

// ---- SPA ----
const webDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), process.env.WEB_DIST || '../../web/dist');
if (fs.existsSync(webDist)) {
  app.use(express.static(webDist));
  app.get('/{*splat}', (_req, res) => res.sendFile(path.join(webDist, 'index.html')));
}

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: err.message || 'Server error' });
});

const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '127.0.0.1';
app.listen(port, host, () => {
  console.log(`Notif listening on http://${host}:${port}`);
  // A laptop copy never starts/ends tasks itself; the main server does, and the result syncs back.
  if (isReplica) console.log(`Laptop copy: scheduler off, syncs with ${process.env.SYNC_REMOTE_URL}`);
  else startScheduler();
});
