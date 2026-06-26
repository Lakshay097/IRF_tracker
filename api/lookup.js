import crypto from 'crypto';

const COOKIE_NAME    = 'pw_session';
const JOTFORM_BASE   = 'https://pw.jotform.com/API';
const PAGE_LIMIT     = 1000;
const LOOKBACK_DAYS  = 25;

function parseCookies(req) {
  const cookieHeader = req.headers.cookie || '';
  return Object.fromEntries(
    cookieHeader.split(';').map(v => v.trim()).filter(Boolean).map(v => {
      const i = v.indexOf('=');
      return [decodeURIComponent(v.slice(0, i)), decodeURIComponent(v.slice(i + 1))];
    })
  );
}

function verifySessionToken(token) {
  try {
    if (!token) return null;
    const secret = process.env.SESSION_SECRET;
    if (!secret) throw new Error('SESSION_SECRET is not configured');
    const [payloadB64, sig] = token.split('.');
    if (!payloadB64 || !sig) return null;
    const expectedSig = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
    if (sig !== expectedSig) return null;
    const json = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!json?.email || !json?.exp) return null;
    if (Date.now() > json.exp) return null;
    if (!String(json.email).toLowerCase().endsWith('@pw.live')) return null;
    return json;
  } catch { return null; }
}

function normalize(value) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}
function valuesMatch(a, b)   { return normalize(a) === normalize(b); }
function valueContains(a, b) { return normalize(a).includes(normalize(b)); }
function getAnswers(submission) { return submission?.answers || {}; }

function parseOptionsArray(optionsArray) {
  if (!optionsArray) return null;
  if (typeof optionsArray === 'object') return optionsArray;
  try { return JSON.parse(optionsArray); } catch { return null; }
}

function unwrapOptionKey(raw) {
  const value = String(raw ?? '').trim();
  const match  = value.match(/^\{?([^{}]+)\}?$/);
  return match ? match[1] : value;
}

function getAnswerDisplayValue(item) {
  if (!item) return '';
  const raw = item.answer;
  if (raw == null) return '';
  if (item.type === 'control_radio' || item.type === 'control_dropdown') {
    const options = parseOptionsArray(item.options_array || item.options);
    const key     = unwrapOptionKey(raw);
    if (options && options[key]?.value) return options[key].value;
  }
  return raw;
}

function findAnswerItemByField(submission, fieldName) {
  const answers = getAnswers(submission);
  const target  = normalize(fieldName);
  for (const key of Object.keys(answers)) {
    const item = answers[key];
    if (normalize(item?.name) === target || normalize(item?.text) === target) return item;
  }
  return null;
}

function findAnswerByField(submission, fieldName) {
  const item = findAnswerItemByField(submission, fieldName);
  return getAnswerDisplayValue(item);
}

function findAnswerByQid(submission, qid) {
  const answers = getAnswers(submission);
  return answers[String(qid)] || null;
}

function parseWidgetAnswer(submission, fieldName) {
  const item = findAnswerItemByField(submission, fieldName);
  if (!item?.answer) return null;
  try {
    return typeof item.answer === 'string' ? JSON.parse(item.answer) : item.answer;
  } catch { return null; }
}

function getOverallStatusInfo(submission) {
  const item = findAnswerByQid(submission, 34) || findAnswerItemByField(submission, 'Overall Status');
  if (!item) return { raw: '', key: '', label: '' };
  const raw     = String(item.answer ?? '').trim();
  const key     = unwrapOptionKey(raw);
  const options = parseOptionsArray(item.options_array || item.options);
  const label   = options?.[key]?.value || raw;
  return { raw, key, label };
}

function getApprovers(submission) {
  const answers = getAnswers(submission);
  return {
    l1:  answers['166']?.answer || answers['11']?.answer || findAnswerByField(submission, 'L1 Approver') || '',
    l2:  answers['167']?.answer || answers['12']?.answer || findAnswerByField(submission, 'L2 Approver') || '',
    hod: answers['174']?.answer || answers['165']?.answer || findAnswerByField(submission, 'HOD Approver') || findAnswerByField(submission, 'CXO') || ''
  };
}

