/**
 * approval-tracker.mjs — builds the IRF Approval Tracker dataset.
 *
 * Scans all IRF submissions on JotForm, resolves each one's workflow
 * instance, and flattens the approval chain into one row per IRF:
 * status, who it is pending on / expired on, and for every approval
 * level (L1, L2, ...) the approver label, email, action, when it
 * happened, how long the request waited there, and any comment.
 *
 * Reuses the battle-tested parsing in api/transform.js and the lookup
 * helpers in api/lookup.js — the same code that powers the live app.
 *
 * Output:
 *   - rows JSON  -> $TRACKER_ROWS_FILE (default: os.tmpdir()/approval-tracker-rows.json)
 *   - final CSV  -> $TRACKER_OUTPUT_DIR/IRF Approval Tracker.csv
 *                   (default: ../../ relative to this script, i.e. the project root)
 *
 * Run from traveldesk/:  node scripts/approval-tracker.mjs
 * (then: python3 scripts/make_tracker_xlsx.py  — or just `npm run tracker`)
 */

import "dotenv/config";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { mapSubmissionForFrontend } from "../api/transform.js";
import {
  extractStatus,
  findWorkflowInstanceId,
  fetchWorkflowInstance,
} from "../api/lookup.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const API_KEY = process.env.JOTFORM_API_KEY;
const FORM_ID = process.env.JOTFORM_FORM_ID;
if (!API_KEY || !FORM_ID) {
  console.error("Missing JOTFORM_API_KEY / JOTFORM_FORM_ID (check traveldesk/.env)");
  process.exit(1);
}

const BASE_URL = "https://pw.jotform.com/API";
// Primary fetch path: the Sheets-view /rows endpoint, which is reliable at
// deep offsets (see irf_sync3.py / test_sheets_endpoint.py) — unlike
// /form/{id}/submissions, which 500s unpredictably past a deep-offset ceiling.
const SUBMISSIONS_URL = `${BASE_URL}/sheets/${FORM_ID}/sheet/${FORM_ID}/view/${FORM_ID}/rows`;

const PAGE_SIZE = 200;
const WINDOW_DAYS = 7; // page within small dated windows, offset restarting at 0
const FETCH_RETRIES = 3;
const WF_CONCURRENCY = 6; // parallel workflow-instance fetches
const LEVELS = 6; // L1..L6 columns (extra steps are folded into L6)

function clampInt(value, fallback, min, max) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

// A lookback of 0 means "this calendar month only" (from the 1st, local time).
const LOOKBACK_DAYS = clampInt(process.env.TRACKER_LOOKBACK_DAYS, 0, 0, 730);
const MAX_SUBMISSIONS = clampInt(process.env.TRACKER_MAX_SUBMISSIONS, 20000, 100, 40000);
const ROWS_FILE =
  process.env.TRACKER_ROWS_FILE || path.join(os.tmpdir(), "approval-tracker-rows.json");
const OUTPUT_DIR =
  process.env.TRACKER_OUTPUT_DIR || path.resolve(__dirname, "..", "..", "..");

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------- JotForm fetch ----------------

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
      if (attempt < FETCH_RETRIES - 1) await sleep(800 * (attempt + 1));
    }
  }
  throw lastError;
}

async function fetchAllSubmissions() {
  const since =
    LOOKBACK_DAYS === 0
      ? (() => {
          const d = new Date();
          d.setDate(1);
          d.setHours(0, 0, 0, 0);
          return d.toISOString().slice(0, 19);
        })()
      : new Date(Date.now() - LOOKBACK_DAYS * 24 * 60 * 60 * 1000)
          .toISOString()
          .slice(0, 19);
  console.log(
    `📅 Scanning submissions created after ${since}` +
      (LOOKBACK_DAYS === 0 ? " (this calendar month)" : ` (last ${LOOKBACK_DAYS} days)`)
  );

  // Split [since, now] into fixed 7-day windows; paginate each window from
  // offset 0 so offsets never get deep and created_at:gt/lt bounds each call
  // (same pattern as irf_sync3.py's build_windows()).
  const nowIso = new Date().toISOString().slice(0, 19);
  const windows = [];
  for (let gt = since; gt < nowIso; gt = new Date(new Date(`${gt}Z`).getTime() + WINDOW_DAYS * 86400000).toISOString().slice(0, 19)) {
    const ltRaw = new Date(new Date(`${gt}Z`).getTime() + WINDOW_DAYS * 86400000);
    windows.push({ gt, lt: ltRaw < new Date() ? ltRaw.toISOString().slice(0, 19) : null });
  }
  console.log(`🪟 ${windows.length} window(s) of ${WINDOW_DAYS} day(s)`);

  const all = [];
  for (const win of windows) {
    let offset = 0;
    let rowsInWindow = 0;
    for (;;) {
      const filt = { "status:ne": ["ARCHIVED", "DELETED"], "created_at:gt": win.gt };
      if (win.lt) filt["created_at:lt"] = win.lt;
      const page = await requestPage(filt, offset);
      // Belt and braces: keep only rows created on/after the cutoff's date
      // even if the API ever stops honouring the filter.
      all.push(...page.filter((s) => String(s.created_at || "").slice(0, 10) >= since.slice(0, 10)));
      rowsInWindow += page.length;
      console.log(`  window [${win.gt} .. ${win.lt || "now"}] offset ${offset}: ${page.length} row(s)`);
      if (page.length < PAGE_SIZE || all.length >= MAX_SUBMISSIONS) break;
      offset += PAGE_SIZE;
      await sleep(200);
    }
    console.log(`🪟 window [${win.gt} .. ${win.lt || "now"}] done: ${rowsInWindow} row(s) (total ${all.length})`);
  }
  return all;
}

