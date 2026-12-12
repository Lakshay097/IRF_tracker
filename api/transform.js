/**
 * transform.js — maps a raw JotForm IRF (Inventory Request Form) submission
 * into the flattened shape public/app.js's renderCard() expects.
 *
 * This deliberately does NOT reuse any Travel Desk field ids, approver roles,
 * or status meanings. The IRF form is the source of truth here.
 *
 * Field ID reference (IRF form 231751320990049):
 *   3   fullName                      5   employeeId
 *   6   pwEmail                       7   phoneNumber
 *   8   alternate phone               9   designation
 *   12  typeOf (Type of Request)      17  requested department
 *   18  your department               22-25, 46, 47, 49, 57, 64, 82,
 *                                     112, 118, 121, 140  inventory widgets
 *   27  reasonOf                     29  previousRequest
 *   31  reasonOf31 (replacement reason)
 *   34  delivery address widget       36  inventory requested (checkbox)
 *   38  hodApprover                  39  final approver
 *   40  uniqueId (IRF-XXXXX)         41  itApprover
 *   42  requestFor                   43  candidateId
 *   44  candidate final approver     50  stock required next month
 *   51  ETA                          59  tags (Todo / In Progress / Done)
 *   62  storeIncharge                63  regional store lead
 *   67  fullAddress                  69  requested organization
 *   73  reason of requirement        80  HR approver
 *   97  candidate HOD approver       99  candidate department
 *   100 complaint / repair item      102 issue description
 *   105 replacement item details     108 replacement item type
 *   125 IT ticket                    132 reporting manager
 *   139 SSO email                    141 courier delivery address
 */

const FIELD = {
  fullName: "3",
  employeeId: "5",
  pwEmail: "6",
  phoneNumber: "7",
  alternatePhone: "8",
  designation: "9",
  requestType: "12",
  requestedDepartment: "17",
  yourDepartment: "18",
  reasonOfRequirement: "27",
  previousRequest: "29",
  reasonOfReplacement: "31",
  deliveryAddress: "34",
  personalAddress: "35",
  inventoryRequested: "36",
  hodApprover: "38",
  finalApprover: "39",
  uniqueId: "40",
  itApprover: "41",
  requestFor: "42",
  candidateId: "43",
  candFinalApprover: "44",
  stockNextMonth: "50",
  eta: "51",
  previousId: "52",
  requestedDepartmentDropdown: "54",
  deliveryAddressDropdown: "55",
  tags: "59",
  yourDepartmentDropdown: "60",
  storeIncharge: "62",
  regionalStoreLead: "63",
  fullAddress: "67",
  requestedOrganization: "69",
  reasonOfRequirementCaps: "73",
  hrApprover: "80",
  candHod: "97",
  requestedCandidateDept: "99",
  complaintRepairItem: "100",
  issueDescription: "102",
  replacementItemDetails: "105",
  replacementItemType: "108",
  itTicket: "125",
  reportingManager: "132",
  ssoEmail: "139",
  courierDeliveryAddress: "141",
};

// Configurable-list widgets on the IRF form. Their answers are JSON strings
// such as [{"Software":"Figma","Quantity":"1"}].
const INVENTORY_FIELDS = [
  ["22", "Software"],
  ["23", "Apparel"],
  ["24", "Electronics"],
  ["25", "Furniture"],
  ["46", "Stationery"],
  ["47", "Others (IT)"],
  ["49", "Setup"],
  ["57", "Fire Safety Equipment"],
  ["64", "IT Accessories"],
  ["82", "Experiment Kit"],
  ["112", "Other Software Related"],
  ["118", "Other AI Subscription"],
  ["121", "IT Asset"],
  ["140", "Courier / Parcel"],
];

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

function answerToText(value) {
  if (value === null || value === undefined) return "";

  if (Array.isArray(value)) {
    return value.map(answerToText).filter(Boolean).join(", ");
  }

  if (typeof value === "object") {
    if (value.full) return String(value.full);
    if (value.datetime) return String(value.datetime);

    const addressParts = [
      value.addr_line1,
      value.addr_line2,
      value.city,
      value.state,
      value.postal,
      value.country,
    ].filter(Boolean);
    if (addressParts.length) return addressParts.join(", ");

    if (value.year || value.month || value.day) {
      const date = [value.year, value.month, value.day].filter(Boolean).join("-");
      const time = [value.hour, value.minutes].filter(Boolean).join(":");
      return [date, time].filter(Boolean).join(" ");
    }

    return Object.values(value).map(answerToText).filter(Boolean).join(" ");
  }

  return String(value).trim();
}

function getText(answers, fieldId) {
  return answerToText(getAnswer(answers, fieldId));
}

function firstText(...values) {
  for (const value of values) {
    const text = answerToText(value);
    if (text) return text;
  }
  return "";
}

