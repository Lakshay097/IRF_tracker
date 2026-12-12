import { mapSubmissionForFrontend } from "./transform.js";
import { validateQuery } from "../lib/validation.js";
import { logValidationFailure } from "../lib/security-logger.js";

const API_KEY = process.env.JOTFORM_API_KEY;
const FORM_ID = process.env.JOTFORM_FORM_ID;

if (!API_KEY || !FORM_ID) {
  throw new Error(
    "Missing required env vars: JOTFORM_API_KEY, JOTFORM_FORM_ID"
  );
}

const BASE_URL = "https://pw.jotform.com/API";
const SUBMISSIONS_URL = `${BASE_URL}/form/${FORM_ID}/submissions`;

// "Unique ID" (control_autoincrement) — IRF-XXXXX values live in field 40.
const UNIQUE_ID_FIELD_ID = "40";

const FETCH_RETRIES = 3;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Extract a normalized status summary from a raw IRF submission.
 * Uses addWorkflowStatus data, which is the human-readable current state
 * JotForm itself shows (e.g. "Approve", "Approved", "Invalid Request").
 */
function extractStatus(sub) {
  const workflowStatus = sub.workflowStatus ?? null;
  const workflowStatusDetails = sub.workflowStatusDetails ?? null;
  const workflowInstanceID = findWorkflowInstanceId(sub);
  const automationRunHistory =
    sub.actionsRunHistory ?? sub.automationRunHistory ?? [];

  return {
    workflowStatus,
    label: workflowStatusDetails?.text ?? workflowStatus,
    color: workflowStatusDetails?.buttonColor ?? null,
    errorReason: workflowStatusDetails?.errorReason ?? null,
    workflowInstanceID,
    automationRunHistory,
  };
}

function findWorkflowInstanceId(sub) {
  if (sub?.workflowInstanceID) return sub.workflowInstanceID;

  // Newer JotForm responses keep the instance id inside a wfs_* answer.
  for (const [key, meta] of Object.entries(sub?.answers || {})) {
    if (!key.startsWith("wfs_")) continue;
    const id = meta?.answer?.workflowInstanceID;
    if (id) return id;
  }

  return null;
}

async function fetchJson(url, options = {}) {
  let lastError;

  for (let attempt = 0; attempt < FETCH_RETRIES; attempt += 1) {
    try {
      const res = await fetch(url, options);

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
      return data;
    } catch (error) {
      lastError = error;

      // A genuine 4xx (bad filter/auth) won't succeed on retry.
      if (error.status && error.status < 500 && error.status !== 429) throw error;
      if (attempt < FETCH_RETRIES - 1) await sleep(500 * (attempt + 1));
    }
  }

  throw lastError;
}

function buildSubmissionParams(filter, limit = 20) {
  const params = new URLSearchParams();
  params.set("apiKey", API_KEY);
  params.set("filter", JSON.stringify(filter));
  params.set("orderby", "created_at,desc");
  params.set("limit", String(limit));
  params.set("addWorkflowStatus", "1");
  params.set("addAutomationRunHistory", "1");
  return params;
}

/**
 * Exact match by IRF Unique ID using the official submissions endpoint.
 * This is intentionally independent of any Travel Desk sheet/view id.
 */
async function searchSubmissions(uniqueId) {
  const params = buildSubmissionParams({
    "q40:eq": uniqueId,
    "status:ne": ["ARCHIVED", "DELETED"],
  });

  const data = await fetchJson(`${SUBMISSIONS_URL}?${params.toString()}`);
  return data.content || [];
}

/**
 * Broad fallback for cases where the q40 filter isn't accepted. Results are
 * still narrowed to an exact Unique ID match by exactMatchByUniqueId().
 */
async function searchByFullText(searchTerm) {
  const params = buildSubmissionParams({
    fullText: searchTerm,
    "status:ne": ["ARCHIVED", "DELETED"],
  });

  const data = await fetchJson(`${SUBMISSIONS_URL}?${params.toString()}`);
  return data.content || [];
}

function exactMatchByUniqueId(candidates, searchTerm) {
  return candidates.filter(
    (sub) =>
      String(sub.answers?.[UNIQUE_ID_FIELD_ID]?.answer ?? "")
        .trim()
        .toUpperCase() === String(searchTerm).trim().toUpperCase()
  );
}

async function fetchWorkflowInstance(workflowInstanceID) {
  if (!workflowInstanceID) return null;

  try {
    const url = `${BASE_URL}/workflow/instance/${encodeURIComponent(workflowInstanceID)}`;
    const data = await fetchJson(url, { headers: { APIKEY: API_KEY } });
    return data.content || null;
  } catch (err) {
    console.error(`Workflow instance fetch error: ${err.message}`);
    return null;
  }
}

/**
 * Full lookup: UniqueID -> verified exact-match submission -> workflow instance.
 */
