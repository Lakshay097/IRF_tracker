/* ─── INIT ─────────────────────────────────── */
function setupFallbackLogoHandlers() {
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
}

/* ─── CONSTANTS ─────────────────────────────────── */
const REQUEST_ID_PATTERN = /^IRF-[A-Z0-9]{5}$/;
const ID_URL_PATTERN = REQUEST_ID_PATTERN;
const UI_ICON = {
  check: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
  close: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  clock: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  lock: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>',
  search: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  alert: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3 2 21h20L12 3Z"/><path d="M12 9v5"/><path d="M12 18h.01"/></svg>',
};

const WELCOME_MARKUP = document.getElementById('resultArea').innerHTML;
let requestTokens = [];
let multiStatusFilter = 'all';
let multiView = 'table';   // 'table' = compact rows, 'cards' = every full report stacked
let lastSingleData = null; // single-search result
let lastMultiData = null;  // { results: { id → result|{error} } }

function parseRequestIds(value) {
  return [...new Set(
    String(value || '')
      .split(/[,\s;]+/)
      .map(id => id.trim())
      .filter(Boolean)
      .map(id => id.toUpperCase())
  )];
}

function getRequestIds() {
  return requestTokens;
}

// IDs typed but not yet turned into chips still count for the button/counter.
function pendingRequestIds() {
  return parseRequestIds(document.getElementById('searchInput').value)
    .filter(id => !requestTokens.includes(id));
}

function renderRequestTokens() {
  const container = document.getElementById('requestTokens');
  container.innerHTML = requestTokens.map((id, index) => `
    <span class="tok${REQUEST_ID_PATTERN.test(id) ? '' : ' bad'}">
      ${esc(id)}
      <button type="button" aria-label="Remove ${esc(id)}" data-remove-token="${index}">×</button>
    </span>
  `).join('');
  renderLookupSummary();
}

// Compact bar shown once results are on screen; clicking it brings the field back.
function renderLookupSummary() {
  const container = document.getElementById('lookupSummaryChips');
  if (!container) return;
  const visible = requestTokens.slice(0, 3);
  const extra = requestTokens.length - visible.length;
  container.innerHTML = visible
    .map(id => `<span class="ls-chip">${esc(id)}</span>`)
    .join('') + (extra > 0 ? `<span class="ls-more">+${extra} more</span>` : '');
}

function setLookupCollapsed(collapsed) {
  const shell = document.getElementById('lookupShell');
  const button = document.getElementById('lookupSummaryBtn');
  if (!shell || !button) return;
  shell.classList.toggle('is-collapsed', collapsed);
  if (collapsed) shell.classList.add('has-results');
  button.setAttribute('aria-expanded', String(!collapsed));
  renderLookupSummary();
}

function addRequestTokens(value) {
  const additions = parseRequestIds(value).filter(id => !requestTokens.includes(id));
  requestTokens = [...requestTokens, ...additions].slice(0, 30);
  renderRequestTokens();
  updateRequestCount();
}

function updateRequestCount() {
  const pending = pendingRequestIds();
  const count = Math.min(30, requestTokens.length + pending.length);
  document.getElementById('requestCount').textContent = `${count} of 30`;
  document.getElementById('searchBtn').disabled = ![...requestTokens, ...pending]
    .some(id => REQUEST_ID_PATTERN.test(id));
}

function setSearchButtonLoading(loading) {
  const btn = document.getElementById('searchBtn');
  const hasId = [...requestTokens, ...pendingRequestIds()].some(id => REQUEST_ID_PATTERN.test(id));
  btn.disabled = loading || !hasId;
  btn.innerHTML = loading
    ? `<span class="button-spinner"></span><span>Looking up</span>`
    : `<span>Track requests</span><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></svg>`;
}

(function init() {
  setupFallbackLogoHandlers();
  updateRequestCount();

  const path = window.location.pathname.replace(/^\/+|\/+$/g, '');
  if (ID_URL_PATTERN.test(path)) {
    try { sessionStorage.setItem('pendingRequestId', path); } catch { }
  }

  showApp();
})();

/* ─── APP SHELL ─────────────────────────────────── */
function showApp() {
  document.getElementById('appScreen').classList.add('visible');
  maybeSearchFromUrl();
}

/* ─── NAV EVENTS ─────────────────────────────────── */
document.getElementById('searchBtn').addEventListener('click', doSearch);
document.getElementById('lookupSummaryBtn').addEventListener('click', () => {
  const shell = document.getElementById('lookupShell');
  const collapsed = shell.classList.contains('is-collapsed');
  setLookupCollapsed(!collapsed);
  if (collapsed) document.getElementById('searchInput').focus();
});
document.getElementById('searchField').addEventListener('click', e => {
  const removeButton = e.target.closest('[data-remove-token]');
  if (removeButton) {
    requestTokens.splice(Number(removeButton.dataset.removeToken), 1);
    renderRequestTokens();
    updateRequestCount();
  }
  document.getElementById('searchInput').focus();
});
document.getElementById('searchInput').addEventListener('input', e => {
  const value = e.currentTarget.value;
  if (/[,;\s]/.test(value)) {
    const parts = value.split(/[,\s;]+/);
    const trailing = /[,\s;]$/.test(value) ? '' : parts.pop();
    addRequestTokens(parts.join(' '));
    e.currentTarget.value = trailing || '';
  }
  updateRequestCount();
});
document.getElementById('searchInput').addEventListener('paste', e => {
  const text = e.clipboardData?.getData('text');
  if (!text) return;
  e.preventDefault();
  addRequestTokens(text);
});
document.getElementById('searchInput').addEventListener('keydown', e => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    doSearch();
  } else if (e.key === 'Enter') {
    e.preventDefault();
    addRequestTokens(e.currentTarget.value);
    e.currentTarget.value = '';
    updateRequestCount();
  } else if (e.key === 'Backspace' && !e.currentTarget.value && requestTokens.length) {
    requestTokens.pop();
    renderRequestTokens();
    updateRequestCount();
  }
});

function resetToHome(pushUrl = true) {
  const input = document.getElementById('searchInput');
  input.value = '';
  requestTokens = [];
  document.body.classList.remove('detail-mode');
  document.getElementById('lookupShell').classList.remove('has-results');
  setLookupCollapsed(false);
  renderRequestTokens();
  updateRequestCount();
  document.getElementById('resultArea').innerHTML = WELCOME_MARKUP;
  document.getElementById('screenshotFab').style.display = 'none';
  document.getElementById('resultArea').setAttribute('aria-busy', 'false');
  input.focus();
  if (pushUrl) window.history.pushState({}, '', '/');
}