const PREVIOUS_REQUEST_PLACEHOLDER =
  /^(na|n\.?a\.?|none|non|null|nil|no|not available|not applicable|nothing|[-\u2014.]+|0+)$/i;

function normalizePreviousRequestId(...values) {
  // The form lets requesters type anything here; placeholders mean "no
  // previous IRF", so they must not be shown as a real request ID. Check every
  // candidate: one field may hold "NA" while another holds the actual IRF id.
  for (const value of values) {
    const text = answerToText(value).replace(/^#\s*/, "").trim();
    if (!text) continue;
    if (PREVIOUS_REQUEST_PLACEHOLDER.test(text)) continue;
    // "#IRF-V6Z7A", "IRF - 8L5ON" and "irf2h4g6" all name the same kind of id.
    const match = text.match(/IRF\s*-?\s*([A-Za-z0-9]{5})\b/);
    if (match) return `IRF-${match[1].toUpperCase()}`;
    return text;
  }
  return "";
}

function normalizeItems(raw) {
  const parsed = typeof raw === "string" ? safeJsonParse(raw, null) : raw;
  if (!parsed) return [];

  if (Array.isArray(parsed)) {
    return parsed.flatMap((item) => {
      if (item && typeof item === "object") return [item];
      return item ? [{ Item: String(item) }] : [];
    });
  }

  if (typeof parsed === "object") return [parsed];
  return [{ Item: String(parsed) }];
}

function collectInventoryGroups(answers) {
  const groups = [];

  for (const [fieldId, category] of INVENTORY_FIELDS) {
    const items = normalizeItems(getAnswer(answers, fieldId));
    if (items.length) groups.push({ category, items });
  }

  return groups;
}

function buildFormApprovers(answers, requestFor) {
  const approvers = [
    { roleKey: "hod", label: "HOD Approver", email: getText(answers, FIELD.hodApprover) },
    { roleKey: "final", label: "Final Approver", email: getText(answers, FIELD.finalApprover) },
    { roleKey: "it", label: "IT Approver", email: getText(answers, FIELD.itApprover) },
    { roleKey: "hr", label: "HR Approver", email: getText(answers, FIELD.hrApprover) },
    {
      roleKey: "candidate_hod",
      label: "Candidate HOD Approver",
      email: getText(answers, FIELD.candHod),
    },
    {
      roleKey: "candidate_final",
      label: "Candidate Final Approver",
      email: getText(answers, FIELD.candFinalApprover),
    },
    {
      roleKey: "reporting_manager",
      label: "Reporting Manager",
      email: getText(answers, FIELD.reportingManager),
    },
    {
      roleKey: "store_incharge",
      label: "Store Incharge",
      email: getText(answers, FIELD.storeIncharge),
    },
    {
      roleKey: "regional_store_lead",
      label: "Regional Store Lead",
      email: getText(answers, FIELD.regionalStoreLead),
    },
  ].filter((approver) => approver.email);

  // Candidate requests don't always populate every widget. Keep the request
  // type visible to the caller even if only some approvers are present.
  if (String(requestFor || "").toLowerCase().includes("candidate")) {
    // Nothing extra to add — the approver list above already includes the
    // candidate-specific fields when they have values.
  }

  return approvers;
}

function parseAssigneeEmails(properties = {}) {
  const emails = [];

  if (properties.assigneeEmail) emails.push(properties.assigneeEmail);

  const rawGroup = properties.assigneeEmails;
  if (typeof rawGroup === "string") {
    const parsed = safeJsonParse(rawGroup, null);
    if (parsed && typeof parsed === "object") {
      emails.push(...Object.values(parsed));
    } else if (!parsed) {
      emails.push(rawGroup);
    }
  } else if (rawGroup && typeof rawGroup === "object") {
    emails.push(...Object.values(rawGroup));
  }

  return [...new Set(
    emails
      .filter(Boolean)
      .flatMap((email) => String(email).split(","))
      .map((email) => email.trim().toLowerCase())
      .filter(Boolean)
  )];
}

function taskAction(task, options = {}) {
  const properties = task.properties || {};
  const outcome = properties.outcomeInfo || {};
  const outcomeText = `${outcome.text || ""} ${outcome.type || ""}`.toLowerCase();
  const status = String(task.status || "").toUpperCase();

  // Workflows can close an untouched task with a custom "Expired" outcome
  // (e.g. the approver never responded before the deadline). That must not
  // count as an approval merely because the task status is COMPLETED.
  if (/expir/.test(outcomeText)) return "EXPIRED";
  // Custom outcomes are free text: "Denied wrt SOP" must be a rejection even
  // though it does not literally contain the word "deny".
  if (/den(y|ied)|reject|declin|disapprov/.test(outcomeText)) return "DENY";
  // Custom outcomes that are neither an approval nor a rejection. An approver
  // can declare their step unnecessary ("Not Required") or bounce the request
  // back for changes ("Request Restarted"). Both end up COMPLETED with a
  // custom outcome, so they must be recognised before the APPROVE fallback or
  // the tracker silently counts them as approvals.
  if (/not\s*required/.test(outcomeText)) return "NOT_REQUIRED";
  if (/restart/.test(outcomeText)) return "RESTARTED";
  if (status === "COMPLETED") {
    // When a workflow expires, JotForm auto-completes the untouched approval
    // tasks without an outcome. Treat those as expired, never as approvals.
    if (!properties.outcomeInfo && options.expiredInstance) return "EXPIRED";
    return "APPROVE";
  }
  if (status === "ACTIVE") return "PENDING";
  return "PENDING";
}

// The approver's rejection/expiry note lives on properties.comment. Newer
// JotForm payloads keep it as a plain string, older ones as an object.
function taskComment(properties = {}) {
  const raw = properties.comment;
  if (!raw) return "";
  if (typeof raw === "string") return raw.trim();
  if (typeof raw === "object") {
    return String(raw.text || raw.value || raw.comment || raw.message || "").trim();
  }
  return String(raw).trim();
}

function taskOutcomeText(properties = {}) {
  return String(properties.outcomeInfo?.text || "").trim();
}

function actionRank(action) {
  if (action === "DENY") return 5;
  if (action === "EXPIRED") return 4;
  if (action === "APPROVE") return 3;
  if (action === "NOT_REQUIRED") return 2;
  if (action === "RESTARTED") return 2;
  return 1;
}

function taskAssigneeName(properties, email) {
  const user = properties.assigneeUser;
  if (user && String(user.email || "").toLowerCase() === email) {
    return user.name || "";
  }

  const recipients = Array.isArray(properties.recipients) ? properties.recipients : [];
  const match = recipients.find(
    (recipient) => String(recipient?.email || "").toLowerCase() === email
  );
  return match?.name || "";
}

function mergeActionState(state, action, actionDate, meta = {}) {
  if (!state) {
    return {
      action,
      actionDate,
      comment: meta.comment || "",
      outcomeText: meta.outcomeText || "",
    };
  }

  const newer =
    actionDate &&
    (!state.actionDate ||
      new Date(actionDate).getTime() >= new Date(state.actionDate).getTime());

  if (actionRank(action) > actionRank(state.action) || newer) {
    return {
      action,
      actionDate,
      comment: meta.comment || state.comment || "",
      outcomeText: meta.outcomeText || state.outcomeText || "",
    };
  }

  return meta.comment && !state.comment ? { ...state, comment: meta.comment } : state;
}

function latestDate(dates) {
  return (
    dates
      .filter(Boolean)
      .sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0] || ""
  );
}

