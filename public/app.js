/* ─── INIT ─────────────────────────────────── */
function setupFallbackLogoHandlers() {
  const loginLogoImg = document.getElementById('loginLogoImg');
  if (loginLogoImg) {
    const handleLoginError = () => {
      loginLogoImg.style.display = 'none';
      const fallback = document.getElementById('loginLogoFallback');
      if (fallback) fallback.style.display = 'flex';
    };
    if (loginLogoImg.complete && loginLogoImg.naturalWidth === 0) {
      handleLoginError();
    } else {
      loginLogoImg.addEventListener('error', handleLoginError);
    }
  }

  const navLogoImg = document.getElementById('navLogoImg');
  if (navLogoImg) {
    const handleNavError = () => {
      const parent = navLogoImg.parentNode;
      if (parent) {
        parent.innerHTML = '<span style="font-family:serif;font-size:13px;font-style:italic;color:var(--blue)">PW</span>';
      }
    };
    if (navLogoImg.complete && navLogoImg.naturalWidth === 0) {
      handleNavError();
    } else {
      navLogoImg.addEventListener('error', handleNavError);
    }
  }

  const userAvatarImg = document.getElementById('userAvatarImg');
  if (userAvatarImg) {
    const handleAvatarError = () => {
      userAvatarImg.style.display = 'none';
      const initials = document.getElementById('userAvatarInitials');
      if (initials) initials.style.display = 'block';
    };
    if (userAvatarImg.complete && userAvatarImg.naturalWidth === 0) {
      handleAvatarError();
    } else {
      userAvatarImg.addEventListener('error', handleAvatarError);
    }
  }
}

(async function init() {
  setupFallbackLogoHandlers();
  const params    = new URLSearchParams(window.location.search);
  const authError = params.get('auth_error');
  try {
    const res  = await fetch('/api/auth/session', { credentials: 'include' });
    const data = await res.json();
    data.authenticated ? showApp(data) : showLogin(authError);
  } catch { showLogin(authError); }
  if (authError) window.history.replaceState({}, '', '/');
})();

/* ─── AUTH UI ─────────────────────────────────── */
function showLogin(error) {
  document.getElementById('loginScreen').classList.add('visible');
  if (error) {
    const msgs = {
      unauthorized_domain: '⚠ Access denied. Only @pw.live accounts are allowed.',
      token_failed:        '⚠ Authentication failed. Please try again.',
      server_error:        '⚠ Server error during sign-in. Please try again.',
      no_code:             '⚠ Sign-in was cancelled. Please try again.',
      invalid_state:       '⚠ Sign-in session expired. Please try again.',
      invalid_nonce:       '⚠ Authentication replay detected. Please try again.',
    };
    const el = document.getElementById('loginError');
    el.textContent = msgs[error] || '⚠ Sign-in failed. Please try again.';
    el.style.display = 'block';
  }
}

function showApp(user) {
  document.getElementById('appScreen').classList.add('visible');
  const base     = user.name || user.email || '?';
  const initials = base.split(' ').filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');
  document.getElementById('userAvatarInitials').textContent = initials || '?';
  if (user.picture) {
    const img = document.getElementById('userAvatarImg');
    img.src = user.picture;
    img.style.display = 'block';
    document.getElementById('userAvatarInitials').style.display = 'none';
  }
  document.getElementById('dropdownName').textContent  = user.name  || '';
  document.getElementById('dropdownEmail').textContent = user.email || '';
}

/* ─── NAV EVENTS ─────────────────────────────────── */
document.getElementById('navBrand').addEventListener('click', resetToHome);
document.getElementById('userAvatar').addEventListener('click', toggleDropdown);
document.getElementById('logoutBtn').addEventListener('click', () => { window.location.href = '/api/auth/logout'; });
document.getElementById('searchBtn').addEventListener('click', doSearch);
document.getElementById('searchInput').addEventListener('keydown', e => { if (e.key === 'Enter') doSearch(); });

document.addEventListener('click', e => {
  if (!e.target.closest('.user-menu-wrap')) {
    document.getElementById('userDropdown').classList.remove('open');
  }
});

function toggleDropdown() { document.getElementById('userDropdown').classList.toggle('open'); }

function resetToHome() {
  document.getElementById('searchInput').value   = '';
  document.getElementById('resultArea').innerHTML = '';
  document.getElementById('searchInput').focus();
}