/* ─── SEARCH ─────────────────────────────────── */
async function doSearch(pushUrl = true) {
  const input = document.getElementById('searchInput');
  if (input.value.trim()) {
    addRequestTokens(input.value);
    input.value = '';
  }
  const area = document.getElementById('resultArea');
  const fab = document.getElementById('screenshotFab');
  const idList = getRequestIds().filter(id => REQUEST_ID_PATTERN.test(id));
  if (!idList.length) { document.getElementById('searchInput').focus(); return; }

  fab.style.display = 'none';
  setSearchButtonLoading(true);
  area.setAttribute('aria-busy', 'true');
  lastSingleData = null;
  lastMultiData = null;
  multiStatusFilter = 'all';
  multiView = 'table';
  const isMulti = idList.length > 1;

  if (idList.length > 30) {
    area.innerHTML = `<div class="error-strip">Too many request IDs (${idList.length}). A lookup can include up to 30 unique IDs.</div>`;
    area.setAttribute('aria-busy', 'false');
    setSearchButtonLoading(false);
    return;
  }

  area.innerHTML = isMulti
    ? renderMultiSearchingState(idList, {}, idList.slice(0, 5))
    : renderSearchingState(idList[0]);

  const minDisplay = new Promise(resolve => setTimeout(resolve, 400));

  try {
    if (isMulti) {
      const results = {};
      for (let offset = 0; offset < idList.length; offset += 5) {
        const batch = idList.slice(offset, offset + 5);
        area.innerHTML = renderMultiSearchingState(idList, results, batch);

        const res = await fetch(`/api/lookup?ids=${encodeURIComponent(batch.join(','))}`);
        const text = await res.text();
        let data;
        try { data = JSON.parse(text); } catch { throw new Error(`Unexpected server response (HTTP ${res.status}).`); }
        if (!res.ok) throw new Error(data.error || `Server error ${res.status}`);

        Object.assign(results, data.results || {});
        const nextBatch = idList.slice(offset + batch.length, offset + batch.length + 5);
        area.innerHTML = renderMultiSearchingState(idList, results, nextBatch);
      }

      await minDisplay;
      lastMultiData = { multi: true, results };
      document.body.classList.remove('detail-mode');
      setLookupCollapsed(true);
      area.innerHTML = renderMultiResults(lastMultiData);
      fab.style.display = 'none';
    } else {
      const res = await fetch(`/api/lookup?id=${encodeURIComponent(idList[0])}`);
      await minDisplay;
      const text = await res.text();
      let data;
      try { data = JSON.parse(text); } catch { throw new Error(`Unexpected server response (HTTP ${res.status}).`); }

      if (res.status === 403) {
        document.body.classList.remove('detail-mode');
        area.innerHTML = `<div class="result-card"><div class="state-box"><div class="state-icon-wrap" style="color:var(--red)">${UI_ICON.lock}</div><div class="state-title">Access denied</div><div class="state-desc">You do not have permission to view IRF request <strong>${esc(idList[0])}</strong>.</div></div></div>`;
        return;
      }
      if (res.status === 404) {
        document.body.classList.remove('detail-mode');
        area.innerHTML = `<div class="result-card"><div class="state-box"><div class="state-icon-wrap">${UI_ICON.search}</div><div class="state-title">No request found</div><div class="state-desc">No submission matched <strong>${esc(idList[0])}</strong>.<br>Please check the ID and try again.</div></div></div>`;
        return;
      }
      if (!res.ok) throw new Error(data.error || `Server error ${res.status}`);
      lastSingleData = data;
      document.body.classList.add('detail-mode');
      setLookupCollapsed(true);
      area.innerHTML = renderRequestDetail(data);
      fab.style.display = 'flex';
      if (pushUrl) {
        const idForUrl = data.requestId || data.id || idList[0];
        window.history.pushState({ id: idForUrl }, '', `/${encodeURIComponent(idForUrl)}`);
      }
    }
  } catch (e) {
    await minDisplay;
    document.body.classList.remove('detail-mode');
    area.innerHTML = `<div class="error-strip">${esc(e.message)}</div><div class="result-card"><div class="state-box"><div class="state-icon-wrap">!</div><div class="state-title">Could not complete the lookup</div><div class="state-desc">Your request details are still here. Check your connection and try again.</div></div></div>`;
  } finally {
    area.setAttribute('aria-busy', 'false');
    setSearchButtonLoading(false);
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

// Multi-search table: click a row to expand/collapse its full detail card
document.getElementById('resultArea').addEventListener('click', e => {
  const copyButton = e.target.closest('[data-copy-value], [data-copy-summary]');
  if (copyButton) {
    e.stopPropagation();
    const encoded = copyButton.dataset.copyValue || copyButton.dataset.copySummary;
    copyToClipboard(decodeURIComponent(encoded), copyButton);
    return;
  }
  const filter = e.target.closest('[data-status-filter]');
  if (filter && lastMultiData) {
    multiStatusFilter = filter.dataset.statusFilter;
    document.getElementById('resultArea').innerHTML = renderMultiResults(lastMultiData);
    return;
  }
  const view = e.target.closest('[data-mview]');
  if (view && lastMultiData && view.dataset.mview !== multiView) {
    multiView = view.dataset.mview;
    document.getElementById('resultArea').innerHTML = renderMultiResults(lastMultiData);
    const heading = document.querySelector('#resultArea .multi-header');
    if (heading) heading.scrollIntoView({ block: 'start', behavior: 'smooth' });
    return;
  }
  const expandAll = e.target.closest('[data-expandall]');
  if (expandAll) {
    e.stopPropagation();
    const details = [...document.querySelectorAll('#resultArea .mt-detail')].map(el => ({
      el,
      wrap: el.querySelector('.mt-detail-wrap'),
    })).filter(d => d.wrap);
    const open = details.some(d => !d.wrap.classList.contains('open'));
    details.forEach(d => {
      d.wrap.classList.toggle('open', open);
      const clip = d.wrap.querySelector('.mt-detail-clip');
      clip.setAttribute('aria-hidden', String(!open));
      clip.toggleAttribute('inert', !open);
      const row = document.querySelector(`#resultArea .mt-row[data-row="${d.el.dataset.detail}"]`);
      if (row) {
        row.classList.toggle('mt-row-open', open);
        row.setAttribute('aria-expanded', String(open));
        const toggleBtn = row.querySelector('.mt-row-toggle');
        if (toggleBtn) toggleBtn.setAttribute('aria-expanded', String(open));
      }
    });
    expandAll.textContent = open ? 'Collapse all' : 'Expand all';
    return;
  }
  const row = e.target.closest('.mt-row[data-row]');
  if (!row) return;
  const detail = document.querySelector(`.mt-detail[data-detail="${row.dataset.row}"]`);
  const wrap = detail?.querySelector('.mt-detail-wrap');
  const clip = detail?.querySelector('.mt-detail-clip');
  if (!wrap || !clip) return;
  const expanded = wrap.classList.contains('open');
  wrap.classList.toggle('open', !expanded);
  clip.setAttribute('aria-hidden', String(expanded));
  clip.toggleAttribute('inert', expanded);
  row.classList.toggle('mt-row-open', !expanded);
  row.setAttribute('aria-expanded', String(!expanded));
  const toggle = row.querySelector('.mt-row-toggle');
  if (toggle) toggle.setAttribute('aria-expanded', String(!expanded));
});

document.getElementById('resultArea').addEventListener('keydown', e => {
  const row = e.target.closest('.mt-row[data-row]');
  if (!row || (e.key !== 'Enter' && e.key !== ' ')) return;
  if (e.target.closest('.mt-row-toggle')) return;
  e.preventDefault();
  row.click();
});

/* ─── EXPORT (CSV / Excel) ─────────────────────────────────── */
function chainTextForExport(sub) {
  const steps = sub.approvalFlow?.steps || [];
  if (!steps.length) return '—';
  return steps.map(s => {
    const act = (s.action || '').toUpperCase();
    const state = s.unreached ? 'Upcoming'
      : act === 'EXPIRED' ? 'Expired'
      : act === 'APPROVE' ? 'Approved'
      : act === 'DENY' ? 'Declined'
      : act === 'NOT_REQUIRED' ? 'Not Required'
      : act === 'RESTARTED' ? 'Restarted' : 'Pending';
    return `${s.label} (${state})`;
  }).join(' → ');
}

function buildExportRows(sources) {
  // sources: array of { id, data|null }
  return sources.map(({ id, data }) => {
    if (!data || data.error) {
      return {
        'Request ID': id,
        'Error': data?.error || 'No submission found',
      };
    }
    const chain = chainTextForExport(data);
    const denied = (data.approvalFlow?.steps || []).find(s => s.action === 'DENY');
    const decision = data.decision || {};
    const expiredWith = (decision.awaiting || [])
      .map(person => person.name ? `${person.name} (${person.email})` : person.email)
      .filter(Boolean)
      .join(', ');
    return {
      'Request ID': data.requestId || id,
      'Employee': data.fullName || '',
      'Employee ID': data.employeeId || '',
      'Official Email': data.officialEmail || '',
      'Designation': data.designation || '',
      'Request Type': data.typeOfRequest || '',
      'Request For': data.requestFor || '',
      'Department': data.requestedDepartment || data.yourDepartment || '',
      'Status': data.displayStatus || '',
      'Approval Stage': data.pendingStage || '',
      'Approval Chain': chain,
      'Rejected By': decision.type === 'rejected'
        ? [decision.byName, decision.byEmail].filter(Boolean).join(' — ')
        : (denied ? denied.email : ''),
      'Rejection Reason': decision.type === 'rejected' ? (decision.reason || '') : '',
      'Rejected On': decision.type === 'rejected' ? (decision.at || '') : '',
      'Expired On': decision.type === 'expired' ? (decision.at || '') : '',
      'Expired With': decision.type === 'expired' ? expiredWith : '',
      'Flow Restarted On': (decision.restarted?.at || data.lifecycle?.restartedAt || ''),
      'Restarted By': (data.lifecycle?.restartedByName || data.lifecycle?.restartedByEmail || ''),
      'Earlier Expiry Recorded': data.lifecycle?.expiredAt || '',
    };
  });
}

function exportFile(rows, format) {
  if (!rows || !rows.length) return;
  const stamp = new Date().toISOString().slice(0, 10);
  const plural = rows.length > 1 ? `-${rows.length}-requests` : '';
  const base = `irf-tracker${plural}-${stamp}`;

  if (format === 'excel' && typeof XLSX !== 'undefined') {
    const ws = XLSX.utils.json_to_sheet(rows);
    // Column widths roughly matching the longest values.
    ws['!cols'] = Object.keys(rows[0]).map(k => {
      const maxLen = Math.max(k.length, ...rows.map(r => String(r[k] ?? '').length));
      return { wch: Math.min(42, Math.max(12, maxLen + 2)) };
    });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'IRF Requests');
    XLSX.writeFile(wb, `${base}.xlsx`);
  } else {
    // CSV with a BOM so Excel opens it with correct encoding on double-click.
    const keys = [...new Set(rows.flatMap(r => Object.keys(r)))];
    const escCell = (v) => {
      const s = String(v ?? '');
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = [keys.map(escCell).join(',')]
      .concat(rows.map(r => keys.map(k => escCell(r[k])).join(',')))
      .join('\r\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${base}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  const toast = document.getElementById('captureToast');
  document.getElementById('captureToastText').textContent =
    `${format === 'excel' ? 'Excel' : 'CSV'} exported (${rows.length} row${rows.length > 1 ? 's' : ''})`;
  toast.classList.add('success');
  requestAnimationFrame(() => toast.classList.add('visible'));
  setTimeout(() => toast.classList.remove('visible'), 2400);
}

// Export buttons — [data-export="csv|excel"] [data-id="IRF-..."] (id optional:
// without it, exports everything currently on screen)
document.getElementById('resultArea').addEventListener('click', e => {
  const btn = e.target.closest('[data-export]');
  if (!btn) return;
  e.stopPropagation();

  const format = btn.dataset.export;
  const specificId = btn.dataset.id;
  let rows;

  if (specificId && lastMultiData) {
    const item = (lastMultiData.results || {})[specificId];
    rows = buildExportRows([{ id: specificId, data: item }]);
  } else if (lastMultiData) {
    const results = lastMultiData.results || {};
    rows = buildExportRows(Object.keys(results).map(id => ({ id, data: results[id] })));
  } else if (lastSingleData) {
    rows = buildExportRows([{ id: lastSingleData.requestId, data: lastSingleData }]);
  } else {
    return;
  }
  exportFile(rows, format);
});

document.getElementById('screenshotFab').addEventListener('click', captureScreenshot);

async function captureScreenshot() {
  const card = document.querySelector('#resultArea .result-card, #resultArea .request-detail-page');
  const fab = document.getElementById('screenshotFab');
  const toast = document.getElementById('captureToast');

  if (!card) return;

  if (typeof htmlToImage === 'undefined') {
    console.error('html-to-image failed to load — check network/CSP/ad-blocker.');
    document.getElementById('captureToastText').textContent = 'Screenshot tool failed to load';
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
      // Export buttons are UI chrome — keep them out of the shared image.
      filter: (node) => !node.classList || !node.classList.contains('export-btn'),
    });

    if (!blob) throw new Error('Capture returned empty image');

    card.classList.add('flash');
    setTimeout(() => card.classList.remove('flash'), 500);

    const fileName = `irf-request-${Date.now()}.png`;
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
    document.getElementById('captureToastText').textContent = `${copied ? 'Copied' : 'Saved'} ${requestLabel}`;
    setTimeout(() => toast.classList.remove('visible'), 1600);
  } catch (err) {
    console.error('Screenshot failed:', err);
    document.getElementById('captureToastText').textContent = 'Screenshot failed — check console';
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
  return `
    <div class="lookup-loading">
      <div class="lookup-loading-heading">
        <span class="loading-spinner"></span>
        <div><span class="loading-eyebrow">Request lookup</span><strong>Checking ${esc(uniqueId)}</strong></div>
      </div>
      <div class="loading-skeleton loading-skeleton-wide"></div>
      <div class="loading-skeleton-row">
        <span class="loading-skeleton"></span><span class="loading-skeleton"></span><span class="loading-skeleton"></span>
      </div>
      <div class="loading-message">Connecting to the IRF tracker and loading approval details…</div>
    </div>
  `;
}

function renderMultiSearchingState(ids, results = {}, activeIds = []) {
  const completedCount = Object.keys(results).length;
  const successfulCount = Object.values(results).filter(result => !result.error).length;
  const issueCount = completedCount - successfulCount;
  const progress = Math.round((completedCount / ids.length) * 100);
  const active = new Set(activeIds);
  const rows = ids.map(id => {
    const result = results[id];
    if (result) {
      const hasError = Boolean(result.error);
      return `<li class="lookup-queue-item ${hasError ? 'queue-error' : 'queue-complete'}">
        <span class="queue-state-icon">${hasError ? '!' : UI_ICON.check}</span>
        <span class="queue-id">${esc(id)}</span>
        <span class="queue-state-label" ${hasError ? `title="${esc(result.error)}"` : ''}>${hasError ? 'Needs attention' : 'Loaded'}</span>
      </li>`;
    }
    if (active.has(id)) {
      return `<li class="lookup-queue-item queue-active">
        <span class="queue-spinner"></span>
        <span class="queue-id">${esc(id)}</span>
        <span class="queue-state-label">Looking up</span>
      </li>`;
    }
    return `<li class="lookup-queue-item queue-waiting">
      <span class="queue-state-icon">·</span>
      <span class="queue-id">${esc(id)}</span>
      <span class="queue-state-label">In queue</span>
    </li>`;
  }).join('');

  return `
    <div class="lookup-loading lookup-loading-multi">
      <div class="lookup-loading-top">
        <div class="lookup-loading-heading">
          <span class="loading-spinner"></span>
          <div><span class="loading-eyebrow">Batch lookup</span><strong>Checking ${ids.length} requests</strong></div>
        </div>
        <div class="loading-progress-count"><strong>${completedCount}</strong><span>of ${ids.length}</span></div>
      </div>
      <div class="loading-progress" role="progressbar" aria-label="Requests loaded" aria-valuemin="0" aria-valuemax="${ids.length}" aria-valuenow="${completedCount}">
        <span style="width:${progress}%"></span>
      </div>
      <div class="loading-summary">
        <span>${successfulCount} loaded</span>
        ${issueCount ? `<span class="loading-issue-count">${issueCount} need attention</span>` : ''}
        <span class="loading-active-count">${completedCount < ids.length ? `${Math.min(activeIds.length, ids.length - completedCount)} in progress` : 'Finishing up'}</span>
      </div>
      <ul class="lookup-queue">${rows}</ul>
      <div class="loading-message">Requests are checked in small batches so you can follow progress without waiting on one long lookup.</div>
    </div>
  `;
}

function statusBucket(result) {
  const status = String(result.displayStatus || '').toLowerCase();
  if (/approved|completed/.test(status)) return 'approved';
  if (/rejected|denied|cancelled|invalid|expired/.test(status)) return 'rejected';
  // Approver closed the flow with "Not Required" — its own bucket so it is
  // neither silently counted as approved nor left sitting under Pending.
  if (/not required/.test(status)) return 'notrequired';
  return 'pending';
}

function renderStatusPill(status) {
  const info = statusDisplay(status);
  return `<span class="status-pill ${info.cls}">${esc(info.label)}</span>`;
}

function getApproverList(sub) {
  const ap = sub.approvalFlow?.approvers || {};
  const workflowSteps = sub.approvalFlow?.steps || [];
  const approverList = Array.isArray(workflowSteps) && workflowSteps.length
    ? workflowSteps.map(step => ({
        label: step.label || 'Approver',
        email: step.email || (step.emails || [])[0] || '',
        emails: Array.isArray(step.emails) ? step.emails : [step.email].filter(Boolean),
        roleKey: step.roleKey || 'approver',
        group: Boolean(step.group),
        approvalOption: step.approvalOption || '',
        unreached: Boolean(step.unreached),
      }))
    : (Array.isArray(sub.approvalFlow?.approverList)
        ? sub.approvalFlow.approverList
        : [
            ap.hod && { label: ap.hod.label || 'HOD Approver', email: ap.hod.email || ap.hod, roleKey: 'hod' },
            ap.final && { label: ap.final.label || 'Final Approver', email: ap.final.email || ap.final, roleKey: 'final' },
            ap.it && { label: ap.it.label || 'IT Approver', email: ap.it.email || ap.it, roleKey: 'it' },
            ap.hr && { label: ap.hr.label || 'HR Approver', email: ap.hr.email || ap.hr, roleKey: 'hr' },
          ].filter(Boolean));
  return approverList.filter(approver => approver && approver.email);
}

function approvalStepStates(sub, approvers) {
  const workflowSteps = sub.approvalFlow?.steps || [];
  const states = approvers.map((approver, index) =>
    resolveStepClass(approver, index, sub.displayStatus, sub.pendingStage || '', approvers, workflowSteps)
  );
  const rejectedIndex = states.findIndex(state => state === 'rejected' || state === 'expired');
  if (rejectedIndex >= 0) {
    states.forEach((state, index) => {
      if (index > rejectedIndex) states[index] = 'unreached';
    });
  }
  return states;
}

function renderApprovalProgress(sub, approvers = getApproverList(sub)) {
  const states = approvalStepStates(sub, approvers);
  const approvedCount = states.filter(state => state === 'done').length;
  const rejectedIndex = states.findIndex(state => state === 'rejected' || state === 'expired');
  let label;
  if (statusBucket(sub) === 'approved') {
    label = 'Done';
  } else if (statusBucket(sub) === 'notrequired') {
    label = 'Approval marked Not Required';
  } else if (sub.decision?.type === 'expired' || String(sub.displayStatus || '').toLowerCase() === 'expired') {
    const awaiting = (sub.decision?.awaiting || [])
      .map(person => person.name || person.label || person.email)
      .filter(Boolean);
    label = awaiting.length ? `Expired · ${awaiting.join(' or ')}` : 'Expired';
  } else if (rejectedIndex >= 0) {
    const approver = approvers[rejectedIndex];
    const role = approver?.roleKey === 'hod'
      ? 'HOD'
      : approver?.roleKey === 'final'
        ? 'Final'
        : (approver?.label || 'Approver').replace(/\s+approver$/i, '');
    label = `Rejected at ${role}`;
  } else if (states.length) {
    label = `${approvedCount} of ${states.length} approved`;
  } else {
    label = sub.pendingStage || 'In progress';
  }
  const segments = states.length ? states : [statusBucket(sub)];
  // Requests whose flow was restarted after an earlier expiry keep that
  // history visible even in the compact progress line.
  const restarted = sub.decision?.type === 'expired' || sub.decision?.type === 'restarted'
    ? null
    : (sub.decision?.restarted?.at || sub.lifecycle?.restartedAt || '');
  if (restarted && statusBucket(sub) === 'pending') {
    label += ` · restarted ${formatDay(restarted)}`;
  }
  return `<div class="seg" aria-hidden="true">${segments.map(state =>
    `<i class="${state === 'done' ? 'approved' : state === 'active' ? 'pending' : state === 'rejected' || state === 'expired' ? 'rejected' : 'waiting'}"></i>`
  ).join('')}</div><small>${esc(label)}</small>`;
}

/* Compact items cell for the batch table — "Laptop ×2, Mouse" + first link. */
function multiItemsCell(sub) {
  const items = collectRequestItems(sub);
  if (!items.length) return '<span class="mt-none">—</span>';
  const counts = new Map();
  let link = '';
  for (const item of items) {
    const name = item.name || item.category || '';
    if (!name) continue;
    const qtyRaw = String(item.quantity || '').trim();
    const qty = /^\d+$/.test(qtyRaw) ? parseInt(qtyRaw, 10) : 1;
    counts.set(name, (counts.get(name) || 0) + qty);
    if (item.links.length && !link) link = item.links[0].url;
  }
  const text = [...counts.entries()]
    .map(([name, qty]) => (qty > 1 ? `${name} ×${qty}` : name))
    .join(', ');
  return `<span class="mt-items-text">${esc(text)}</span>${link
    ? `<a class="mt-item-link" href="${esc(link)}" target="_blank" rel="noopener noreferrer" title="${esc(link)}">link ↗</a>`
    : ''}`;
}

function renderMultiResults(data) {
  const results = data.results || {};
  const ids = Object.keys(results);
  const foundCount = Object.values(results).filter(result => !result.error).length;
  const missingIds = ids.filter(id => results[id].error && /No submission found/i.test(results[id].error));
  const otherErrors = ids.filter(id => results[id].error && !/No submission found/i.test(results[id].error));

  if (ids.length === 0) {
    return `<div class="result-card"><div class="state-box"><div class="state-icon-wrap">${UI_ICON.search}</div><div class="state-title">No requests found</div><div class="state-desc">No submissions matched the provided IDs.</div></div></div>`;
  }

  const counts = { all: foundCount, approved: 0, pending: 0, rejected: 0, notrequired: 0 };
  for (const result of Object.values(results)) {
    if (!result.error) counts[statusBucket(result)] += 1;
  }
  const visibleIds = ids.filter(id => {
    const result = results[id];
    return !result.error && (multiStatusFilter === 'all' || statusBucket(result) === multiStatusFilter);
  });

  let html = `<div class="multi-results">
    <div class="multi-header">
      <h2>${foundCount} of ${ids.length} found</h2>
      ${[['all', 'All'], ['approved', 'Approved'], ['pending', 'Pending'], ['rejected', 'Rejected'], ['notrequired', 'Not Required']].map(([key, label]) => `
        <button class="status-filter" type="button" data-status-filter="${key}" aria-pressed="${multiStatusFilter === key}">${label}<b>${counts[key]}</b></button>
      `).join('')}
      <span class="multi-viewtoggle" role="group" aria-label="Result layout">
        <button class="view-btn${multiView === 'table' ? ' is-active' : ''}" type="button" data-mview="table" title="Compact table">Table</button>
        <button class="view-btn${multiView === 'cards' ? ' is-active' : ''}" type="button" data-mview="cards" title="Every request's full report, stacked on one page">Full reports</button>
      </span>
      ${multiView === 'table' ? '<button class="export-btn" type="button" data-expandall="1" title="Open or close every detail row">Expand all</button>' : ''}
      <span class="multi-export">
        <button class="export-btn" data-export="excel" title="Download all results as Excel (.xlsx)">XLSX</button>
        <button class="export-btn" data-export="csv" title="Download all results as CSV">CSV</button>
      </span>
    </div>`;
  if (missingIds.length) {
    html += `<div class="missing" role="status">No match for ${missingIds.map(esc).join(', ')}. Check the ID${missingIds.length > 1 ? 's' : ''} and try again.</div>`;
  }
  if (otherErrors.length) {
    html += `<div class="error-strip">${otherErrors.map(id => `${esc(id)}: ${esc(results[id].error)}`).join('<br>')}</div>`;
  }

  if (!visibleIds.length) {
    html += `<div class="multi-table-wrap"><div class="none">No requests with this status.</div></div></div>`;
    return html;
  }

  // Stacked full reports — every found request rendered as its complete detail
  // card, one after another, so the whole batch can be read without losing it.
  if (multiView === 'cards') {
    html += `<div class="multi-cards">${visibleIds.map(id => renderRequestDetail(results[id])).join('')}</div></div>`;
    return html;
  }

  html += `<div class="multi-table-wrap"><table class="multi-table">
    <thead>
      <tr>
        <th>Request</th>
        <th>Requested by</th>
        <th>Status</th>
        <th>Department</th>
        <th>Items</th>
        <th>Progress</th>
        <th></th>
      </tr>
    </thead>
    <tbody>`;

  visibleIds.forEach(id => {
    const idx = ids.indexOf(id);
    const result = results[id];
    const dept = result.requestedDepartment || result.yourDepartment || '—';
    const fullUrl = `/${encodeURIComponent(result.requestId || id)}`;
    html += `<tr class="mt-row" data-row="${idx}" style="--i:${idx}" aria-expanded="false">
      <td class="mt-id" data-label="Request"><button type="button" class="mt-row-toggle" data-row="${idx}" aria-expanded="false" aria-label="Expand request ${esc(result.requestId || id)}">${esc(result.requestId || id)}</button></td>
      <td class="mt-name" data-label="Requested by">
        <span class="mt-avatar">${esc(initialsFromName(result.fullName || id))}</span>
        <span class="mt-person"><b>${esc(result.fullName || '—')}</b>${result.officialEmail ? `<small>${esc(result.officialEmail)}</small>` : ''}</span>
      </td>
      <td data-label="Status">${renderStatusPill(result.displayStatus)}</td>
      <td class="mt-dept" data-label="Department">${esc(dept)}</td>
      <td class="mt-items" data-label="Items">${multiItemsCell(result)}</td>
      <td class="mt-stage" data-label="Progress">${renderApprovalProgress(result)}</td>
      <td class="mt-caret" aria-hidden="true"><span class="mt-caret-icon"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg></span></td>
    </tr>
    <tr class="mt-detail" data-detail="${idx}" style="--i:${idx + 0.5}">
      <td colspan="7"><div class="mt-detail-wrap"><div class="mt-detail-clip" aria-hidden="true" inert>${renderInlineDetail(result)}<a class="view-full-request" href="${fullUrl}" target="_blank" rel="noopener">View full request <span aria-hidden="true">↗</span></a><small class="view-full-hint">opens in a new tab — the batch stays here</small></div></div></td>
    </tr>`;
  });

  html += `</tbody></table></div>`;
  html += `</div>`;
  return html;
}

function initialsFromName(name) {
  return String(name || '')
    .split(/\s+/).filter(Boolean).slice(0, 2)
    .map(w => w[0].toUpperCase()).join('') || '?';
}

/* ─── QUICK SUMMARY ─────────────────────────────────── */
function renderQuickSummary(sub) {
  const typeOfRequest = sub.typeOfRequest || '—';
  const designation = sub.designation || '—';
  const department = sub.requestedDepartment || sub.yourDepartment || '—';
  const requestFor = sub.requestFor || '—';

  const icon = (svgPath) => `
    <span class="qs-icon-badge">
      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${svgPath}</svg>
    </span>`;

  return `
    <div class="quick-summary">
      <div class="qs-item">
        ${icon('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>')}
        <div>
          <div class="qs-label">Request Type</div>
          <div class="qs-value">${esc(typeOfRequest)}</div>
        </div>
      </div>
      <div class="qs-item">
        ${icon('<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>')}
        <div>
          <div class="qs-label">Designation</div>
          <div class="qs-value">${esc(designation)}</div>
        </div>
      </div>
      <div class="qs-item">
        ${icon('<path d="M3 21V9l9-6 9 6v12"/><path d="M9 21v-6h6v6"/>')}
        <div>
          <div class="qs-label">Department</div>
          <div class="qs-value">${esc(department)}</div>
        </div>
      </div>
      <div class="qs-item qs-reason">
        ${icon('<path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="20" y1="8" x2="20" y2="14"/><line x1="23" y1="11" x2="17" y2="11"/>')}
        <div>
          <div class="qs-label">Request For</div>
          <div class="qs-value qs-truncate">${esc(requestFor)}</div>
        </div>
      </div>
    </div>
  `;
}

/* ─── RENDER CARD ─────────────────────────────────── */
function renderCard(sub) {
  const displayName = sub.fullName || sub.officialEmail || sub.requestId || sub.id;
  const initials = displayName.split(' ').filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');
  const statusInfo = statusDisplay(sub.displayStatus);

  const pendingStage = sub.pendingStage || '';
  const ap = sub.approvalFlow?.approvers || {};
  const workflowSteps = sub.approvalFlow?.steps || [];

  // Prefer the live workflow task list. It reflects the approvers JotForm
  // actually routed this IRF to; the form's email fields are only a fallback.
  const approverList = Array.isArray(workflowSteps) && workflowSteps.length
    ? workflowSteps.map(step => ({
        label: step.label || 'Approver',
        email: step.email || (step.emails || [])[0] || '',
        emails: Array.isArray(step.emails) ? step.emails : [step.email].filter(Boolean),
        roleKey: step.roleKey || 'approver',
        group: Boolean(step.group),
        approvalOption: step.approvalOption || '',
        unreached: Boolean(step.unreached),
      }))
    : (Array.isArray(sub.approvalFlow?.approverList)
        ? sub.approvalFlow.approverList
        : [
            ap.hod && { label: ap.hod.label || 'HOD Approver', email: ap.hod.email || ap.hod, roleKey: 'hod' },
            ap.final && { label: ap.final.label || 'Final Approver', email: ap.final.email || ap.final, roleKey: 'final' },
            ap.it && { label: ap.it.label || 'IT Approver', email: ap.it.email || ap.it, roleKey: 'it' },
            ap.hr && { label: ap.hr.label || 'HR Approver', email: ap.hr.email || ap.hr, roleKey: 'hr' },
          ].filter(Boolean));

  const approvers = approverList.filter(approver => approver && approver.email);

  let html = `<div class="result-card">`;

  /* ── Header ── */
  html += `<div class="card-head">
    <div class="card-head-inner">
      <div class="card-head-left">
        <div class="head-avatar">${esc(initials || '?')}</div>
        <div>
          <div class="head-name">${esc(displayName)}</div>
          <div class="head-badges">
            ${sub.requestId ? `<span class="h-badge h-badge-id">${esc(sub.requestId)}</span>` : ''}
            ${sub.employeeId ? `<span class="h-badge h-badge-id">${esc(sub.employeeId)}</span>` : ''}
            ${sub.typeOfRequest ? `<span class="h-badge h-badge-normal">${esc(sub.typeOfRequest)}</span>` : ''}
            ${sub.requestFor ? `<span class="h-badge h-badge-normal">${esc(sub.requestFor)}</span>` : ''}
          </div>
        </div>
      </div>
      <div class="status-pill ${statusInfo.cls}">${statusInfo.label}</div>
    </div>
    <div class="head-actions">
      <button class="export-btn" data-export="excel" data-id="${esc(sub.requestId || '')}" title="Download this request as Excel (.xlsx)">XLSX</button>
      <button class="export-btn" data-export="csv" data-id="${esc(sub.requestId || '')}" title="Download this request as CSV">CSV</button>
    </div>
  </div>`;

  /* ── Quick Summary ── */
  html += renderQuickSummary(sub);

  /* ── Requester details ── */
  const reqFields = [
    sub.officialEmail && { k: 'PW Email', v: sub.officialEmail },
    sub.employeeId && { k: 'Employee ID', v: sub.employeeId },
    sub.ssoEmail && sub.ssoEmail !== sub.officialEmail && { k: 'SSO Email', v: sub.ssoEmail },
    sub.phoneNumber && { k: 'Phone Number', v: sub.phoneNumber },
    sub.alternatePhone && { k: 'Alternate Phone', v: sub.alternatePhone },
    sub.designation && { k: 'Designation', v: sub.designation },
    sub.requestedDepartment && { k: 'Requested Department', v: sub.requestedDepartment },
    sub.yourDepartment && { k: 'Your Department', v: sub.yourDepartment },
    sub.requestFor && { k: 'Request For', v: sub.requestFor },
    sub.candidateId && { k: 'Candidate ID', v: sub.candidateId },
  ].filter(Boolean);

  if (reqFields.length) {
    html += sectionOpen('', 'Requester Details') + `
      <div class="fields-grid">
        ${reqFields.map(f => `<div class="field-chip"><div class="field-chip-key">${esc(f.k)}</div><div class="field-chip-val">${esc(f.v)}</div></div>`).join('')}
      </div>
    ` + sectionClose();
  }

  /* ── Request Details ── */
  const requestFields = [
    sub.typeOfRequest && { k: 'Type of Request', v: sub.typeOfRequest },
    sub.requestedOrganization && { k: 'Requested Organization', v: sub.requestedOrganization },
    sub.replacementItemType && { k: 'Replacement Item Type', v: sub.replacementItemType },
    sub.previousRequest && { k: 'Previous Request ID', v: sub.previousRequest },
    sub.inventoryRequested && { k: 'Inventory Requested', v: sub.inventoryRequested },
    sub.stockNextMonth && { k: 'Stock Required Next Month', v: sub.stockNextMonth },
    sub.eta && { k: 'ETA', v: sub.eta },
    sub.itTicket && { k: 'IT Ticket Number', v: sub.itTicket },
    sub.deliveryAddress && { k: 'Delivery Address', v: sub.deliveryAddress },
    sub.fullAddress && { k: 'Full Address', v: sub.fullAddress },
    sub.reasonOfRequirement && { k: 'Reason of Requirement', v: sub.reasonOfRequirement },
    sub.reasonOfReplacement && { k: 'Reason of Replacement', v: sub.reasonOfReplacement },
  ].filter(Boolean);

  if (requestFields.length) {
    html += sectionOpen('', 'Request Details') + `
      <div class="fields-grid">
        ${requestFields.map(f => `<div class="field-chip"><div class="field-chip-key">${esc(f.k)}</div><div class="field-chip-val">${esc(f.v)}</div></div>`).join('')}
      </div>
    ` + sectionClose();
  }

  /* ── Requested inventory line items ── */
  const inventoryGroups = Array.isArray(sub.inventoryGroups) ? sub.inventoryGroups : [];
  if (inventoryGroups.length) {
    let rows = '';
    for (const group of inventoryGroups) {
      for (const item of group.items || []) {
        const entries = Object.entries(item).filter(
          ([, value]) => value !== null && value !== undefined && String(value).trim() !== ''
        );
        if (!entries.length) continue;

        const itemEntry = entries.find(([key]) => !/qty|quantity|count/i.test(key)) || entries[0];
        const detailItems = entries
          .filter(([key]) => key !== itemEntry[0])
          .map(([key, value]) => {
            const valueText = String(value);
            const isWebLink = /link|url/i.test(key) && /^https?:\/\/\S+$/i.test(valueText);
            const renderedValue = isWebLink
              ? `<a class="item-detail-link" href="${esc(valueText)}" target="_blank" rel="noopener noreferrer" title="${esc(valueText)}">Open link ↗</a>`
              : esc(valueText);
            return `<div class="item-detail">
              <span class="item-detail-key">${esc(key)}</span>
              <span class="item-detail-value">${renderedValue}</span>
            </div>`;
          }).join('');

        rows += `<tr>
          <td>${esc(group.category)}</td>
          <td>${esc(String(itemEntry[1]))}</td>
          <td><div class="item-details">${detailItems}</div></td>
        </tr>`;
      }
    }

    if (rows) {
      html += sectionOpen('', 'Requested Items') + `
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>Category</th><th>Item</th><th>Details</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      ` + sectionClose();
    }
  }

  /* ── Complaint / Repair ── */
  if (sub.complaintRepairItem || sub.issueDescription) {
    html += sectionOpen('', 'Complaint / Repair') + `
      <div class="fields-grid">
        ${sub.complaintRepairItem ? `<div class="field-chip"><div class="field-chip-key">Complaint / Repair Item</div><div class="field-chip-val">${esc(sub.complaintRepairItem)}</div></div>` : ''}
        ${sub.issueDescription ? `<div class="field-chip"><div class="field-chip-key">Issue Description</div><div class="field-chip-val">${esc(sub.issueDescription)}</div></div>` : ''}
      </div>
    ` + sectionClose();
  }

  /* ── Replacement Item Details ── */
  const replacementItems = sub.replacementItemDetails || [];
  if (replacementItems.length && replacementItems[0]) {
    html += sectionOpen('', 'Replacement Item Details');
    replacementItems.forEach((item, i) => {
      if (i > 0) html += `<div style="margin-top:10px"></div>`;
      html += `<div class="detail-card">`;
      for (const [k, v] of Object.entries(item)) {
        if (!v || v === 'undefined') continue;
        html += `<div><div class="detail-key">${esc(k)}</div><div class="detail-val">${esc(String(v))}</div></div>`;
      }
      html += `</div>`;
    });
    html += sectionClose();
  }

  /* ── Approval chain ── */
  const hasChainData = approvers.length > 0;
  if (hasChainData) {
    const ds = (sub.displayStatus || '').toLowerCase();
    const ps = pendingStage || '';

    const allApproved = ds === 'completed' || ds === 'approved' || ps.toLowerCase() === 'done';
    const isRejected = ds === 'rejected' || ds === 'invalid request';
    const isCancelled = ds === 'cancelled';
    const isNotRequired = ds === 'not required';

    /* -- Banner -- */
    let chainBanner = '';
    const isExpired = ds === 'expired';
    const decisionBanner = renderDecisionBanner(sub);
    if (isExpired) {
      // Expired requests must name who they expired on, not "awaiting approval"
      const expiredWith = ps.match(/^pending with ([^:]+):\s*(.+)$/i);
      const detail = expiredWith
        ? ` while pending with <strong>${esc(expiredWith[1].trim())}</strong><span class="chain-banner-email">${esc(expiredWith[2].trim())}</span>`
        : (ps && !/^(pending|done|completed|unknown)$/i.test(ps) ? ` — ${esc(ps)}` : '');
      chainBanner = decisionBanner || `<div class="chain-banner chain-banner-expired"><span class="chain-banner-icon">${UI_ICON.clock}</span><span><strong>Request expired</strong>${detail}</span></div>`;
    } else if (allApproved) {
      chainBanner = `<div class="chain-banner chain-banner-approved"><span class="chain-banner-icon">${UI_ICON.check}</span><span>All approvals received — <strong>request approved</strong></span></div>`;
    } else if (isCancelled) {
      const ts = sub.approvalFlow?.threadSummary || {};
      const cancelActor = ts.lastActor || ts.rejectedBy || '';
      const cancelDate = ts.lastActorDate ? ` on ${formatDate(ts.lastActorDate)}` : '';
      chainBanner = decisionBanner || `<div class="chain-banner chain-banner-rejected"><span class="chain-banner-icon">${UI_ICON.close}</span><span><strong>Request cancelled</strong>${cancelActor ? ` by <span class="chain-banner-email">${esc(cancelActor)}</span><span style="margin-left:6px;font-size:12px;opacity:0.75">${esc(cancelDate)}</span>` : ' by the requester'}</span></div>`;
    } else if (isNotRequired) {
      chainBanner = decisionBanner || `<div class="chain-banner chain-banner-neutral"><span class="chain-banner-icon">${UI_ICON.clock}</span><span><strong>Approval marked Not Required</strong></span></div>`;
    } else if (isRejected) {
      chainBanner = decisionBanner || buildRejectedBanner(approvers, workflowSteps, sub.approvalFlow?.threadSummary || {}, ps);
    } else {
      chainBanner = buildPendingBanner(approvers, workflowSteps, ps);
    }

    const chainTypeLabel = 'IRF approval workflow';
    const restartNotice = renderRestartNotice(sub);

    html += sectionOpen('', 'Approval Chain', ` <span style="font-size:11px;font-weight:500;color:var(--ink-4);margin-left:4px;font-family:'DM Sans',sans-serif;">${esc(chainTypeLabel)}</span>`, false) + `
      ${restartNotice}
      ${chainBanner}
      ${renderApprovalTimeline(approvers, sub, pendingStage, workflowSteps)}
    ` + sectionClose(false);
  }

  /* ── Footer ── */
  html += `<div class="card-footer">
    <span class="meta-item">Submitted <strong>${formatDate(sub.createdAt)}</strong></span>
    ${sub.updatedAt && sub.updatedAt !== sub.createdAt ? `<span class="meta-item">Updated <strong>${formatDate(sub.updatedAt)}</strong></span>` : ''}
    <span class="meta-item">ID <strong style="font-family:'JetBrains Mono',monospace;font-size:11px">${esc(String(sub.id))}</strong></span>
  </div></div>`;

  return html;
}

function itemFromEntries(rawItem, category) {
  const entries = Object.entries(rawItem || {}).filter(([, value]) =>
    value !== null && value !== undefined && String(value).trim() !== ''
  );
  const itemEntry = entries.find(([key]) => !/qty|quantity|count|link|url/i.test(key));
  const quantityEntry = entries.find(([key]) => /qty|quantity|count/i.test(key));
  const links = entries
    .filter(([key, value]) => /link|url/i.test(key) && /^https?:\/\/\S+$/i.test(String(value)))
    .map(([key, value]) => ({ label: key, url: String(value) }));
  return {
    name: itemEntry ? String(itemEntry[1]) : '',
    quantity: quantityEntry ? String(quantityEntry[1]) : '',
    category: category || '',
    links,
  };
}

function collectRequestItems(sub) {
  const groups = Array.isArray(sub.inventoryGroups) ? sub.inventoryGroups : [];
  const inventoryItems = groups
    .flatMap(group => (group.items || []).map(item => itemFromEntries(item, group.category || '')))
    .filter(item => item.name || item.category || item.links.length);
  if (inventoryItems.length) return inventoryItems;

  // Replacement requests keep their items in a dedicated widget instead of the
  // inventory groups, so fall back to it when no inventory items are present.
  const replacementItems = Array.isArray(sub.replacementItemDetails) ? sub.replacementItemDetails : [];
  return replacementItems
    .map(item => itemFromEntries(item, sub.replacementItemType || ''))
    .filter(item => item.name || item.category || item.links.length);
}

function getRequestReason(sub) {
  return sub.reasonOfRequirement || sub.reasonOfReplacement || '';
}

function renderInlineDetail(sub) {
  const approvers = getApproverList(sub);
  const items = collectRequestItems(sub);
  const reason = getRequestReason(sub);
  const delivery = sub.deliveryAddress || sub.fullAddress || '';
  return `
    <div class="inline-detail">
      ${renderDecisionBanner(sub)}
      ${renderRestartNotice(sub)}
      <div class="inline-detail-section">
        <h3>Items</h3>
        ${items.length ? `<ul class="inline-items">${items.map(item => `
          <li><span>${esc(item.name || item.category)}${item.quantity ? ` <b>× ${esc(item.quantity)}</b>` : ''}</span>${item.category ? `<small>${esc(item.category)}</small>` : ''}</li>
          `).join('')}</ul>` : ''}
      </div>
      <dl class="inline-facts">
        ${reason ? `<div><dt>Reason</dt><dd>${esc(reason)}</dd></div>` : ''}
        ${delivery ? `<div><dt>Deliver to</dt><dd>${esc(delivery)}</dd></div>` : ''}
        ${sub.previousRequest ? `<div><dt>Previous request</dt><dd>${esc(sub.previousRequest)}</dd></div>` : ''}
        ${sub.employeeId ? `<div><dt>Employee ID</dt><dd>${esc(sub.employeeId)}</dd></div>` : ''}
        ${sub.createdAt ? `<div><dt>Submitted</dt><dd>${esc(formatDate(sub.createdAt))}</dd></div>` : ''}
      </dl>
      ${approvers.length ? `<div class="inline-approval"><h3>Approval timeline</h3>${renderApprovalTimeline(approvers, sub, sub.pendingStage || '', sub.approvalFlow?.steps || [])}</div>` : ''}
    </div>
  `;
}

function renderDetailFields(title, fields) {
  const visible = fields.filter(([, value]) => value !== null && value !== undefined && String(value).trim());
  if (!visible.length) return '';
  return `<section class="detail-fields"><h2>${esc(title)}</h2><dl>${visible.map(([label, value, copyable]) => `
    <div class="detail-field">
      <dt>${esc(label)}</dt>
      <dd>${esc(value)}${copyable ? `<button type="button" class="copy-field" data-copy-value="${encodeURIComponent(value)}" aria-label="Copy ${esc(label)}">Copy</button>` : ''}</dd>
    </div>
  `).join('')}</dl></section>`;
}

function renderRequestDetail(sub) {
  const restart = restartInfo(sub);
  const name = sub.fullName || sub.officialEmail || '';
  const department = sub.requestedDepartment || sub.yourDepartment || '';
  const sidebarDepartment = sub.yourDepartment || sub.requestedDepartment || '';
  const approvers = getApproverList(sub);
  const steps = sub.approvalFlow?.steps || [];
  const items = collectRequestItems(sub);
  const replacementItems = (Array.isArray(sub.replacementItemDetails) ? sub.replacementItemDetails : []).filter(Boolean);
  const replacementItemNames = replacementItems.map(item => itemFromEntries(item, '').name).filter(Boolean);
  const reason = getRequestReason(sub);
  const historySummary = [
    `Request: ${sub.requestId || ''}`,
    name && `Requested by: ${name}`,
    sub.employeeId && `Employee ID: ${sub.employeeId}`,
    department && `Department: ${department}`,
    sub.displayStatus && `Status: ${sub.displayStatus}`,
    sub.typeOfRequest && `Request type: ${sub.typeOfRequest}`,
    items.map(item => `Item: ${item.name}${item.quantity ? ` × ${item.quantity}` : ''}${item.category ? ` (${item.category})` : ''}`).join('\n'),
    reason && `Reason: ${reason}`,
    sub.deliveryAddress && `Deliver to: ${sub.deliveryAddress}`,
    sub.createdAt && `Submitted: ${formatDate(sub.createdAt)}`,
    sub.decision?.type === 'expired' && sub.decision?.at && `Expired: ${formatDate(sub.decision.at)}`,
    restart?.at && `Flow restarted: ${formatDate(restart.at)} (earlier run expired)`,
  ].filter(Boolean).join('\n');
  const restartHistoryRow = restart?.at
    ? `<div class="history-submitted" title="The earlier approval run expired; the flow was restarted at this time">
        <span class="history-submitted-icon" aria-hidden="true">${UI_ICON.clock}</span>
        <div><strong>Flow restarted</strong><small>${esc(formatDate(restart.at))}${restart.byName || restart.byEmail ? ` · ${esc(restart.byName || restart.byEmail)}` : ''} — earlier run expired</small></div>
      </div>`
    : '';
  const firstItem = items[0] || {};
  const multiItem = items.length > 1;
  const totalQuantity = items.reduce((sum, item) => {
    const qty = parseInt(String(item.quantity || '').trim(), 10);
    return sum + (Number.isFinite(qty) ? qty : 0);
  }, 0);
  const itemCategories = [...new Set(items.map(item => item.category).filter(Boolean))];
  const headingTitle = multiItem
    ? (sub.requestId || sub.typeOfRequest || 'Request details')
    : (firstItem.name || sub.typeOfRequest || 'Request details');
  const allItemsMarkup = items.map((item, index) => `
    <article class="detail-item">
      <div class="detail-item-main">
        <span class="detail-item-index">${String(index + 1).padStart(2, '0')}</span>
        <div><h3>${esc(item.name || item.category)}</h3>${item.category ? `<span class="item-category">${esc(item.category)}</span>` : ''}</div>
      </div>
      <div class="detail-item-meta">${item.quantity ? `<span class="item-tag">Quantity ${esc(item.quantity)}</span>` : ''}${item.links.map(link => `<a href="${esc(link.url)}" target="_blank" rel="noopener noreferrer" class="product-link">Open product link <span aria-hidden="true">↗</span></a>`).join('')}</div>
    </article>
  `).join('');

  return `<div class="request-detail-page">
    <aside class="request-sidebar" aria-label="Requester and approval history">
      <a class="detail-back" href="/">← Back to requests</a>
      <div class="sidebar-person">
        <span class="sidebar-avatar">${esc(initialsFromName(name || sub.requestId))}</span>
        ${name ? `<h1>${esc(name)}</h1>` : ''}
        ${sub.designation ? `<p>${esc(sub.designation)}</p>` : ''}
      </div>
      <dl class="sidebar-facts">
        ${sub.employeeId ? `<div><dt>Employee ID</dt><dd>${esc(sub.employeeId)}</dd></div>` : ''}
        ${sidebarDepartment ? `<div><dt>Department</dt><dd>${esc(sidebarDepartment)}</dd></div>` : ''}
      </dl>
      ${renderStatusPill(sub.displayStatus)}
      ${approvers.length || sub.createdAt ? `<section class="sidebar-history"><h2>Approval history</h2>
        ${sub.createdAt ? `<div class="history-submitted"><span class="history-submitted-icon" aria-hidden="true">${UI_ICON.check}</span><div><strong>Submitted</strong><small>${esc(formatDate(sub.createdAt))}</small></div></div>` : ''}
        ${restartHistoryRow}
        ${approvers.length ? renderApprovalTimeline(approvers, sub, sub.pendingStage || '', steps) : ''}
      </section>` : ''}
      <button type="button" class="copy-summary" data-copy-summary="${encodeURIComponent(historySummary)}">Copy request summary</button>
    </aside>
    <div class="request-detail-main">
      <header class="detail-main-heading">
        <div class="detail-heading-top">
          <div>
            <span class="detail-eyebrow">Inventory request</span>
            <h2>${esc(headingTitle)}</h2>
            <div class="detail-tags">
              ${multiItem ? `<span class="item-tag">${items.length} items</span>` : ''}
              ${multiItem && totalQuantity > 0 ? `<span class="item-tag">Total quantity ${totalQuantity}</span>` : ''}
              ${!multiItem && firstItem.quantity ? `<span class="item-tag">Quantity ${esc(firstItem.quantity)}</span>` : ''}
              ${itemCategories.length === 1 ? `<span class="item-tag">${esc(itemCategories[0])}</span>` : ''}
              ${multiItem && itemCategories.length > 1 ? `<span class="item-tag">${itemCategories.length} categories</span>` : ''}
              ${reason ? `<span class="item-tag item-reason-tag">${esc(reason)}</span>` : ''}
            </div>
            ${!multiItem && firstItem.links.length ? `<a href="${esc(firstItem.links[0].url)}" target="_blank" rel="noopener noreferrer" class="product-link">Open product link <span aria-hidden="true">↗</span></a>` : ''}
          </div>
          <div class="detail-heading-actions">
            <button class="export-btn" data-export="excel" data-id="${esc(sub.requestId || '')}" title="Download as Excel">XLSX</button>
            <button class="export-btn" data-export="csv" data-id="${esc(sub.requestId || '')}" title="Download as CSV">CSV</button>
          </div>
        </div>
      </header>
      ${renderDecisionBanner(sub)}
      ${renderRestartNotice(sub)}
      ${items.length > 1 ? `<section class="detail-fields detail-items-list"><h2>Requested items</h2>${allItemsMarkup}</section>` : ''}
      ${replacementItems.length ? `<section class="detail-fields detail-replacement-items"><h2>Replacement item details</h2>${replacementItems.map(item => `<dl>${Object.entries(item).filter(([, value]) => value !== null && value !== undefined && String(value).trim()).map(([key, value]) => `<div class="detail-field"><dt>${esc(key)}</dt><dd>${esc(String(value))}</dd></div>`).join('')}</dl>`).join('')}</section>` : ''}
      ${renderDetailFields('Delivery', [
        ['Location', sub.deliveryAddress],
        ['Organization', sub.requestedOrganization],
        ['Full address', sub.fullAddress],
      ])}
      ${renderDetailFields('Contact', [
        ['Email', sub.officialEmail, true],
        ['Phone', sub.phoneNumber, true],
        ['Alternate phone', sub.alternatePhone, true],
      ])}
      ${renderDetailFields('Request', [
        ['Type', sub.typeOfRequest],
        ['Replacement item', replacementItemNames.join(', ')],
        ['Previous IRF ID', sub.previousRequest],
        ['Replacement item type', sub.replacementItemType],
        ['Inventory requested', sub.inventoryRequested],
        ['Requesting department', sub.requestedDepartment],
        ['Stock needed next month', sub.stockNextMonth],
      ])}
      ${renderDetailFields('Additional details', [
        ['Request for', sub.requestFor],
        ['ETA', sub.eta],
        ['IT ticket', sub.itTicket],
      ])}
      <footer class="detail-footer">
        ${sub.requestId ? `<span>Request ID <strong>${esc(sub.requestId)}</strong></span>` : ''}
        ${sub.updatedAt ? `<span>Updated <strong>${esc(formatDate(sub.updatedAt))}</strong></span>` : ''}
        ${sub.id ? `<span>Internal ID <strong>${esc(String(sub.id))}</strong></span>` : ''}
      </footer>
    </div>
  </div>`;
}

async function copyToClipboard(text, button) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const field = document.createElement('textarea');
      field.value = text;
      field.setAttribute('readonly', '');
      field.style.position = 'fixed';
      field.style.opacity = '0';
      document.body.appendChild(field);
      field.select();
      const copied = document.execCommand('copy');
      field.remove();
      if (!copied) throw new Error('Browser denied clipboard access');
    }
    const original = button.textContent;
    button.textContent = 'Copied';
    setTimeout(() => { button.textContent = original; }, 1400);
  } catch (error) {
    console.error('Clipboard copy failed:', error);
    const toast = document.getElementById('captureToast');
    document.getElementById('captureToastText').textContent = 'Could not copy to clipboard';
    toast.classList.remove('success');
    toast.classList.add('visible');
    setTimeout(() => toast.classList.remove('visible'), 2200);
  }
}