function earliestDate(dates) {
  return (
    dates
      .filter(Boolean)
      .sort((a, b) => new Date(a).getTime() - new Date(b).getTime())[0] || ""
  );
}

function extractWorkflowSteps(workflowInstance, formApprovers = [], options = {}) {
  const taskList = Array.isArray(workflowInstance?.taskList)
    ? workflowInstance.taskList
    : [];

  // A workflow that ended with the custom "Expired" outcome auto-completes the
  // unanswered approval tasks; remember that so they are not read as approvals.
  const expiredInstance = taskList.some((task) =>
    /expir/i.test(JSON.stringify(task.properties?.outcomeInfo || {}))
  );

  // Task properties carry the assignee's display name, which is more useful
  // than the generic "Approver" fallback.
  const nameByEmail = new Map();
  for (const task of taskList) {
    const properties = task.properties || {};
    for (const email of parseAssigneeEmails(properties)) {
      const name = taskAssigneeName(properties, email);
      if (name && !nameByEmail.has(email)) nameByEmail.set(email, name);
    }
  }

  const formByEmail = new Map(
    formApprovers.map((approver) => [approver.email.toLowerCase(), approver])
  );

  // IRF workflow approvals can be assigned to several people at once. JotForm
  // marks these tasks with approvalOptions.option ("first" = either approver
  // can approve, "all" = everyone must approve). They are one approval step,
  // not consecutive steps.
  const groupMeta = new Map();
  const groupKeyByEmail = new Map();

  // Detect group approvals: tasks with multiple assignees that share the same
  // approvalOptions.option ("first" = either can approve, "all" = everyone must).
  for (const [index, task] of taskList.entries()) {
    const properties = task.properties || {};
    const emails = parseAssigneeEmails(properties);
    if (emails.length < 2) continue;

    const key = [...emails].sort().join("|");
    if (!groupMeta.has(key)) {
      groupMeta.set(key, {
        emails,
        option: properties.approvalOptions?.option || "first",
        order: index,
      });
    }
    for (const email of emails) groupKeyByEmail.set(email, key);
  }

  const groupState = new Map();
  const singleState = new Map();

  for (const [index, task] of taskList.entries()) {
    const properties = task.properties || {};
    const emails = parseAssigneeEmails(properties);
    if (!emails.length) continue;

    const action = taskAction(task, { expiredInstance });
    const actionDate =
      properties.outcomeInfo?.updated_at || task.updated_at || task.created_at || "";
    const meta = {
      comment: taskComment(properties),
      outcomeText: taskOutcomeText(properties),
    };

    const touchedGroups = new Set();
    for (const email of emails) {
      const key = groupKeyByEmail.get(email);
      if (key) touchedGroups.add(key);
    }

    for (const key of touchedGroups) {
      const meta = groupMeta.get(key);
      if (!groupState.has(key)) {
        groupState.set(key, { members: new Map(), order: meta?.order ?? index });
      }
      const state = groupState.get(key);
      state.order = Math.min(state.order, index);

      for (const email of emails) {
        if (!meta.emails.includes(email)) continue;
        state.members.set(
          email,
          mergeActionState(state.members.get(email), action, actionDate, meta)
        );
      }
    }

    for (const email of emails) {
      if (groupKeyByEmail.has(email)) continue;
      const existing = singleState.get(email);
      const merged = mergeActionState(existing, action, actionDate, meta);
      singleState.set(email, { ...merged, order: existing?.order ?? index });
    }
  }

  const labelFor = (email) =>
    nameByEmail.get(email) || formByEmail.get(email)?.label || email;

  const steps = [];

  for (const [key, state] of groupState) {
    const meta = groupMeta.get(key);
    const members = meta.emails.map((email) => {
      const member = state.members.get(email) || {
        action: "PENDING",
        actionDate: "",
      };
      return {
        email,
        name: nameByEmail.get(email) || "",
        label: labelFor(email),
        action: member.action,
        actionDate: member.actionDate,
        comment: member.comment || "",
        outcomeText: member.outcomeText || "",
      };
    });

    const strongest = members.reduce(
      (best, member) =>
        actionRank(member.action) > actionRank(best.action) ? member : best,
      { action: "PENDING", actionDate: "" }
    );

    const approvedDates = members
      .filter((member) => member.action === "APPROVE")
      .map((member) => member.actionDate);
    const deniedDates = members
      .filter((member) => member.action === "DENY")
      .map((member) => member.actionDate);

    // "first"/"any" groups complete as soon as one person approves, so the
    // first approval date is the meaningful one. "all" groups need everyone.
    const firstResponse =
      meta.option === "first" || meta.option === "any" || !meta.option;
    const actionDate =
      strongest.action === "DENY"
        ? latestDate(deniedDates)
        : approvedDates.length
          ? firstResponse
            ? earliestDate(approvedDates)
            : latestDate(approvedDates)
          : strongest.actionDate;

    const labels = [
      ...new Set(members.map((member) => member.name || member.label || member.email)),
    ];
    const roleKeys = new Set(
      members
        .map((member) => formByEmail.get(member.email)?.roleKey)
        .filter(Boolean)
    );

    steps.push({
      email: members[0]?.email || "",
      emails: meta.emails,
      name: labels.join(" or "),
      label: labels.join(" or "),
      roleKey: roleKeys.size === 1 ? [...roleKeys][0] : "approval_group",
      group: true,
      approvalOption: meta.option || "first",
      action: strongest.action,
      actionDate,
      comment:
        strongest.comment || members.find((member) => member.comment)?.comment || "",
      outcomeText:
        strongest.outcomeText ||
        members.find((member) => member.outcomeText)?.outcomeText ||
        "",
      members,
      order: state.order,
    });
  }

  for (const [email, state] of singleState) {
    const formApprover = formByEmail.get(email);
    const name = nameByEmail.get(email) || "";
    const label = formApprover?.label || name || "Approver";

    steps.push({
      email,
      emails: [email],
      name,
      label,
      roleKey: formApprover?.roleKey || "approver",
      group: false,
      approvalOption: "",
      action: state.action,
      actionDate: state.actionDate,
      comment: state.comment || "",
      outcomeText: state.outcomeText || "",
      members: [
        {
          email,
          name,
          label,
          action: state.action,
          actionDate: state.actionDate,
          comment: state.comment || "",
          outcomeText: state.outcomeText || "",
        },
      ],
      order: state.order,
    });
  }

  // JotForm's workflow taskList only contains steps that have been created so
  // far — later approvers have no tasks yet. Fill the remaining chain from the
  // form's approver fields so pending/unopened requests still show every
  // approver instead of a truncated 1-2 node chain. Skipped when the workflow
  // has already ended (e.g. approved before every role was asked).
  if (options.fillUnreached === false) {
    return steps
      .sort((a, b) => a.order - b.order)
      .map(({ order, ...step }) => step);
  }

  const coveredEmails = new Set();
  for (const step of steps) {
    for (const email of step.emails || []) {
      coveredEmails.add(String(email).toLowerCase().trim());
    }
  }

  let nextOrder = steps.reduce((max, step) => Math.max(max, step.order ?? 0), -1) + 1;
  for (const approver of formApprovers) {
    const email = String(approver.email || "").trim();
    if (!email || coveredEmails.has(email.toLowerCase())) continue;
    coveredEmails.add(email.toLowerCase());

    const label = approver.label || "Approver";
    steps.push({
      email,
      emails: [email],
      name: "",
      label,
      roleKey: approver.roleKey || "approver",
      group: false,
      approvalOption: "",
      action: "PENDING",
      actionDate: "",
      comment: "",
      outcomeText: "",
      members: [
        { email, name: "", label, action: "PENDING", actionDate: "", comment: "", outcomeText: "" },
      ],
      order: nextOrder++,
      unreached: true,
    });
  }

  return steps
    .sort((a, b) => a.order - b.order)
    .map(({ order, ...step }) => step);
}