// ── Thread parsing ────────────────────────────────────────────────────────────
// Returns { steps, pendingStage, terminalEvent, rejectedBy, ... }
function parseThread(threadList, approvers) {
  if (!Array.isArray(threadList) || threadList.length === 0) return { steps: [], pendingStage: null };

  const sorted = [...threadList].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));

  // Collect APPROVE_REJECT events in order
  const approvalEvents = sorted.filter(ev => ev?.actionType === 'APPROVE_REJECT');

  const steps = approvalEvents.map((ev, idx) => {
    const details      = ev.actionDetails || {};
    const email        = (details.assigneeEmail || ev.user?.email || '').toLowerCase().trim();
    const assigneeName = details.assigneeUser?.name || ev.user?.name || '';

    const rawAction = (details.type || details.text || '').toUpperCase();
    let action = '';
    if (rawAction === 'APPROVE' || rawAction === 'APPROVED') action = 'APPROVE';
    else if (['REJECT','DENY','DENIED','REJECTED'].includes(rawAction)) action = 'DENY';
    if (!action && details.outcomeID != null)
      action = String(details.outcomeID) === '1' ? 'APPROVE' : 'DENY';

    // Determine role by matching approvers
    let role = 'approver';
    const { l1, l2, hod } = approvers;
    if (l1 && normalize(l1) === normalize(email)) role = 'L1';
    else if (l2 && normalize(l2) === normalize(email)) role = 'L2';
    else if (hod && normalize(hod) === normalize(email)) role = 'HOD';

    return {
      email,
      name:       assigneeName,
      action,     // 'APPROVE' | 'DENY' | ''
      actionDate: ev.timestamp || '',
      stepId:     String(ev.elementID || idx),
      stepOrder:  idx,
      comment:    details.comment || null,
      role,
    };
  });

  // Build a per-approver action map from thread truth
  const actionMap = {};
  for (const step of steps) {
    if (step.email) actionMap[normalize(step.email)] = step.action;
  }

  // Check for terminal COMPLETE event
  const completeEv = sorted.findLast?.(ev => ev?.actionType === 'COMPLETE') ||
    [...sorted].reverse().find(ev => ev?.actionType === 'COMPLETE');
  const terminalEvent = completeEv ? {
    type:     'COMPLETE',
    actor:    completeEv.user?.email || '',
    actorName:completeEv.user?.name  || '',
    date:     completeEv.timestamp   || '',
  } : null;

  // Derive pendingStage from thread truth
  const { l1, l2, hod } = approvers;
  const getAction = email => email ? (actionMap[normalize(email)] || '') : '';

  const isDone   = v => v === 'APPROVE';
  const isDenied = v => v === 'DENY';

  let pendingStage = null;

  const overall = { label: '' }; // checked by caller before this

  if (hod && !l1) {
    if      (isDenied(getAction(hod))) pendingStage = `Declined by HOD`;
    else if (isDone(getAction(hod)))   pendingStage = 'Completed';
    else                               pendingStage = `Pending with HOD`;
  } else if (l1 && !l2 && !hod) {
    if      (isDenied(getAction(l1))) pendingStage = `Declined by L1`;
    else if (isDone(getAction(l1)))   pendingStage = 'Completed';
    else                              pendingStage = `Pending with L1`;
  } else if (l1 && l2 && !hod) {
    if      (isDenied(getAction(l1)))  pendingStage = `Declined by L1`;
    else if (!isDone(getAction(l1)))   pendingStage = `Pending with L1`;
    else if (isDenied(getAction(l2)))  pendingStage = `Declined by L2`;
    else if (isDone(getAction(l2)))    pendingStage = 'Completed';
    else                               pendingStage = `Pending with L2`;
  } else if (l1 && hod && !l2) {
    if      (isDenied(getAction(l1)))  pendingStage = `Declined by L1`;
    else if (!isDone(getAction(l1)))   pendingStage = `Pending with L1`;
    else if (isDenied(getAction(hod))) pendingStage = `Declined by HOD`;
    else if (isDone(getAction(hod)))   pendingStage = 'Completed';
    else                               pendingStage = `Pending with HOD`;
  } else if (l1 && l2 && hod) {
    if      (isDenied(getAction(l1)))  pendingStage = `Declined by L1`;
    else if (!isDone(getAction(l1)))   pendingStage = `Pending with L1`;
    else if (isDenied(getAction(l2)))  pendingStage = `Declined by L2`;
    else if (!isDone(getAction(l2)))   pendingStage = `Pending with L2`;
    else if (isDenied(getAction(hod))) pendingStage = `Declined by HOD`;
    else if (isDone(getAction(hod)))   pendingStage = 'Completed';
    else                               pendingStage = `Pending with HOD`;
  }

  // Append email to stage label
  if (pendingStage) {
    if (pendingStage.includes('L1') && l1)   pendingStage += `: ${l1}`;
    if (pendingStage.includes('L2') && l2)   pendingStage += `: ${l2}`;
    if (pendingStage.includes('HOD') && hod) pendingStage += `: ${hod}`;
  }

  return { steps, pendingStage, terminalEvent, actionMap };
}

