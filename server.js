import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';

import lookupHandler from './api/lookup.js';
import debugHandler from './api/debug.js';
import loginHandler from './api/auth/login.js';
import callbackHandler from './api/auth/callback.js';
import logoutHandler from './api/auth/logout.js';
import sessionHandler from './api/auth/session.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.set('trust proxy', 1); // required — ALB sits in front on Vibecraft

// Health check — no auth, static 200
app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

// Auth routes
app.get('/api/auth/login',    (req, res) => loginHandler(req, res));
app.get('/api/auth/callback', (req, res) => callbackHandler(req, res));
app.get('/api/auth/logout',   (req, res) => logoutHandler(req, res));
app.get('/api/auth/session',  (req, res) => sessionHandler(req, res));

// JotForm lookup
app.get('/api/lookup', (req, res) => lookupHandler(req, res));

// Debug endpoint
app.get('/api/debug', (req, res) => debugHandler(req, res));

// Serve frontend
app.use(express.static(__dirname));
app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running on 0.0.0.0:${PORT}`);
});