/* ─── SEARCH ─────────────────────────────────── */
async function doSearch() {
  const query = document.getElementById('searchInput').value.trim();
  const area  = document.getElementById('resultArea');
  const btn   = document.getElementById('searchBtn');
  if (!query) { document.getElementById('searchInput').focus(); return; }

  btn.disabled = true;
  btn.innerHTML = `<div style="width:14px;height:14px;border:2.5px solid rgba(255,255,255,0.3);border-top-color:white;border-radius:50%;animation:spin 0.7s linear infinite"></div><span>Searching…</span>`;
  area.innerHTML = `<div class="result-card"><div class="state-box"><div class="spinner"></div><div class="state-desc">Looking up your request…</div></div></div>`;

  try {
    const res = await fetch(`/api/lookup?id=${encodeURIComponent(query)}`, { credentials: 'include' });
    if (res.status === 401) { window.location.href = '/'; return; }
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { throw new Error(`Unexpected server response (HTTP ${res.status}).`); }
    if (res.status === 403) {
      area.innerHTML = `<div class="result-card"><div class="state-box"><div class="state-icon-wrap" style="color:var(--red)">🔒</div><div class="state-title">Access Denied</div><div class="state-desc">You do not have permission to view travel request <strong>${esc(query)}</strong>.<br>Only the request owner or authorized administrators can access this record.</div></div></div>`;
      return;
    }
    if (res.status === 404) {
      area.innerHTML = `<div class="result-card"><div class="state-box"><div class="state-icon-wrap">🔍</div><div class="state-title">No request found</div><div class="state-desc">No submission matched <strong>${esc(query)}</strong>.<br>Please check the ID and try again.</div></div></div>`;
      return;
    }
    if (!res.ok) throw new Error(data.error || `Server error ${res.status}`);
    area.innerHTML = renderCard(data);
  } catch (e) {
    area.innerHTML = `<div class="error-strip">⚠ ${esc(e.message)}</div><div class="result-card"><div class="state-box"><div class="state-icon-wrap">⚡</div><div class="state-title">Something went wrong</div><div class="state-desc">Check your connection or try again shortly.</div></div></div>`;
  } finally {
    btn.disabled = false;
    btn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg><span>Search</span>`;
  }
}

/* ─── RENDER CARD ─────────────────────────────────── */
function renderCard(sub) {
  const displayName   = sub.fullName || sub.officialEmail || sub.requestId || sub.id;
  const initials      = displayName.split(' ').filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');
  const urgencyUrgent = /urgent/i.test(sub.urgency || '');
  const statusInfo    = statusDisplay(sub.displayStatus);

  const pendingStage = sub.pendingStage || '';
  const ap           = sub.approvalFlow?.approvers || {};

  const urgencyRaw = (sub.urgency || '').toLowerCase();
  const isUrgent   = urgencyRaw.includes('urgent') || urgencyRaw.includes('24') || urgencyRaw.includes('72');
  const isSameDay  = urgencyRaw.includes('same day');

  let secondApprover = null;
  if (isSameDay && ap.hod) {
    secondApprover = { label: 'CXO Approver', email: ap.hod.email || ap.hod, roleKey: 'hod' };
  } else if (isUrgent && ap.hod) {
    secondApprover = { label: 'HOD Approver', email: ap.hod.email || ap.hod, roleKey: 'hod' };
  } else if (ap.l2) {
    secondApprover = { label: 'L2 Approver',  email: ap.l2.email  || ap.l2,  roleKey: 'l2'  };
  } else if (ap.hod) {
    secondApprover = { label: 'HOD Approver', email: ap.hod.email || ap.hod, roleKey: 'hod' };
  }

  const approvers = [
    ap.l1 && { label: 'L1 Approver', email: ap.l1.email || ap.l1, roleKey: 'l1' },
    secondApprover,
  ].filter(Boolean);

  let html = `<div class="result-card">`;

  /* ── Header ── */
  html += `<div class="card-head">
    <div class="card-head-inner">
      <div class="card-head-left">
        <div class="head-avatar">${esc(initials || '?')}</div>
        <div>
          <div class="head-name">${esc(displayName)}</div>
          <div class="head-badges">
            <span class="h-badge h-badge-id">🔖 ${esc(sub.requestId || sub.id)}</span>
            ${sub.employeeId ? `<span class="h-badge h-badge-id">🪪 ${esc(sub.employeeId)}</span>` : ''}
            ${sub.urgency    ? `<span class="h-badge ${urgencyUrgent ? 'h-badge-urgent' : 'h-badge-normal'}">${urgencyUrgent ? '⚡' : '🕐'} ${esc(sub.urgency.replace('Normal  -', 'Normal –'))}</span>` : ''}
          </div>
        </div>
      </div>
      <div class="status-pill ${statusInfo.cls}">${statusInfo.dot} ${statusInfo.label}</div>
    </div>
  </div>`;

  /* ── Requester details ── */
  const reqFields = [
    sub.officialEmail   && { k: 'Official Email',       v: sub.officialEmail   },
    sub.department      && { k: 'Department',            v: sub.department      },
    sub.designation     && { k: 'Designation',           v: sub.designation     },
    sub.costCenter      && { k: 'Cost Center',           v: sub.costCenter      },
    sub.reservation     && { k: 'Reservation Type',     v: sub.reservation     },
    sub.typeOfRequest   && { k: 'Request Type',          v: sub.typeOfRequest   },
    sub.requestFor      && { k: 'Request For',           v: sub.requestFor      },
    sub.reasonOfTravel  && { k: 'Reason of Travel',     v: sub.reasonOfTravel  },
    sub.submittingOnBehalf && sub.submittingOnBehalf !== 'No' && { k: 'Submitting On Behalf', v: sub.submittingOnBehalf },
  ].filter(Boolean);

  if (reqFields.length) {
    html += `<div class="card-section">
      <div class="section-label"><span class="section-label-icon">👤</span>Requester Details</div>
      <div class="fields-grid">
        ${reqFields.map(f => `<div class="field-chip"><div class="field-chip-key">${esc(f.k)}</div><div class="field-chip-val">${esc(f.v)}</div></div>`).join('')}
      </div>
    </div>`;
  }

  /* ── Traveler details ── */
  const travelers = sub.travelerDetails || [];
  if (travelers.length) {
    html += `<div class="card-section"><div class="section-label"><span class="section-label-icon">✈️</span>Traveler Details</div>`;
    travelers.forEach((t, i) => {
      html += `<div class="traveler-card"${i > 0 ? ' style="margin-top:10px"' : ''}>`;
      for (const [k, v] of Object.entries(t)) {
        if (!v || v === 'undefined') continue;
        html += `<div><div class="t-key">${esc(k)}</div><div class="t-val">${esc(String(v))}</div></div>`;
      }
      html += `</div>`;
    });
    html += `</div>`;
  }

  /* ── Travel itinerary ── */
  const bookings = sub.bookingDetails || [];
  if (bookings.length) {
    html += `<div class="card-section">
      <div class="section-label"><span class="section-label-icon">🛫</span>Travel Itinerary</div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>#</th><th>Route</th><th>Date &amp; Time</th><th>Visiting Reason</th><th>Purpose / Remarks</th></tr></thead>
        <tbody>`;
    bookings.forEach((b, i) => {
      const from          = b['Boarding']       || b['From'] || '';
      const to            = b['Destination']    || b['To']   || '';
      const date          = b['Departure Date'] || '';
      const time          = b['Preferred Time'] || '';
      const reason        = b['Visiting Reason'] || '';
      const purposeRemark = [b['Purpose'], b['Remark'] || b['Remarks']].filter(Boolean).join(' · ');
      html += `<tr>
        <td style="color:var(--ink-5);font-size:11px">${i + 1}</td>
        <td>${from || to ? `<span class="route-badge">
          ${from ? `<strong>${esc(from)}</strong>` : ''}
          ${from && to ? `<span class="route-arrow">→</span>` : ''}
          ${to ? `<strong>${esc(to)}</strong>` : ''}
        </span>` : '—'}</td>
        <td>${date ? esc(date) : '—'}${time ? `<br><span style="color:var(--ink-5);font-size:11px">⏰ ${esc(time)}</span>` : ''}</td>
        <td>${esc(reason) || '—'}</td>
        <td style="max-width:220px">${esc(purposeRemark) || '—'}</td>
      </tr>`;
    });
    html += `</tbody></table></div></div>`;
  }

  /* ── Stay details ── */
  const stayBookings = sub.stayBooking || sub.stayDetails || [];
  if (stayBookings.length) {
    const stayKeys = [...new Set(stayBookings.flatMap(b => Object.keys(b)))];
    html += `<div class="card-section">
      <div class="section-label"><span class="section-label-icon">🏨</span>Stay Details</div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr>${stayKeys.map(k => `<th>${esc(k)}</th>`).join('')}</tr></thead>
        <tbody>${stayBookings.map(b => `<tr>${stayKeys.map(k => `<td>${b[k] ? esc(String(b[k])) : '—'}</td>`).join('')}</tr>`).join('')}</tbody>
      </table></div></div>`;
  }

  /* ── Approval chain ── */
  const workflowSteps = sub.approvalFlow?.steps || {};
  const hasChainData  = approvers.length > 0;
  if (hasChainData) {
    const ds = (sub.displayStatus || '').toLowerCase();
    const ps = pendingStage || '';

    const allApproved = ds === 'pending' || ds === 'completed';
    const isRejected  = ds === 'rejected';
    const isCancelled = ds === 'cancelled';

    /* -- Banner -- */
    let chainBanner = '';
    if (allApproved) {
      chainBanner = `<div class="chain-banner chain-banner-approved"><span class="chain-banner-icon">✓</span><span>All approvals received — <strong>request approved</strong></span></div>`;
    } else if (isCancelled) {
      const ts          = sub.approvalFlow?.threadSummary || {};
      const cancelActor = ts.lastActor || ts.rejectedBy || '';
      const cancelDate  = ts.lastActorDate ? ` on ${formatDate(ts.lastActorDate)}` : '';
      chainBanner = `<div class="chain-banner chain-banner-rejected"><span class="chain-banner-icon">✕</span><span><strong>Request cancelled</strong>${cancelActor ? ` by <span class="chain-banner-email">${esc(cancelActor)}</span><span style="margin-left:6px;font-size:12px;opacity:0.75">${esc(cancelDate)}</span>` : ' by the requester'}</span></div>`;
    } else if (isRejected) {
      chainBanner = buildRejectedBanner(approvers, workflowSteps, sub.approvalFlow?.threadSummary || {}, ps);
    } else {
      chainBanner = buildPendingBanner(approvers, workflowSteps, ps);
    }

    const chainTypeLabel =
      isSameDay ? '🚀 Same-day travel — L1 → CXO' :
      isUrgent  ? '⚡ Urgent travel (24–72 hrs) — L1 → HOD' :
                  '🕐 Normal (after 3 days) — L1 → L2';

    html += `<div class="card-section">
      <div class="section-label"><span class="section-label-icon">✅</span>Approval Chain <span style="font-size:11px;font-weight:500;color:var(--ink-4);margin-left:8px;font-family:'DM Sans',sans-serif;">${esc(chainTypeLabel)}</span></div>
      ${chainBanner}
      ${renderTimeline(approvers, sub, pendingStage, workflowSteps)}
    </div>`;
  }

  /* ── Footer ── */
  html += `<div class="card-footer">
    <span class="meta-item">Submitted <strong>${formatDate(sub.createdAt)}</strong></span>
    ${sub.updatedAt && sub.updatedAt !== sub.createdAt ? `<span class="meta-item">Updated <strong>${formatDate(sub.updatedAt)}</strong></span>` : ''}
    ${sub.spent ? `<span class="meta-item">Spent <strong>${esc(String(sub.spent))}</strong></span>` : ''}
    <span class="meta-item">ID <strong style="font-family:'JetBrains Mono',monospace;font-size:11px">${esc(String(sub.id))}</strong></span>
  </div></div>`;

  return html;
}

/* ─── TIMELINE ─────────────────────────────────────────────────────────────
   Renders: [step] [connector] [step] [connector] [step] …
   Each connector class is determined by the state of the step on its LEFT:
     done     → connector-done     (green)
     rejected → connector-rejected (red, then all subsequent connectors are dead)
     active   → connector-active   (amber)
     unreached→ connector-dead     (dashed grey)
   ─────────────────────────────────────────────────────────────────────────── */
function renderTimeline(approvers, sub, pendingStage, workflowSteps) {
  if (!approvers.length) return '';

  // 1. Compute state for every step
  const ds = (sub.displayStatus || '').toLowerCase();
  const stepStates = approvers.map((ap, i) =>
    resolveStepClass(ap, i, sub.displayStatus, pendingStage, approvers, workflowSteps, {})
  );

  // 2. Find the index of the rejected step (if any) so we can mark everything after it unreached
  const rejectedIdx = stepStates.indexOf('rejected');

  // 3. Build HTML interleaving steps and connectors
  let html = `<div class="timeline-wrap">`;

  approvers.forEach((ap, i) => {
    let sc = stepStates[i];

    // Override: anything after the rejection is unreached
    if (rejectedIdx >= 0 && i > rejectedIdx) sc = 'unreached';

    const dot = sc === 'done' ? '✓' : sc === 'rejected' ? '✕' : (i + 1);
    const st  = sc === 'done' ? 'Approved' : sc === 'rejected' ? 'Declined' : sc === 'active' ? 'Pending' : '—';

    const apEmail  = (ap.email || '').toLowerCase().trim();
    const stepData = Array.isArray(workflowSteps)
      ? workflowSteps.find(s => (s.email || '').toLowerCase().trim() === apEmail)
      : null;
    const dateStr  = stepData?.actionDate
      ? `<div class="tl-date">${esc(formatDate(stepData.actionDate))}</div>`
      : '';

    html += `<div class="tl-step ${sc}">
      <div class="tl-dot">${dot}</div>
      <div class="tl-label">${esc(ap.label)}</div>
      <div class="tl-email" title="${esc(ap.email)}">${esc(ap.email)}</div>
      <div class="tl-status">${st}</div>
      ${dateStr}
    </div>`;

    // Insert connector after every step except the last
    if (i < approvers.length - 1) {
      /*
       * Connector colour is determined by the step on its LEFT (i):
       *   done     → green  (L1 approved, passing to L2)
       *   rejected → red    (L1 rejected — this is the "broken" red segment)
       *   active   → amber  (currently pending here)
       *   unreached/'' → dashed grey (never reached)
       */
      let connectorClass;
      if (rejectedIdx >= 0 && i >= rejectedIdx) {
        // The rejected step itself gets a red connector (breaking line to next)
        // Everything after rejection gets dead connectors
        connectorClass = i === rejectedIdx ? 'tl-connector-rejected' : 'tl-connector-dead';
      } else if (sc === 'done') {
        connectorClass = 'tl-connector-done';
      } else if (sc === 'active') {
        connectorClass = 'tl-connector-active';
      } else {
        connectorClass = 'tl-connector-dead';
      }
      html += `<div class="tl-connector ${connectorClass}"></div>`;
    }
  });

  html += `</div>`;
  return html;
}

/* ─── BANNER HELPERS ─────────────────────────────────── */
function buildRejectedBanner(approvers, workflowSteps, ts, ps) {
  // Source 1: thread step with DENY action
  if (Array.isArray(workflowSteps) && workflowSteps.length) {
    for (const apv of approvers) {
      const apEmail = (apv.email || '').toLowerCase().trim();
      const step    = workflowSteps.find(s => (s.email || '').toLowerCase().trim() === apEmail);
      const act     = (step?.action || '').toUpperCase();
      if (['DENY','DENIED','REJECT','REJECTED'].includes(act)) {
        const dateStr = step.actionDate ? formatDate(step.actionDate) : '';
        return `<div class="chain-banner chain-banner-rejected"><span class="chain-banner-icon">✕</span><span>Declined by <strong>${esc(apv.label)}</strong><span class="chain-banner-email">${esc(apv.email)}</span>${dateStr ? `<span style="margin-left:6px;font-size:12px;opacity:0.75"> on ${esc(dateStr)}</span>` : ''}</span></div>`;
      }
    }
  }
  // Source 2: threadSummary
  if (ts.rejectedBy) {
    const matchedApv = approvers.find(a => (a.email || '').toLowerCase().trim() === ts.rejectedBy);
    const label = matchedApv ? matchedApv.label : 'Approver';
    const dateStr = ts.rejectedAt ? formatDate(ts.rejectedAt) : '';
    return `<div class="chain-banner chain-banner-rejected"><span class="chain-banner-icon">✕</span><span>Declined by <strong>${esc(label)}</strong><span class="chain-banner-email">${esc(ts.rejectedBy)}</span>${dateStr ? `<span style="margin-left:6px;font-size:12px;opacity:0.75"> on ${esc(dateStr)}</span>` : ''}</span></div>`;
  }
  // Source 3: pendingStage string
  const withEmail = ps.match(/^declined by ([^:]+):\s*(.+)$/i);
  const noEmail   = !withEmail && ps.match(/^declined by (.+)$/i);
  if (withEmail) return `<div class="chain-banner chain-banner-rejected"><span class="chain-banner-icon">✕</span><span>Declined by <strong>${esc(withEmail[1].trim())}</strong><span class="chain-banner-email">${esc(withEmail[2].trim())}</span></span></div>`;
  if (noEmail)   return `<div class="chain-banner chain-banner-rejected"><span class="chain-banner-icon">✕</span><span>Declined by <strong>${esc(noEmail[1].trim())}</strong></span></div>`;
  return `<div class="chain-banner chain-banner-rejected"><span class="chain-banner-icon">✕</span><span><strong>Request declined</strong></span></div>`;
}

function buildPendingBanner(approvers, workflowSteps, ps) {
  if (Array.isArray(workflowSteps) && workflowSteps.length) {
    for (const apv of approvers) {
      const apEmail = (apv.email || '').toLowerCase().trim();
      const step    = workflowSteps.find(s => (s.email || '').toLowerCase().trim() === apEmail);
      const act     = (step?.action || '').toUpperCase();
      if (['DENY','DENIED','REJECT','REJECTED'].includes(act)) {
        return `<div class="chain-banner chain-banner-rejected"><span class="chain-banner-icon">✕</span><span>Declined by <strong>${esc(apv.label)}</strong><span class="chain-banner-email">${esc(apv.email)}</span></span></div>`;
      }
      if (!['APPROVE','APPROVED'].includes(act)) {
        return `<div class="chain-banner chain-banner-pending"><span class="chain-banner-icon">⏳</span><span>Awaiting approval from <strong>${esc(apv.label)}</strong><span class="chain-banner-email">${esc(apv.email)}</span></span></div>`;
      }
    }
    return `<div class="chain-banner chain-banner-approved"><span class="chain-banner-icon">✓</span><span>All approvals received — <strong>request approved</strong></span></div>`;
  }
  // Fallback: pendingStage string
  const pendingMatch  = ps.match(/^pending with ([^:]+):\s*(.+)$/i);
  const declinedMatch = ps.match(/^declined by ([^:]+):\s*(.+)$/i);
  if (declinedMatch) return `<div class="chain-banner chain-banner-rejected"><span class="chain-banner-icon">✕</span><span>Declined by <strong>${esc(declinedMatch[1].trim())}</strong><span class="chain-banner-email">${esc(declinedMatch[2].trim())}</span></span></div>`;
  if (pendingMatch)  return `<div class="chain-banner chain-banner-pending"><span class="chain-banner-icon">⏳</span><span>Awaiting approval from <strong>${esc(pendingMatch[1].trim())}</strong><span class="chain-banner-email">${esc(pendingMatch[2].trim())}</span></span></div>`;
  if (ps && !/^(done|completed|unknown)$/i.test(ps)) return `<div class="chain-banner chain-banner-pending"><span class="chain-banner-icon">⏳</span><span>${esc(ps)}</span></div>`;
  return '';
}

/* ─── STEP STATE ─────────────────────────────────── */
function resolveStepClass(ap, idx, displayStatus, pendingStage, allApprovers, workflowSteps, approverActions) {
  const ds = (displayStatus || '').toLowerCase();
  const roleKeyMap = { 'l1 approver': 'l1', 'l2 approver': 'l2', 'hod approver': 'hod', 'cxo approver': 'hod' };
  const derivedKey = ap.roleKey || roleKeyMap[(ap.label || '').toLowerCase()] || '';

  // Source 1: live thread data
  if (Array.isArray(workflowSteps) && workflowSteps.length) {
    const apEmail = (ap.email || '').toLowerCase().trim();
    const match   = workflowSteps.find(s => (s.email || '').toLowerCase().trim() === apEmail);

    if (match) {
      const act = (match.action || '').toUpperCase();
      if (['APPROVE','APPROVED'].includes(act))              return 'done';
      if (['DENY','DENIED','REJECT','REJECTED'].includes(act)) return 'rejected';
      return 'active';
    }

    // No thread entry for this approver
    if (ds === 'rejected' || ds === 'cancelled') {
      const denier = allApprovers.findIndex(a => {
        const ae  = (a.email || '').toLowerCase().trim();
        const s   = workflowSteps.find(x => (x.email || '').toLowerCase().trim() === ae);
        const act = (s?.action || '').toUpperCase();
        return ['DENY','DENIED','REJECT','REJECTED'].includes(act);
      });
      if (denier >= 0) {
        if (idx < denier)  return 'done';
        if (idx === denier) return 'rejected';
        return 'unreached';
      }
      const allPrevApproved = allApprovers.slice(0, idx).every(prev => {
        const ae  = (prev.email || '').toLowerCase().trim();
        const s   = workflowSteps.find(x => (x.email || '').toLowerCase().trim() === ae);
        return s && ['APPROVE','APPROVED'].includes((s.action || '').toUpperCase());
      });
      return (allPrevApproved && ds === 'rejected') ? 'rejected' : 'unreached';
    }

    // Active flow
    const allPrevApproved = allApprovers.slice(0, idx).every(prev => {
      const pe = (prev.email || '').toLowerCase().trim();
      const pm = workflowSteps.find(s => (s.email || '').toLowerCase().trim() === pe);
      return pm && ['APPROVE','APPROVED'].includes((pm.action || '').toUpperCase());
    });
    if (allPrevApproved && idx > 0) return 'active';
    if (idx === 0)                  return 'active';
    if (ds === 'completed')         return 'done';
    return 'unreached';
  }

  // Source 2: approverActions map
  if (approverActions && derivedKey && approverActions[derivedKey]) {
    const act = approverActions[derivedKey].toLowerCase();
    if (act === 'approved')                     return 'done';
    if (act === 'declined' || act === 'denied') return 'rejected';
    if (act === 'pending')                      return 'active';
  }

  // Source 3: pendingStage string
  const ps = (pendingStage || '').toLowerCase();
  if (ds === 'completed') return 'done';
  if (ds === 'cancelled') return 'unreached';

  const presentKeys = allApprovers.map(a => a.roleKey || roleKeyMap[(a.label || '').toLowerCase()]).filter(Boolean);
  const selfIdx     = presentKeys.indexOf(derivedKey);

  if (ps.includes('declined by')) {
    const declKey =
      ps.includes('l1')  ? 'l1'  :
      ps.includes('l2')  ? 'l2'  :
      (ps.includes('hod') || ps.includes('cxo')) ? 'hod' : '';
    if (!declKey) return ds === 'rejected' ? 'rejected' : 'unreached';
    const declineIdx = presentKeys.indexOf(declKey);
    if (selfIdx < 0 || declineIdx < 0) return 'unreached';
    if (selfIdx < declineIdx)  return 'done';
    if (selfIdx === declineIdx) return 'rejected';
    return 'unreached';
  }

  if (!ps || ps === 'unknown') return 'unreached';

  const activeKey =
    ps.includes('with l1')  ? 'l1'  :
    ps.includes('with l2')  ? 'l2'  :
    ps.includes('with hod') ? 'hod' :
    ps.includes('with cxo') ? 'hod' : '';

  if (!activeKey) return 'unreached';
  const activeIdx = presentKeys.indexOf(activeKey);
  if (selfIdx < 0)          return 'unreached';
  if (selfIdx < activeIdx)  return 'done';
  if (selfIdx === activeIdx) return 'active';
  return 'unreached';
}

/* ─── HELPERS ─────────────────────────────────── */
function statusDisplay(displayStatus) {
  const map = {
    'Completed':            { cls: 'status-approved', dot: '●', label: 'Completed'        },
    'Approved':             { cls: 'status-approved', dot: '●', label: 'Approved'          },
    'Waiting for Approval': { cls: 'status-active',   dot: '●', label: 'Awaiting Approval' },
    'Pending':              { cls: 'status-pending',  dot: '◐', label: 'Pending Vendor'    },
    'On Hold':              { cls: 'status-pending',  dot: '⏸', label: 'On Hold'           },
    'Rejected':             { cls: 'status-rejected', dot: '✕', label: 'Rejected'          },
    'Cancelled':            { cls: 'status-rejected', dot: '✕', label: 'Cancelled'         },
  };
  return map[displayStatus] || { cls: 'status-pending', dot: '◐', label: displayStatus || 'Pending' };
}

function formatDate(d) {
  if (!d) return '';
  try {
    return new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch { return d; }
}

function esc(s) {
  return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}