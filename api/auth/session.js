// /api/auth/session.js
import crypto from 'crypto';

const COOKIE_NAME = 'pw_session';

function parseCookies(req) {
  const cookieHeader = req.headers.cookie || '';
  return Object.fromEntries(
    cookieHeader
      .split(';')
      .map(v => v.trim())
      .filter(Boolean)
      .map(v => {
        const i = v.indexOf('=');
        return [decodeURIComponent(v.slice(0, i)), decodeURIComponent(v.slice(i + 1))];
      })
  );
}

function verifySessionToken(token) {
  try {
    if (!token) return null;

    const secret = process.env.SESSION_SECRET;
    if (!secret) throw new Error('SESSION_SECRET is not configured');

    const [payloadB64, sig] = token.split('.');
    if (!payloadB64 || !sig) return null;

    const expectedSig = crypto
      .createHmac('sha256', secret)
      .update(payloadB64)
      .digest('base64url');

    if (sig !== expectedSig) return null;

    const json = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));

    if (!json?.email || !json?.exp) return null;
    if (Date.now() > json.exp) return null;
    if (!String(json.email).toLowerCase().endsWith('@pw.live')) return null;

    return { authenticated: true, email: json.email, name: json.name, picture: json.picture };
  } catch {
    return null;
  }
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const cookies = parseCookies(req);
    const session = verifySessionToken(cookies[COOKIE_NAME]);
    return res.status(200).json(session || { authenticated: false });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Internal server error' });
  }
}