// ---------------- Row assembly ----------------

const ACTION_LABEL = {
  APPROVE: "Approved",
  PENDING: "Pending",
  EXPIRED: "Expired",
  DENY: "Rejected",
  NOT_REQUIRED: "Not Required",
  RESTARTED: "Restarted",
};

function stepEmailList(step) {
  const list = step.emails && step.emails.length ? step.emails : [step.email];
  return list.filter(Boolean).map((v) => String(v).trim());
}

function buildRow(sub, instance) {
  const mapped = mapSubmissionForFrontend(sub, extractStatus(sub), instance);
  const steps = mapped.approvalFlow?.steps || [];

  // Waiting-since: when the request landed on this step — the previous
  // step's action date, or the creation date for the first step.
  let prevDate = mapped.createdAt || "";
  const levels = [];
  for (let i = 0; i < steps.length && levels.length < LEVELS; i += 1) {
    const step = steps[i];
    const emails = stepEmailList(step);
    // Levels the workflow has not reached yet have not started waiting —
    // they only carry the chain position, no timestamps.
    const since = step.unreached ? "" : prevDate;
    if (!step.unreached && step.actionDate) prevDate = step.actionDate;

    levels.push({
      label: step.label || "Approver",
      emails: emails.join(" / "),
      action: ACTION_LABEL[step.action] || step.action || "",
      date: step.actionDate || "",
      since: since || "",
      comment: step.comment || "",
      unreached: Boolean(step.unreached),
    });
  }
  // Fold any steps beyond LEVELS into the last level as text so nothing is lost.
  if (steps.length > LEVELS) {
    const rest = steps
      .slice(LEVELS - 1)
      .map((s) => `${s.label}: ${ACTION_LABEL[s.action] || s.action}${s.actionDate ? ` @ ${s.actionDate}` : ""}`)
      .join(" | ");
    levels[levels.length - 1].comment = [levels[levels.length - 1].comment, rest]
      .filter(Boolean)
      .join(" | ");
  }

  // Who is it waiting on right now?
  const pendingStep = steps.find((s) => s.action === "PENDING");
  let pendingOn = "";
  let pendingSince = "";
  if (pendingStep) {
    const emails = stepEmailList(pendingStep).join(" or ");
    pendingOn = `${pendingStep.label}: ${emails}${pendingStep.group ? " (either can approve)" : ""}`;
    const idx = steps.indexOf(pendingStep);
    pendingSince = idx === 0 ? mapped.createdAt || "" : steps[idx - 1]?.actionDate || "";
  }

  const decision = mapped.decision || {};

  return {
    irfId: mapped.requestId || `?(submission ${mapped.id})`,
    submissionId: mapped.id,
    requestedBy: mapped.fullName || "",
    officialEmail: mapped.officialEmail || "",
    department: mapped.yourDepartment || mapped.requestedDepartment || "",
    requestType: mapped.typeOfRequest || "",
    requestFor: mapped.requestFor || "",
    createdAt: mapped.createdAt || "",
    updatedAt: mapped.updatedAt || "",
    status: mapped.displayStatus || "",
    pendingOn,
    pendingSince,
    levels,
    expiredOn: (decision.awaiting || []).map((a) => a.email).filter(Boolean).join(" or "),
    expiredAt: decision.type === "expired" ? decision.at || "" : "",
    // Whether/when the flow was restarted after an earlier expiry. JotForm
    // recreates the workflow instance on restart and stamps the moment in
    // its audit thread; the superseded run's own expiry time isn't kept.
    restartedAt: mapped.lifecycle?.restartedAt || "",
    restartedBy:
      mapped.lifecycle?.restartedByName || mapped.lifecycle?.restartedByEmail || "",
    restartedEarlierExpiry: mapped.lifecycle?.expiredAt || "",
    rejectedBy:
      decision.type === "rejected"
        ? [decision.byName, decision.byEmail].filter(Boolean).join(" ") ||
          decision.byLabel ||
          ""
        : "",
    rejectedAt: decision.type === "rejected" ? decision.at || "" : "",
    rejectReason: decision.type === "rejected" ? decision.reason || "" : "",
  };
}

// ---------------- Bounded concurrency ----------------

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
  return (fn) => new Promise((resolve, reject) => {
    queue.push({ fn, resolve, reject });
    next();
  });
}