// ── Fetch thread ──────────────────────────────────────────────────────────────
async function fetchThread({ apiKey, submissionId }) {
  if (!submissionId) return [];
  try {
    const url = new URL(`${JOTFORM_BASE}/submission/${submissionId}/thread`);
    url.searchParams.set('apiKey', apiKey);
    const res = await fetch(url.toString());
    if (!res.ok) return [];
    const data = await res.json();
    if (Array.isArray(data)) return data;
    if (data && typeof data === 'object')
      return data.content ?? data.thread ?? data.data ?? [];
    return [];
  } catch { return []; }
}

function getOverallDisplayStatus(submission, pendingStage) {
  const overall = getOverallStatusInfo(submission);
  const workflowStatus   = normalize(submission?.workflowStatus);
  const submissionStatus = normalize(submission?.status);

  if (overall.key === 'hsgb3xk1njm' || normalize(overall.label) === 'done') return 'Completed';
  if (overall.key === 'tohiovnljo'  || normalize(overall.label) === 'pending from vendor') return 'Pending';
  if (overall.key === 'wtmcwp100nb' || normalize(overall.label) === 'on hold') return 'On Hold';
  if (overall.key === 'tlj6i15afe'  || normalize(overall.label) === 'cancelled by user') return 'Cancelled';
  if (overall.key === '97xnzaxfcnf' || normalize(overall.label) === 'declined by admin') return 'Rejected';

  if (pendingStage) {
    if (pendingStage.startsWith('Declined')) return 'Rejected';
    if (pendingStage === 'Completed')        return 'Completed';
    if (pendingStage.startsWith('Pending'))  return 'Waiting for Approval';
  }

  if (workflowStatus === 'approve') return 'Approved';
  if (workflowStatus === 'deny' || workflowStatus === 'denied') return 'Rejected';
  if (submissionStatus === 'active') return 'Waiting for Approval';
  return 'Unknown';
}

function getLookupValues(submission) {
  const overall = getOverallStatusInfo(submission);
  return {
    id:               submission?.id || '',
    requestId:        findAnswerByField(submission, 'Unique ID')           || '',
    initialRequestId: findAnswerByField(submission, 'Initial Request ID')  || '',
    employeeId:       findAnswerByField(submission, 'EmployeeID')          || '',
    officialEmail:    findAnswerByField(submission, 'Official Email Id')   || '',
    fullName:         findAnswerByField(submission, 'Full Name')           || '',
    workflowStatus:   submission?.workflowStatus || '',
    workflowActionText: submission?.workflowStatusDetails?.text || '',
    overallStatus:    overall.label || '',
    overallStatusKey: overall.key   || '',
  };
}

function submissionContainsValue(submission, target, { partial = false } = {}) {
  const answers   = getAnswers(submission);
  const values    = getLookupValues(submission);
  const approvers = getApprovers(submission);
  const needle    = normalize(target);

  const topLevelValues = [
    submission?.id, submission?.form_id, submission?.status, submission?.workflowStatus,
    submission?.workflowStatusDetails?.text,
    values.requestId, values.initialRequestId, values.employeeId, values.officialEmail,
    values.fullName, values.overallStatus, approvers.l1, approvers.l2, approvers.hod,
  ];

  for (const val of topLevelValues) {
    const hay = normalize(val);
    if (!hay) continue;
    if (partial ? hay.includes(needle) : hay === needle) return true;
  }

  for (const key of Object.keys(answers)) {
    const item = answers[key];
    const val  = getAnswerDisplayValue(item);
    if (val == null) continue;

    if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') {
      const hay = normalize(val);
      if (partial ? hay.includes(needle) : hay === needle) return true;
    }
    if (Array.isArray(val)) {
      if (val.some(x => { const h = normalize(x); return partial ? h.includes(needle) : h === needle; })) return true;
    }
    if (typeof val === 'object' && !Array.isArray(val)) {
      for (const nested of Object.values(val)) {
        const h = normalize(nested);
        if (partial ? h.includes(needle) : h === needle) return true;
      }
    }
  }
  return false;
}

