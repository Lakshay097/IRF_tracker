import { mapSubmissionForFrontend } from "./transform.js";
import {
  extractStatus,
  findWorkflowInstanceId,
  fetchWorkflowInstance,
} from "./lookup.js";
import { needsWorkflowDetails } from "./pending.js";
import { createScan, endScan, cancelScan } from "../lib/scans.js";

const API_KEY = process.env.JOTFORM_API_KEY;
const FORM_ID = process.env.JOTFORM_FORM_ID;

if (!API_KEY || !FORM_ID) {
  throw new Error("Missing required env vars: JOTFORM_API_KEY, JOTFORM_FORM_ID");
}

// Same fetch path the offline tracker script uses: the Sheets-view /rows
// endpoint is reliable at deep offsets, unlike /form/{id}/submissions.
const BASE_URL = "https://pw.jotform.com/API";
const ROWS_URL = `${BASE_URL}/sheets/${FORM_ID}/sheet/${FORM_ID}/view/${FORM_ID}/rows`;

const PAGE_SIZE = 200;
const WINDOW_DAYS = 7; // page within small dated windows; offsets stay shallow
const FETCH_RETRIES = 3;
const WF_CONCURRENCY = 6; // parallel workflow-instance fetches
const WF_PAUSE_MS = 150; // gentle on the JotForm API
// The board is auto-refreshed while people watch it; serving the JotForm scan
// from cache for a few minutes keeps the API kind without feeling stale.
const CACHE_TTL_MS = clampInt(process.env.BOARD_CACHE_TTL_MS, 4 * 60 * 1000, 30 * 1000, 30 * 60 * 1000);
const CACHE_MAX_ENTRIES = 50;
const MAPPED_TTL_MS = 5 * 60 * 1000;
const MAPPED_MAX_ENTRIES = 5000;

const DEFAULT_RANGE = "month";
const ALLOWED_RANGES = new Set(["month", "7", "30", "90", "120"]);

function clampInt(value, fallback, min, max) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

const MAX_SUBMISSIONS = clampInt(process.env.BOARD_MAX_SUBMISSIONS, 20000, 100, 40000);

// A request in one of these states is decided — JotForm is the system of
// record, so the board never writes; it only mirrors what is there.
const CLOSED_STATUSES = new Set([
  "approved",
  "completed",
  "rejected",
  "cancelled",
  "invalid request",
  "not required",
]);

const payloadCache = new Map();
const inFlight = new Map();

// Cache warmer: keep the default board hot while the app is actually used.
// A 4-minute beat re-scans "This month" only when somebody loaded a board in
// the last 30 minutes — an idle deployment never talks to JotForm.
const WARM_INTERVAL_MS = 4 * 60 * 1000;
const WARM_IDLE_MS = 30 * 60 * 1000;
let lastBoardRequestAt = 0;

function startBoardWarmer() {
  setInterval(() => {
    if (!lastBoardRequestAt || Date.now() - lastBoardRequestAt > WARM_IDLE_MS) return;
    const parsed = readRequest({ range: DEFAULT_RANGE });
    if (parsed.error) return;
    const key = cacheKey(parsed.since, parsed.until);
    if (cachedPayload(key) || inFlight.has(key)) return;
    console.log("[requests] warming board cache %s..%s", parsed.since, parsed.until);
    const job = buildBoard({ since: parsed.since, until: parsed.until })
      .then((payload) => {
        storePayload(key, payload);
        inFlight.delete(key);
      })
      .catch((err) => {
        console.error("[requests] warm failed: %s", err.message);
        inFlight.delete(key);
      });
    inFlight.set(key, job);
  }, WARM_INTERVAL_MS).unref();
}
const mappedCache = new Map();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isoDaysBack(days) {
  return new Date(Date.now() - days * 86400000).toISOString().slice(0, 19);
}

function startOfThisMonthIso() {
  const d = new Date();
  d.setDate(1);
  d.setHours(0, 0, 0, 0);
  return d.toISOString().slice(0, 19);
}

