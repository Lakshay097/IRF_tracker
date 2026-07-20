/**
 * transform.js — maps a raw JotForm submission (answers keyed by field id)
 * into the flattened shape public/app.js's renderCard() expects.
 *
 * Field ID reference (from this form's structure):
 *   9   fullName            10  officialEmail
 *   7   employeeId          6   urgency ("isThe")
 *   5   submittingOnBehalf  16  requestFor
 *   17  typeOfRequest       18  reservation
 *   80  designation         112 costCenter
 *   161 reasonOfTravel      179 department
 *   11  l1Approver          166 l1Approver166 (alt/blank duplicate)
 *   12  l2Approver          167 l2Approver167 (alt/blank duplicate)
 *   174 cxo174 (HOD/CXO Approver)  165 cxo (older CXO field)
 *   25  travelerDetails (Travel-type requests)
 *   26  bookingDetails (itinerary, Travel-type)
 *   28  stay reservation details (Stay-type requests — table of traveler+stay info)
 *   31  uniqueId (the TDR-XXXXX request id)
 *   180-183 spend fields (flight/stay/train/other)
 *
 * NOTE ON ASSUMPTIONS: the approval "steps" timeline (per-approver
 * approve/deny actions with timestamps) isn't confirmed against a real
 * `actionsRunHistory` payload yet — I don't have a verified schema for that
 * array's contents. This mapper currently leaves `approvalFlow.steps` empty
 * and instead builds a `pendingStage` string, which is what app.js's
 * fallback logic (Source 3 in resolveStepClass/buildPendingBanner) uses when
 * no thread/step data is present. If you want the fuller step-by-step
 * timeline (colored dots per approver with real timestamps), share one
 * sanitized `actionsRunHistory` array (field names/structure only, not real
 * emails/names) and I'll wire up proper step extraction.
 */

