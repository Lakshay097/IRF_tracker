import { mapSubmissionForFrontend } from "./transform.js";
import { extractStatus, findWorkflowInstanceId, fetchWorkflowInstance } from "./lookup.js";
import { validateQuery } from "../lib/validation.js";
import { createScan, endScan, cancelScan } from "../lib/scans.js";

const API_KEY = process.env.JOTFORM_API_KEY;
const FORM_ID = process.env.JOTFORM_FORM_ID;

if (!API_KEY || !FORM_ID) {
  throw new Error(
    "Missing required env vars: JOTFORM_API_KEY, JOTFORM_FORM_ID"
  );
}

const BASE_URL = "https://pw.jotform.com/API";
const SUBMISSIONS_URL = `${BASE_URL}/form/${FORM_ID}/submissions`;

const PAGE_SIZE = 100;
const PAGE_BATCH = 20;
const FETCH_RETRIES = 3;
const WORKFLOW_CONCURRENCY = 16;
const CACHE_TTL_MS = 60 * 1000;
const MAPPED_TTL_MS = 5 * 60 * 1000;
const MAPPED_MAX_ENTRIES = 5000;

// The scan is bounded by the requested date range. The submission ceiling is
// only a safety stop for very wide ranges.
const DEFAULT_LOOKBACK_DAYS = clampInt(process.env.PENDING_LOOKBACK_DAYS, 120, 1, 730);
const MAX_SUBMISSIONS = clampInt(process.env.PENDING_MAX_SUBMISSIONS, 20000, 100, 40000);

// A request in one of these states is no longer waiting on anybody.
const CLOSED_STATUSES = new Set([
  "approved",
  "completed",
  "rejected",
  "cancelled",
  "invalid request",
  "not required",
]);

const payloadCache = new Map();
const mappedCache = new Map();

