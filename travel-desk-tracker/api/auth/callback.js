// api/auth/callback.js
import { OAuth2Client } from 'google-auth-library';
import { getRedirectUri } from '../../lib/oauthConfig.js';
import { timingSafeEqual, parseCookies } from '../../lib/session.js';
import { createSession } from '../../lib/session-store.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  const { code, state: returnedState } = req.query;
  if (!code) {
    return res.redirect('/?auth_error=no_code');
  }
  // FIX M-02: validate OAuth state to prevent CSRF / authorization-code injection
  const cookies       = parseCookies(req);
  const expectedState = cookies['oauth_state'];
  const expectedNonce = cookies['oauth_nonce'];
  const expectedVerifier = cookies['oauth_code_verifier'];
  if (!expectedState || !returnedState || !timingSafeEqual(returnedState, expectedState)) {
    return res.redirect('/?auth_error=invalid_state');
  }
  const clientId     = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return res.status(500).json({ error: 'Google OAuth credentials not configured' });
  }
  // FIX M-03: derive redirect URI from server config, never from request headers
  const redirectUri = getRedirectUri();
  const oauth2Client = new OAuth2Client(clientId, clientSecret, redirectUri);
  try {
    const { tokens } = await oauth2Client.getToken({
      code,
      redirect_uri: redirectUri,
      codeVerifier: expectedVerifier, // pass the PKCE verifier (M-02)
    });
    const ticket = await oauth2Client.verifyIdToken({
      idToken:  tokens.id_token,
      audience: clientId,
    });
    const payload = ticket.getPayload() || {};
    const { email, email_verified, picture, name, nonce: tokenNonce } = payload;
    // FIX M-02: verify nonce from ID token matches the one we stored in the cookie
    if (!expectedNonce || !tokenNonce || !timingSafeEqual(tokenNonce, expectedNonce)) {
      return res.redirect('/?auth_error=invalid_nonce');
    }
    if (!email_verified || !String(email).toLowerCase().endsWith('@pw.live')) {
      return res.redirect('/?auth_error=unauthorized_domain');
    }
    // FIX H-01/H-03: opaque server-side session instead of a self-contained token.
    // The cookie is now just a random lookup key; no PII is stored in it, and
    // logout can actually delete the record server-side (see api/auth/logout.js).
    const exp       = Date.now() + 24 * 60 * 60 * 1000;
    const sessionId = createSession({ email, name, picture, exp });
    res.setHeader('Set-Cookie', [
      'oauth_state=; Max-Age=0; HttpOnly; Secure; SameSite=Lax; Path=/',
      'oauth_nonce=; Max-Age=0; HttpOnly; Secure; SameSite=Lax; Path=/',
      'oauth_code_verifier=; Max-Age=0; HttpOnly; Secure; SameSite=Lax; Path=/',
      `pw_session=${sessionId}; Path=/; Max-Age=${24 * 60 * 60}; HttpOnly; Secure; SameSite=Lax`,
    ]);
    return res.redirect('/');
  } catch (err) {
    // Do NOT log err or tokens to avoid leaking token details (L-03)
    console.error('[callback] token exchange failed:', err?.message ?? 'unknown');
    console.error('[callback] full error:', JSON.stringify(err?.response?.data || err, null, 2));
    return res.redirect('/?auth_error=token_failed');
  }
}
