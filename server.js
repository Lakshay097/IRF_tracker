import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import lookupHandler from './api/lookup.js';
import loginHandler from './api/auth/login.js';
import callbackHandler from './api/auth/callback.js';
import logoutHandler from './api/auth/logout.js';
import sessionHandler from './api/auth/session.js';
import refreshHandler from './api/auth/refresh.js';
import debugHandler from './api/debug.js'; // FIX: was referenced but never imported (M-04)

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
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,  // 15 minutes
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later' },
});

const lookupLimiter = rateLimit({
  windowMs: 60 * 1000,  // 1 minute
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
});

app.use('/api/auth', authLimiter);

// Health check — no auth, static 200
app.get('/health', (_req, res) => {
  res.status(200).json({ status: 'ok' });
});

// Auth routes (rate-limited via app.use)
app.get('/api/auth/login',    (req, res) => loginHandler(req, res));
app.get('/api/auth/callback', (req, res) => callbackHandler(req, res));
app.get('/api/auth/logout',               (req, res) => logoutHandler(req, res));
app.get('/api/auth/session',              (req, res) => sessionHandler(req, res));
app.post('/api/auth/refresh',             (req, res) => refreshHandler(req, res));

// JotForm lookup (rate-limited)
app.get('/api/lookup', lookupLimiter, (req, res) => lookupHandler(req, res));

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
});