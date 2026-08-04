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

/* ─── CONSTANTS ─────────────────────────────────── */
const ID_URL_PATTERN = /^[A-Za-z0-9-]{3,50}$/; // matches the backend's ID_PATTERN in api/lookup.js

(async function init() {
  setupFallbackLogoHandlers();
  const params = new URLSearchParams(window.location.search);
  const authError = params.get('auth_error');

  const path = window.location.pathname.replace(/^\/+|\/+$/g, '');
  if (ID_URL_PATTERN.test(path)) {
    try { sessionStorage.setItem('pendingRequestId', path); } catch { }
  }

  try {
    const res = await fetch('/api/auth/session', { credentials: 'include' });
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
      token_failed: '⚠ Authentication failed. Please try again.',
      server_error: '⚠ Server error during sign-in. Please try again.',
      no_code: '⚠ Sign-in was cancelled. Please try again.',
      invalid_state: '⚠ Sign-in session expired. Please try again.',
      invalid_nonce: '⚠ Authentication replay detected. Please try again.',
    };
    const el = document.getElementById('loginError');
    el.textContent = msgs[error] || '⚠ Sign-in failed. Please try again.';
    el.style.display = 'block';
  }
}

function showApp(user) {
  document.getElementById('appScreen').classList.add('visible');
  const base = user.name || user.email || '?';
  const initials = base.split(' ').filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');
  document.getElementById('userAvatarInitials').textContent = initials || '?';
  if (user.picture) {
    const img = document.getElementById('userAvatarImg');
    img.src = user.picture;
    img.style.display = 'block';
    document.getElementById('userAvatarInitials').style.display = 'none';
  }
  document.getElementById('dropdownName').textContent = user.name || '';
  document.getElementById('dropdownEmail').textContent = user.email || '';
  maybeSearchFromUrl();
}

/* ─── NAV EVENTS ─────────────────────────────────── */
document.getElementById('navBrand').addEventListener('click', () => resetToHome());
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

function resetToHome(pushUrl = true) {
  document.getElementById('searchInput').value = '';
  document.getElementById('resultArea').innerHTML = '';
  document.getElementById('screenshotFab').style.display = 'none';
  document.getElementById('searchInput').focus();
  if (pushUrl) window.history.pushState({}, '', '/');
}

