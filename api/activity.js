import { validateQuery } from "../lib/validation.js";
import { extractWorkflowSteps } from "./transform.js";
import { fetchWorkflowInstance, findWorkflowInstanceId } from "./lookup.js";

const API_KEY = process.env.JOTFORM_API_KEY;
const FORM_ID = process.env.JOTFORM_FORM_ID;
const BASE_URL = "https://pw.jotform.com/API";
const SUBMISSIONS_URL = `${BASE_URL}/form/${FORM_ID}/submissions`;
const PAGE_SIZE = 100;
const MAX_PAGES = 10;
const APPROVER_FIELD_IDS = ["38", "39", "41", "44", "62", "63", "80", "97", "132"];
const WINDOW_MS = 24 * 60 * 60 * 1000;
const CACHE_MS = 30 * 1000;
const cache = new Map();

function isoFilterDate(date) {
  return date.toISOString().slice(0, 19).replace("T", " ");
}

async function fetchSubmissions(filter, offset) {
  const params = new URLSearchParams({
    apiKey: API_KEY,
    filter: JSON.stringify({ ...filter, "status:ne": ["ARCHIVED", "DELETED"] }),
    orderby: `${Object.keys(filter)[0]?.startsWith("created_at") ? "created_at" : "updated_at"},desc`,
    limit: String(PAGE_SIZE),
    offset: String(offset),
    addWorkflowStatus: "1",
  });
  const response = await fetch(`${SUBMISSIONS_URL}?${params}`);
  if (!response.ok) throw new Error(`Jotform API returned ${response.status}`);
  const data = await response.json();
  if (data?.responseCode && data.responseCode !== 200) throw new Error("Jotform API request failed");
  return data.content || [];
}

async function submissionsForApprover(email) {
  const byId = new Map();
  let truncated = false;
  let nextField = 0;
  const workers = Array.from({ length: 3 }, async () => {
    while (nextField < APPROVER_FIELD_IDS.length) {
      const fieldId = APPROVER_FIELD_IDS[nextField++];
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const items = await fetchSubmissions({ [`q${fieldId}:eq`]: email }, page * PAGE_SIZE);
        for (const item of items) if (item.id) byId.set(String(item.id), item);
        if (items.length < PAGE_SIZE) break;
        if (page === MAX_PAGES - 1) truncated = true;
      }
    }
  });
  await Promise.all(workers);
  return { submissions: [...byId.values()], truncated };
}

async function recentUpdatesSince(cutoff) {
  const items = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const batch = await fetchSubmissions({ "updated_at:gt": isoFilterDate(cutoff) }, page * PAGE_SIZE);
    items.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return items;
}

function editorEmail(submission) {
  return String(submission?.updated_by || submission?.updatedBy || submission?.updated_by_email || "")
    .trim().toLowerCase();
}

function eventTimeInWindow(value, cutoff, now) {
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && timestamp >= cutoff.getTime() && timestamp <= now.getTime();
}

function safeDate(value) {
  return value && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : "";
}

async function findActivity(email) {
  const now = new Date();
  const cutoff = new Date(now.getTime() - WINDOW_MS);
  // Request history can belong to old submissions whose created_at/updated_at
  // timestamps did not change when an approver acted. Search the form's exact
  // approver email fields first, then filter workflow task timestamps below.
  const [assigned, recentUpdates] = await Promise.all([
    submissionsForApprover(email),
    recentUpdatesSince(cutoff),
  ]);
  const byId = new Map();
  for (const submission of [...assigned.submissions, ...recentUpdates]) {
    if (submission.id) byId.set(String(submission.id), submission);
  }
  const submissions = [...byId.values()];

  const events = [];
  const concurrency = 10;
  for (let i = 0; i < submissions.length; i += concurrency) {
    await Promise.all(submissions.slice(i, i + concurrency).map(async (submission) => {
      const workflowId = findWorkflowInstanceId(submission);
      let workflow = null;
      if (workflowId) {
        try { workflow = await fetchWorkflowInstance(workflowId); }
        catch (error) { console.warn("[activity] workflow lookup failed for %s: %s", submission.id, error.message); }
      }
      const steps = extractWorkflowSteps(workflow, [], { fillUnreached: false });
      const requestId = String(submission.answers?.["40"]?.answer || "").trim();
      const asText = (answer) => {
        if (answer === null || answer === undefined) return "";
        if (typeof answer === "string") return answer.trim();
        if (Array.isArray(answer)) return answer.map(asText).filter(Boolean).join(", ");
        if (typeof answer === "object") return String(answer.full || answer.text || Object.values(answer).map(asText).filter(Boolean).join(" ")).trim();
        return String(answer).trim();
      };
      const subject = [submission.answers?.["12"]?.answer, submission.answers?.["42"]?.answer]
        .map(asText).filter(Boolean).join(" · ");

      for (const step of steps) {
        for (const member of step.members || []) {
          if (String(member.email || "").trim().toLowerCase() !== email) continue;
          // Custom outcomes ("Not Required", "Request Restarted") are tracked
          // too — they are approver actions, just not approvals or rejections.
          const actionKeys = {
            APPROVE: "approved",
            DENY: "rejected",
            NOT_REQUIRED: "not_required",
            RESTARTED: "restarted",
          };
          const actionKey = actionKeys[member.action];
          if (!actionKey || !eventTimeInWindow(member.actionDate, cutoff, now)) continue;
          events.push({
            at: safeDate(member.actionDate),
            email,
            action: actionKey,
            requestId,
            subject,
            submissionId: String(submission.id),
          });
        }
      }

      const updatedAt = safeDate(submission.updated_at);
      if (editorEmail(submission) === email && updatedAt && eventTimeInWindow(updatedAt, cutoff, now)) {
        events.push({
          at: updatedAt,
          email,
          action: "updated",
          requestId,
          subject,
          submissionId: String(submission.id),
          attribution: "Jotform does not provide changed-field details for this update.",
        });
      }
    }));
  }

  events.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return {
    email,
    since: cutoff.toISOString(),
    until: now.toISOString(),
    events,
    scanned: submissions.length,
    truncated: assigned.truncated || recentUpdates.length >= PAGE_SIZE * MAX_PAGES,
  };
}

async function activityHandler(req, res) {
  const validation = validateQuery(req.query, {
    email: { type: "email", required: true, maxLength: 254 },
  });
  if (!validation.valid) {
    return res.status(400).json({ error: "Enter a valid email address", details: validation.errors });
  }

  const email = validation.data.email.trim().toLowerCase();
  res.setHeader("Cache-Control", "no-store");
  const cached = cache.get(email);
  if (cached && Date.now() - cached.at < CACHE_MS) return res.json(cached.payload);

  try {
    const payload = await findActivity(email);
    cache.set(email, { at: Date.now(), payload });
    res.json(payload);
  } catch (error) {
    console.error("[activity] email=%s error=%s", email, error.message);
    res.status(502).json({ error: "Could not load activity from Jotform" });
  }
}

export { findActivity };
export default activityHandler;