function matchSubmission(submission, queryId, field, partial) {
  const values = getLookupValues(submission);
  if (field) {
    const requestedField = normalize(field);
    let fieldValue = '';
    if      (requestedField === 'requestid')        fieldValue = values.requestId;
    else if (requestedField === 'initialrequestid') fieldValue = values.initialRequestId;
    else if (requestedField === 'employeeid')       fieldValue = values.employeeId;
    else if (requestedField === 'officialemail')    fieldValue = values.officialEmail;
    else if (requestedField === 'fullname')         fieldValue = values.fullName;
    else if (requestedField === 'workflowstatus')   fieldValue = values.workflowStatus;
    else if (requestedField === 'overallstatus')    fieldValue = values.overallStatus;
    else fieldValue = findAnswerByField(submission, field);
    if (!String(fieldValue || '').trim()) return false;
    return partial ? valueContains(fieldValue, queryId) : valuesMatch(fieldValue, queryId);
  }
  return submissionContainsValue(submission, queryId, { partial });
}

// ── Fetch submissions (with addWorkflowStatus=1) ──────────────────────────────
async function fetchSubmissionPage({ apiKey, formId, offset, limit, cutoffDate }) {
  const url = new URL(`${JOTFORM_BASE}/form/${formId}/submissions`);
  url.searchParams.set('apiKey', apiKey);
  url.searchParams.set('limit', String(limit));
  url.searchParams.set('offset', String(offset));
  url.searchParams.set('orderby[created_at]', 'desc');
  url.searchParams.set('addWorkflowStatus', '1');         // ← key fix

  if (cutoffDate) {
    url.searchParams.set('filter[created_at][gt]', cutoffDate.toISOString().slice(0, 10));
  }

  const response = await fetch(url.toString());
  const text     = await response.text();
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('Invalid response from Jotform'); }
  if (!response.ok || data?.responseCode !== 200) throw new Error(data?.message || 'Failed to fetch submissions from Jotform');
  return data?.content || [];
}

// ── Build full response ───────────────────────────────────────────────────────
async function buildResponse(submission, apiKey) {
  const values    = getLookupValues(submission);
  const approvers = getApprovers(submission);
  const overall   = getOverallStatusInfo(submission);

  const travelerDetails    = parseWidgetAnswer(submission, "Traveler's Details");
  const bookingDetails     = parseWidgetAnswer(submission, 'Booking Details');
  const stayDetails        = parseWidgetAnswer(submission, 'Stay Reservation Details');
  const stayBooking        = parseWidgetAnswer(submission, 'Stay Booking Details');
  const guestDetails       = parseWidgetAnswer(submission, 'Guest Details');
  const eventDetails       = parseWidgetAnswer(submission, 'Event Details');
  const newEmployeeDetails = parseWidgetAnswer(submission, 'New Employee Details');
  const studentDetails     = parseWidgetAnswer(submission, 'Student Details');

  const submissionId = submission?.id || '';

  // ── Single thread fetch ───────────────────────────────────────────────────
  let threadList  = [];
  if (apiKey && submissionId) threadList = await fetchThread({ apiKey, submissionId });

  // Parse thread for step-level truth
  const { steps: workflowSteps, pendingStage: threadPendingStage, terminalEvent, actionMap } =
    parseThread(threadList, approvers);

  // Overall-status overrides take priority, otherwise use thread-derived stage
  let finalPendingStage = threadPendingStage || 'Unknown';
  if (overall.key === 'hsgb3xk1njm' || normalize(overall.label) === 'done')                  finalPendingStage = 'Done';
  if (overall.key === 'tohiovnljo'  || normalize(overall.label) === 'pending from vendor')    finalPendingStage = 'Pending from Vendor';
  if (overall.key === 'wtmcwp100nb' || normalize(overall.label) === 'on hold')                finalPendingStage = 'On Hold';
  if (overall.key === 'tlj6i15afe'  || normalize(overall.label) === 'cancelled by user')      finalPendingStage = 'Cancelled by User';
  if (overall.key === '97xnzaxfcnf' || normalize(overall.label) === 'declined by admin')      finalPendingStage = 'Declined by Admin';

  const displayStatus = getOverallDisplayStatus(submission, finalPendingStage);

  // Per-approver statuses from thread actionMap
  const getApproverStatus = email => {
    if (!email || !actionMap) return 'Pending';
    const act = actionMap[normalize(email)];
    if (act === 'APPROVE') return 'Approved';
    if (act === 'DENY')    return 'Declined';
    return 'Pending';
  };

  return {
    // Identity
    id:        submission?.id      || '',
    formId:    submission?.form_id || '',
    createdAt: submission?.created_at || '',
    updatedAt: submission?.updated_at || '',

    // Request metadata
    requestId:            values.requestId,
    initialRequestId:     values.initialRequestId,
    typeOfRequest:        findAnswerByField(submission, 'Type of Request')                   || '',
    reservation:          findAnswerByField(submission, 'Reservation')                       || '',
    requestFor:           findAnswerByField(submission, 'Request For')                       || '',
    urgency:              findAnswerByField(submission, 'Please indicate request urgency.')  || '',
    reasonOfTravel:       findAnswerByField(submission, 'Reason Of Travel')                  || '',
    othersReasonOfTravel: findAnswerByField(submission, 'Others(Reason Of Travel)')          || '',
    submittingOnBehalf:   findAnswerByField(submission, "Submitting on Someone's Behalf?")   || '',
    needOfStay:           findAnswerByField(submission, 'Need of Stay?')                     || '',

    // Person
    employeeId:    values.employeeId,
    fullName:      values.fullName,
    officialEmail: values.officialEmail,
    memberPwid:    findAnswerByField(submission, 'Member PWID who will use this service') || '',
    department:    findAnswerByField(submission, 'Department')  || '',
    designation:   findAnswerByField(submission, 'Designation') || '',
    costCenter:    findAnswerByField(submission, 'Cost center') || '',

    // Status
    submissionStatus:   submission?.status || '',
    workflowStatus:     values.workflowStatus,
    workflowActionText: values.workflowActionText,
    overallStatus:      values.overallStatus,
    displayStatus,
    pendingStage:       finalPendingStage,
    spent:              findAnswerByField(submission, 'Spent') || '',

    // Approval flow — enriched with thread truth
    approvalFlow: {
      workflowInstanceId: submission?.workflowInstanceID || '',
      currentStage:       finalPendingStage,
      approvers: {
        l1:  { email: approvers.l1,  status: getApproverStatus(approvers.l1)  },
        l2:  { email: approvers.l2,  status: getApproverStatus(approvers.l2)  },
        hod: { email: approvers.hod, status: getApproverStatus(approvers.hod) },
      },
      steps: workflowSteps,
      terminalEvent,
    },

    // Travel & stay details
    travelerDetails,
    bookingDetails,
    stayDetails,
    stayBooking,
    guestDetails,
    eventDetails,
    newEmployeeDetails,
    studentDetails,

    raw: submission,
  };
}