function clampInt(value, fallback, min, max) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function dateKey(date) {
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${m}-${d}`;
}

function today() {
  return dateKey(new Date());
}

function daysAgoFrom(dateValue, days) {
  const d = new Date(`${dateValue}T00:00:00`);
  d.setDate(d.getDate() - days);
  return dateKey(d);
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
  return { valid: true, value: text };
}

async function requestPage(filter, offset) {
  const params = new URLSearchParams();
  params.set("apiKey", API_KEY);
  params.set("filter", JSON.stringify(filter));
  params.set("orderby", "created_at,desc");
  params.set("limit", String(PAGE_SIZE));
  params.set("offset", String(offset));
  params.set("addWorkflowStatus", "1");

  let lastError;

  for (let attempt = 0; attempt < FETCH_RETRIES; attempt += 1) {
    try {
      const res = await fetch(`${SUBMISSIONS_URL}?${params.toString()}`);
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
      if (attempt < FETCH_RETRIES - 1) await sleep(500 * (attempt + 1));
    }
  }

  throw lastError;
}

async function fetchSubmissionsPage({ offset, since }) {
  const filter = { "status:ne": ["ARCHIVED", "DELETED"] };
  if (since) filter["created_at:gt"] = since;

  try {
    return await requestPage(filter, offset);
  } catch (err) {
    // Some JotForm tenants reject the created_at filter; fall back to paging
    // without it and let the caller enforce the cutoff locally.
    if (since && err.status === 400) {
      console.warn("⚠️  JotForm rejected the created_at:gt filter; paging without it");
      return requestPage({ "status:ne": ["ARCHIVED", "DELETED"] }, offset);
    }
    throw err;
  }
}

function createLimiter(limit) {
  let active = 0;
  const queue = [];

  function next() {
    if (active >= limit || !queue.length) return;
    const job = queue.shift();
    active += 1;
    job.fn()
      .then(job.resolve, job.reject)
      .finally(() => {
        active -= 1;
        next();
      });
  }

  return (fn) => new Promise((resolve, reject) => {
    queue.push({ fn, resolve, reject });
    next();
  });
}

function createdAtDate(sub) {
  return String(sub?.created_at || "").slice(0, 10);
}

function submissionMentionsEmail(sub, email) {
  const answers = sub?.answers || {};
  for (const meta of Object.values(answers)) {
    const answer = meta?.answer;
    if (answer === null || answer === undefined) continue;
    const text = typeof answer === "string" ? answer : JSON.stringify(answer);
    if (text.toLowerCase().includes(email)) return true;
  }
  return false;
}

/**
 * JotForm reports a resolved workflow outcome in `workflowStatus` (e.g.
 * "Approve", "Denied wrt SOP"). Those can never be pending on an approver, so
 * their (much more expensive) workflow instance is not fetched. "Expired" and
 * "ACTIVE" still need the instance: expiry has to name who it expired on, and
 * an active request's current step is only in the task list.
 */
function needsWorkflowDetails(sub) {
  const raw = String(sub?.workflowStatus || "").trim().toLowerCase();
  if (!raw) return true;
  if (raw === "active" || raw.includes("expir")) return true;
  // Mid-flow tasks can carry a call-to-action label but no resolved outcome.
  const details = sub?.workflowStatusDetails;
  if (details && details.showOutcome === false) return true;
  return false;
}

function stepEmails(step) {
  const list = step.emails && step.emails.length ? step.emails : [step.email];
  return list.filter(Boolean).map((value) => String(value).trim().toLowerCase());
}

function classifyForEmail(mapped, email) {
  const status = String(mapped.displayStatus || "").trim();
  const lowerStatus = status.toLowerCase();
  const steps = mapped.approvalFlow?.steps || [];

  if (lowerStatus === "expired") {
    const expiredStep =
      steps.find((step) => step.action === "EXPIRED" && stepEmails(step).includes(email)) || null;
    const awaiting = (mapped.decision?.awaiting || []).some(
      (person) => String(person.email || "").trim().toLowerCase() === email
    );

    if (!expiredStep && !awaiting) return null;

    return buildResult(mapped, {
      kind: "expired",
      step: expiredStep,
      at: mapped.decision?.at || "",
    });
  }

  if (CLOSED_STATUSES.has(lowerStatus)) return null;

  // Later approvers are listed as PENDING before their turn arrives, so only
  // the first pending step is the one actually holding the request.
  const currentStep = steps.find((step) => step.action === "PENDING");
  if (!currentStep || !stepEmails(currentStep).includes(email)) return null;

  return buildResult(mapped, { kind: "pending", step: currentStep, at: "" });
}

function buildResult(mapped, { kind, step, at }) {
  return {
    requestId: mapped.requestId || String(mapped.id || ""),
    submissionId: mapped.id,
    kind,
    status: mapped.displayStatus || "",
    fullName: mapped.fullName || "",
    officialEmail: mapped.officialEmail || "",
    typeOfRequest: mapped.typeOfRequest || "",
    department: mapped.yourDepartment || mapped.requestedDepartment || "",
    stageLabel: step?.label || "",
    stageEmails: step ? stepEmails(step) : [],
    pendingStage: mapped.pendingStage || "",
    raisedAt: mapped.createdAt || "",
    updatedAt: mapped.updatedAt || "",
    expiredAt: kind === "expired" ? at : "",
    // Timestamp of the restart for requests whose flow was restarted after
    // an earlier expire, shown alongside active requests.
    restartedAt: mapped.lifecycle?.restartedAt || "",
  };
}

function sortResults(results) {
  const rank = { expired: 0, pending: 1 };
  return results.sort((a, b) => {
    if (rank[a.kind] !== rank[b.kind]) return rank[a.kind] - rank[b.kind];
    const aDate = a.expiredAt || a.raisedAt || "";
    const bDate = b.expiredAt || b.raisedAt || "";
    return String(bDate).localeCompare(String(aDate));
  });
}

async function mapSubmission(sub) {
  const key = `${sub.id}|${sub.updated_at || ""}`;
  const cached = mappedCache.get(key);
  if (cached && Date.now() - cached.at < MAPPED_TTL_MS) return cached.mapped;

  const workflowInstance = await fetchWorkflowInstance(findWorkflowInstanceId(sub));
  const mapped = mapSubmissionForFrontend(sub, extractStatus(sub), workflowInstance);

  mappedCache.set(key, { at: Date.now(), mapped });
  if (mappedCache.size > MAPPED_MAX_ENTRIES) {
    mappedCache.delete(mappedCache.keys().next().value);
  }
  return mapped;
}

/**
 * Walk the requested date range (newest first), classifying each page as it
 * arrives instead of waiting for every page before starting the workflow
 * lookups. Progress callbacks drive the UI's progress bar.
 */
async function findPendingForEmail({ email, since, until, onProgress = () => {}, signal = null }) {
  const startedAt = Date.now();
  const results = [];

  let fetched = 0;
  let scanned = 0;
  let skipped = 0;
  let candidatesTotal = 0;
  let checked = 0;
  let truncated = false;
  let stopped = false;

  const limit = createLimiter(WORKFLOW_CONCURRENCY);
  const tasks = [];

  const report = (phase, done = false) => onProgress({
    phase,
    fetched,
    scanned,
    checked,
    total: candidatesTotal,
    skipped,
    done,
  });

  report("fetching");

  let offset = 0;

  while (true) {
    if (signal?.aborted) {
      stopped = true;
      break;
    }

    const offsets = [];
    for (let i = 0; i < PAGE_BATCH; i += 1) {
      const candidate = offset + i * PAGE_SIZE;
      if (candidate >= MAX_SUBMISSIONS) break;
      offsets.push(candidate);
    }
    if (!offsets.length) {
      truncated = true;
      break;
    }

    const pages = await Promise.all(
      offsets.map(async (pageOffset) => {
        try {
          return await fetchSubmissionsPage({ offset: pageOffset, since });
        } catch (err) {
          console.error("[pending] page at offset %d failed: %s", pageOffset, err.message);
          return [];
        }
      })
    );

    let stop = false;

    for (const page of pages) {
      if (signal?.aborted) {
        stopped = true;
        break;
      }

      fetched += page.length;
      const batch = [];

      for (const sub of page) {
        const created = createdAtDate(sub);
        if (created && created < since) {
          stop = true;
          continue;
        }
        if (created && created > until) continue;
        if (scanned >= MAX_SUBMISSIONS) {
          truncated = true;
          stop = true;
          break;
        }
        scanned += 1;
        batch.push(sub);
      }

      if (batch.length) {
        const mentioned = batch.filter((sub) => submissionMentionsEmail(sub, email));
        const candidates = mentioned.filter(needsWorkflowDetails);
        skipped += mentioned.length - candidates.length;
        candidatesTotal += candidates.length;

        for (const sub of candidates) {
          tasks.push(limit(async () => {
            // Queued behind other lookups: skip work for a stopped scan.
            if (signal?.aborted) return;
            try {
              const mapped = await mapSubmission(sub);
              const hit = classifyForEmail(mapped, email);
              if (hit) results.push(hit);
            } catch (err) {
              console.error("[pending] submission %s failed: %s", sub.id, err.message);
            }
            checked += 1;
            if (checked % 5 === 0) report("checking");
          }));
        }
      }

      report("checking");
      if (stop || page.length < PAGE_SIZE) {
        stop = true;
        break;
      }
    }

    if (stop) break;
    offset += PAGE_BATCH * PAGE_SIZE;
  }

  await Promise.all(tasks);
  if (signal?.aborted) stopped = true;
  report("checking", true);

  sortResults(results);
  const expired = results.filter((item) => item.kind === "expired").length;

  console.log(
    "[pending] %s %s..%s scanned=%d candidates=%d skipped=%d expired=%d pending=%d in %dms",
    email,
    since,
    until,
    scanned,
    candidatesTotal,
    skipped,
    expired,
    results.length - expired,
    Date.now() - startedAt,
    stopped ? "[STOPPED]" : ""
  );

  return {
    email,
    since,
    until,
    scanned,
    truncated,
    stopped,
    skipped,
    expired,
    pending: results.length - expired,
    results,
  };
}

function readRequest(query) {
  const validation = validateQuery(query, {
    email: { type: "email", required: true, maxLength: 254 },
  });

  if (!validation.valid) {
    return { error: { error: "Invalid query parameters", details: validation.errors } };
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

  const until = untilParam.value || today();
  let since = sinceParam.value;

  if (!since) {
    const days = clampInt(query.days, DEFAULT_LOOKBACK_DAYS, 1, 730);
    since = daysAgoFrom(until, days);
  }

  if (since > until) {
    return {
      error: {
        error: "Invalid date range",
        details: { since: "The start date must be on or before the end date" },
      },
    };
  }

  return {
    email: validation.data.email.trim().toLowerCase(),
    since,
    until,
  };
}

function cacheKey(email, since, until) {
  return `${email}|${since}|${until}`;
}

function cachedPayload(email, since, until) {
  const cached = payloadCache.get(cacheKey(email, since, until));
  if (!cached) return null;
  if (Date.now() - cached.at >= CACHE_TTL_MS) return null;
  return cached.payload;
}

function storePayload(email, since, until, payload) {
  payloadCache.set(cacheKey(email, since, until), { at: Date.now(), payload });
}

/**
 * Express route handler — wired up in server.js as:
 *   app.get('/api/pending', pendingLimiter, (req, res) => pendingHandler(req, res));
 */
async function pendingHandler(req, res) {
  const parsed = readRequest(req.query);
  if (parsed.error) return res.status(400).json(parsed.error);

  const { email, since, until } = parsed;
  res.setHeader("Cache-Control", "no-store");

  const cached = cachedPayload(email, since, until);
  if (cached) return res.json(cached);

  try {
    const signal = createScan(req.query.scanId);
    const payload = await findPendingForEmail({ email, since, until, signal });
    // A stopped scan returned partial results — do not serve them from cache.
    if (!payload.stopped) storePayload(email, since, until, payload);
    res.json(payload);
  } catch (err) {
    console.error("[pending] email=%s error=%s", email, err.message);
    res.status(502).json({ error: "Lookup failed" });
  } finally {
    endScan(req.query.scanId);
  }
}

/**
 * Streaming variant for the UI: Server-Sent Events with `progress` updates and
 * a final `done` payload, so a long scan shows live progress instead of
 * spinning.
 */
async function pendingStreamHandler(req, res) {
  const parsed = readRequest(req.query);
  if (parsed.error) return res.status(400).json(parsed.error);

  const { email, since, until } = parsed;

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
    // Client navigated away or pressed Stop: cancel the server-side walk too.
    if (!finished) cancelScan(scanId);
  });

  const send = (event, data) => {
    if (!closed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  const cached = cachedPayload(email, since, until);
  if (cached) {
    send("done", cached);
    return res.end();
  }

  try {
    const signal = createScan(scanId);
    const payload = await findPendingForEmail({
      email,
      since,
      until,
      onProgress: (progress) => send("progress", progress),
      signal,
    });
    if (!payload.stopped) storePayload(email, since, until, payload);
    finished = true;
    send("done", payload);
  } catch (err) {
    console.error("[pending] stream email=%s error=%s", email, err.message);
    finished = true;
    send("failure", { error: "Lookup failed" });
  } finally {
    endScan(scanId);
    res.end();
  }
}

export {
  findPendingForEmail,
  classifyForEmail,
  submissionMentionsEmail,
  needsWorkflowDetails,
  pendingStreamHandler,
};
export default pendingHandler;
