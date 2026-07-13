// api/auth/refresh.js
import { parseCookies, COOKIE_NAME, REFRESH_COOKIE_NAME, extractDeviceFingerprint } from '../../lib/session.js';
import { getSession, rotateSessionId } from '../../lib/session-store.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const cookies = parseCookies(req);
    const sessionId = cookies[COOKIE_NAME];
    const refreshToken = cookies[REFRESH_COOKIE_NAME];
    
    if (!sessionId || !refreshToken) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const deviceFingerprint = extractDeviceFingerprint(req);
    const session = getSession(sessionId, deviceFingerprint);
    
    if (!session || session.refreshToken !== refreshToken) {
      return res.status(401).json({ error: 'Invalid session or refresh token' });
    }

    // Rotate session ID to prevent session fixation
    const newSessionId = rotateSessionId(sessionId);
    
    if (!newSessionId) {
      return res.status(500).json({ error: 'Failed to rotate session' });
    }

    // Set new session cookie with rotated ID
    res.setHeader('Set-Cookie', [
      `pw_session=${newSessionId}; Path=/; Max-Age=${24 * 60 * 60}; HttpOnly; Secure; SameSite=Lax`,
    ]);

    return res.status(200).json({ 
      success: true,
      message: 'Session refreshed successfully'
    });
  } catch (err) {
    console.error('[refresh] error:', err?.message);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
