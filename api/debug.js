// api/debug.js
import { verifySessionToken, COOKIE_NAME, parseCookies, extractDeviceFingerprint } from '../lib/session.js';

const DEBUG_ENABLED = process.env.DEBUG_ENABLED === 'true';

// Admin allowlist — populate via env var (comma-separated emails)
const ADMIN_EMAILS = new Set(
  (process.env.ADMIN_EMAILS || '').split(',').map(e => e.trim().toLowerCase()).filter(Boolean)
);

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // FIX M-04: disabled entirely in production unless DEBUG_ENABLED=true
  if (!DEBUG_ENABLED) {
    return res.status(404).json({ error: 'Not found' });
  }

  const cookies = parseCookies(req);
  const deviceFingerprint = extractDeviceFingerprint(req);
  const session = verifySessionToken(cookies[COOKIE_NAME], deviceFingerprint, req);
  if (!session) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  // FIX M-04: further gate to admin role — ordinary employees must not see this
  if (!ADMIN_EMAILS.has(session.email.toLowerCase())) {
    return res.status(403).json({ error: 'Forbidden' });
  }

  const JOTFORM_API_KEY = process.env.JOTFORM_API_KEY;
  const JOTFORM_FORM_ID = process.env.JOTFORM_FORM_ID;

  // Check JotForm reachability without leaking the key value
  let jotform = { configured: false, reachable: null };
  if (JOTFORM_API_KEY && JOTFORM_FORM_ID) {
    jotform.configured = true;
    try {
      const url = new URL(`https://pw.jotform.com/API/form/${JOTFORM_FORM_ID}`);
      // FIX L-05: Send JotForm API key in headers instead of URL query parameter
      const probe = await fetch(url.toString(), {
        method: 'HEAD',
        headers: { 'APIKEY': JOTFORM_API_KEY }
      });
      jotform.reachable = probe.ok;
    } catch {
      jotform.reachable = false;
    }
  }

  const env = {
    NODE_ENV:          process.env.NODE_ENV        || 'not set',
    SESSION_SECRET:    process.env.SESSION_SECRET   ? 'set' : 'missing',
    GOOGLE_CLIENT_ID:  process.env.GOOGLE_CLIENT_ID ? 'set' : 'missing',
    APP_BASE_URL:      process.env.APP_BASE_URL     ? 'set' : 'missing',
    JOTFORM_API_KEY:   JOTFORM_API_KEY              ? 'set' : 'missing',
    JOTFORM_FORM_ID:   JOTFORM_FORM_ID              ? 'set' : 'missing',
  };

  return res.status(200).json({
    ok:   true,
    user: session.email,
    env,
    jotform,
    // FIX M-04: do not expose process.version or other runtime fingerprinting data
  });
}