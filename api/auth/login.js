import { OAuth2Client } from 'google-auth-library';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    return res.status(500).json({ error: 'Google OAuth credentials not configured' });
  }

  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const proto =
    req.headers['x-forwarded-proto'] ||
    (host && host.includes('localhost') ? 'http' : 'https');

  const redirectUri = `${proto}://${host}/api/auth/callback`;

  const oauth2client = new OAuth2Client(clientId, clientSecret, redirectUri);

  const authUrl = oauth2client.generateAuthUrl({
    access_type: 'online',
    scope: ['openid', 'email', 'profile'],
    prompt: 'select_account'
  });

  return res.redirect(authUrl);
}