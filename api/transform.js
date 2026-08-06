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
 */
/**
 * NOTE ON ASSUMPTIONS: the approval "steps" timeline (per-approver
 * approve/deny actions with timestamps) is now parsed from `automationRunHistory`.
 * The schema for this array may vary - the current implementation looks for
 * common field patterns (action/status/type, approverEmail). If the pending
 * stage is still incorrect, the actual schema may differ. This mapper currently
 * leaves `approvalFlow.steps` empty and instead builds a `pendingStage` string,
 * which is what app.js's fallback logic uses when no per-step thread data is present.
 * If you want the fuller step-by-step timeline (colored dots per approver with real
 * timestamps), share one sanitized `automationRunHistory` array (field names/structure
 * only, not real emails/names) and I'll wire up proper step extraction.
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
 * 'Completed' | 'Approved' | 'Waiting for Approval' | 'Pending' | 'On Hold' | 'Rejected' | 'Cancelled' | 'Expired'
 */
function deriveDisplayStatus(workflowStatus, workflowStatusDetails, overallStatusAnswer, workflowInstance = null) {
  const ws = (workflowStatus || "").toLowerCase();
  const wsDetailsText = (workflowStatusDetails?.text || "").toLowerCase();
  const overallLabel = overallStatusAnswer
    ? String(overallStatusAnswer).replace(/[{}]/g, "").toLowerCase()
    : "";

  // Manual "Done" from the ops team takes priority over an auto-expiry —
  // it means the request was fulfilled even if the approval chain timed out.
  if (overallLabel.includes("done")) return "Completed";

  // Check for expired status in workflowStatus or workflowStatusDetails
  if (ws.includes("expired") || wsDetailsText.includes("expired")) return "Expired";

  // Check workflow instance task statuses for accurate approval state
  if (workflowInstance && workflowInstance.taskList && Array.isArray(workflowInstance.taskList)) {
    const hasActiveTask = workflowInstance.taskList.some(task => task.status === "ACTIVE");
    const hasCompletedTask = workflowInstance.taskList.some(task => task.status === "COMPLETED");
    
    // Check for expired/declined outcomes in completed tasks
    const hasExpiredOutcome = workflowInstance.taskList.some(task => 
      task.status === "COMPLETED" && 
      task.properties?.outcomeInfo?.text?.toLowerCase().includes("expired")
    );
    const hasDeclinedOutcome = workflowInstance.taskList.some(task => 
      task.status === "COMPLETED" && 
      task.properties?.outcomeInfo?.text?.toLowerCase().includes("declined") ||
      task.properties?.outcomeInfo?.text?.toLowerCase().includes("deny") ||
      task.properties?.outcomeInfo?.text?.toLowerCase().includes("reject")
    );
    
    // If any task has an expired outcome, return Expired
    if (hasExpiredOutcome) return "Expired";
    
    // If any task has a declined outcome, return Rejected
    if (hasDeclinedOutcome) return "Rejected";
    
    // If there's an active task, the workflow is still pending approval
    if (hasActiveTask) return "Waiting for Approval";
    
    // If all tasks are completed without negative outcomes, check the final workflow status
    if (hasCompletedTask && !hasActiveTask) {
      if (ws.includes("approve") && !ws.includes("expired")) return "Approved";
      if (ws.includes("expired")) return "Expired";
    }
  }

  // Fallback to workflowStatus string analysis
  if (ws.includes("approve") && !ws.includes("expired")) return "Approved";
  if (ws.includes("expired")) return "Expired";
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
function derivePendingStage(displayStatus, approvers, workflowStatusDetails, automationRunHistory = [], workflowInstance = null) {
  const ds = displayStatus.toLowerCase();

  if (ds === "rejected") {
    // Check workflow instance task data to identify which approver declined
    if (workflowInstance && workflowInstance.taskList && Array.isArray(workflowInstance.taskList)) {
      const approvalChain = [
        { role: "L1", email: approvers.l1?.email?.toLowerCase() },
        { role: "L2", email: approvers.l2?.email?.toLowerCase() },
        { role: "HOD", email: approvers.hod?.email?.toLowerCase() }
      ];

      for (const task of workflowInstance.taskList) {
        if (task.status === "COMPLETED" && task.properties?.outcomeInfo?.text) {
          const outcomeText = task.properties.outcomeInfo.text.toLowerCase();
          if (outcomeText.includes("declined") || outcomeText.includes("deny") || outcomeText.includes("reject")) {
            // Find which approver this task belongs to
            const taskEmail = task.properties?.assigneeEmail?.toLowerCase();
            if (taskEmail) {
              const approver = approvalChain.find(a => a.email === taskEmail);
              if (approver) {
                return `Declined by ${approver.role}: ${taskEmail}`;
              }
            }
          }
        }
      }
    }

    // Fallback to errorReason if available
    if (workflowStatusDetails?.errorReason) {
      return `Declined: ${workflowStatusDetails.errorReason}`;
    }
    return "Declined by Admin";
  }
  if (ds === "cancelled") return "Cancelled";
  if (ds === "completed" || ds === "approved") return "Done";

  // Use workflow instance task data to determine actual approval status
  if (workflowInstance && workflowInstance.taskList && Array.isArray(workflowInstance.taskList)) {
    // Build a map of email -> task status
    const emailToTaskStatus = {};
    for (const task of workflowInstance.taskList) {
      if (task.properties?.assigneeEmail) {
        emailToTaskStatus[task.properties.assigneeEmail.toLowerCase()] = task.status;
      }
    }

    // Determine next pending approver based on approval chain order (L1 -> L2 -> HOD)
    const approvalChain = [
      { role: "L1", email: approvers.l1?.email?.toLowerCase() },
      { role: "L2", email: approvers.l2?.email?.toLowerCase() },
      { role: "HOD", email: approvers.hod?.email?.toLowerCase() }
    ];

    for (const approver of approvalChain) {
      if (!approver.email) continue;
      
      const taskStatus = emailToTaskStatus[approver.email];
      
      // If task is ACTIVE, this approver is currently pending
      if (taskStatus === "ACTIVE") {
        return `Pending with ${approver.role}: ${approver.email}`;
      }
      // If task is COMPLETED, this approver has approved, move to next
      if (taskStatus === "COMPLETED") {
        continue;
      }
      // If no task status found, this might be the pending one
      if (!taskStatus) {
        return `Pending with ${approver.role}: ${approver.email}`;
      }
    }

    // All tasks completed - check if all approvers have approved
    let allApproved = true;
    for (const approver of approvalChain) {
      if (!approver.email) continue;
      const taskStatus = emailToTaskStatus[approver.email];
      if (taskStatus !== "COMPLETED") {
        allApproved = false;
        break;
      }
    }
    
    if (allApproved) {
      return "Done - All approvals completed";
    }
    
    // Some tasks missing - fallback to first approver
    const first = approvers.l1 || approvers.l2 || approvers.hod;
    if (first?.email) {
      const label = approvers.l1 ? "L1" : approvers.l2 ? "L2" : "HOD";
      return `Pending with ${label}: ${first.email}`;
    }
  }

  // Fallback to automationRunHistory parsing if workflow instance is not available
  const approvedApprovers = new Set();
  if (Array.isArray(automationRunHistory)) {
    for (const action of automationRunHistory) {
      // Look for approval actions - check multiple possible field name patterns
      const isApproval = 
        action.action === "approve" || 
        action.status === "approved" || 
        action.type === "approval" ||
        action.actionType === "approve" ||
        action.workflowAction === "approve" ||
        action.name?.toLowerCase().includes("approve") ||
        String(action.action || "").toLowerCase().includes("approve") ||
        String(action.status || "").toLowerCase().includes("approve");
      
      if (isApproval) {
        // Check multiple possible email field names
        const email = 
          action.approverEmail || 
          action.email || 
          action.approver?.email || 
          action.userEmail || 
          action.actor?.email ||
          action.performedBy?.email;
        
        if (email) {
          approvedApprovers.add(email.toLowerCase());
        }
      }
    }
  }

  // Determine next pending approver based on approval chain order (L1 -> L2 -> HOD)
  const approvalChain = [
    { role: "L1", email: approvers.l1?.email?.toLowerCase() },
    { role: "L2", email: approvers.l2?.email?.toLowerCase() },
    { role: "HOD", email: approvers.hod?.email?.toLowerCase() }
  ];

  for (const approver of approvalChain) {
    if (!approver.email) continue;
    
    if (!approvedApprovers.has(approver.email)) {
      // This approver hasn't approved yet - they're the pending one
      return `Pending with ${approver.role}: ${approver.email}`;
    }
  }

  // All approvers have approved but status is still pending - fallback
  const first = approvers.l1 || approvers.l2 || approvers.hod;
  if (first?.email) {
    const label = approvers.l1 ? "L1" : approvers.l2 ? "L2" : "HOD";
    return `Pending with ${label}: ${first.email}`;
  }

  return "Pending";
}

/**
 * Main transform: raw JotForm submission + status block + workflow instance -> renderCard() shape.
 */
function mapSubmissionForFrontend(raw, statusBlock, workflowInstance = null) {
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
    overallStatusAnswer,
    workflowInstance
  );
  const pendingStage = derivePendingStage(
    displayStatus,
    approvalFlowApprovers,
    statusBlock.workflowStatusDetails,
    statusBlock.automationRunHistory,
    workflowInstance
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

export { mapSubmissionForFrontend, deriveDisplayStatus };