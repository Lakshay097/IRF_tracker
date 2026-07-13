// api/auth/callback.js
import { OAuth2Client } from 'google-auth-library';
import { getRedirectUri } from '../../lib/oauthConfig.js';
import { timingSafeEqual, parseCookies, extractDeviceFingerprint } from '../../lib/session.js';
import { createSession, detectConcurrentSessions, isAccountLocked, clearFailedAttempts } from '../../lib/session-store.js';
import { logFailedAuthentication } from '../../lib/security-logger.js';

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
    
    // FIX: Check account lockout status
    const lockoutStatus = isAccountLocked(email);
    if (lockoutStatus.locked) {
      console.warn('[security] login attempt while locked:', email);
      return res.redirect('/?auth_error=account_locked');
    }
    // FIX H-01/H-03: opaque server-side session instead of a self-contained token.
    // The cookie is now just a random lookup key; no PII is stored in it, and
    // logout can actually delete the record server-side (see api/auth/logout.js).
    // FIX H-04: bind session to device fingerprint (IP + user agent) to prevent session hijacking
    const deviceFingerprint = extractDeviceFingerprint(req);
    const exp       = Date.now() + 24 * 60 * 60 * 1000;
    const { sessionId, refreshToken } = createSession({ email, name, picture, exp }, deviceFingerprint);
    
    // FIX H-04: detect and invalidate concurrent sessions from different devices
    detectConcurrentSessions(email, sessionId, 2, req);
    
    // Clear failed attempts on successful login
    clearFailedAttempts(email);
    res.setHeader('Set-Cookie', [
      'oauth_state=; Max-Age=0; HttpOnly; Secure; SameSite=Lax; Path=/',
      'oauth_nonce=; Max-Age=0; HttpOnly; Secure; SameSite=Lax; Path=/',
      'oauth_code_verifier=; Max-Age=0; HttpOnly; Secure; SameSite=Lax; Path=/',
      `pw_session=${sessionId}; Path=/; Max-Age=${24 * 60 * 60}; HttpOnly; Secure; SameSite=Lax`,
      `pw_refresh=${refreshToken}; Path=/; Max-Age=${7 * 24 * 60 * 60}; HttpOnly; Secure; SameSite=Lax`,
    ]);
    return res.redirect('/');
  } catch (err) {
    // Record failed attempt for security monitoring
    // Note: We can't get email from failed OAuth, but we log the attempt
    console.error('[callback] token exchange failed:', err?.message ?? 'unknown');
    console.error('[callback] full error:', JSON.stringify(err?.response?.data || err, null, 2));
    return res.redirect('/?auth_error=token_failed');
  }
}