/* ─── TIMELINE ─────────────────────────────────────────────────────────────
   Renders: [step] [connector] [step] [connector] [step] …
   Each connector class is determined by the state of the step on its LEFT:
     done     → connector-done     (green)
     rejected → connector-rejected (red, then all subsequent connectors are dead)
     active   → connector-active   (amber)
     unreached→ connector-dead     (dashed grey)
   ─────────────────────────────────────────────────────────────────────────── */
function renderApprovalTimeline(approvers, sub, pendingStage, workflowSteps) {
  if (!approvers.length) return '';

  // 1. Compute state for every step
  const ds = (sub.displayStatus || '').toLowerCase();
  const stepStates = approvalStepStates(sub, approvers);

  // 2. Find the index of the rejected/expired step (if any) so we can mark everything after it unreached
  const rejectedIdx = stepStates.findIndex(s => s === 'rejected' || s === 'expired');

  // 3. Build HTML interleaving steps and connectors
  let html = `<div class="timeline-wrap">`;

  approvers.forEach((ap, i) => {
    let sc = stepStates[i];

    // Override: anything after the rejection is unreached
    if (rejectedIdx >= 0 && i > rejectedIdx) sc = 'unreached';

    const dot = sc === 'done' ? UI_ICON.check : (sc === 'rejected' || sc === 'expired') ? UI_ICON.close : sc === 'skipped' ? '&ndash;' : (i + 1);
    const st = sc === 'done' ? 'Approved' : sc === 'rejected' ? 'Declined' : sc === 'expired' ? 'Expired' : sc === 'skipped' ? 'Not Required' : sc === 'active' ? 'Pending' : sc === 'unreached' ? 'Upcoming' : '—';

    const stepData = findWorkflowStep(workflowSteps, ap);
    // Only show a date once the step has actually been actioned — a pending
    // step's actionDate is just the task-creation timestamp and is misleading.
    const dateStr = stepData?.actionDate && (sc === 'done' || sc === 'rejected' || sc === 'expired' || sc === 'skipped')
      ? `<div class="tl-date">${esc(formatDate(stepData.actionDate))}</div>`
      : '';
    const stepEmails = Array.isArray(ap.emails) && ap.emails.length
      ? ap.emails
      : [ap.email].filter(Boolean);
    const emailText = stepEmails.join(' or ');
    const groupNote = ap.group ? `<div class="tl-note">Either can approve</div>` : '';
    const rejectionNote = stepData?.note || stepData?.reason || stepData?.comment || stepData?.outcomeNote || '';
    const outcomeNote = stepData?.outcomeText || '';
    const note = (sc === 'rejected' || sc === 'expired')
      ? (rejectionNote ? `<div class="tl-note tl-rejection-note">${esc(rejectionNote)}</div>` : '')
      : sc === 'skipped'
        ? (outcomeNote ? `<div class="tl-note">${esc(outcomeNote)}</div>` : '')
        : groupNote;

    html += `<div class="tl-step ${sc}">
      <div class="tl-dot">${dot}</div>
      <div class="tl-label">${esc(ap.label)}</div>
      <div class="tl-email" title="${esc(emailText)}">${esc(emailText)}</div>
      <div class="tl-status">${st}</div>
      ${note}
      ${dateStr}
    </div>`;

    // Insert connector after every step except the last
    if (i < approvers.length - 1) {
      let nextSc = stepStates[i + 1];
      if (rejectedIdx >= 0 && (i + 1) > rejectedIdx) nextSc = 'unreached';

      let connectorClass;
      if (rejectedIdx >= 0 && i >= rejectedIdx) {
        connectorClass = (i === rejectedIdx && stepStates[i] === 'rejected')
          ? 'tl-connector-rejected'
          : 'tl-connector-dead';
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
/* Who made the decision, when, and why. JotForm stores the rejection note on
   the workflow task, so `sub.decision` carries it through from the server. */

/* Restart info: JotForm recreates the workflow instance when a flow is
   restarted, and stamps that moment in the new instance's audit thread
   (RESTART_EDIT). The previous run's own expiry timestamp is not kept, so
   the notice never invents one. */
function restartInfo(sub) {
  const fromDecision = sub.decision?.restarted;
  if (fromDecision?.at) return fromDecision;
  if (sub.lifecycle?.restartedAt) {
    return {
      at: sub.lifecycle.restartedAt,
      byEmail: sub.lifecycle.restartedByEmail || '',
      byName: sub.lifecycle.restartedByName || '',
    };
  }
  return null;
}

function renderRestartNotice(sub) {
  // Expired/restarted decision banners already fold the restart into their
  // own text — avoid saying it twice. Task-outcome restarts ("Request
  // Restarted" custom outcomes) are shown by the timeline banners too.
  if (sub.decision?.type === 'expired' || sub.decision?.type === 'restarted') return '';
  if (sub.lifecycle?.restartedVia === 'task_outcome') return '';
  const info = restartInfo(sub);
  if (!info?.at) return '';
  const by = info.byName || info.byEmail;
  return `<div class="chain-banner chain-banner-restarted" data-restart-notice>
    <span class="chain-banner-icon" aria-hidden="true">${UI_ICON.clock}</span>
    <span><strong>Flow restarted</strong> on <strong>${esc(formatDate(info.at))}</strong>${by ? ` by ${esc(by)}` : ''} — the earlier approval run expired without approval</span>
  </div>`;
}

function renderDecisionBanner(sub) {
  const decision = sub.decision || null;
  const ds = (sub.displayStatus || '').toLowerCase();

  if (!decision && !/rejected|invalid|expired|cancelled|not required|restart/.test(ds)) return '';

  if ((decision && decision.type === 'expired') || (!decision && ds === 'expired')) {
    const awaiting = Array.isArray(decision?.awaiting) ? decision.awaiting : [];
    const when = decision?.at ? formatDate(decision.at) : '';
    const restarted = decision?.restarted || null;
    const restartAfterExpiry = restarted?.at && when && parseStamp(restarted.at) > parseStamp(decision.at);
    const people = awaiting.map(person => `
      <li>
        <strong>${esc(person.name || person.label || person.email)}</strong>
        <span>${esc(person.email)}</span>
        ${person.label && person.name && person.label !== person.name ? `<em>${esc(person.label)}</em>` : ''}
      </li>
    `).join('');
    const restartLine = restarted?.at
      ? `<div class="decision-sub">${restartAfterExpiry
          ? `Flow restarted on <strong>${esc(formatDate(restarted.at))}</strong>${restarted.byName || restarted.byEmail ? ` by ${esc(restarted.byName || restarted.byEmail)}` : ''}`
          : `Flow had been restarted on <strong>${esc(formatDate(restarted.at))}</strong> after an earlier expiry`}</div>`
      : '';
    return `<div class="decision-banner decision-expired">
      <span class="decision-icon" aria-hidden="true">${UI_ICON.clock}</span>
      <div class="decision-body">
        <div class="decision-title">Request expired${when ? ` on <strong>${esc(when)}</strong>` : ''}</div>
        ${awaiting.length
          ? `<div class="decision-sub">No action was taken by</div><ul class="decision-people">${people}</ul>`
          : `<div class="decision-sub">${esc(sub.pendingStage || 'No approver action was recorded before the deadline.')}</div>`}
        ${restartLine}
        ${decision?.reason ? `<p class="decision-reason"><span>Note</span>${esc(decision.reason)}</p>` : ''}
      </div>
    </div>`;
  }

  if ((decision && decision.type === 'not_required') || ds === 'not required') {
    const d = decision || {};
    const who = d.byName || d.byEmail || d.byLabel || 'an approver';
    const when = d.at ? formatDate(d.at) : '';
    return `<div class="decision-banner decision-notrequired">
      <span class="decision-icon" aria-hidden="true">${UI_ICON.clock}</span>
      <div class="decision-body">
        <div class="decision-title">Marked <strong>Not Required</strong> by <strong>${esc(who)}</strong>${d.byLabel && d.byLabel !== who ? `<span class="decision-role">${esc(d.byLabel)}</span>` : ''}</div>
        <div class="decision-sub">
          ${d.byEmail && d.byEmail !== who ? `<span>${esc(d.byEmail)}</span>` : ''}
          ${when ? `<span>${esc(when)}</span>` : ''}
          ${d.outcome ? `<span class="decision-outcome">${esc(d.outcome)}</span>` : ''}
        </div>
        ${d.stage ? `<p class="decision-reason"><span>Stage</span>${esc(d.stage)}</p>` : ''}
      </div>
    </div>`;
  }

  if (decision && decision.type === 'restarted') {
    const d = decision;
    const who = d.byName || d.byEmail || d.byLabel || 'an approver';
    const when = d.at ? formatDate(d.at) : '';
    return `<div class="decision-banner decision-notrequired">
      <span class="decision-icon" aria-hidden="true">${UI_ICON.clock}</span>
      <div class="decision-body">
        <div class="decision-title">Request <strong>restarted</strong> by <strong>${esc(who)}</strong>${d.byLabel && d.byLabel !== who ? `<span class="decision-role">${esc(d.byLabel)}</span>` : ''}</div>
        <div class="decision-sub">
          ${d.byEmail && d.byEmail !== who ? `<span>${esc(d.byEmail)}</span>` : ''}
          ${when ? `<span>${esc(when)}</span>` : ''}
          ${d.outcome ? `<span class="decision-outcome">${esc(d.outcome)}</span>` : ''}
        </div>
        ${d.stage ? `<p class="decision-reason"><span>Stage</span>${esc(d.stage)}</p>` : ''}
      </div>
    </div>`;
  }

  if ((decision && decision.type === 'rejected') || ds === 'rejected' || ds === 'invalid request') {
    const d = decision || {};
    if (!d.byName && !d.byEmail && !d.byLabel && !d.reason && !d.outcome) {
      return buildRejectedBanner(
        getApproverList(sub),
        sub.approvalFlow?.steps || [],
        sub.approvalFlow?.threadSummary || {},
        sub.pendingStage || ''
      );
    }
    const who = d.byName || d.byEmail || d.byLabel || 'an approver';
    const when = d.at ? formatDate(d.at) : '';
    return `<div class="decision-banner decision-rejected">
      <span class="decision-icon" aria-hidden="true">${UI_ICON.close}</span>
      <div class="decision-body">
        <div class="decision-title">Declined by <strong>${esc(who)}</strong>${d.byLabel && d.byLabel !== who ? `<span class="decision-role">${esc(d.byLabel)}</span>` : ''}</div>
        <div class="decision-sub">
          ${d.byEmail && d.byEmail !== who ? `<span>${esc(d.byEmail)}</span>` : ''}
          ${when ? `<span>${esc(when)}</span>` : ''}
          ${d.outcome ? `<span class="decision-outcome">${esc(d.outcome)}</span>` : ''}
        </div>
        ${d.reason ? `<p class="decision-reason"><span>Reason</span>${esc(d.reason)}</p>` : ''}
      </div>
    </div>`;
  }

  if ((decision && decision.type === 'cancelled') || ds === 'cancelled') {
    const d = decision || {};
    const when = d.at ? formatDate(d.at) : '';
    return `<div class="decision-banner decision-cancelled">
      <span class="decision-icon" aria-hidden="true">${UI_ICON.close}</span>
      <div class="decision-body">
        <div class="decision-title">Request cancelled${d.byEmail ? ` by <strong>${esc(d.byEmail)}</strong>` : ''}</div>
        ${when ? `<div class="decision-sub"><span>${esc(when)}</span></div>` : ''}
        ${d.reason ? `<p class="decision-reason"><span>Reason</span>${esc(d.reason)}</p>` : ''}
      </div>
    </div>`;
  }

  return '';
}

function buildRejectedBanner(approvers, workflowSteps, ts, ps) {
  // Source 1: thread step with DENY action
  if (Array.isArray(workflowSteps) && workflowSteps.length) {
    for (const apv of approvers) {
      const step = findWorkflowStep(workflowSteps, apv);
      const act = (step?.action || '').toUpperCase();
      if (['DENY', 'DENIED', 'REJECT', 'REJECTED'].includes(act)) {
        // For a group approval, name the specific member who declined.
        const denier = (step.members || []).find(member => member.action === 'DENY');
        const label = denier?.label || denier?.name || apv.label;
        const email = denier?.email || apv.email;
        const dateStr = step.actionDate ? formatDate(step.actionDate) : '';
        return `<div class="chain-banner chain-banner-rejected"><span class="chain-banner-icon">${UI_ICON.close}</span><span>Declined by <strong>${esc(label)}</strong><span class="chain-banner-email">${esc(email)}</span>${dateStr ? `<span style="margin-left:6px;font-size:12px;opacity:0.75"> on ${esc(dateStr)}</span>` : ''}</span></div>`;
      }
    }
  }
  // Source 2: threadSummary
  if (ts.rejectedBy) {
    const matchedApv = approvers.find(a => (a.email || '').toLowerCase().trim() === ts.rejectedBy);
    const label = matchedApv ? matchedApv.label : 'Approver';
    const dateStr = ts.rejectedAt ? formatDate(ts.rejectedAt) : '';
    return `<div class="chain-banner chain-banner-rejected"><span class="chain-banner-icon">${UI_ICON.close}</span><span>Declined by <strong>${esc(label)}</strong><span class="chain-banner-email">${esc(ts.rejectedBy)}</span>${dateStr ? `<span style="margin-left:6px;font-size:12px;opacity:0.75"> on ${esc(dateStr)}</span>` : ''}</span></div>`;
  }
  // Source 3: pendingStage string
  const withEmail = ps.match(/^declined by ([^:]+):\s*(.+)$/i);
  const noEmail = !withEmail && ps.match(/^declined by (.+)$/i);
  if (withEmail) return `<div class="chain-banner chain-banner-rejected"><span class="chain-banner-icon">${UI_ICON.close}</span><span>Declined by <strong>${esc(withEmail[1].trim())}</strong><span class="chain-banner-email">${esc(withEmail[2].trim())}</span></span></div>`;
  if (noEmail) return `<div class="chain-banner chain-banner-rejected"><span class="chain-banner-icon">${UI_ICON.close}</span><span>Declined by <strong>${esc(noEmail[1].trim())}</strong></span></div>`;
  return `<div class="chain-banner chain-banner-rejected"><span class="chain-banner-icon">${UI_ICON.close}</span><span><strong>Request declined</strong></span></div>`;
}

function buildPendingBanner(approvers, workflowSteps, ps) {
  if (Array.isArray(workflowSteps) && workflowSteps.length) {
    for (const apv of approvers) {
      const step = findWorkflowStep(workflowSteps, apv);
      const act = (step?.action || '').toUpperCase();
      if (['DENY', 'DENIED', 'REJECT', 'REJECTED'].includes(act)) {
        return `<div class="chain-banner chain-banner-rejected"><span class="chain-banner-icon">${UI_ICON.close}</span><span>Declined by <strong>${esc(apv.label)}</strong><span class="chain-banner-email">${esc(apv.email)}</span></span></div>`;
      }
      if (act === 'EXPIRED') {
        return `<div class="chain-banner chain-banner-rejected"><span class="chain-banner-icon">${UI_ICON.clock}</span><span>Expired awaiting action by <strong>${esc(apv.label)}</strong><span class="chain-banner-email">${esc(apv.email)}</span></span></div>`;
      }
      // Approver closed their step with a custom outcome — not an approval,
      // not a rejection, and definitely not "awaiting approval".
      if (act === 'NOT_REQUIRED') {
        const dateStr = step?.actionDate ? ` on ${formatDate(step.actionDate)}` : '';
        return `<div class="chain-banner chain-banner-neutral"><span class="chain-banner-icon">${UI_ICON.clock}</span><span>Marked <strong>Not Required</strong> by <strong>${esc(apv.label)}</strong><span class="chain-banner-email">${esc(apv.email)}</span>${dateStr ? `<span style="margin-left:6px;font-size:12px;opacity:0.75">${esc(dateStr)}</span>` : ''}</span></div>`;
      }
      if (act === 'RESTARTED') {
        const dateStr = step?.actionDate ? ` on ${formatDate(step.actionDate)}` : '';
        return `<div class="chain-banner chain-banner-neutral"><span class="chain-banner-icon">${UI_ICON.clock}</span><span>Request <strong>restarted</strong> by <strong>${esc(apv.label)}</strong><span class="chain-banner-email">${esc(apv.email)}</span>${dateStr ? `<span style="margin-left:6px;font-size:12px;opacity:0.75">${esc(dateStr)}</span>` : ''}</span></div>`;
      }
      if (!['APPROVE', 'APPROVED'].includes(act)) {
        const emails = Array.isArray(apv.emails) && apv.emails.length ? apv.emails : [apv.email];
        const note = apv.group ? `<span class="chain-banner-note">either can approve</span>` : '';
        return `<div class="chain-banner chain-banner-pending"><span class="chain-banner-icon">${UI_ICON.clock}</span><span>Awaiting approval from <strong>${esc(apv.label)}</strong><span class="chain-banner-email">${esc(emails.join(' or '))}</span>${note}</span></div>`;
      }
    }
    return `<div class="chain-banner chain-banner-approved"><span class="chain-banner-icon">${UI_ICON.check}</span><span>All approvals received — <strong>request approved</strong></span></div>`;
  }
  // Fallback: pendingStage string
  const pendingMatch = ps.match(/^pending with ([^:]+):\s*(.+)$/i);
  const declinedMatch = ps.match(/^declined by ([^:]+):\s*(.+)$/i);
  if (declinedMatch) return `<div class="chain-banner chain-banner-rejected"><span class="chain-banner-icon">${UI_ICON.close}</span><span>Declined by <strong>${esc(declinedMatch[1].trim())}</strong><span class="chain-banner-email">${esc(declinedMatch[2].trim())}</span></span></div>`;
  if (pendingMatch) return `<div class="chain-banner chain-banner-pending"><span class="chain-banner-icon">${UI_ICON.clock}</span><span>Awaiting approval from <strong>${esc(pendingMatch[1].trim())}</strong><span class="chain-banner-email">${esc(pendingMatch[2].trim())}</span></span></div>`;
  if (ps && !/^(done|completed|unknown)$/i.test(ps)) return `<div class="chain-banner chain-banner-pending"><span class="chain-banner-icon">${UI_ICON.clock}</span><span>${esc(ps)}</span></div>`;
  return '';
}

/* ─── STEP STATE ─────────────────────────────────── */
function resolveStepClass(ap, idx, displayStatus, pendingStage, allApprovers, workflowSteps) {
  const ds = (displayStatus || '').toLowerCase();
  const ps = (pendingStage || '').toLowerCase();

  // Source 1: live workflow task data. This is authoritative for IRF because
  // JotForm's workflow decides the actual approvers and their order.
  if (Array.isArray(workflowSteps) && workflowSteps.length) {
    const match = findWorkflowStep(workflowSteps, ap);

    if (match) {
      const act = (match.action || '').toUpperCase();
      if (['APPROVE', 'APPROVED'].includes(act)) return 'done';
      if (['DENY', 'DENIED', 'REJECT', 'REJECTED'].includes(act)) return 'rejected';
      // Workflow closed this step with its custom "Expired" outcome after the
      // approver never acted — its own state, not an approval.
      if (act === 'EXPIRED') return 'expired';
      // Approver declared the step unnecessary ("Not Required") — greyed out,
      // clearly not an approval.
      if (act === 'NOT_REQUIRED') return 'skipped';
      // Steps filled in from the form fields (workflow hasn't created their
      // task yet) render grey as "upcoming" rather than amber "pending".
      if (match.unreached) return 'unreached';
      return 'active';
    }

    // Fallback position logic when the task list has no entry for this email.
    if (ds === 'rejected' || ds === 'invalid request' || ds === 'cancelled') {
      const denier = allApprovers.findIndex(candidate => {
        const step = findWorkflowStep(workflowSteps, candidate);
        return ['DENY', 'DENIED', 'REJECT', 'REJECTED'].includes((step?.action || '').toUpperCase());
      });
      if (denier >= 0) {
        if (idx < denier) return 'done';
        if (idx === denier) return 'rejected';
        return 'unreached';
      }
      return 'unreached';
    }

    const allPrevApproved = allApprovers.slice(0, idx).every(previous => {
      const step = findWorkflowStep(workflowSteps, previous);
      return step && ['APPROVE', 'APPROVED'].includes((step.action || '').toUpperCase());
    });
    if (allPrevApproved) return 'active';
    return 'unreached';
  }

  // Source 2: pendingStage fallback string.
  if (ds === 'completed' || ds === 'approved' || ps === 'done') return 'done';
  if (ds === 'cancelled') return 'unreached';

  const selfLabel = (ap.label || '').toLowerCase();

  if (ps.includes('declined by')) {
    const declinedMatch = ps.match(/^declined by ([^:]+):/i);
    if (declinedMatch) {
      const declinedLabel = declinedMatch[1].trim().toLowerCase();
      const declinedIdx = allApprovers.findIndex(candidate =>
        (candidate.label || '').toLowerCase().includes(declinedLabel)
      );
      if (declinedIdx >= 0) {
        if (idx < declinedIdx) return 'done';
        if (idx === declinedIdx) return 'rejected';
      }
    }
    return ds === 'rejected' ? 'rejected' : 'unreached';
  }

  if (!ps || ps === 'unknown') return 'unreached';

  const pendingMatch = ps.match(/^pending with ([^:]+):/i);
  if (!pendingMatch) return 'unreached';

  const pendingLabel = pendingMatch[1].trim().toLowerCase();
  const activeIdx = allApprovers.findIndex(candidate =>
    (candidate.label || '').toLowerCase().includes(pendingLabel) ||
    (candidate.roleKey || '').toLowerCase() === pendingLabel
  );

  if (activeIdx < 0 || !selfLabel) return 'unreached';
  if (idx < activeIdx) return 'done';
  if (idx === activeIdx) return 'active';
  return 'unreached';
}

/* ─── HELPERS ─────────────────────────────────── */
// JotForm records timestamps on its own clock — the account's configured
// timezone (US Eastern by default, DST-aware). Bare wall-clock strings are
// re-anchored to the true instant here; values that already carry a UTC
// offset or Z parse directly. Everything renders in IST.
const JOTFORM_TZ = 'America/New_York'; // change if the JotForm account's timezone differs
const IST_TZ = 'Asia/Kolkata';
const zoneFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: JOTFORM_TZ, hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
});

function zoneOffsetMs(utcMs) {
  const map = {};
  for (const p of zoneFmt.formatToParts(new Date(utcMs))) map[p.type] = p.value;
  const asUTC = Date.UTC(Number(map.year), Number(map.month) - 1, Number(map.day),
    Number(map.hour), Number(map.minute), Number(map.second));
  return asUTC - utcMs;
}

// "YYYY-MM-DD HH:MM[:SS]" (JotForm wall-clock) → the true Date instant.
function parseStamp(value) {
  const s = String(value ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(s)) return new Date(s); // ISO with offset, date-only, etc.
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s)) return new Date(s.replace(' ', 'T'));
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
  const wallUTC = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]),
    Number(m[4]), Number(m[5]), m[6] ? Number(m[6]) : 0);
  const utc = wallUTC - zoneOffsetMs(wallUTC);   // first pass
  return new Date(wallUTC - zoneOffsetMs(utc));  // second pass resolves DST
}

