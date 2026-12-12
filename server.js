import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import lookupHandler from './api/lookup.js';
import pendingHandler, { pendingStreamHandler } from './api/pending.js';
import requestsHandler, { requestsStreamHandler, startBoardWarmer } from './api/requests.js';
import debugHandler from './api/debug.js'; // FIX: was referenced but never imported (M-04)
import { cancelScan } from './lib/scans.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

const PORT = process.env.PORT || 3000;

app.use((req, res, next) => {
  res.setHeader('Permissions-Policy', 'geolocation=(), camera=(), microphone=()');
  next();
});


app.use(express.json());
app.set('trust proxy', 1); // required — ALB sits in front on Vibecraft

// FIX M-05: Add security headers via helmet
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", 'https://fonts.googleapis.com', "'unsafe-inline'"],
      fontSrc: ["'self'", 'https://fonts.gstatic.com'],
      imgSrc: ["'self'", 'data:', 'https:'],
      connectSrc: ["'self'"],
      frameAncestors: ["'none'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      scriptSrcAttr: ["'none'"],
      upgradeInsecureRequests: [],
    },
  },
  hsts: { 
    maxAge: 31536000, 
    includeSubDomains: true, 
    preload: true 
  },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
}));

// FIX M-06: Rate limiters
const lookupLimiter = rateLimit({
  windowMs: 60 * 1000,  // 1 minute
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
});

// Health check — static 200
app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

// JotForm lookup (rate-limited)
app.get('/api/lookup', lookupLimiter, (req, res) => lookupHandler(req, res));

// Requests pending on / expired on an approver email (heavier scan, tighter limit)
const pendingLimiter = rateLimit({
  windowMs: 60 * 1000,  // 1 minute
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
});

app.get('/api/pending', pendingLimiter, (req, res) => pendingHandler(req, res));
app.get('/api/pending/stream', pendingLimiter, (req, res) => pendingStreamHandler(req, res));

// Request board — the whole range in one call (JotForm is the system of record;
// this read-only endpoint just mirrors it)
const requestsLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
});
app.get('/api/requests', requestsLimiter, (req, res) => requestsHandler(req, res));
app.get('/api/requests/stream', requestsLimiter, (req, res) => requestsStreamHandler(req, res));

// Stop button: the UI tags board/pending scans with a scanId and aborts an
// in-flight one here. Idempotent and safe to call for unknown ids.
app.post('/api/scans/:scanId/cancel', (req, res) => {
  res.json({ cancelled: cancelScan(req.params.scanId) });
});

// FIX M-04: Debug endpoint — disabled in production; only available when DEBUG_ENABLED=true
if (process.env.DEBUG_ENABLED === 'true') {
  app.get('/api/debug', (req, res) => debugHandler(req, res));
} else {
  app.get('/api/debug', (_req, res) => res.status(404).end());
}

// Serve frontend
app.use(express.static(path.join(__dirname, 'public'))); // FIX L-02: serve from /public, not repo root
app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running on 0.0.0.0:${PORT}`);
  startBoardWarmer();
});