function parseDateParam(value) {
  if (value === undefined || value === null || String(value).trim() === "") {
    return { valid: true, value: null };
  }
  const text = String(value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return { valid: false, value: null };
  if (Number.isNaN(new Date(`${text}T00:00:00`).getTime())) {
    return { valid: false, value: null };
  }
  return { valid: true, value: `${text}T00:00:00` };
}

/**
 * Range resolution. `range=month` (default) scans the calendar month so far,
 * `range=30` etc. is a rolling window, and explicit since/until (YYYY-MM-DD)
 * wins when both are present — mirroring the /api/pending contract.
 */
function readRequest(query) {
  const range = String(query.range || DEFAULT_RANGE).toLowerCase();
  if (!ALLOWED_RANGES.has(range)) {
    return { error: { error: "Invalid range", details: { range: "Use month, 7, 30, 90 or 120" } } };
  }

  const untilParam = parseDateParam(query.until);
  const sinceParam = parseDateParam(query.since);
  if (!untilParam.valid || !sinceParam.valid) {
    return {
      error: {
        error: "Invalid date range",
        details: {
          since: sinceParam.valid ? undefined : "Use YYYY-MM-DD",
          until: untilParam.valid ? undefined : "Use YYYY-MM-DD",
        },
      },
    };
  }

  const until = untilParam.value || new Date().toISOString().slice(0, 19);
  let since = sinceParam.value;
  if (!since) {
    since = range === "month" ? startOfThisMonthIso() : isoDaysBack(Number(range));
  }
  if (since > until) {
    return {
      error: {
        error: "Invalid date range",
        details: { since: "The start date must be on or before the end date" },
      },
    };
  }

  return { since, until };
}

async function requestPage(filter, offset) {
  const params = new URLSearchParams();
  params.set("apiKey", API_KEY);
  params.set("filter", JSON.stringify(filter));
  params.set("orderby", "created_at,asc");
  params.set("limit", String(PAGE_SIZE));
  params.set("offset", String(offset));
  params.set("addAutomationRunHistory", "1");
  params.set("addWorkflowStatus", "1");
  params.set("skipWorkflowTaskExtraInfo", "1");

  let lastError;
  for (let attempt = 0; attempt < FETCH_RETRIES; attempt += 1) {
    try {
      const res = await fetch(`${ROWS_URL}?${params.toString()}`);
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        const error = new Error(
          `JotForm request failed: ${res.status} ${res.statusText}${body ? ` — ${body.slice(0, 200)}` : ""}`
        );
        error.status = res.status;
        throw error;
      }
      const data = await res.json();
      if (data?.responseCode && data.responseCode !== 200) {
        throw new Error(`JotForm API error: ${JSON.stringify(data).slice(0, 300)}`);
      }
      return data.content || [];
    } catch (error) {
      lastError = error;
      if (error.status && error.status < 500 && error.status !== 429) throw error;
      if (attempt < FETCH_RETRIES - 1) await sleep(800 * (attempt + 1));
    }
  }
  throw lastError;
}