/**
 * Canonical display statuses understood by public/app.js:
 *   Completed | Approved | In Progress | Pending | On Hold | Rejected |
 *   Cancelled | Expired | Invalid Request
 *
 * Jotform exposes a call-to-action label in workflowStatusDetails.text while
 * a request is still ACTIVE ("Approve"), so that label must not be treated as
 * the completed outcome. The workflow task list is authoritative for pending
 * vs approved vs rejected.
 */
function deriveDisplayStatus(workflowStatus, workflowStatusDetails, tags = "", steps = [], instanceStatus = "") {
  const rawStatus = String(workflowStatus || "").toLowerCase();
  const details = String(workflowStatusDetails?.text || "").toLowerCase();
  const tagText = String(tags || "").toLowerCase();
  const combined = `${rawStatus} ${details}`;

  // The workflow instance state is the ground truth for whether the flow has
  // ended ("Approve" is also JotForm's call-to-action label while ACTIVE).
  const instanceDone = /complete|finish|terminate/i.test(String(instanceStatus || ""));

  // Manual ops completion on the form's Tags widget wins.
  if (/\bdone\b|\bcompleted\b|\bfulfilled\b/.test(tagText)) return "Completed";

  if (steps.some((step) => step.action === "DENY")) return "Rejected";
  if (steps.some((step) => step.action === "EXPIRED")) return "Expired";
  if (combined.includes("invalid request")) return "Invalid Request";
  // The workflow was closed with the custom "Not Required" outcome — an
  // approver (usually the final one) decided their step was unnecessary.
  // Checked on the steps too: JotForm's sheets /rows endpoint reports such
  // instances as generic COMPLETED, hiding the outcome from workflowStatus.
  if (combined.includes("not required") || steps.some((step) => step.action === "NOT_REQUIRED")) {
    return "Not Required";
  }
  if (combined.includes("expired")) return "Expired";
  if (/deny|denied|reject|declin/.test(combined)) return "Rejected";
  if (combined.includes("cancel")) return "Cancelled";
  if (combined.includes("complete")) return "Completed";

  // A COMPLETED instance that ends on an approval is approved, even when the
  // task list is missing its final approval task (auto-skipped by a branch).
  if (instanceDone) {
    if (/approve/.test(combined)) return "Approved";
    return "Completed";
  }

  const approvalSteps = steps.filter((step) => step.action === "APPROVE");
  if (steps.length && approvalSteps.length === steps.length) return "Approved";

  if (rawStatus === "active" || steps.some((step) => step.action === "PENDING")) {
    return "In Progress";
  }

  if (combined.includes("approve")) return "Approved";
  if (combined.includes("hold")) return "On Hold";
  if (combined.includes("pending")) return "Pending";

  return "In Progress";
}

