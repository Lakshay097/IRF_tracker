/* Request board — a read-only view of every IRF in JotForm for the chosen
 * range: who each request is waiting on, what has expired where, and what is
 * decided. JotForm is the system of record; nothing here writes anywhere.
 * Data comes from /api/requests (server-side JotForm scan, 60s cached). */
(function () {
  'use strict';

  var panel = document.getElementById('boardPanel');
  if (!panel) return;

  var rangeEl = document.getElementById('boardRange');
  var refreshBtn = document.getElementById('boardRefresh');
  var stopBtn = document.getElementById('boardStop');
  var rangeHintEl = document.getElementById('boardRangeHint');
  var autoEl = document.getElementById('boardAuto');
  var metaEl = document.getElementById('boardMeta');
  var searchEl = document.getElementById('boardSearch');
  var contentEl = document.getElementById('boardContent');

  var AUTO_INTERVAL_MS = 60 * 1000;
  var PENDING_PREVIEW = 25; // longest-waiting rows shown by default
  var CLOSED_PREVIEW = 12; // show the newest decided rows by default
  // JotForm does not auto-expire every workflow task — requests can sit for
  // months. The board flags those waits as stale so they surface like the
  // expired ones would.
  var STALE_AFTER_DAYS = 14;

  var payload = null;   // last /api/requests response
  var token = 0;        // races: only the newest fetch may render
  var autoTimer = null;
  var loaded = false;   // the board never fetches on page open — only on request
  var scanId = '';      // server-side handle for the Stop button
  var controller = null; // aborts the in-flight /api/requests fetch
  var lastUpdatedAt = 0;

  var LOAD_FACTS = 'Opening the tracker fetches nothing from JotForm. Loading the board runs a full scan ' +
    'of the chosen range (~20–45s for a month, ~45s for 90 days, cached 4 minutes on the server).';

  // Set expectations before the user commits to a long scan.
  var RANGE_HINTS = {
    month: 'A month of requests · ~20–45s · cached 4 min on the server',
    '7': 'Small range · usually done in seconds',
    '30': '~30–45s · cached 4 min on the server',
    '90': 'Wide range · can take around a minute',
    '120': 'Widest range · can take over a minute — Stop is there if you need it'
  };

  function updateRangeHint() {
    if (!rangeHintEl) return;
    var hint = RANGE_HINTS[rangeEl.value] || '';
    rangeHintEl.textContent = hint;
    rangeHintEl.className = 'bd-range-hint' +
      (rangeEl.value === '90' || rangeEl.value === '120' ? ' is-warn' : '');
  }

  function showOptIn() {
    contentEl.classList.remove('bd-skeleton');
    metaEl.textContent = 'Board not loaded — showing this page fetches nothing from JotForm.';
    contentEl.innerHTML =
      '<div class="bd-state">' +
      '<b>Board not loaded.</b><br>' + esc(LOAD_FACTS) +
      '<div style="margin-top:12px"><button class="bd-refresh bd-load" type="button">Load board</button></div>' +
      '</div>';
  }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // JotForm timestamps arrive as bare wall-clock strings on the account's
  // clock (US Eastern by default). Anchor them to the true instant, then
  // render in IST. Values with an explicit offset parse directly.
  var JOTFORM_TZ = 'America/New_York';
  var IST_TZ = 'Asia/Kolkata';
  var zoneFmt = new Intl.DateTimeFormat('en-US', {
    timeZone: JOTFORM_TZ, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit'
  });

  function zoneOffsetMs(utcMs) {
    var map = {};
    zoneFmt.formatToParts(new Date(utcMs)).forEach(function (p) { map[p.type] = p.value; });
    var asUTC = Date.UTC(Number(map.year), Number(map.month) - 1, Number(map.day),
      Number(map.hour), Number(map.minute), Number(map.second));
    return asUTC - utcMs;
  }

  function parseStamp(value) {
    var s = String(value == null ? '' : value).trim();
    if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(s)) return new Date(s);
    if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s)) return new Date(s.replace(' ', 'T'));
    var m = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
    var wallUTC = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]),
      Number(m[4]), Number(m[5]), m[6] ? Number(m[6]) : 0);
    var utc = wallUTC - zoneOffsetMs(wallUTC);
    return new Date(wallUTC - zoneOffsetMs(utc));
  }

  function toDate(value) {
    if (!value) return null;
    var d = parseStamp(value);
    return isNaN(d.getTime()) ? null : d;
  }

  function fmtDate(value) {
    var d = toDate(value);
    if (!d) return value ? esc(String(value).slice(0, 10)) : '—';
    return d.toLocaleDateString('en-GB', { timeZone: IST_TZ, day: 'numeric', month: 'short', year: 'numeric' });
  }

  function fmtTime(d) {
    return d.toLocaleTimeString('en-GB', { timeZone: IST_TZ, hour: '2-digit', minute: '2-digit' });
  }

  function daysSince(value) {
    var d = toDate(value);
    if (!d) return null;
    var now = new Date();
    var a = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var b = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    return Math.max(0, Math.round((a - b) / 86400000));
  }

  function rangeLabel() {
    if (!payload) return '';
    // The month cutoff is computed in UTC from local midnight (same as the
    // server), so its ISO date can be the previous calendar day — name the
    // calendar month instead of printing the UTC boundary date.
    if (rangeEl.value === 'month') {
      return new Date().toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    }
    var from = fmtDate(String(payload.since || '').slice(0, 10));
    var to = fmtDate(String(payload.until || '').slice(0, 10));
    if (from === to) return from;
    return from + ' – ' + to.replace(/ \d{4}$/, '');
  }

  /* ---------- rendering ---------- */

  function badge(lane, status) {
    var cls = 'bd-badge--' + lane;
    var text = status || (lane === 'pending' ? 'Pending' : lane === 'expired' ? 'Expired' : 'Decided');
    // Approved rows deserve their green even though they are "closed".
    if (lane === 'closed' && /approv|complet/i.test(text)) cls = 'bd-badge--approved';
    return '<span class="bd-badge ' + cls + '">' + esc(text) + '</span>';
  }

  function waitChip(row) {
    if (row.lane === 'closed') return '<span class="bd-wait">done</span>';
    var since = row.lane === 'expired' ? (row.expiredAt || row.updatedAt || row.raisedAt) : (row.waitingSince || row.raisedAt);
    var days = daysSince(since);
    var cls = row.lane === 'expired' ? ' is-expired' : days >= STALE_AFTER_DAYS ? ' is-stale' : days >= 5 ? ' is-soon' : '';
    var label = row.lane === 'expired'
      ? 'expired ' + (days === 0 ? 'today' : days + 'd')
      : days === 0 ? 'today' : days + 'd';
    var title = row.lane === 'expired' ? 'Expired on ' + fmtDate(row.expiredAt || since) : 'Waiting since ' + fmtDate(since);
    return '<span class="bd-wait' + cls + '" title="' + title + '">' + esc(label) + '</span>';
  }

  function stageLine(row) {
    var parts = [];
    if (row.stageLabel) parts.push(esc(row.stageLabel));
    var holders = (row.holder || []).filter(Boolean);
    if (holders.length) parts.push('<small>' + esc(holders.join(' or ')) + '</small>');
    if (!parts.length) {
      parts.push('<small>' + esc(row.pendingStage || row.status || '') + '</small>');
    }
    var html = parts.join(' · ');
    if (row.lane === 'expired' && row.restartedAt) {
      html += '<span class="bd-restarted">&#8635; restarted ' + fmtDate(row.restartedAt) + '</span>';
    }
    return '<span class="bd-stage">' + html + '</span>';
  }

  function rowHtml(row) {
    var id = row.requestId || ('#' + row.submissionId);
    var href = '/' + encodeURIComponent(id);
    var detail = [];
    if (row.requestType) detail.push(esc(row.requestType));
    if (row.department) detail.push(esc(row.department));
    var items = String(row.items || '').trim();
    return (
      '<a class="bd-row is-' + esc(row.lane) + '" href="' + href + '" title="Open ' + esc(id) + '">' +
      '<span class="bd-id">' + esc(id) + '<small>' + esc(fmtDate(row.raisedAt)) + '</small></span>' +
      '<span class="bd-main">' + badge(row.lane, row.status) + stageLine(row) + '</span>' +
      '<span class="bd-person"><b>' + esc(row.requestedBy || 'Unknown') + '</b>' +
      '<small>' + esc(row.officialEmail || '') + '</small></span>' +
      '<span class="bd-detail"><span>' + (detail.join(' &middot; ') || '&mdash;') + '</span>' +
      (items ? '<span class="bd-items">' + esc(items) + '</span>' : '') +
      '</span>' +
      waitChip(row) +
      '</a>'
    );
  }

  function laneHtml(lane, title, note, rows, cap) {
    if (!rows) return '';
    var shown = cap && rows.length > cap ? rows.slice(0, cap) : rows;
    var body = shown.length
      ? '<div class="bd-list">' + shown.map(rowHtml).join('') + '</div>'
      : '<div class="bd-empty-lane">Nothing here in this range.</div>';
    var more = cap && rows.length > cap
      ? '<button class="bd-toggle" type="button" data-showall="' + lane + '">Show all ' + rows.length + ' request' + (rows.length === 1 ? '' : 's') + '</button>'
      : '';

    return (
      '<section class="bd-lane is-' + lane + '" aria-label="' + esc(title) + '">' +
      '<div class="bd-lane-head">' +
      '<h3 class="bd-lane-title">' + esc(title) + '</h3>' +
      '<span class="bd-lane-count">' + rows.length + '</span>' +
      (note ? '<span class="bd-lane-note">' + note + '</span>' : '') +
      '</div>' +
      body +
      more +
      '</section>'
    );
  }

  function matches(row, q) {
    if (!q) return true;
    var hay = [row.requestId, row.requestedBy, row.officialEmail, row.department,
      row.requestType, row.requestFor, row.items, row.stageLabel, (row.holder || []).join(' '), row.status]
      .join(' ').toLowerCase();
    return hay.indexOf(q) !== -1;
  }

  function render() {
    if (!payload) return;
    var q = String(searchEl.value || '').trim().toLowerCase();

    var pending = (payload.rows.pending || []).filter(function (r) { return matches(r, q); });
    var expired = (payload.rows.expired || []).filter(function (r) { return matches(r, q); });
    var closed = (payload.rows.closed || []).filter(function (r) { return matches(r, q); });

    if (!(pending.length || expired.length || closed.length)) {
      contentEl.innerHTML =
        '<div class="bd-state"><b>No requests match ' + esc(q ? '\u201C' + q + '\u201D' : 'this range') + '.</b><br>' +
        'Scanned ' + Number(payload.scanned || 0) + ' submissions ' + esc(rangeLabel()) + '.</div>';
      return;
    }

    var staleCount = pending.filter(function (r) {
      var d = daysSince(r.waitingSince || r.raisedAt);
      return d !== null && d >= STALE_AFTER_DAYS;
    }).length;
    var pendingNote = 'longest wait first' +
      (staleCount ? ' &middot; <span style="color:var(--red)">' + staleCount + ' waiting past ' + STALE_AFTER_DAYS + ' days</span>' : '');

    contentEl.innerHTML =
      laneHtml('pending', 'Waiting on someone', pendingNote, pending, PENDING_PREVIEW) +
      laneHtml('expired', 'Expired', 'most recent expiry first', expired) +
      laneHtml('closed', 'Decided', '', closed, CLOSED_PREVIEW);
  }

  function agoText(ts) {
    var mins = Math.floor((Date.now() - ts) / 60000);
    if (mins < 1) return 'just now';
    if (mins === 1) return '1 min ago';
    if (mins < 60) return mins + ' min ago';
    var hrs = Math.floor(mins / 60);
    return hrs === 1 ? '1 hr ago' : hrs + ' hrs ago';
  }

  function renderMeta() {
    if (!payload) return;
    var c = payload.counts || {};
    var bits = [];
    bits.push('Scanned <b>' + Number(payload.scanned || 0) + '</b> requests');
    bits.push(esc(rangeLabel()));
    if (payload.truncated) bits.push('<span style="color:var(--amber)">stopped at scan ceiling</span>');
    var now = new Date();
    metaEl.innerHTML =
      bits.join('<span class="bd-dot">&middot;</span>') +
      ' <span class="bd-dot">&middot;</span> waiting <b>' + Number(c.pending || 0) + '</b>' +
      ', expired <b style="color:var(--red)">' + Number(c.expired || 0) + '</b>' +
      ', decided <b>' + Number(c.closed || 0) + '</b>' +
      ' <span class="bd-dot">&middot;</span> updated <b id="boardUpdated">' + esc(agoText(lastUpdatedAt)) + '</b>' +
      ' <small>(' + esc(fmtTime(now)) + ')</small>';
  }

  // Keep the relative timestamp honest without re-rendering the board.
  setInterval(function () {
    if (!payload || !lastUpdatedAt) return;
    var el = document.getElementById('boardUpdated');
    if (el) el.textContent = agoText(lastUpdatedAt);
  }, 30000);

  /* ---------- shareable state (#hash) ---------- */

  function readHashState() {
    var hash = String(location.hash || '').replace(/^#/, '');
    var out = {};
    if (!hash) return out;
    hash.split('&').forEach(function (pair) {
      var kv = pair.split('=');
      if (kv[0]) out[decodeURIComponent(kv[0])] = decodeURIComponent(kv[1] || '');
    });
    return out;
  }

  function writeHashState(patch) {
    var state = readHashState();
    Object.keys(patch).forEach(function (k) { state[k] = patch[k]; });
    var parts = Object.keys(state)
      .filter(function (k) { return state[k]; })
      .map(function (k) { return encodeURIComponent(k) + '=' + encodeURIComponent(state[k]); });
    try { history.replaceState(null, '', parts.length ? '#' + parts.join('&') : location.pathname); } catch (err) { /* ignore */ }
  }

  /* ---------- data ---------- */

  var progressEl = document.getElementById('boardProgress');
  var barEl = document.getElementById('boardBar');
  var exportBtn = document.getElementById('boardExport');
  var activeSource = null;
  var lastPercent = 0;

  function setBusy(busy) {
    refreshBtn.disabled = busy;
    if (stopBtn) stopBtn.hidden = !busy;
    contentEl.setAttribute('aria-busy', String(busy));
  }

  function showProgress(progress) {
    if (!progressEl || !barEl) return;
    progressEl.hidden = false;

    var percent;
    var text;

    if (progress.phase === 'fetching') {
      percent = 10;
      text = 'Fetching requests… ' + Number(progress.fetched || 0) + ' so far';
    } else {
      var total = Number(progress.total || 0);
      var checked = Number(progress.checked || 0);
      percent = total ? 10 + Math.round((checked / total) * 88) : 20;
      if (progress.done) {
        text = 'Checked ' + checked + ' request' + (checked === 1 ? '' : 's') + '.';
      } else {
        text = 'Fetched ' + Number(progress.fetched || 0) + ' · checked ' + checked +
          (total ? ' of ' + total : '') + ' live request' + (checked === 1 ? '' : 's');
      }
    }

    // The candidate total grows while pages arrive, so never move backwards.
    percent = Math.max(lastPercent, Math.max(4, Math.min(100, percent)));
    lastPercent = percent;
    barEl.style.width = percent + '%';
    metaEl.textContent = text;
  }

  function hideProgress() {
    if (progressEl) progressEl.hidden = true;
    lastPercent = 0;
  }

  function stopScan() {
    if (!refreshBtn.disabled) return; // nothing running
    if (activeSource) {
      try { activeSource.close(); } catch (err) { /* already closed */ }
      activeSource = null;
    }
    if (controller) {
      try { controller.abort(); } catch (err) { /* already aborted */ }
    }
    if (scanId) {
      try {
        fetch('/api/scans/' + encodeURIComponent(scanId) + '/cancel', { method: 'POST' })
          .catch(function () { /* best effort */ });
      } catch (err) { /* best effort */ }
    }
    hideProgress();
    contentEl.classList.remove('bd-skeleton');
    if (!payload) showOptIn();
    metaEl.innerHTML = payload
      ? 'Scan stopped — the board still shows the previous result.'
      : 'Scan stopped — nothing was loaded. Narrow the range and try again.';
  }

  function applyPayload(body) {
    payload = body;
    loaded = true;
    lastUpdatedAt = Date.now();
    if (exportBtn) exportBtn.hidden = false;
    contentEl.classList.remove('bd-skeleton');
    renderMeta();
    render();
  }

  /* ---------- export (same XLSX path as the lookup view) ---------- */

  function exportBoard() {
    if (!payload || typeof XLSX === 'undefined') return;
    var rows = [];
    ['pending', 'expired', 'closed'].forEach(function (lane) {
      (payload.rows[lane] || []).forEach(function (r) {
        rows.push({
          Lane: lane,
          Status: r.status || '',
          Request: r.requestId || '',
          Raised: r.raisedAt || '',
          RequestedBy: r.requestedBy || '',
          Email: r.officialEmail || '',
          Department: r.department || '',
          Type: r.requestType || '',
          Items: r.items || '',
          Stage: r.stageLabel || '',
          'Waiting with': (r.holder || []).join(' or '),
          'Waiting since': r.waitingSince || '',
          'Expired at': r.expiredAt || '',
          Updated: r.updatedAt || '',
        });
      });
    });
    if (!rows.length) return;
    var stamp = new Date().toISOString().slice(0, 10);
    var ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = Object.keys(rows[0]).map(function (k) {
      var maxLen = Math.max.apply(null, [k.length].concat(rows.map(function (r) {
        return String(r[k] === undefined || r[k] === null ? '' : r[k]).length;
      })));
      return { wch: Math.min(42, Math.max(12, maxLen + 2)) };
    });
    var wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'IRF Board');
    XLSX.writeFile(wb, 'irf-board-' + stamp + '.xlsx');
  }

  /* ---------- background-tab completion notice ----------
   * A board scan can outlast the user's attention. When the tab is hidden
   * on completion, flash the title (and raise a Notification if the user
   * has already granted permission — we never nag for it). */
  var BASE_TITLE = document.title;

  function notifyDone(title, body) {
    if (!document.hidden) return;
    document.title = '\u2713 ' + BASE_TITLE;
    if (window.Notification && Notification.permission === 'granted') {
      try { new Notification(title, { body: body }); } catch (err) { /* blocked */ }
    }
  }

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) document.title = BASE_TITLE;
  });

  function renderError(message) {
    contentEl.classList.remove('bd-skeleton');
    if (!payload) contentEl.innerHTML = '';
    metaEl.innerHTML = '<span style="color:var(--red)">' + esc(message || 'Could not load requests.') + '</span>';
    if (!payload) {
      contentEl.innerHTML = '<div class="bd-state is-error"><b>Could not load the request board.</b><br>' +
        esc(message || 'Try Refresh in a moment.') + '</div>';
    }
  }

  /* Plain-JSON fallback — used when the SSE stream is cut by a proxy or
   * EventSource is unavailable. Still cancellable via the scan registry. */
  function loadJson(myToken, attemptNo) {
    attemptNo = attemptNo || 0;
    fetch('/api/requests?range=' + encodeURIComponent(rangeEl.value) +
        '&scanId=' + encodeURIComponent(scanId),
        controller ? { signal: controller.signal } : undefined)
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (body) {
          if (!res.ok) {
            var details = body.details && (body.details.range || body.details.since || body.details.until);
            var failure = new Error(details || body.error || 'Lookup failed (' + res.status + ')');
            failure.status = res.status;
            throw failure;
          }
          return body;
        });
      })
      .then(function (body) {
        if (myToken !== token) return;
        hideProgress();
        applyPayload(body);
      })
      .catch(function (err) {
        if (err && err.name === 'AbortError') return; // stopped by the user
        if (myToken !== token) return;
        // One quiet retry when JotForm (or the network) hiccups upstream.
        var retryable = err.status === 502 || err.status === 503 || err.status === 429 || err.status === undefined;
        if (retryable && attemptNo < 1) {
          metaEl.textContent = 'Retrying…';
          return new Promise(function (r) { setTimeout(r, 1500); })
            .then(function () { if (myToken === token) return loadJson(myToken, attemptNo + 1); });
        }
        hideProgress();
        renderError(err.message);
      })
      .then(function () {
        if (myToken === token) setBusy(false);
      });
  }

  function load(options) {
    options = options || {};
    var myToken = ++token;
    writeHashState({ board: rangeEl.value });
    scanId = (typeof crypto !== 'undefined' && crypto.randomUUID)
      ? crypto.randomUUID()
      : 'scan' + Date.now() + Math.floor(Math.random() * 1e9);
    controller = (typeof AbortController === 'function') ? new AbortController() : null;
    if (!options.keepList) {
      contentEl.classList.add('bd-skeleton');
      contentEl.innerHTML = '<div class="bd-list">' +
        '<div class="bd-row"><span class="bd-id">·······</span></div>'.repeat(6) +
        '</div>';
    }
    setBusy(true);
    hideProgress();
    metaEl.textContent = 'Loading requests from JotForm…';

    var source;
    try {
      source = new EventSource('/api/requests/stream?range=' + encodeURIComponent(rangeEl.value) +
        '&scanId=' + encodeURIComponent(scanId));
    } catch (err) {
      loadJson(myToken);
      return;
    }
    if (activeSource) {
      try { activeSource.close(); } catch (err) { /* superseded */ }
    }
    activeSource = source;

    var settled = false;

    function finish() {
      settled = true;
      try { source.close(); } catch (err) { /* already closed */ }
      if (activeSource === source) activeSource = null;
      hideProgress();
      if (myToken === token) setBusy(false);
    }

    source.addEventListener('progress', function (ev) {
      if (myToken !== token) return;
      try { showProgress(JSON.parse(ev.data)); } catch (err) { /* ignore */ }
    });

    source.addEventListener('done', function (ev) {
      if (settled) return;
      var body;
      try {
        body = JSON.parse(ev.data);
      } catch (err) {
        finish();
        renderError('Unexpected response from the server.');
        return;
      }
      finish();
      applyPayload(body);
      notifyDone('IRF board ready', 'Scan finished — the board is updated.');
    });

    source.addEventListener('failure', function (ev) {
      if (settled) return;
      finish();
      var message = 'Lookup failed';
      try { message = JSON.parse(ev.data).error || message; } catch (err) { /* ignore */ }
      renderError(message);
    });

    // A stream can be cut by a proxy; the plain JSON endpoint still works.
    source.onerror = function () {
      if (settled) return;
      settled = true;
      try { source.close(); } catch (err) { /* already closed */ }
      if (activeSource === source) activeSource = null;
      hideProgress();
      loadJson(myToken);
    };
  }

  /* ---------- events ---------- */

  refreshBtn.addEventListener('click', function () { load(); });

  if (stopBtn) stopBtn.addEventListener('click', function () {
    stopScan();
    setBusy(false);
  });

  if (exportBtn) exportBtn.addEventListener('click', exportBoard);

  // The board only ever fetches after an explicit ask: the Load button here,
  // the Refresh button, or selecting a range once a board is already shown.
  contentEl.addEventListener('click', function (e) {
    if (e.target.closest('.bd-load')) load();
  });

  rangeEl.addEventListener('change', function () {
    try { localStorage.setItem('irf.board.range', rangeEl.value); } catch (err) { /* private mode */ }
    updateRangeHint();
    if (!loaded) { showOptIn(); return; }
    load();
  });

  searchEl.addEventListener('input', function () { render(); });

  contentEl.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-showall]');
    if (!btn) return;
    e.preventDefault();
    var lane = btn.getAttribute('data-showall');
    var rows = payload && payload.rows && payload.rows[lane];
    var list = btn.parentElement.querySelector('.bd-list');
    if (list && rows) {
      list.outerHTML = '<div class="bd-list">' + rows.map(rowHtml).join('') + '</div>';
      btn.remove();
    }
  });

  autoEl.addEventListener('change', function () {
    if (autoEl.checked) {
      autoTimer = setInterval(function () {
        if (document.hidden || refreshBtn.disabled || !loaded) return;
        load({ keepList: true });
      }, AUTO_INTERVAL_MS);
    } else {
      clearInterval(autoTimer);
      autoTimer = null;
    }
  });

  showOptIn(); // never fetch on open — only Load board / Refresh will

  // Restore the last range the visitor used; a shared #board=… link wins.
  (function restoreRange() {
    try {
      var saved = localStorage.getItem('irf.board.range');
      var offered = Array.prototype.some.call(rangeEl.options, function (o) { return o.value === saved; });
      if (offered) rangeEl.value = saved;
    } catch (err) { /* private mode */ }
    var hashBoard = readHashState().board;
    var hashOffered = Array.prototype.some.call(rangeEl.options, function (o) { return o.value === hashBoard; });
    if (hashOffered) rangeEl.value = hashBoard;
  })();
  updateRangeHint();
})();
