import crypto from 'crypto';
import { OAuth2Client } from 'google-auth-library';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const code = req.query.code;
  if (!code) {
    return res.redirect('/?auth_error=no_code');
  }

  const clientid = process.env.GOOGLE_CLIENT_ID;
  const clientsecret = process.env.GOOGLE_CLIENT_SECRET;

  if (!clientid || !clientsecret) {
    return res.status(500).json({ error: 'Google OAuth credentials not configured' });
  }

  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const proto =
    req.headers['x-forwarded-proto'] ||
    (host && host.includes('localhost') ? 'http' : 'https');

  const redirectUri = `${proto}://${host}/api/auth/callback`;

  const oauth2client = new OAuth2Client(clientid, clientsecret, redirectUri);

  try {
    const { tokens } = await oauth2client.getToken({
      code,
      redirect_uri: redirectUri
    });

    const ticket = await oauth2client.verifyIdToken({
      idToken: tokens.id_token,
      audience: clientid
    });

    const payload = ticket.getPayload() || {};
    const { email, email_verified, picture, name } = payload;

    if (!email_verified || !String(email).toLowerCase().endsWith('@pw.live')) {
      return res.redirect('/?auth_error=unauthorized_domain');
    }

    const secret = process.env.SESSION_SECRET;
    if (!secret) {
      return res.redirect('/?auth_error=server_error');
    }

    const exp = Date.now() + 24 * 60 * 60 * 1000;
    const sessionPayload = { email, name, picture, exp };
    const payloadB64 = Buffer.from(JSON.stringify(sessionPayload)).toString('base64url');
    const sig = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
    const token = `${payloadB64}.${sig}`;

    res.setHeader(
      'Set-Cookie',
      `pw_session=${token}; Path=/; Max-Age=${24 * 60 * 60}; HttpOnly; Secure; SameSite=Lax`
    );

    return res.redirect('/');
  } catch (err) {
    console.error(err);
    return res.redirect('/?auth_error=token_failed');
  }
}