/** One 7-day window, paged from offset 0 so offsets never get deep. */
async function fetchWindow(win, since, until, state, signal) {
  const collected = [];
  let offset = 0;
  for (;;) {
    if (state.limitHit || signal?.aborted) break;
    const filter = { "status:ne": ["ARCHIVED", "DELETED"], "created_at:gt": win.gt };
    if (win.lt) filter["created_at:lt"] = win.lt;
    const page = await requestPage(filter, offset);
    state.fetched = state.count; // pages land in batches; report the running total
    state.onFetched?.(state.fetched);

    // Belt and braces: keep only rows inside [since, until] even if the
    // API ever stops honouring the filter.
    for (const sub of page) {
      const created = String(sub?.created_at || "").slice(0, 19);
      if (!created) continue;
      if (created < since || created > until) continue;
      if (state.count >= MAX_SUBMISSIONS) {
        state.limitHit = true;
        break;
      }
      collected.push(sub);
      state.count += 1;
    }
    if (state.limitHit || page.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
    await sleep(200);
  }
  return collected;
}

/** Windowed fetch — offsets restart at 0 inside each 7-day window; a few
 *  windows run in parallel so wide ranges stay reasonably quick, while pages
 *  inside a window stay sequential to respect the ceiling. */
async function fetchSubmissions(since, until, signal, onFetched = () => {}) {
  const windows = [];
  for (let gt = since; gt < until; ) {
    const ltCandidate = new Date(new Date(`${gt}Z`).getTime() + WINDOW_DAYS * 86400000)
      .toISOString()
      .slice(0, 19);
    const lt = ltCandidate < until ? ltCandidate : null;
    windows.push({ gt, lt });
    gt = ltCandidate;
  }

  const state = { count: 0, limitHit: false, fetched: 0, onFetched };
  const windowLimiter = createLimiter(3);
  const batches = await Promise.all(
    windows.map((win) => windowLimiter(() => fetchWindow(win, since, until, state, signal)))
  );

  const all = batches.flat();
  all.sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")));
  return { submissions: all, truncated: state.limitHit };
}

function createLimiter(limit) {
  let active = 0;
  const queue = [];
  function next() {
    if (active >= limit || !queue.length) return;
    const job = queue.shift();
    active += 1;
    job.fn().then(job.resolve, job.reject).finally(() => {
      active -= 1;
      next();
    });
  }
  return (fn) =>
    new Promise((resolve, reject) => {
      queue.push({ fn, resolve, reject });
      next();
    });
}

/** Cached mapping per submission (keyed by id + updated_at, short TTL). */
async function mapSubmission(sub) {
  const key = `${sub.id}|${sub.updated_at || ""}`;
  const cached = mappedCache.get(key);
  if (cached && Date.now() - cached.at < MAPPED_TTL_MS) return cached.mapped;

  const instance = await fetchWorkflowInstance(findWorkflowInstanceId(sub));
  const mapped = mapSubmissionForFrontend(sub, extractStatus(sub), instance);

  mappedCache.set(key, { at: Date.now(), mapped });
  if (mappedCache.size > MAPPED_MAX_ENTRIES) {
    mappedCache.delete(mappedCache.keys().next().value);
  }
  return mapped;
}

function stepEmails(step) {
  const list = step.emails && step.emails.length ? step.emails : [step.email];
  return list.filter(Boolean).map((value) => String(value).trim());
}

function laneFor(displayStatus) {
  const lower = String(displayStatus || "").trim().toLowerCase();
  if (lower.includes("expired")) return "expired";
  if (CLOSED_STATUSES.has(lower)) return "closed";
  return "pending";
}

/** Compact item summary for board rows — "Category: Item, Item" per group. */
function itemSummary(mapped) {
  const groups = Array.isArray(mapped.inventoryGroups) ? mapped.inventoryGroups : [];
  const parts = [];
  for (const group of groups) {
    const names = (Array.isArray(group.items) ? group.items : [])
      .map((item) => {
        if (!item || typeof item !== "object") return String(item || "").trim();
        const entries = Object.entries(item);
        // The item name is the first non-quantity key (same rule as the detail page).
        const nameEntry = entries.find(([key]) => !/qty|quantity|count/i.test(key)) || entries[0];
        return nameEntry ? String(nameEntry[1]).trim() : "";
      })
      .filter(Boolean);
    if (!names.length) continue;
    // Bulk requests repeat the same line item — collapse "Jacket, Jacket, Jacket" into "Jacket ×3".
    const counts = new Map();
    for (const name of names) counts.set(name, (counts.get(name) || 0) + 1);
    const summary = [...counts.entries()]
      .map(([name, n]) => (n > 1 ? name + " \u00d7" + n : name))
      .join(", ");
    parts.push((group.category ? group.category + ": " : "") + summary);
  }
  if (!parts.length && mapped.complaintRepairItem) return String(mapped.complaintRepairItem).trim();
  return parts.join(" \u00b7 ");
}

/** Compact board row for a live submission. */
function buildRow(mapped, lane) {
  const steps = mapped.approvalFlow?.steps || [];
  const decision = mapped.decision || {};

  let stageLabel = "";
  let holder = [];
  let waitingSince = "";

  if (lane === "pending") {
    const current = steps.find((step) => step.action === "PENDING");
    if (current) {
      stageLabel = current.label || mapped.pendingStage || "Approver";
      holder = stepEmails(current);
      const idx = steps.indexOf(current);
      waitingSince = idx === 0 ? mapped.createdAt || "" : steps[idx - 1]?.actionDate || "";
    }
  } else if (lane === "expired") {
    const expiredStep = steps.find((step) => step.action === "EXPIRED");
    if (expiredStep) {
      stageLabel = expiredStep.label || "Approver";
      holder = stepEmails(expiredStep);
    } else if (Array.isArray(decision.awaiting)) {
      holder = decision.awaiting.map((a) => a.email).filter(Boolean);
      stageLabel = decision.stage || "Approver";
    }
    waitingSince = (Array.isArray(decision.awaiting) && decision.awaiting[0]?.since) || "";
  }

  return {
    requestId: mapped.requestId || "",
    submissionId: mapped.id,
    requestedBy: mapped.fullName || "",
    officialEmail: mapped.officialEmail || "",
    department: mapped.yourDepartment || mapped.requestedDepartment || "",
    requestType: mapped.typeOfRequest || "",
    requestFor: mapped.requestFor || "",
    items: itemSummary(mapped),
    status: mapped.displayStatus || "",
    lane,
    stageLabel,
    holder,
    waitingSince,
    raisedAt: mapped.createdAt || "",
    updatedAt: mapped.updatedAt || "",
    expiredAt: lane === "expired" ? decision.at || "" : "",
    restartedAt: mapped.lifecycle?.restartedAt || "",
    restartedEarlierExpiry: mapped.lifecycle?.expiredAt || "",
    rejectedBy: lane === "closed" && decision.type === "rejected"
      ? [decision.byName, decision.byEmail].filter(Boolean).join(" ") || decision.byLabel || ""
      : "",
    rejectedAt: lane === "closed" && decision.type === "rejected" ? decision.at || "" : "",
    reason: lane === "closed" && decision.type === "rejected" ? decision.reason || "" : "",
  };
}

/** Lightweight row for decided requests — no workflow fetch needed. */
function buildClosedRow(sub) {
  const statusBlock = extractStatus(sub);
  const mapped = mapSubmissionForFrontend(sub, statusBlock, null);
  return buildRow(mapped, "closed");
}

function cacheKey(since, until) {
  return `${since}|${until}`;
}

function cachedPayload(key) {
  const cached = payloadCache.get(key);
  if (!cached) return null;
  if (Date.now() - cached.at >= CACHE_TTL_MS) {
    payloadCache.delete(key);
    return null;
  }
  return cached.payload;
}

function storePayload(key, payload) {
  payloadCache.set(key, { at: Date.now(), payload });
  if (payloadCache.size > CACHE_MAX_ENTRIES) {
    payloadCache.delete(payloadCache.keys().next().value);
  }
}

async function buildBoard({ since, until, signal = null, onProgress = () => {} }) {
  const startedAt = Date.now();

  // Progress reporting: fetched counts submissions pulled from JotForm,
  // checked/total counts workflow-instance lookups resolved.
  let checked = 0;
  let liveTotal = 0;
  let fetchedTotal = 0;
  const report = (phase, done = false) => onProgress({
    phase,
    fetched: fetchedTotal,
    checked,
    total: liveTotal,
    done,
  });

  const { submissions, truncated } = await fetchSubmissions(since, until, signal, (fetched) => {
    fetchedTotal = fetched;
    report("fetching");
  });

  const live = submissions.filter(needsWorkflowDetails);
  liveTotal = live.length;
  report("checking");
  const limit = createLimiter(WF_CONCURRENCY);

  const liveRows = await Promise.all(
    live.map((sub) =>
      limit(async () => {
        // Queued behind other lookups: skip work for a stopped scan.
        if (signal?.aborted) return null;
        try {
          const mapped = await mapSubmission(sub);
          const lane = laneFor(mapped.displayStatus);
          return lane === "closed" ? buildClosedRow(sub) : buildRow(mapped, lane);
        } catch (err) {
          console.error("[requests] submission %s failed: %s", sub.id, err.message);
          return null;
        } finally {
          checked += 1;
          if (checked % 5 === 0) report("checking");
          await sleep(WF_PAUSE_MS);
        }
      })
    )
  );

  const closedRows = submissions
    .filter((sub) => !needsWorkflowDetails(sub))
    .map(buildClosedRow);

  report("checking", true);

  const rows = [...liveRows, ...closedRows].filter(Boolean);

  const grouped = { pending: [], expired: [], closed: [] };
  const counts = { pending: 0, expired: 0, closed: 0 };
  const byStatus = {};

  for (const row of rows) {
    grouped[row.lane].push(row);
    counts[row.lane] += 1;
    byStatus[row.status] = (byStatus[row.status] || 0) + 1;
  }

  // Longest wait first for open work, newest-first elsewhere.
  grouped.pending.sort((a, b) => String(a.waitingSince || a.raisedAt).localeCompare(String(b.waitingSince || b.raisedAt)));
  grouped.expired.sort((a, b) => String(b.expiredAt || b.updatedAt).localeCompare(String(a.expiredAt || a.updatedAt)));
  grouped.closed.sort((a, b) => String(b.raisedAt).localeCompare(String(a.raisedAt)));

  console.log(
    "[requests] %s..%s scanned=%d pending=%d expired=%d closed=%d in %dms%s",
    since,
    until,
    submissions.length,
    counts.pending,
    counts.expired,
    counts.closed,
    Date.now() - startedAt,
    truncated ? " (truncated at scan ceiling)" : ""
  );

  return {
    since,
    until,
    scanned: submissions.length,
    truncated,
    stopped: signal?.aborted === true,
    counts: { ...counts, statuses: byStatus },
    rows: grouped,
  };
}

/**
 * Express route handler — wired up in server.js as:
 *   app.get('/api/requests', requestsLimiter, (req, res) => requestsHandler(req, res));
 */
async function requestsHandler(req, res) {
  const parsed = readRequest(req.query);
  if (parsed.error) return res.status(400).json(parsed.error);

  const { since, until } = parsed;
  res.setHeader("Cache-Control", "no-store");
  lastBoardRequestAt = Date.now();

  const key = cacheKey(since, until);
  const cached = cachedPayload(key);
  if (cached) return res.json(cached);

  const scanId = String(req.query.scanId || '');
  const signal = createScan(scanId);

  // Collapse identical concurrent scans into one JotForm walk. The shared
  // job runs with the creating request's signal — a cancel from a client
  // that only joined the shared job has nothing to stop.
  const running = inFlight.get(key);
  if (running) return res.json(await running);

  const job = buildBoard({ since, until, signal })
    .then((payload) => {
      // A stopped scan returned partial rows — do not serve them from cache.
      if (!payload.stopped) storePayload(key, payload);
      inFlight.delete(key);
      return payload;
    })
    .catch((err) => {
      console.error("[requests] %s..%s error=%s", since, until, err.message);
      inFlight.delete(key);
      throw err;
    });
  inFlight.set(key, job);

  try {
    const payload = await job;
    res.json(payload);
  } catch {
    res.status(502).json({ error: "Lookup failed" });
  } finally {
    endScan(scanId);
  }
}

/**
 * Streaming variant for the UI: Server-Sent Events with `progress` updates and
 * a final `done` payload, so a long board scan shows live progress instead of
 * a bare skeleton. Same shape as the pending stream.
 */
async function requestsStreamHandler(req, res) {
  const parsed = readRequest(req.query);
  if (parsed.error) return res.status(400).json(parsed.error);

  const { since, until } = parsed;
  lastBoardRequestAt = Date.now();

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  if (typeof res.flushHeaders === "function") res.flushHeaders();

  let closed = false;
  let finished = false;
  const scanId = String(req.query.scanId || '');
  req.on("close", () => {
    closed = true;
    if (!finished) cancelScan(scanId);
  });

  const send = (event, data) => {
    if (!closed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  const key = cacheKey(since, until);
  const cached = cachedPayload(key);
  if (cached) {
    finished = true;
    send("done", cached);
    return res.end();
  }

  // Collapse identical concurrent scans into one JotForm walk.
  const running = inFlight.get(key);
  if (running) {
    finished = true;
    try {
      send("done", await running);
    } catch {
      send("failure", { error: "Lookup failed" });
    }
    return res.end();
  }

  try {
    const signal = createScan(scanId);
    const job = buildBoard({ since, until, signal, onProgress: (p) => send("progress", p) })
      .then((payload) => {
        if (!payload.stopped) storePayload(key, payload);
        inFlight.delete(key);
        return payload;
      })
      .catch((err) => {
        console.error("[requests] %s..%s error=%s", since, until, err.message);
        inFlight.delete(key);
        throw err;
      });
    inFlight.set(key, job);

    const payload = await job;
    finished = true;
    send("done", payload);
  } catch {
    finished = true;
    send("failure", { error: "Lookup failed" });
  } finally {
    endScan(scanId);
    res.end();
  }
}

export default requestsHandler;
export { requestsStreamHandler, startBoardWarmer };
