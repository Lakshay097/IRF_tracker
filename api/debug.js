import crypto from 'crypto';

const COOKIE_NAME = 'pw_session';
const JOTFORM_BASE = 'https://pw.jotform.com/API';

function parseCookies(req) {
  const cookieHeader = req.headers.cookie || '';
  return Object.fromEntries(
    cookieHeader.split(';').map(v => v.trim()).filter(Boolean).map(v => {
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
    const expectedSig = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
    if (sig !== expectedSig) return null;
    const json = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!json?.email || !json?.exp) return null;
    if (Date.now() > json.exp) return null;
    if (!String(json.email).toLowerCase().endsWith('@pw.live')) return null;
    return json;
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
    if (!session) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const apiKey = process.env.JOTFORM_API_KEY;
    const formId = process.env.JOTFORM_FORM_ID;

    const env = {
      JOTFORM_API_KEY: Boolean(apiKey),
      JOTFORM_FORM_ID: Boolean(formId),
      GOOGLE_CLIENT_ID: Boolean(process.env.GOOGLE_CLIENT_ID),
      GOOGLE_CLIENT_SECRET: Boolean(process.env.GOOGLE_CLIENT_SECRET),
      SESSION_SECRET: Boolean(process.env.SESSION_SECRET),
      NODE_ENV: process.env.NODE_ENV || null,
      PORT: process.env.PORT || null,
    };

    let jotform = { configured: Boolean(apiKey && formId), reachable: null, formTitle: null };
    if (apiKey && formId) {
      try {
        const url = `${JOTFORM_BASE}/form/${encodeURIComponent(formId)}?apiKey=${encodeURIComponent(apiKey)}`;
        const response = await fetch(url);
        jotform.reachable = response.ok;
        if (response.ok) {
          const data = await response.json();
          jotform.formTitle = data?.content?.title || null;
        }
      } catch {
        jotform.reachable = false;
      }
    }

    return res.status(200).json({
      ok: true,
      user: session.email,
      env,
      jotform,
      nodeVersion: process.version,
    });
  } catch (err) {
    return res.status(500).json({ error: err?.message || 'Internal server error' });
  }
}
