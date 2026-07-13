import crypto from 'crypto';
import { getSession } from './session-store.js';

export const COOKIE_NAME = 'pw_session';
export const REFRESH_COOKIE_NAME = 'pw_refresh';

export function parseCookies(req) {
  const cookieHeader = req.headers.cookie || '';
  return Object.fromEntries(
    cookieHeader.split(';').map(v => v.trim()).filter(Boolean).map(v => {
      const i = v.indexOf('=');
      return [decodeURIComponent(v.slice(0, i)), decodeURIComponent(v.slice(i + 1))];
    })
  );
}

export function timingSafeEqual(a, b) {
  const ba = Buffer.from(String(a ?? ''), 'utf8');
  const bb = Buffer.from(String(b ?? ''), 'utf8');
  if (ba.length !== bb.length) {
    crypto.timingSafeEqual(ba, ba);  // prevent short-circuit timing leak
    return false;
  }
  return crypto.timingSafeEqual(ba, bb);
}

export function verifySessionToken(token, deviceFingerprint = null, req = null) {
  if (!token || typeof token !== 'string') return null;
  const session = getSession(token, deviceFingerprint, req);
  if (!session) return null;
  if (!session.email || !session.email.endsWith('@pw.live')) return null;
  return session;
}

export function extractDeviceFingerprint(req) {
  const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || 
             req.headers['x-real-ip'] || 
             req.connection?.remoteAddress || 
             req.socket?.remoteAddress ||
             req.ip;
  const userAgent = req.headers['user-agent'] || '';
  return { ip, userAgent };
}
