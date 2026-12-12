// lib/scans.js
//
// Registry of in-flight scans the UI can stop. A scan started with a
// `scanId` query parameter registers an AbortController here; the app's Stop
// button POSTs to /api/scans/:scanId/cancel and the scan checks the signal
// between JotForm pages and workflow lookups. Entries clean themselves up
// when the scan ends normally, or via TTL, so the map cannot leak.

const TTL_MS = 10 * 60 * 1000;
const SCAN_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

const scans = new Map();

function forget(scanId, entry) {
  clearTimeout(entry.timer);
  scans.delete(scanId);
}

/**
 * Register a scan under a client-generated id. Returns an AbortSignal the
 * scan should poll, or null when the id is absent or malformed (the scan
 * then simply runs uncancellable, same as before).
 */
export function createScan(scanId) {
  const id = String(scanId || '');
  if (!SCAN_ID_RE.test(id)) return null;
  const existing = scans.get(id);
  if (existing) return existing.controller.signal;

  const controller = new AbortController();
  const entry = { controller, timer: setTimeout(() => scans.delete(id), TTL_MS) };
  scans.set(id, entry);
  return controller.signal;
}

/** Abort a registered scan. Returns false when there is nothing to cancel. */
export function cancelScan(scanId) {
  const id = String(scanId || '');
  const entry = scans.get(id);
  if (!entry) return false;
  forget(id, entry);
  entry.controller.abort();
  return true;
}

/** Deregister a scan that finished on its own (no-op for unknown ids). */
export function endScan(scanId) {
  const id = String(scanId || '');
  const entry = scans.get(id);
  if (entry) forget(id, entry);
}