/**
 * Build the fallback human-readable "pending with" string used by the UI when
 * a full timeline isn't available.
 */
function derivePendingStage(displayStatus, formApprovers, steps, workflowStatusDetails) {
  const status = String(displayStatus || "").toLowerCase();

  if (status === "rejected" || status === "invalid request") {
    const denied = steps.find((step) => step.action === "DENY");
    if (denied) return `Declined by ${denied.label}: ${denied.email}`;
    if (workflowStatusDetails?.errorReason) {
      return `Declined: ${workflowStatusDetails.errorReason}`;
    }
    return "Declined by Admin";
  }

  if (status === "expired") {
    const expiredStep = steps.find((step) => step.action === "EXPIRED");
    if (expiredStep) {
      const who = (expiredStep.emails?.length ? expiredStep.emails : [expiredStep.email])
        .filter(Boolean)
        .join(" or ");
      return `Expired awaiting ${expiredStep.label}: ${who}`;
    }
    return "Expired";
  }

  if (status === "cancelled") return "Cancelled";
  if (status === "completed" || status === "approved") return "Done";
  if (status === "not required") {
    const skipped = steps.find((step) => step.action === "NOT_REQUIRED");
    if (skipped) {
      const who = (skipped.emails?.length ? skipped.emails : [skipped.email])
        .filter(Boolean)
        .join(" or ");
      return `Marked Not Required by ${skipped.label}: ${who}`;
    }
    return "Marked Not Required";
  }

  const pending = steps.find((step) => step.action === "PENDING");
  if (pending) {
    const who = pending.group
      ? (pending.emails || []).join(" or ")
      : pending.email;
    const note = pending.group ? " (either can approve)" : "";
    return `Pending with ${pending.label}: ${who}${note}`;
  }

  // If no workflow steps but we have form approvers, use the first one
  if (formApprovers.length) {
    return `Pending with ${formApprovers[0].label}: ${formApprovers[0].email}`;
  }

  return "Pending";
}

