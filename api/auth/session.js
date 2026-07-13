// api/auth/session.js
import { parseCookies, verifySessionToken, COOKIE_NAME, extractDeviceFingerprint } from '../../lib/session.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const cookies = parseCookies(req);
    const deviceFingerprint = extractDeviceFingerprint(req);
    const session = verifySessionToken(cookies[COOKIE_NAME], deviceFingerprint, req);
    if (session) {
      return res.status(200).json({
        authenticated: true,
        email: session.email,
        name: session.name,
        picture: session.picture
      });
    }
    return res.status(200).json({ authenticated: false });
  } catch (err) {
    // FIX L-01: do not reflect err.message to the client — it may contain internal details
    console.error('[session] error:', err?.message);
    return res.status(500).json({ error: 'Internal server error' });
  }
}