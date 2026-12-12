// api/debug.js
import { lookup } from "./lookup.js";

const DEBUG_ENABLED = process.env.DEBUG_ENABLED === "true";

export default async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  // Disabled entirely in production unless DEBUG_ENABLED=true
  if (!DEBUG_ENABLED) {
    return res.status(404).json({ error: "Not found" });
  }

  // Support ?id=IRF-XXXXX to fetch raw IRF submission data.
  const requestId = req.query.id;
  if (requestId) {
    try {
      const result = await lookup(requestId);
      const submission = result.submission;
      const workflowInstance = result.workflowInstance;

      return res.status(200).json({
        ok: true,
        requestId,
        submissionId: submission.id,
        uniqueId: submission.answers?.["40"]?.answer ?? null,
        workflowStatus: submission.workflowStatus,
        workflowStatusDetails: submission.workflowStatusDetails,
        workflowInstanceID: result.status.workflowInstanceID,
        approvalSummary: workflowInstance?.approvalSummary ?? null,
        approvers: (workflowInstance?.taskList || [])
          .filter((task) => task.properties?.assigneeEmail || task.properties?.assigneeEmails)
          .map((task) => ({
            email: task.properties?.assigneeEmail ?? null,
            emails: task.properties?.assigneeEmails ?? null,
            status: task.status,
            outcome: task.properties?.outcomeInfo ?? null,
          })),
        allAnswers: submission.answers,
      });
    } catch (err) {
      const status = err.message.startsWith("No submission found") ? 404 : 500;
      return res.status(status).json({ error: err.message });
    }
  }

  const JOTFORM_API_KEY = process.env.JOTFORM_API_KEY;
  const JOTFORM_FORM_ID = process.env.JOTFORM_FORM_ID;

  // Check JotForm reachability without leaking the key value
  let jotform = { configured: false, reachable: null };
  if (JOTFORM_API_KEY && JOTFORM_FORM_ID) {
    jotform.configured = true;
    try {
      const url = new URL(`https://pw.jotform.com/API/form/${JOTFORM_FORM_ID}`);
      const probe = await fetch(url.toString(), {
        method: "HEAD",
        headers: { APIKEY: JOTFORM_API_KEY },
      });
      jotform.reachable = probe.ok;
    } catch {
      jotform.reachable = false;
    }
  }

  const env = {
    NODE_ENV: process.env.NODE_ENV || "not set",
    APP_BASE_URL: process.env.APP_BASE_URL ? "set" : "missing",
    JOTFORM_API_KEY: JOTFORM_API_KEY ? "set" : "missing",
    JOTFORM_FORM_ID: JOTFORM_FORM_ID ? "set" : "missing",
  };

  return res.status(200).json({
    ok: true,
    env,
    jotform,
  });
}