function buildApproverMap(formApprovers) {
  const map = {};
  for (const approver of formApprovers) {
    if (approver.roleKey === "hod") map.hod = { email: approver.email, label: approver.label };
    if (approver.roleKey === "final") map.final = { email: approver.email, label: approver.label };
    if (approver.roleKey === "it") map.it = { email: approver.email, label: approver.label };
    if (approver.roleKey === "hr") map.hr = { email: approver.email, label: approver.label };
  }
  return map;
}

function buildDecision(displayStatus, steps = [], formApprovers = [], workflowStatusDetails = {}, threadSummary = {}) {
  const status = String(displayStatus || "").toLowerCase();

  const denied = steps.find((step) => step.action === "DENY");
  if (denied) {
    const denier =
      (denied.group ? (denied.members || []).find((member) => member.action === "DENY") : null) ||
      denied;
    const email = denier.email || denied.email || "";
    const formApprover = formApprovers.find(
      (approver) => email && approver.email.toLowerCase() === email.toLowerCase()
    );
    return {
      type: "rejected",
      outcome: denied.outcomeText || workflowStatusDetails?.text || "Rejected",
      byName: denier.name || denied.name || "",
      byLabel: formApprover?.label || denier.label || denied.label || "",
      byEmail: email,
      at: denier.actionDate || denied.actionDate || "",
      reason:
        denier.comment ||
        denied.comment ||
        workflowStatusDetails?.errorReason ||
        "",
      stage: denied.label || "",
    };
  }

  const expired = steps.find((step) => step.action === "EXPIRED");
  if (expired) {
    const emails = (expired.emails?.length ? expired.emails : [expired.email]).filter(Boolean);
    const awaiting = emails.map((email) => {
      const member = (expired.members || []).find(
        (candidate) => candidate.email && candidate.email.toLowerCase() === email.toLowerCase()
      );
      const formApprover = formApprovers.find(
        (approver) => approver.email.toLowerCase() === email.toLowerCase()
      );
      return {
        email,
        name: member?.name || "",
        label: formApprover?.label || member?.label || expired.label || "Approver",
      };
    });
    return {
      type: "expired",
      outcome: expired.outcomeText || "Expired",
      at: expired.actionDate || "",
      awaiting,
      reason: expired.comment || workflowStatusDetails?.errorReason || "",
      stage: expired.label || "",
    };
  }

  if (status === "cancelled") {
    return {
      type: "cancelled",
      byEmail: threadSummary.lastActor || "",
      at: threadSummary.lastActorDate || "",
      reason: workflowStatusDetails?.errorReason || "",
    };
  }

  if (status === "not required") {
    const skipped = steps.find((step) => step.action === "NOT_REQUIRED");
    const restarted = steps.find((step) => step.action === "RESTARTED");
    if (skipped) {
      return {
        type: "not_required",
        outcome: skipped.outcomeText || "Not Required",
        byName: skipped.name || "",
        byLabel: skipped.label || "",
        byEmail: skipped.email || "",
        at: skipped.actionDate || "",
        stage: skipped.label || "",
      };
    }
    if (restarted) {
      return {
        type: "restarted",
        outcome: restarted.outcomeText || "Request Restarted",
        byName: restarted.name || "",
        byLabel: restarted.label || "",
        byEmail: restarted.email || "",
        at: restarted.actionDate || "",
        stage: restarted.label || "",
      };
    }
  }

  return null;
}

