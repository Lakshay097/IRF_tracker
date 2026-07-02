// lib/session-store.js
//
// In-memory opaque session store. Replaces the old scheme where the cookie
// itself contained the signed session payload. Now the cookie is only a
// random lookup key; the real session data lives here, server-side.
//
// NOTE: this is a single-process in-memory Map. Sessions do not survive a
// server restart and will not be shared across multiple server instances.
// If this app is ever load-balanced across more than one instance, or needs
// sessions to survive redeploys, swap this module out for Redis or a
// database-backed store without changing the exported function signatures
// (createSession / getSession / deleteSession), so nothing else needs to change.

import crypto from 'crypto';

const store = new Map();
const SWEEP_INTERVAL_MS = 15 * 60 * 1000;

function sweep() {
  const now = Date.now();
  for (const [id, session] of store.entries()) {
    if (!session.exp || now > session.exp) {
      store.delete(id);
    }
  }
}

const sweepTimer = setInterval(sweep, SWEEP_INTERVAL_MS);
if (typeof sweepTimer.unref === 'function') {
  sweepTimer.unref();
}

export function createSession(data) {
  const id = crypto.randomBytes(32).toString('base64url');
  store.set(id, { ...data });
  return id;
}

export function getSession(id) {
  if (!id || typeof id !== 'string') return null;
  const session = store.get(id);
  if (!session) return null;
  if (!session.exp || Date.now() > session.exp) {
    store.delete(id);
    return null;
  }
  return session;
}

export function deleteSession(id) {
  if (!id) return;
  store.delete(id);
}

export function sessionCount() {
  return store.size;
}