function safeJsonParse(str, fallback) {
  if (!str || typeof str !== "string") return fallback;
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

function getAnswer(answers, fieldId) {
  return answers?.[fieldId]?.answer ?? null;
}

/**
 * Maps the raw "overallStatus" radio field + workflowStatus into the
 * canonical displayStatus strings app.js's statusDisplay() understands:
 * 'Completed' | 'Approved' | 'Waiting for Approval' | 'Pending' | 'On Hold' | 'Rejected' | 'Cancelled'
 */
function deriveDisplayStatus(workflowStatus, workflowStatusDetails, overallStatusAnswer) {
  const ws = (workflowStatus || "").toLowerCase();
  const overallLabel = overallStatusAnswer
    ? String(overallStatusAnswer).replace(/[{}]/g, "").toLowerCase()
    : "";

  // Manual "Done" from the ops team takes priority over an auto-expiry —
  // it means the request was fulfilled even if the approval chain timed out.
  if (overallLabel.includes("done")) return "Completed";

  if (ws.includes("approve") && !ws.includes("expired")) return "Approved";
  if (ws.includes("expired")) return "Cancelled";
  if (ws.includes("deny") || ws.includes("denied") || ws.includes("reject")) return "Rejected";
  if (ws.includes("cancel")) return "Cancelled";

  if (overallLabel.includes("hold")) return "On Hold";
  if (overallLabel.includes("vendor")) return "Pending";
  if (overallLabel.includes("cancel")) return "Cancelled";
  if (overallLabel.includes("declin")) return "Rejected";

  return "Waiting for Approval";
}

/**
 * Builds a human-readable pendingStage string like "Pending with L1: email"
 * or "Declined by L1: email" — this is the fallback source app.js's
 * banner/step logic uses when no per-step thread data is available.
 */
function derivePendingStage(displayStatus, approvers, workflowStatusDetails) {
  const ds = displayStatus.toLowerCase();

  if (ds === "rejected") {
    // We don't have a confirmed way to know WHICH approver rejected without
    // real thread/step data — errorReason sometimes hints at it.
    if (workflowStatusDetails?.errorReason) {
      return `Declined: ${workflowStatusDetails.errorReason}`;
    }
    return "Declined by Admin";
  }
  if (ds === "cancelled") return "Cancelled";
  if (ds === "completed" || ds === "approved") return "Done";

  // Default: assume it's pending with the first approver in the chain.
  const first = approvers.l1 || approvers.l2 || approvers.hod;
  if (first?.email) {
    const label = approvers.l1 ? "L1" : approvers.l2 ? "L2" : "HOD";
    return `Pending with ${label}: ${first.email}`;
  }

  return "Pending";
}

/**
 * Main transform: raw JotForm submission + status block -> renderCard() shape.
 */
function mapSubmissionForFrontend(raw, statusBlock) {
  const answers = raw.answers || {};

  const fullName = getAnswer(answers, "9");
  const officialEmail = getAnswer(answers, "10");
  const employeeId = getAnswer(answers, "7");
  const urgency = getAnswer(answers, "6");
  const submittingOnBehalf = getAnswer(answers, "5");
  const requestFor = getAnswer(answers, "16");
  const typeOfRequest = getAnswer(answers, "17");
  const reservation = getAnswer(answers, "18");
  const designation = getAnswer(answers, "80");
  const costCenter = getAnswer(answers, "112");
  const reasonOfTravel = getAnswer(answers, "161");
  const department = getAnswer(answers, "179");
  const uniqueId = getAnswer(answers, "31");
  const overallStatusAnswer = getAnswer(answers, "34");

  // Approvers — prefer the primary field, fall back to the alt/duplicate field.
  const l1Email = getAnswer(answers, "11") || getAnswer(answers, "166");
  const l2Email = getAnswer(answers, "12") || getAnswer(answers, "167");
  const hodEmail = getAnswer(answers, "174") || getAnswer(answers, "165");

  const approvalFlowApprovers = {
    ...(l1Email && { l1: { email: l1Email } }),
    ...(l2Email && { l2: { email: l2Email } }),
    ...(hodEmail && { hod: { email: hodEmail } }),
  };

  // Traveler + booking details (Travel-type requests)
  const travelerDetails = safeJsonParse(getAnswer(answers, "25"), []);
  const bookingDetails = safeJsonParse(getAnswer(answers, "26"), []);

  // Stay-type requests: field 28 holds a combined traveler+stay table
  const stayBooking = safeJsonParse(getAnswer(answers, "28"), []);

  // Spend fields
  const spentFields = ["180", "181", "182", "183"]
    .map((id) => getAnswer(answers, id))
    .filter((v) => v != null && v !== "");
  const spent = spentFields.length
    ? spentFields.reduce((sum, v) => sum + (parseFloat(v) || 0), 0)
    : null;

  const displayStatus = deriveDisplayStatus(
    statusBlock.workflowStatus,
    statusBlock.workflowStatusDetails,
    overallStatusAnswer
  );
  const pendingStage = derivePendingStage(
    displayStatus,
    approvalFlowApprovers,
    statusBlock.workflowStatusDetails
  );

  return {
    id: raw.id,
    requestId: uniqueId,
    fullName,
    officialEmail,
    employeeId,
    urgency,
    submittingOnBehalf,
    requestFor,
    typeOfRequest,
    reservation,
    designation,
    costCenter,
    reasonOfTravel,
    department,
    displayStatus,
    pendingStage,
    travelerDetails: Array.isArray(travelerDetails) ? travelerDetails : [travelerDetails],
    bookingDetails: Array.isArray(bookingDetails) ? bookingDetails : [bookingDetails],
    stayBooking: Array.isArray(stayBooking) ? stayBooking : [stayBooking],
    spent,
    approvalFlow: {
      approvers: approvalFlowApprovers,
      steps: [], // see NOTE at top of file — needs real actionsRunHistory schema
      threadSummary: {},
    },
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
  };
}

export { mapSubmissionForFrontend };