/**
 * Lifecycle of the workflow run — when the request expired, and whether/when
 * the flow was restarted afterwards.
 *
 * JotForm restarts create a fresh workflow instance for the same submission
 * (the old one is not linked anywhere the API exposes), so after a restart:
 *   - the restart moment DOES come through: the new instance is created at
 *     restart time and its audit thread logs a RESTART_EDIT event;
 *   - the previous run's exact expiry timestamp does NOT survive. Older
 *     "Request Restarted" task outcomes keep their stamps inside the same
 *     instance, so those are picked up too when present.
 */
function threadRestartEvent(workflowInstance) {
  const thread = Array.isArray(workflowInstance?.thread) ? workflowInstance.thread : [];
  const event = thread.find((entry) => /restart/i.test(String(entry?.action_type || "")));
  if (!event) return null;
  return {
    at: event.created_at || event.updated_at || workflowInstance?.created_at || "",
    byEmail: event.user?.email || "",
    byName: event.user?.name || "",
  };
}

function taskRestartOutcome(taskList) {
  let latest = null;
  for (const task of taskList) {
    const outcome = task.properties?.outcomeInfo || {};
    if (!/restart/i.test(`${outcome.text || ""} ${outcome.type || ""}`)) continue;
    const when = outcome.updated_at || task.updated_at || "";
    if (!when) continue;
    if (!latest || new Date(when).getTime() > new Date(latest.at).getTime()) {
      latest = {
        at: when,
        outcomeText: outcome.text || "Request Restarted",
        byEmail: task.properties?.assigneeEmail || "",
        byName: taskAssigneeName(task.properties || {}, String(task.properties?.assigneeEmail || "")),
      };
    }
  }
  return latest;
}

function extractLifecycle(workflowInstance) {
  if (!workflowInstance) return null;

  const taskList = Array.isArray(workflowInstance.taskList) ? workflowInstance.taskList : [];

  // Expiry moment of this run: the task JotForm auto-closed with the custom
  // "Expired" outcome carries the stamp in its outcomeInfo.updated_at.
  let expiredAt = "";
  for (const task of taskList) {
    const outcome = task.properties?.outcomeInfo || {};
    if (!/expir/i.test(`${outcome.text || ""} ${outcome.type || ""}`)) continue;
    const when = outcome.updated_at || task.updated_at || "";
    if (when && (!expiredAt || new Date(when).getTime() > new Date(expiredAt).getTime())) {
      expiredAt = when;
    }
  }

  const restartEvent = threadRestartEvent(workflowInstance);
  const restartOutcome = taskRestartOutcome(taskList);

  if (!expiredAt && !restartEvent && !restartOutcome) return null;

  return {
    expiredAt,
    restartedAt: restartEvent?.at || restartOutcome?.at || "",
    restartedByEmail: restartEvent?.byEmail || restartOutcome?.byEmail || "",
    restartedByName: restartEvent?.byName || restartOutcome?.byName || "",
    restartedVia: restartEvent ? "instance_restart" : restartOutcome ? "task_outcome" : "",
  };
}

function buildThreadSummary(steps) {
  const rejected = steps.find((step) => step.action === "DENY");
  const datedSteps = steps
    .filter((step) => step.actionDate)
    .slice()
    .sort((a, b) => new Date(a.actionDate) - new Date(b.actionDate));
  const last = datedSteps[datedSteps.length - 1];

  // For group rejections, find the specific member who denied
  let rejectedBy = rejected?.email || "";
  if (rejected?.group && rejected.members) {
    const denier = rejected.members.find((m) => m.action === "DENY");
    if (denier) rejectedBy = denier.email || rejectedBy;
  }

  return {
    lastActor: last?.email || "",
    lastActorDate: last?.actionDate || "",
    rejectedBy,
    rejectedAt: rejected?.actionDate || "",
  };
}

/**
 * Main transform: raw JotForm IRF submission + status block + workflow instance
 * -> renderCard() shape.
 */
