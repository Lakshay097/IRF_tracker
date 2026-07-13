// api/auth/logout.js
import { parseCookies, COOKIE_NAME, REFRESH_COOKIE_NAME } from '../../lib/session.js';
import { deleteSession } from '../../lib/session-store.js';

export default async function handler(req, res) {
  const cookies = parseCookies(req);
  const sessionId = cookies[COOKIE_NAME];
  if (sessionId) {
    deleteSession(sessionId);
  }
  res.setHeader('Set-Cookie', [
    'pw_session=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax',
    'pw_refresh=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax',
  ]);
  return res.redirect('/');
}