/* ─── SEARCH ─────────────────────────────────── */
async function doSearch(pushUrl = true) {
  const query = document.getElementById('searchInput').value.trim();
  const area = document.getElementById('resultArea');
  const btn = document.getElementById('searchBtn');
  const fab = document.getElementById('screenshotFab');
  if (!query) { document.getElementById('searchInput').focus(); return; }

  fab.style.display = 'none';
  btn.disabled = true;
  btn.innerHTML = `<div style="width:14px;height:14px;border:2.5px solid rgba(255,255,255,0.3);border-top-color:white;border-radius:50%;animation:spin 0.7s linear infinite"></div><span>Searching…</span>`;
  area.innerHTML = renderSearchingState(query);

  const minDisplay = new Promise(resolve => setTimeout(resolve, 400));
  const fetchPromise = fetch(`/api/lookup?id=${encodeURIComponent(query)}`, { credentials: 'include' });

  try {
    const res = await fetchPromise;
    await minDisplay;

    if (res.status === 401) { window.location.href = '/'; return; }
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { throw new Error(`Unexpected server response (HTTP ${res.status}).`); }
    if (res.status === 403) {
      area.innerHTML = `<div class="result-card"><div class="state-box"><div class="state-icon-wrap" style="color:var(--red)">🔒</div><div class="state-title">Access Denied</div><div class="state-desc">You do not have permission to view travel request <strong>${esc(query)}</strong>.</div></div></div>`;
      return;
    }
    if (res.status === 404) {
      area.innerHTML = `<div class="result-card"><div class="state-box"><div class="state-icon-wrap">🔍</div><div class="state-title">No request found</div><div class="state-desc">No submission matched <strong>${esc(query)}</strong>.<br>Please check the ID and try again.</div></div></div>`;
      return;
    }
    if (!res.ok) throw new Error(data.error || `Server error ${res.status}`);
    area.innerHTML = renderCard(data);
    fab.style.display = 'flex';
    if (pushUrl) {
      const idForUrl = data.requestId || data.id || query;
      window.history.pushState({ id: idForUrl }, '', `/${encodeURIComponent(idForUrl)}`);
    }
  } catch (e) {
    await minDisplay;
    area.innerHTML = `<div class="error-strip">⚠ ${esc(e.message)}</div><div class="result-card"><div class="state-box"><div class="state-icon-wrap">⚡</div><div class="state-title">Something went wrong</div><div class="state-desc">Check your connection or try again shortly.</div></div></div>`;
  } finally {
    btn.disabled = false;
    btn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg><span>Search</span>`;
  }
}

/* ─── COLLAPSIBLE SECTIONS + FAB ─── */
document.getElementById('resultArea').addEventListener('click', e => {
  const header = e.target.closest('[data-toggle]');
  if (!header) return;
  const section = header.closest('.card-section');
  const collapsed = section.classList.toggle('collapsed');
  header.setAttribute('aria-expanded', String(!collapsed));
});

document.getElementById('screenshotFab').addEventListener('click', captureScreenshot);

async function captureScreenshot() {
  const card = document.querySelector('#resultArea .result-card');
  const fab = document.getElementById('screenshotFab');
  const toast = document.getElementById('captureToast');

  if (!card) return;

  if (typeof htmlToImage === 'undefined') {
    console.error('html-to-image failed to load — check network/CSP/ad-blocker.');
    document.getElementById('captureToastText').textContent = '⚠ Screenshot tool failed to load';
    toast.classList.remove('success');
    requestAnimationFrame(() => toast.classList.add('visible'));
    setTimeout(() => toast.classList.remove('visible'), 2200);
    return;
  }

  const idBadge = document.querySelector('#resultArea .h-badge-id');
  const requestLabel = (idBadge ? idBadge.textContent.replace(/^\S+\s*/, '') : 'request').trim();

  window.getSelection()?.removeAllRanges();

  fab.disabled = true;
  toast.classList.remove('success');
  document.getElementById('captureToastText').textContent = `Capturing ${requestLabel}…`;
  requestAnimationFrame(() => toast.classList.add('visible'));

  try {
    const blob = await htmlToImage.toBlob(card, {
      pixelRatio: 2,
      backgroundColor: '#ffffff',
      width: card.offsetWidth,
      height: card.offsetHeight,
      cacheBust: true,
      skipFonts: false,
    });

    if (!blob) throw new Error('Capture returned empty image');

    card.classList.add('flash');
    setTimeout(() => card.classList.remove('flash'), 500);

    const fileName = `travel-request-${Date.now()}.png`;
    let copied = false;

    if (navigator.clipboard && typeof ClipboardItem !== 'undefined') {
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        copied = true;
      } catch { /* fall through to download */ }
    }

    if (!copied) {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = fileName;
      document.body.appendChild(a); a.click(); a.remove();
      URL.revokeObjectURL(url);
    }

    toast.classList.add('success');
    document.getElementById('captureToastText').textContent = `✓ ${copied ? 'Copied' : 'Saved'} ${requestLabel}`;
    setTimeout(() => toast.classList.remove('visible'), 1600);
  } catch (err) {
    console.error('Screenshot failed:', err);
    document.getElementById('captureToastText').textContent = '⚠ Screenshot failed — check console';
    toast.classList.remove('success');
    requestAnimationFrame(() => toast.classList.add('visible'));
    setTimeout(() => toast.classList.remove('visible'), 2200);
  } finally {
    fab.disabled = false;
  }
}

/* ─── DEEP LINKS: /{RequestID} ─── */
function maybeSearchFromUrl() {
  let id = null;
  try {
    id = sessionStorage.getItem('pendingRequestId');
    sessionStorage.removeItem('pendingRequestId');
  } catch { }
  if (!id) {
    const path = window.location.pathname.replace(/^\/+|\/+$/g, '');
    if (ID_URL_PATTERN.test(path)) id = decodeURIComponent(path);
  }
  if (!id) return;
  document.getElementById('searchInput').value = id;
  doSearch(false);
}

window.addEventListener('popstate', () => {
  const path = window.location.pathname.replace(/^\/+|\/+$/g, '');
  if (!path) { resetToHome(false); return; }
  if (!ID_URL_PATTERN.test(path)) return;
  document.getElementById('searchInput').value = decodeURIComponent(path);
  doSearch(false);
});

/* ─── SECTION HELPERS ─────────────────────────────────── */
function sectionOpen(icon, label, extra = '', collapsible = true) {
  if (!collapsible) {
    return `<div class="card-section static">
      <div class="section-label section-label-static">
        <span class="section-label-icon">${icon}</span>
        <span>${esc(label)}</span>${extra}
        <span class="section-label-fill"></span>
      </div>
      <div class="section-body">`;
  }
  return `<div class="card-section collapsible collapsed">
    <button type="button" class="section-label" data-toggle aria-expanded="false">
      <span class="section-label-icon">${icon}</span>
      <span>${esc(label)}</span>${extra}
      <span class="section-label-fill"></span>
      <svg class="section-caret" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="6 9 12 15 18 9"/></svg>
    </button>
    <div class="section-body-wrap"><div class="section-body">`;
}
function sectionClose(collapsible = true) {
  return collapsible ? `</div></div></div>` : `</div></div>`;
}

/* ─── SEARCHING STATE ─────────────────────────────────── */
function renderSearchingState(uniqueId) {
  const idText = uniqueId ? esc(uniqueId) : '••••';
  return `
    <div class="searching-card">
      <div class="stage">
        <div class="halo"></div>
        <div class="pendulum">
          <div class="thread-line"></div>
          <div class="id-tag">
            <div class="id-tag-label">Request ID</div>
            <div class="id-tag-value">${idText}<span class="cursor"></span></div>
          </div>
          <div class="scan-line"></div>
        </div>
        <div class="magnifier">
          <div class="handle"></div>
          <div class="lens"></div>
        </div>
      </div>
      <div class="dots"><span></span><span></span><span></span></div>
      <div class="label-text">Looking up your request</div>
      <div class="label-sub">This usually takes a few seconds</div>
    </div>
  `;
}

/* ─── QUICK SUMMARY ─────────────────────────────────── */
function renderQuickSummary(sub) {
  const bookings = sub.bookingDetails || [];
  const trip = bookings[0] || {};
  const stayBookings = sub.stayBooking || [];
  const stay = stayBookings[0] || {};
  const hasTravelLeg = bookings.length > 0;

  const from = trip['Boarding'] || trip['From'] || '';
  const to = trip['Destination'] || trip['To'] || stay['City'] || stay['Location'] || '';
  const date = trip['Departure Date'] || stay['Check-in Date'] || stay['From Date'] || '';
  const time = trip['Preferred Time'] || '';
  const dateTime = date ? date + (time ? ` · ${time}` : '') : '—';
  const stayYes = stayBookings.length > 0;
  const reason = trip['Visiting Reason'] || sub.reasonOfTravel || '—';

  const icon = (svgPath) => `
    <span class="qs-icon-badge">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${svgPath}</svg>
    </span>`;

  const routeDisplay = hasTravelLeg
    ? `${esc(from)}<span class="qs-arrow">→</span><span class="qs-nowrap">${esc(to)}</span>`
    : (to ? esc(to) : `<span class="qs-muted">No travel leg — stay only</span>`);

  return `
    <div class="quick-summary">
      <div class="qs-item">
        ${icon('<path d="M2 16l20-8-8 20-3-9-9-3z"/>')}
        <div>
          <div class="qs-label">Route</div>
          <div class="qs-value qs-route">${routeDisplay}</div>
        </div>
      </div>
      <div class="qs-item">
        ${icon('<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>')}
        <div>
          <div class="qs-label">Date &amp; Time</div>
          <div class="qs-value">${esc(dateTime)}</div>
        </div>
      </div>
      <div class="qs-item">
        ${icon('<path d="M3 21V9l9-6 9 6v12"/><path d="M9 21v-6h6v6"/>')}
        <div>
          <div class="qs-label">Stay Required</div>
          <div class="qs-value qs-stay ${stayYes ? 'qs-stay-yes' : 'qs-stay-no'}">
            ${stayYes ? 'Yes' : 'No'}
          </div>
        </div>
      </div>
      <div class="qs-item qs-reason">
        ${icon('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>')}
        <div>
          <div class="qs-label">Reason</div>
          <div class="qs-value qs-truncate">${esc(reason)}</div>
        </div>
      </div>
    </div>
  `;
}

/* ─── RENDER CARD ─────────────────────────────────── */
function renderCard(sub) {
  const displayName = sub.fullName || sub.officialEmail || sub.requestId || sub.id;
  const initials = displayName.split(' ').filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');
  const urgencyUrgent = /urgent/i.test(sub.urgency || '');
  const statusInfo = statusDisplay(sub.displayStatus);

  const pendingStage = sub.pendingStage || '';
  const ap = sub.approvalFlow?.approvers || {};

  const urgencyRaw = (sub.urgency || '').toLowerCase();
  const isUrgent = urgencyRaw.includes('urgent') || urgencyRaw.includes('24') || urgencyRaw.includes('72');
  const isSameDay = urgencyRaw.includes('same day');

  let secondApprover = null;
  if (isSameDay && ap.hod) {
    secondApprover = { label: 'CXO Approver', email: ap.hod.email || ap.hod, roleKey: 'hod' };
  } else if (isUrgent && ap.hod) {
    secondApprover = { label: 'HOD Approver', email: ap.hod.email || ap.hod, roleKey: 'hod' };
  } else if (ap.l2) {
    secondApprover = { label: 'L2 Approver', email: ap.l2.email || ap.l2, roleKey: 'l2' };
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
            ${sub.urgency ? `<span class="h-badge ${urgencyUrgent ? 'h-badge-urgent' : 'h-badge-normal'}">${urgencyUrgent ? '⚡' : '🕐'} ${esc(sub.urgency.replace('Normal  -', 'Normal –'))}</span>` : ''}
          </div>
        </div>
      </div>
      <div class="status-pill ${statusInfo.cls}">${statusInfo.dot} ${statusInfo.label}</div>
    </div>
  </div>`;

  /* ── Quick Summary ── */
  html += renderQuickSummary(sub);

  /* ── Requester details ── */
  const reqFields = [
    sub.officialEmail && { k: 'Official Email', v: sub.officialEmail },
    sub.department && { k: 'Department', v: sub.department },
    sub.designation && { k: 'Designation', v: sub.designation },
    sub.costCenter && { k: 'Cost Center', v: sub.costCenter },
    sub.reservation && { k: 'Reservation Type', v: sub.reservation },
    sub.typeOfRequest && { k: 'Request Type', v: sub.typeOfRequest },
    sub.requestFor && { k: 'Request For', v: sub.requestFor },
    sub.reasonOfTravel && { k: 'Reason of Travel', v: sub.reasonOfTravel },
    sub.submittingOnBehalf && sub.submittingOnBehalf !== 'No' && { k: 'Submitting On Behalf', v: sub.submittingOnBehalf },
  ].filter(Boolean);

  if (reqFields.length) {
    html += sectionOpen('👤', 'Requester Details') + `
      <div class="fields-grid">
        ${reqFields.map(f => `<div class="field-chip"><div class="field-chip-key">${esc(f.k)}</div><div class="field-chip-val">${esc(f.v)}</div></div>`).join('')}
      </div>
    ` + sectionClose();
  }

  /* ── Traveler details ── */
  const travelers = sub.travelerDetails || [];
  if (travelers.length) {
    html += sectionOpen('✈️', 'Traveler Details');
    travelers.forEach((t, i) => {
      html += `<div class="traveler-card"${i > 0 ? ' style="margin-top:10px"' : ''}>`;
      for (const [k, v] of Object.entries(t)) {
        if (!v || v === 'undefined') continue;
        html += `<div><div class="t-key">${esc(k)}</div><div class="t-val">${esc(String(v))}</div></div>`;
      }
      html += `</div>`;
    });
    html += sectionClose();
  }

  /* ── Travel itinerary ── */
  const bookings = sub.bookingDetails || [];
  if (bookings.length) {
    html += sectionOpen('🛫', 'Travel Itinerary') + `
      ${bookings.map((b, i) => {
      const from = b['Boarding'] || b['From'] || '';
      const to = b['Destination'] || b['To'] || '';
      const date = b['Departure Date'] || '';
      const time = b['Preferred Time'] || '';
      const reason = b['Visiting Reason'] || '';
      const purposeRemark = [b['Purpose'], b['Remark'] || b['Remarks']].filter(Boolean).join(' · ');
      const routeDisplay = from || to ? `${from ? esc(from) : ''}${from && to ? ' → ' : ''}${to ? esc(to) : ''}` : '—';
      const dateTimeDisplay = date ? esc(date) + (time ? ` ⏰ ${esc(time)}` : '') : '—';

      const fields = [
        { k: '#', v: String(i + 1) },
        { k: 'Route', v: routeDisplay },
        { k: 'Date & Time', v: dateTimeDisplay },
        { k: 'Visiting Reason', v: reason || '—' },
        { k: 'Purpose / Remarks', v: purposeRemark || '—' }
      ].filter(f => f.v);

      return `<div class="detail-card"${i > 0 ? ' style="margin-top:10px"' : ''}>
          ${fields.map(f => `
            <div class="detail-field">
              <div class="detail-key">${esc(f.k)}</div>
              <div class="detail-val">${esc(f.v)}</div>
            </div>
          `).join('')}
        </div>`;
    }).join('')}
    ` + sectionClose();
  }

  /* ── Stay details ── */
  const stayBookings = sub.stayBooking || sub.stayDetails || [];
  if (stayBookings.length) {
    html += sectionOpen('🏨', 'Stay Details') + `
      ${stayBookings.map((b, i) => `
        <div class="detail-card"${i > 0 ? ' style="margin-top:10px"' : ''}>
          ${Object.entries(b).filter(([, v]) => v && v !== 'undefined').map(([k, v]) => `
            <div class="detail-field">
              <div class="detail-key">${esc(k)}</div>
              <div class="detail-val">${esc(String(v))}</div>
            </div>
          `).join('')}
        </div>
      `).join('')}
    ` + sectionClose();
  }

  /* ── Approval chain ── */
  const workflowSteps = sub.approvalFlow?.steps || {};
  const hasChainData = approvers.length > 0;
  if (hasChainData) {
    const ds = (sub.displayStatus || '').toLowerCase();
    const ps = pendingStage || '';

    const allApproved = ds === 'pending' || ds === 'completed' || ds === 'approved' || ps.toLowerCase() === 'done';
    const isRejected = ds === 'rejected';
    const isCancelled = ds === 'cancelled';

    /* -- Banner -- */
    let chainBanner = '';
    if (allApproved) {
      chainBanner = `<div class="chain-banner chain-banner-approved"><span class="chain-banner-icon">✓</span><span>All approvals received — <strong>request approved</strong></span></div>`;
    } else if (isCancelled) {
      const ts = sub.approvalFlow?.threadSummary || {};
      const cancelActor = ts.lastActor || ts.rejectedBy || '';
      const cancelDate = ts.lastActorDate ? ` on ${formatDate(ts.lastActorDate)}` : '';
      chainBanner = `<div class="chain-banner chain-banner-rejected"><span class="chain-banner-icon">✕</span><span><strong>Request cancelled</strong>${cancelActor ? ` by <span class="chain-banner-email">${esc(cancelActor)}</span><span style="margin-left:6px;font-size:12px;opacity:0.75">${esc(cancelDate)}</span>` : ' by the requester'}</span></div>`;
    } else if (isRejected) {
      chainBanner = buildRejectedBanner(approvers, workflowSteps, sub.approvalFlow?.threadSummary || {}, ps);
    } else {
      chainBanner = buildPendingBanner(approvers, workflowSteps, ps);
    }

    const chainTypeLabel =
      isSameDay ? '🚀 Same-day travel — L1 → CXO' :
        isUrgent ? '⚡ Urgent travel (24–72 hrs) — L1 → HOD' :
          '🕐 Normal (after 3 days) — L1 → L2';

    html += sectionOpen('✅', 'Approval Chain', ` <span style="font-size:11px;font-weight:500;color:var(--ink-4);margin-left:4px;font-family:'DM Sans',sans-serif;">${esc(chainTypeLabel)}</span>`, false) + `
      ${chainBanner}
      ${renderTimeline(approvers, sub, pendingStage, workflowSteps)}
    ` + sectionClose(false);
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
    const st = sc === 'done' ? 'Approved' : sc === 'rejected' ? 'Declined' : sc === 'active' ? 'Pending' : '—';

    const apEmail = (ap.email || '').toLowerCase().trim();
    const stepData = Array.isArray(workflowSteps)
      ? workflowSteps.find(s => (s.email || '').toLowerCase().trim() === apEmail)
      : null;
    const dateStr = stepData?.actionDate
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
      let nextSc = stepStates[i + 1];
      if (rejectedIdx >= 0 && (i + 1) > rejectedIdx) nextSc = 'unreached';

      let connectorClass;
      if (rejectedIdx >= 0 && i >= rejectedIdx) {
        connectorClass = i === rejectedIdx ? 'tl-connector-rejected' : 'tl-connector-dead';
      } else if (nextSc === 'done') {
        connectorClass = 'tl-connector-done';
      } else if (nextSc === 'active') {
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
      const step = workflowSteps.find(s => (s.email || '').toLowerCase().trim() === apEmail);
      const act = (step?.action || '').toUpperCase();
      if (['DENY', 'DENIED', 'REJECT', 'REJECTED'].includes(act)) {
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
  const noEmail = !withEmail && ps.match(/^declined by (.+)$/i);
  if (withEmail) return `<div class="chain-banner chain-banner-rejected"><span class="chain-banner-icon">✕</span><span>Declined by <strong>${esc(withEmail[1].trim())}</strong><span class="chain-banner-email">${esc(withEmail[2].trim())}</span></span></div>`;
  if (noEmail) return `<div class="chain-banner chain-banner-rejected"><span class="chain-banner-icon">✕</span><span>Declined by <strong>${esc(noEmail[1].trim())}</strong></span></div>`;
  return `<div class="chain-banner chain-banner-rejected"><span class="chain-banner-icon">✕</span><span><strong>Request declined</strong></span></div>`;
}

function buildPendingBanner(approvers, workflowSteps, ps) {
  if (Array.isArray(workflowSteps) && workflowSteps.length) {
    for (const apv of approvers) {
      const apEmail = (apv.email || '').toLowerCase().trim();
      const step = workflowSteps.find(s => (s.email || '').toLowerCase().trim() === apEmail);
      const act = (step?.action || '').toUpperCase();
      if (['DENY', 'DENIED', 'REJECT', 'REJECTED'].includes(act)) {
        return `<div class="chain-banner chain-banner-rejected"><span class="chain-banner-icon">✕</span><span>Declined by <strong>${esc(apv.label)}</strong><span class="chain-banner-email">${esc(apv.email)}</span></span></div>`;
      }
      if (!['APPROVE', 'APPROVED'].includes(act)) {
        return `<div class="chain-banner chain-banner-pending"><span class="chain-banner-icon">⏳</span><span>Awaiting approval from <strong>${esc(apv.label)}</strong><span class="chain-banner-email">${esc(apv.email)}</span></span></div>`;
      }
    }
    return `<div class="chain-banner chain-banner-approved"><span class="chain-banner-icon">✓</span><span>All approvals received — <strong>request approved</strong></span></div>`;
  }
  // Fallback: pendingStage string
  const pendingMatch = ps.match(/^pending with ([^:]+):\s*(.+)$/i);
  const declinedMatch = ps.match(/^declined by ([^:]+):\s*(.+)$/i);
  if (declinedMatch) return `<div class="chain-banner chain-banner-rejected"><span class="chain-banner-icon">✕</span><span>Declined by <strong>${esc(declinedMatch[1].trim())}</strong><span class="chain-banner-email">${esc(declinedMatch[2].trim())}</span></span></div>`;
  if (pendingMatch) return `<div class="chain-banner chain-banner-pending"><span class="chain-banner-icon">⏳</span><span>Awaiting approval from <strong>${esc(pendingMatch[1].trim())}</strong><span class="chain-banner-email">${esc(pendingMatch[2].trim())}</span></span></div>`;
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
    const match = workflowSteps.find(s => (s.email || '').toLowerCase().trim() === apEmail);

    if (match) {
      const act = (match.action || '').toUpperCase();
      if (['APPROVE', 'APPROVED'].includes(act)) return 'done';
      if (['DENY', 'DENIED', 'REJECT', 'REJECTED'].includes(act)) return 'rejected';
      return 'active';
    }

    // No thread entry for this approver
    if (ds === 'rejected' || ds === 'cancelled') {
      const denier = allApprovers.findIndex(a => {
        const ae = (a.email || '').toLowerCase().trim();
        const s = workflowSteps.find(x => (x.email || '').toLowerCase().trim() === ae);
        const act = (s?.action || '').toUpperCase();
        return ['DENY', 'DENIED', 'REJECT', 'REJECTED'].includes(act);
      });
      if (denier >= 0) {
        if (idx < denier) return 'done';
        if (idx === denier) return 'rejected';
        return 'unreached';
      }
      const allPrevApproved = allApprovers.slice(0, idx).every(prev => {
        const ae = (prev.email || '').toLowerCase().trim();
        const s = workflowSteps.find(x => (x.email || '').toLowerCase().trim() === ae);
        return s && ['APPROVE', 'APPROVED'].includes((s.action || '').toUpperCase());
      });
      return (allPrevApproved && ds === 'rejected') ? 'rejected' : 'unreached';
    }

    // Active flow
    const allPrevApproved = allApprovers.slice(0, idx).every(prev => {
      const pe = (prev.email || '').toLowerCase().trim();
      const pm = workflowSteps.find(s => (s.email || '').toLowerCase().trim() === pe);
      return pm && ['APPROVE', 'APPROVED'].includes((pm.action || '').toUpperCase());
    });
    if (allPrevApproved && idx > 0) return 'active';
    if (idx === 0) return 'active';
    if (ds === 'completed') return 'done';
    return 'unreached';
  }

  // Source 2: approverActions map
  if (approverActions && derivedKey && approverActions[derivedKey]) {
    const act = approverActions[derivedKey].toLowerCase();
    if (act === 'approved') return 'done';
    if (act === 'declined' || act === 'denied') return 'rejected';
    if (act === 'pending') return 'active';
  }

  // Source 3: pendingStage string
  const ps = (pendingStage || '').toLowerCase();
  if (ds === 'completed' || ds === 'approved' || ps === 'done') return 'done';
  if (ds === 'cancelled') return 'unreached';

  const presentKeys = allApprovers.map(a => a.roleKey || roleKeyMap[(a.label || '').toLowerCase()]).filter(Boolean);
  const selfIdx = presentKeys.indexOf(derivedKey);

  if (ps.includes('declined by')) {
    const declKey =
      ps.includes('l1') ? 'l1' :
        ps.includes('l2') ? 'l2' :
          (ps.includes('hod') || ps.includes('cxo')) ? 'hod' : '';
    if (!declKey) return ds === 'rejected' ? 'rejected' : 'unreached';
    const declineIdx = presentKeys.indexOf(declKey);
    if (selfIdx < 0 || declineIdx < 0) return 'unreached';
    if (selfIdx < declineIdx) return 'done';
    if (selfIdx === declineIdx) return 'rejected';
    return 'unreached';
  }

  if (!ps || ps === 'unknown') return 'unreached';

  const activeKey =
    ps.includes('with l1') ? 'l1' :
      ps.includes('with l2') ? 'l2' :
        ps.includes('with hod') ? 'hod' :
          ps.includes('with cxo') ? 'hod' : '';

  if (!activeKey) return 'unreached';
  const activeIdx = presentKeys.indexOf(activeKey);
  if (selfIdx < 0) return 'unreached';
  if (selfIdx < activeIdx) return 'done';
  if (selfIdx === activeIdx) return 'active';
  return 'unreached';
}

/* ─── HELPERS ─────────────────────────────────── */
function statusDisplay(displayStatus) {
  const map = {
    'Completed': { cls: 'status-approved', dot: '●', label: 'Completed' },
    'Approved': { cls: 'status-approved', dot: '●', label: 'Approved' },
    'Waiting for Approval': { cls: 'status-active', dot: '●', label: 'Awaiting Approval' },
    'Pending': { cls: 'status-pending', dot: '◐', label: 'Pending Vendor' },
    'On Hold': { cls: 'status-pending', dot: '⏸', label: 'On Hold' },
    'Rejected': { cls: 'status-rejected', dot: '✕', label: 'Rejected' },
    'Cancelled': { cls: 'status-rejected', dot: '✕', label: 'Cancelled' },
    'Expired': { cls: 'status-rejected', dot: '⏰', label: 'Expired' },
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
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}