async function lookup(uniqueId) {
  let candidates = await searchSubmissions(uniqueId);
  let exactMatches = exactMatchByUniqueId(candidates, uniqueId);

  if (exactMatches.length === 0) {
    candidates = await searchByFullText(uniqueId);
    exactMatches = exactMatchByUniqueId(candidates, uniqueId);
  }

  if (exactMatches.length === 0) {
    throw new Error(`No submission found for UniqueID: ${uniqueId}`);
  }

  if (exactMatches.length > 1) {
    console.error(
      `[lookup] multiple submissions matched ${uniqueId}: ` +
        exactMatches.map((s) => s.id).join(", ")
    );
  }

  const submission = exactMatches[0];
  const workflowInstanceID = findWorkflowInstanceId(submission);
  const workflowInstance = await fetchWorkflowInstance(workflowInstanceID);

  return {
    submissionId: submission.id,
    status: extractStatus(submission),
    submission,
    workflowInstance,
  };
}

/**
 * Lookup multiple request IDs at once. Requests are run concurrently in
 * bounded batches (max 10 in flight at a time) to avoid hammering the
 * JotForm API, and no more than 30 IDs are accepted per call.
 */
const MULTI_CONCURRENCY = 10;

async function lookupMultiple(uniqueIds) {
  const results = {};

  for (let offset = 0; offset < uniqueIds.length; offset += MULTI_CONCURRENCY) {
    const batch = uniqueIds.slice(offset, offset + MULTI_CONCURRENCY);
    const settled = await Promise.all(
      batch.map(async (id) => {
        try {
          return [id, await lookup(id)];
        } catch (err) {
          return [id, { error: err.message }];
        }
      })
    );
    for (const [id, result] of settled) {
      results[id] = result;
    }
  }

  return results;
}

/**
 * Express route handler — wired up in server.js as:
 *   app.get('/api/lookup', lookupLimiter, (req, res) => lookupHandler(req, res));
 */
async function lookupHandler(req, res) {
  const idsParam = req.query.ids;
  const singleId = req.query.id;

  // Multi-id lookup: comma-separated list of request IDs
  if (idsParam) {
    const validation = validateQuery(req.query, {
      ids: { type: "alphanumeric", required: true, maxLength: 700 },
    });

    if (!validation.valid) {
      logValidationFailure(validation.errors, req);
      return res
        .status(400)
        .json({ error: "Invalid query parameters", details: validation.errors });
    }

    const rawIds = validation.data.ids;
    const uniqueIds = rawIds
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    if (uniqueIds.length === 0) {
      return res.status(400).json({ error: "No valid request IDs provided" });
    }

    if (uniqueIds.length > 30) {
      return res.status(400).json({ error: "Too many request IDs (max 30)" });
    }

    try {
      const results = await lookupMultiple(uniqueIds);
      const shaped = {};
      for (const [id, result] of Object.entries(results)) {
        if (result.error) {
          shaped[id] = { error: result.error };
        } else {
          shaped[id] = mapSubmissionForFrontend(
            result.submission,
            result.status,
            result.workflowInstance
          );
        }
      }
      res.json({ multi: true, results: shaped });
    } catch (err) {
      console.error("[lookup] multi-id error: %s", err.message);
      res.status(502).json({ error: "Lookup failed" });
    }
    return;
  }

  // Single-id lookup
  if (!singleId) {
    return res.status(400).json({ error: "Missing required parameter: id or ids" });
  }

  const validation = validateQuery(req.query, {
    id: { type: "requestId", required: true, maxLength: 50 },
  });

  if (!validation.valid) {
    logValidationFailure(validation.errors, req);
    return res
      .status(400)
      .json({ error: "Invalid query parameters", details: validation.errors });
  }

  const uniqueId = validation.data.id;

  try {
    const result = await lookup(uniqueId);
    const shaped = mapSubmissionForFrontend(
      result.submission,
      result.status,
      result.workflowInstance
    );
    res.json(shaped);
  } catch (err) {
    if (err.message.startsWith("No submission found")) {
      return res.status(404).json({ error: err.message });
    }
    console.error("[lookup] id=%s error=%s", uniqueId, err.message);
    res.status(502).json({ error: "Lookup failed" });
  }
}

// CLI entry point (unaffected by the Express handler above)
if (import.meta.url === `file://${process.argv[1]}`) {
  const uniqueId = process.argv[2];
  if (!uniqueId) {
    console.error("Usage: node lookup.js <UniqueID>");
    process.exit(1);
  }

  lookup(uniqueId)
    .then((result) => {
      console.log(`Submission ID: ${result.submissionId}`);
      console.log(`Status: ${result.status.label ?? "(none)"}`);
      console.log(`Workflow Instance: ${result.status.workflowInstanceID}`);
      if (result.status.errorReason) {
        console.log(`Note: ${result.status.errorReason}`);
      }
    })
    .catch((err) => {
      console.error("Lookup failed:", err.message);
      process.exit(1);
    });
}

export {
  searchSubmissions,
  searchByFullText,
  exactMatchByUniqueId,
  extractStatus,
  findWorkflowInstanceId,
  fetchWorkflowInstance,
  lookup,
  lookupMultiple,
};
export default lookupHandler;