// ---------------- Main ----------------

const submissions = await fetchAllSubmissions();
console.log(`🔎 Resolving workflow instances for ${submissions.length} submission(s) (concurrency ${WF_CONCURRENCY})...`);

const limit = createLimiter(WF_CONCURRENCY);
let done = 0;
let instanceMisses = 0;

const rows = await Promise.all(
  submissions.map((sub) =>
    limit(async () => {
      const instanceId = findWorkflowInstanceId(sub);
      let instance = null;
      if (instanceId) {
        instance = await fetchWorkflowInstance(instanceId);
        if (!instance) instanceMisses += 1;
      } else {
        instanceMisses += 1;
      }
      await sleep(150); // gentle on the JotForm API
      done += 1;
      if (done % 25 === 0 || done === submissions.length) {
        console.log(`  ${done}/${submissions.length} resolved`);
      }
      return buildRow(sub, instance);
    })
  )
);

// Newest first.
rows.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

fs.writeFileSync(ROWS_FILE, JSON.stringify(rows, null, 2));

// ---------------- CSV ----------------

const LEVEL_COLS = [];
for (let i = 1; i <= LEVELS; i += 1) {
  LEVEL_COLS.push(
    `L${i} Approver`,
    `L${i} Approver Email`,
    `L${i} Action`,
    `L${i} Action Date`,
    `L${i} Waiting Since`,
    `L${i} Comment`
  );
}
const HEADERS = [
  "IRF ID",
  "Submission ID",
  "Requested By",
  "Requester Email",
  "Department",
  "Type of Request",
  "Request For",
  "Created At",
  "Last Activity",
  "Status",
  "Pending On",
  "Waiting Since",
  ...LEVEL_COLS,
  "Expired On",
  "Expired At",
  "Flow Restarted At",
  "Restarted By",
  "Earlier Expiry Recorded",
  "Rejected By",
  "Rejected At",
  "Rejection Reason",
];

const BASE_FIELD = {
  "IRF ID": "irfId",
  "Submission ID": "submissionId",
  "Requested By": "requestedBy",
  "Requester Email": "officialEmail",
  "Department": "department",
  "Type of Request": "requestType",
  "Request For": "requestFor",
  "Created At": "createdAt",
  "Last Activity": "updatedAt",
  "Status": "status",
  "Pending On": "pendingOn",
  "Waiting Since": "pendingSince",
  "Expired On": "expiredOn",
  "Expired At": "expiredAt",
  "Flow Restarted At": "restartedAt",
  "Restarted By": "restartedBy",
  "Earlier Expiry Recorded": "restartedEarlierExpiry",
  "Rejected By": "rejectedBy",
  "Rejected At": "rejectedAt",
  "Rejection Reason": "rejectReason",
};

function cell(row, key, levelIndex) {
  // Level headers look like "L1 Approver", "L2 Approver Email", … — split on
  // the level number only, because multi-word field names ("Approver Email",
  // "Action Date") lose words with a naive split(" ")[1].
  const levelMatch = key.match(/^L(\d+)\s+(.*)$/);
  if (levelMatch) {
    const level = row.levels[Number(levelMatch[1]) - 1] || {};
    const field = levelMatch[2];
    const map = {
      Approver: "label",
      "Approver Email": "emails",
      Action: "action",
      "Action Date": "date",
      "Waiting Since": "since",
      Comment: "comment",
    };
    return level[map[field]] ?? "";
  }
  return row[BASE_FIELD[key]] ?? "";
}

function csvEscape(value) {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

const csvLines = [HEADERS.join(",")];
for (const row of rows) {
  const cells = [];
  let levelIndex = 0;
  for (const header of HEADERS) {
    // Match "L<n> " explicitly — "Last Activity" also starts with L and used
    // to poison levelIndex with NaN for the headers that follow it.
    const levelHeader = header.match(/^L(\d+)\s/);
    if (levelHeader) {
      levelIndex = Number(levelHeader[1]) - 1;
    }
    cells.push(csvEscape(cell(row, header, levelIndex)));
  }
  csvLines.push(cells.join(","));
}

const csvPath = path.join(OUTPUT_DIR, "IRF Approval Tracker.csv");
fs.writeFileSync(csvPath, "\uFEFF" + csvLines.join("\n")); // BOM so Excel opens UTF-8 cleanly

const byStatus = {};
for (const row of rows) byStatus[row.status || "(none)"] = (byStatus[row.status || "(none)"] || 0) + 1;

console.log(`\n✅ ${rows.length} IRF row(s) written`);
console.log(`   CSV : ${csvPath}`);
console.log(`   JSON: ${ROWS_FILE} (input for make_tracker_xlsx.py)`);
if (instanceMisses) {
  console.log(`   ⚠️ ${instanceMisses} submission(s) had no resolvable workflow instance — their levels come from the form's approver fields only.`);
}
console.log("\nStatus counts:", byStatus);
