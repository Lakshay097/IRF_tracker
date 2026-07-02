// api/auth/login.js
import crypto from 'crypto';
import { OAuth2Client } from 'google-auth-library';
import { getRedirectUri } from '../../lib/oauthConfig.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const clientId     = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    return res.status(500).json({ error: 'Google OAuth credentials not configured' });
  }

  const redirectUri = getRedirectUri();

  // FIX M-02: generate state, nonce, and PKCE verifier to prevent CSRF & auth-code injection
  const state = crypto.randomBytes(16).toString('base64url');
  const nonce = crypto.randomBytes(16).toString('base64url');
  const codeVerifier = crypto.randomBytes(32).toString('base64url');

  // Compute PKCE code challenge (S256 method)
  const challenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');

  // Store state, nonce, and code verifier in short-lived HttpOnly cookies with Path=/
  res.setHeader('Set-Cookie', [
    `oauth_state=${state}; Max-Age=600; HttpOnly; Secure; SameSite=Lax; Path=/`,
    `oauth_nonce=${nonce}; Max-Age=600; HttpOnly; Secure; SameSite=Lax; Path=/`,
    `oauth_code_verifier=${codeVerifier}; Max-Age=600; HttpOnly; Secure; SameSite=Lax; Path=/`,
  ]);

  const oauth2Client = new OAuth2Client(clientId, clientSecret, redirectUri);

  const authUrl = oauth2Client.generateAuthUrl({
    access_type: 'online',
    scope:       ['openid', 'email', 'profile'],
    prompt:      'select_account',
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });

  return res.redirect(authUrl);
}