// ── Main handler ──────────────────────────────────────────────────────────────
export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const cookies = parseCookies(req);
    const session = verifySessionToken(cookies[COOKIE_NAME]);
    if (!session) return res.status(401).json({ error: 'Unauthorized' });

    const { id, field, partial } = req.query;
    const queryId = String(id || '').trim();
    if (!queryId) return res.status(400).json({ error: 'Missing required query parameter: id' });

    const JOTFORM_API_KEY = process.env.JOTFORM_API_KEY;
    const JOTFORM_FORM_ID = process.env.JOTFORM_FORM_ID;
    if (!JOTFORM_API_KEY || !JOTFORM_FORM_ID)
      return res.status(500).json({ error: 'Jotform is not configured on the server' });

    const fieldName    = String(field   || '').trim() || null;
    const allowPartial = String(partial || '').toLowerCase() === 'true';
    const cutoffDate   = new Date(Date.now() - LOOKBACK_DAYS * 24 * 60 * 60 * 1000);

    let offset  = 0;
    let matched = null;

    while (true) {
      const submissions = await fetchSubmissionPage({
        apiKey: JOTFORM_API_KEY,
        formId: JOTFORM_FORM_ID,
        offset,
        limit:  PAGE_LIMIT,
        cutoffDate,
      });

      if (!submissions.length) break;

      const recent = submissions.filter(sub => new Date(sub?.created_at || 0) >= cutoffDate);
      matched = recent.find(sub => matchSubmission(sub, queryId, fieldName, allowPartial));
      if (matched) break;

      const hitOldData = submissions.some(sub => new Date(sub?.created_at || 0) < cutoffDate);
      if (hitOldData || submissions.length < PAGE_LIMIT) break;
      offset += PAGE_LIMIT;
    }

    if (!matched) {
      return res.status(404).json({
        error:       'No matching request found',
        searchedFor: queryId,
        field:       fieldName,
        partial:     allowPartial,
        window:      `Last ${LOOKBACK_DAYS} days`,
      });
    }

    return res.status(200).json(await buildResponse(matched, JOTFORM_API_KEY));
  } catch (err) {
    return res.status(500).json({ error: err?.message || 'Internal server error' });
  }
}