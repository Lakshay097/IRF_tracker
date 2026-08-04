import { mapSubmissionForFrontend } from "./transform.js";
import { parseCookies, verifySessionToken, COOKIE_NAME, extractDeviceFingerprint } from "../lib/session.js";
import { validateQuery } from "../lib/validation.js";
import { logValidationFailure, logFailedAuthentication } from "../lib/security-logger.js";

const API_KEY = process.env.JOTFORM_API_KEY;
const FORM_ID = process.env.JOTFORM_FORM_ID;

if (!API_KEY || !FORM_ID) {
  throw new Error(
    "Missing required env vars: JOTFORM_API_KEY, JOTFORM_FORM_ID"
  );
}

const BASE_URL = `https://pw.jotform.com/API`;
const SHEET_ROWS_URL = `${BASE_URL}/sheets/${FORM_ID}/sheet/${FORM_ID}/view/${FORM_ID}/rows`;

// Field ID for "Unique ID" (control_autoincrement).
const UNIQUE_ID_FIELD_ID = "31";

/**
 * Extract a normalized status summary from a raw sheet-row submission object.
 * Prefers the workflow status block populated by addWorkflowStatus, since
 * that's the human-readable current state (e.g. "Pending", "Approve",
 * "Expired by RM").
 */
function extractStatus(sub) {
  const workflowStatus = sub.workflowStatus ?? null;
  const workflowStatusDetails = sub.workflowStatusDetails ?? null;
  const workflowInstanceID = sub.workflowInstanceID ?? null;
  const automationRunHistory = sub.actionsRunHistory ?? [];

  return {
    workflowStatus,               // e.g. "Approve", "Expired by RM", "Pending"
    label: workflowStatusDetails?.text ?? workflowStatus,
    color: workflowStatusDetails?.buttonColor ?? null,
    errorReason: workflowStatusDetails?.errorReason ?? null,
    workflowInstanceID,
    automationRunHistory,
  };
}

/**
 * Step 1: exact field filter via the Sheets rows endpoint.
 * Uses q31:eq for exact Unique ID match - more efficient than fullText search.
 */
async function searchByFullText(searchTerm) {
  const url = new URL(SHEET_ROWS_URL);
  url.searchParams.set(
    "filter",
    JSON.stringify({ "q31:eq": searchTerm, "status:ne": ["ARCHIVED", "DELETED"] })
  );
  url.searchParams.set("orderby", "id");
  url.searchParams.set("limit", "20");
  url.searchParams.set("addWorkflowStatus", "1");
  url.searchParams.set("addAutomationRunHistory", "1");
  url.searchParams.set("next5", "1");

  const res = await fetch(url, { headers: { APIKEY: API_KEY } });
  if (!res.ok) {
    throw new Error(`Sheets search failed: ${res.status} ${res.statusText}`);
  }
  const data = await res.json();
  return data.content || [];
}

/**
 * Step 2: exact-match filter — only keep rows where the UniqueID field
 * literally equals the search term. This is what makes the result trustworthy
 * despite fullText's broad matching.
 */
function exactMatchByUniqueId(candidates, searchTerm) {
  return candidates.filter(
    (sub) => sub.answers?.[UNIQUE_ID_FIELD_ID]?.answer === searchTerm
  );
}

/**
 * Refetch a specific row by its internal id — useful for refreshing a
 * previously found submission (e.g. to get updated status) without
 * re-running a full text search.
 */
async function fetchRowById(rowId) {
  const url = new URL(SHEET_ROWS_URL);
  url.searchParams.append("ids[]", rowId);
  url.searchParams.set("seWorkflow", "0");
  url.searchParams.set("sePortal", "0");
  url.searchParams.set("next5", "1");
  url.searchParams.set("addWorkflowStatus", "1");
  url.searchParams.set("addAutomationRunHistory", "1");

  const res = await fetch(url, { headers: { APIKEY: API_KEY } });
  if (!res.ok) {
    throw new Error(`Row refetch failed: ${res.status} ${res.statusText}`);
  }
  const data = await res.json();
  const rows = data.content || [];
  return rows.length > 0 ? rows[0] : null;
}

/**
 * Fetch workflow instance details to get actual approval task status
 */
async function fetchWorkflowInstance(workflowInstanceID) {
  if (!workflowInstanceID) return null;
  
  try {
    const url = new URL(`https://pw.jotform.com/API/workflow/instance/${workflowInstanceID}`);
    const res = await fetch(url.toString(), { headers: { APIKEY: API_KEY } });
    if (!res.ok) {
      console.error(`Workflow instance fetch failed: ${res.status}`);
      return null;
    }
    const data = await res.json();
    return data.content || null;
  } catch (err) {
    console.error(`Workflow instance fetch error: ${err.message}`);
    return null;
  }
}

/**
 * Full lookup: UniqueID -> verified exact-match id (via fullText search) ->
 * full submission details (via direct id refetch) -> workflow instance details.
 */
async function lookup(uniqueId) {
  const candidates = await searchByFullText(uniqueId);
  const exactMatches = exactMatchByUniqueId(candidates, uniqueId);

  if (exactMatches.length === 0) {
    throw new Error(`No submission found for UniqueID: ${uniqueId}`);
  }
  if (exactMatches.length > 1) {
    throw new Error(
      `Unexpected: multiple submissions matched UniqueID ${uniqueId}. ` +
        `IDs: ${exactMatches.map((s) => s.id).join(", ")}`
    );
  }

  const matchedId = exactMatches[0].id;

  const submission = await fetchRowById(matchedId);
  if (!submission) {
    throw new Error(
      `Matched id ${matchedId} via search but direct fetch returned nothing.`
    );
  }

  // Extract workflow instance ID from the workflow status field
  const workflowInstanceID = submission.answers?.['wfs_232322647930959']?.answer?.workflowInstanceID;
  const workflowInstance = await fetchWorkflowInstance(workflowInstanceID);

  return {
    submissionId: submission.id,
    status: extractStatus(submission),
    submission,
    workflowInstance,
  };
}

/**
 * Express route handler — wired up in server.js as:
 *   app.get('/api/lookup', lookupLimiter, (req, res) => lookupHandler(req, res));
 *
 * Reads `?id=` (matching what public/app.js sends), runs the lookup, then
 * maps the raw JotForm submission into the shape renderCard() expects
 * before sending the response.
 */
async function lookupHandler(req, res) {
  const validation = validateQuery(req.query, {
    id: { type: 'requestId', required: true, maxLength: 50 }
  });

  if (!validation.valid) {
    logValidationFailure(validation.errors, req);
    return res.status(400).json({ error: "Invalid query parameters", details: validation.errors });
  }

  const uniqueId = validation.data.id;

  const cookies = parseCookies(req);
  const deviceFingerprint = extractDeviceFingerprint(req);
  const session = verifySessionToken(cookies[COOKIE_NAME], deviceFingerprint, req);
  if (!session) {
    logFailedAuthentication('Missing or invalid session token', req);
    return res.status(401).json({ error: "Unauthorized" });
  }

  try {
    const result = await lookup(uniqueId);
    const shaped = mapSubmissionForFrontend(result.submission, result.status, result.workflowInstance);
    res.json(shaped);
  } catch (err) {
    if (err.message.startsWith("No submission found")) {
      return res.status(404).json({ error: err.message });
    }
    console.error('[lookup] email=%s id=%s error=%s', session.email, uniqueId, err.message);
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

export { searchByFullText, exactMatchByUniqueId, fetchRowById, extractStatus, lookup };
export default lookupHandler;