function formatDay(d) {
  if (!d) return '';
  try {
    return parseStamp(d).toLocaleDateString('en-IN', { timeZone: IST_TZ, day: 'numeric', month: 'short', year: 'numeric' });
  } catch { return d; }
}

function findWorkflowStep(workflowSteps, ap) {
  if (!Array.isArray(workflowSteps) || !workflowSteps.length || !ap) return null;

  const emails = new Set();
  if (Array.isArray(ap.emails)) {
    for (const email of ap.emails) {
      if (email) emails.add(String(email).toLowerCase().trim());
    }
  }
  if (ap.email) emails.add(String(ap.email).toLowerCase().trim());
  if (!emails.size) return null;

  return workflowSteps.find(step => {
    const stepEmails = Array.isArray(step.emails) && step.emails.length
      ? step.emails
      : [step.email].filter(Boolean);
    return stepEmails.some(email => emails.has(String(email).toLowerCase().trim()));
  }) || null;
}

function statusDisplay(displayStatus) {
  const map = {
    'Completed': { cls: 'status-approved', label: 'Completed' },
    'Approved': { cls: 'status-approved', label: 'Approved' },
    'In Progress': { cls: 'status-active', label: 'In Progress' },
    'Waiting for Approval': { cls: 'status-active', label: 'In Progress' },
    'Pending': { cls: 'status-pending', label: 'Pending' },
    'On Hold': { cls: 'status-pending', label: 'On Hold' },
    'Rejected': { cls: 'status-rejected', label: 'Rejected' },
    'Denied': { cls: 'status-rejected', label: 'Denied' },
    'Cancelled': { cls: 'status-rejected', label: 'Cancelled' },
    'Invalid Request': { cls: 'status-rejected', label: 'Invalid Request' },
    'Expired': { cls: 'status-rejected', label: 'Expired' },
    'Not Required': { cls: 'status-notrequired', label: 'Not Required' },
  };
  return map[displayStatus] || { cls: 'status-pending', label: displayStatus || 'Pending' };
}

function formatDate(d) {
  if (!d) return '';
  try {
    return parseStamp(d).toLocaleString('en-IN', { timeZone: IST_TZ, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' IST';
  } catch { return d; }
}

function esc(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}