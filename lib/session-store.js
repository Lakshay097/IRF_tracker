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
import { logSessionHijackAttempt, logConcurrentSessionInvalidation, logAccountLockout } from './security-logger.js';

const store = new Map();
const failedAttempts = new Map(); // Track failed login attempts by email
const SWEEP_INTERVAL_MS = 15 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes

function sweep() {
  const now = Date.now();
  for (const [id, session] of store.entries()) {
    if (!session.exp || now > session.exp) {
      store.delete(id);
    }
  }
  // Clean up expired lockouts
  for (const [email, data] of failedAttempts.entries()) {
    if (now > data.lockedUntil) {
      failedAttempts.delete(email);
    }
  }
}

const sweepTimer = setInterval(sweep, SWEEP_INTERVAL_MS);
if (typeof sweepTimer.unref === 'function') {
  sweepTimer.unref();
}

export function createSession(data, deviceFingerprint) {
  const id = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  const refreshToken = crypto.randomBytes(32).toString('base64url');
  store.set(id, { 
    ...data, 
    deviceFingerprint,
    refreshToken,
    createdAt: now,
    lastSeenAt: now,
    lastSeenIp: deviceFingerprint?.ip
  });
  return { sessionId: id, refreshToken };
}

export function getSession(id, currentDeviceFingerprint = null, req = null) {
  if (!id || typeof id !== 'string') return null;
  const session = store.get(id);
  if (!session) return null;
  if (!session.exp || Date.now() > session.exp) {
    store.delete(id);
    return null;
  }
  // Validate device fingerprint if provided and session has one
  if (currentDeviceFingerprint && session.deviceFingerprint) {
    const fpMatch = 
      currentDeviceFingerprint.userAgent === session.deviceFingerprint.userAgent &&
      currentDeviceFingerprint.ip === session.deviceFingerprint.ip;
    if (!fpMatch) {
      console.warn('[session] device fingerprint mismatch - potential session hijacking');
      logSessionHijackAttempt(id, req);
      return null;
    }
  }
  // Update last seen time
  session.lastSeenAt = Date.now();
  if (currentDeviceFingerprint?.ip) {
    session.lastSeenIp = currentDeviceFingerprint.ip;
  }
  return session;
}

// Rotate session ID to prevent session fixation and limit token reuse window
export function rotateSessionId(oldId) {
  if (!oldId || typeof oldId !== 'string') return null;
  const session = store.get(oldId);
  if (!session) return null;
  
  // Generate new session ID
  const newId = crypto.randomBytes(32).toString('base64url');
  
  // Move session data to new ID
  store.delete(oldId);
  store.set(newId, session);
  
  return newId;
}

export function deleteSession(id) {
  if (!id) return;
  store.delete(id);
}

export function sessionCount() {
  return store.size;
}

// Detect concurrent sessions for the same email across different devices
export function detectConcurrentSessions(email, currentSessionId, maxConcurrent = 2, req = null) {
  const concurrentSessions = [];
  for (const [id, session] of store.entries()) {
    if (session.email === email && id !== currentSessionId) {
      concurrentSessions.push({ id, session });
    }
  }
  // If exceeding max concurrent, invalidate oldest sessions
  if (concurrentSessions.length >= maxConcurrent) {
    concurrentSessions
      .sort((a, b) => a.session.createdAt - b.session.createdAt)
      .slice(0, concurrentSessions.length - maxConcurrent + 1)
      .forEach(({ id }) => {
        console.warn('[session] invalidating concurrent session:', id);
        logConcurrentSessionInvalidation(email, id, req);
        store.delete(id);
      });
  }
  return concurrentSessions.length;
}

// Account lockout functions
export function recordFailedAttempt(email) {
  const normalizedEmail = email.toLowerCase();
  const now = Date.now();
  const existing = failedAttempts.get(normalizedEmail);
  
  if (existing && now < existing.lockedUntil) {
    // Already locked out, just update timestamp
    failedAttempts.set(normalizedEmail, { ...existing, lastAttempt: now });
    return { locked: true, attempts: existing.attempts, lockedUntil: existing.lockedUntil };
  }
  
  const attempts = (existing?.attempts || 0) + 1;
  const locked = attempts >= MAX_FAILED_ATTEMPTS;
  const lockedUntil = locked ? now + LOCKOUT_DURATION_MS : now;
  
  failedAttempts.set(normalizedEmail, { attempts, lastAttempt: now, lockedUntil });
  
  if (locked) {
    console.warn('[security] account locked out:', normalizedEmail, 'attempts:', attempts);
    logAccountLockout(normalizedEmail, attempts, null);
  }
  
  return { locked, attempts, lockedUntil };
}

export function clearFailedAttempts(email) {
  const normalizedEmail = email.toLowerCase();
  failedAttempts.delete(normalizedEmail);
}

export function isAccountLocked(email) {
  const normalizedEmail = email.toLowerCase();
  const data = failedAttempts.get(normalizedEmail);
  if (!data) return { locked: false };
  
  const now = Date.now();
  if (now > data.lockedUntil) {
    failedAttempts.delete(normalizedEmail);
    return { locked: false };
  }
  
  return { locked: true, attempts: data.attempts, lockedUntil: data.lockedUntil };
}