function mapSubmissionForFrontend(raw, statusBlock = {}, workflowInstance = null) {
  const answers = raw.answers || {};

  const fullName = getText(answers, FIELD.fullName);
  const officialEmail =
    getText(answers, FIELD.pwEmail) || getText(answers, FIELD.ssoEmail);
  const employeeId = getText(answers, FIELD.employeeId);
  const phoneNumber = getText(answers, FIELD.phoneNumber);
  const alternatePhone = getText(answers, FIELD.alternatePhone);
  const designation = getText(answers, FIELD.designation);
  const typeOfRequest = getText(answers, FIELD.requestType);
  const requestFor = getText(answers, FIELD.requestFor);
  const candidateId = getText(answers, FIELD.candidateId);

  const requestedDepartment = firstText(
    getAnswer(answers, FIELD.requestedDepartment),
    getAnswer(answers, FIELD.requestedDepartmentDropdown),
    getAnswer(answers, FIELD.requestedCandidateDept)
  );
  const yourDepartment = firstText(
    getAnswer(answers, FIELD.yourDepartment),
    getAnswer(answers, FIELD.yourDepartmentDropdown)
  );

  const previousRequest = normalizePreviousRequestId(
    getAnswer(answers, FIELD.previousRequest),
    getAnswer(answers, FIELD.previousId)
  );
  const reasonOfRequirement = firstText(
    getAnswer(answers, FIELD.reasonOfRequirement),
    getAnswer(answers, FIELD.reasonOfRequirementCaps)
  );
  const reasonOfReplacement = getText(answers, FIELD.reasonOfReplacement);
  const deliveryAddress = firstText(
    getAnswer(answers, FIELD.deliveryAddress),
    getAnswer(answers, FIELD.deliveryAddressDropdown),
    getAnswer(answers, FIELD.courierDeliveryAddress),
    getAnswer(answers, FIELD.fullAddress)
  );
  const fullAddress = getText(answers, FIELD.fullAddress);
  const personalAddress = getText(answers, FIELD.personalAddress);
  const inventoryRequested = getText(answers, FIELD.inventoryRequested);
  const stockNextMonth = getText(answers, FIELD.stockNextMonth);
  const eta = getText(answers, FIELD.eta);
  const tags = getText(answers, FIELD.tags);
  const itTicket = getText(answers, FIELD.itTicket);
  const requestedOrganization = getText(answers, FIELD.requestedOrganization);
  const complaintRepairItem = getText(answers, FIELD.complaintRepairItem);
  const issueDescription = getText(answers, FIELD.issueDescription);
  const replacementItemType = getText(answers, FIELD.replacementItemType);

  const uniqueId = getText(answers, FIELD.uniqueId);
  const ssoEmail = getText(answers, FIELD.ssoEmail);

  const formApprovers = buildFormApprovers(answers, requestFor);
  const instanceStatus = String(workflowInstance?.status || "");
  const instanceDone = /complete|finish|terminate/i.test(instanceStatus);
  const steps = extractWorkflowSteps(workflowInstance, formApprovers, {
    // A finished workflow will never ask the remaining form approvers —
    // adding them would show fake "pending" steps on approved requests.
    fillUnreached: !instanceDone,
  });
  const displayStatus = deriveDisplayStatus(
    statusBlock.workflowStatus,
    statusBlock.workflowStatusDetails,
    tags,
    steps,
    instanceStatus
  );
  const pendingStage = derivePendingStage(
    displayStatus,
    formApprovers,
    steps,
    statusBlock.workflowStatusDetails
  );
  const threadSummary = buildThreadSummary(steps);
  const decision = buildDecision(
    displayStatus,
    steps,
    formApprovers,
    statusBlock.workflowStatusDetails,
    threadSummary
  );
  const lifecycle = extractLifecycle(workflowInstance);
  // Decision banners read the restart straight off `decision`, while the
  // full history stays on `lifecycle` for exports and the expiry list.
  if (lifecycle?.restartedAt && decision) {
    decision.restarted = {
      at: lifecycle.restartedAt,
      byEmail: lifecycle.restartedByEmail,
      byName: lifecycle.restartedByName,
    };
  }
  if (lifecycle?.expiredAt && decision?.type === "expired" && !decision.at) {
    decision.at = lifecycle.expiredAt;
  }

  const replacementItemDetails = normalizeItems(
    getAnswer(answers, FIELD.replacementItemDetails)
  );
  const inventoryGroups = collectInventoryGroups(answers);

  return {
    id: raw.id,
    requestId: uniqueId,
    fullName,
    officialEmail,
    employeeId,
    phoneNumber,
    alternatePhone,
    designation,
    typeOfRequest,
    requestFor,
    candidateId,
    requestedDepartment,
    yourDepartment,
    previousRequest,
    reasonOfRequirement,
    reasonOfReplacement,
    deliveryAddress,
    fullAddress,
    personalAddress,
    inventoryRequested,
    inventoryGroups,
    stockNextMonth,
    eta,
    tags,
    itTicket,
    requestedOrganization,
    complaintRepairItem,
    issueDescription,
    replacementItemType,
    ssoEmail,
    displayStatus,
    pendingStage,
    replacementItemDetails,
    decision,
    lifecycle,
    approvalFlow: {
      approvers: buildApproverMap(formApprovers),
      approverList: formApprovers,
      steps,
      threadSummary,
    },
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
  };
}

export {
  mapSubmissionForFrontend,
  deriveDisplayStatus,
  extractWorkflowSteps,
  extractLifecycle,
};
