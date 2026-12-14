/* Approver-email expiry tracker.
 * Asks /api/pending for every IRF that is still pending on, or expired on,
 * the email the user enters, within the chosen date range. The scan streams
 * progress over SSE; results link into the existing request card. */
(function () {
  'use strict';

  var form = document.getElementById('expForm');
  if (!form) return;

  var input = document.getElementById('expEmail');
  var button = document.getElementById('expBtn');
  var stopBtn = document.getElementById('expStop');
  var statusEl = document.getElementById('expStatus');
  var out = document.getElementById('expResults');
  var progressEl = document.getElementById('expProgress');
  var barEl = document.getElementById('expBar');
  var progressText = document.getElementById('expProgressText');
  var sinceEl = document.getElementById('expSince');
  var untilEl = document.getElementById('expUntil');
  var rangeHintEl = document.getElementById('expRangeHint');
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
  var lastPercent = 0;
  var scanId = '';       // server-side handle for the Stop button
  var controller = null; // aborts the plain-JSON fallback fetch
  var activeSource = null;

  function newScanId() {
    var raw = (typeof crypto !== 'undefined' && crypto.randomUUID)
      ? crypto.randomUUID()
      : 'scan' + Date.now() + Math.floor(Math.random() * 1e9);
    return String(raw).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40);
  }

  function tellServerToStop() {
    if (!scanId) return;
    try {
      fetch('/api/scans/' + encodeURIComponent(scanId) + '/cancel', { method: 'POST' })
        .catch(function () { /* best effort */ });
    } catch (err) { /* best effort */ }
  }

  function stopScan() {
    if (!button.disabled) return; // nothing running
    if (activeSource) {
      try { activeSource.close(); } catch (err) { /* already closed */ }
      activeSource = null;
    }
    if (controller) {
      try { controller.abort(); } catch (err) { /* already aborted */ }
    }
    tellServerToStop();
    hideProgress();
    out.innerHTML = '';
    lastPercent = 0;
    setLoading(false);
    setStatus('Scan stopped — nothing was loaded. Check the email and try again.');
  }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------- background-tab completion notice ----------
   * A scan can outlast the user's attention. When the tab is hidden on
   * completion, flash the title (and raise a Notification if the user has
   * already granted permission — we never nag for it). */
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

  // JotForm timestamps arrive as bare wall-clock strings on the account's
  // clock (US Eastern by default). Anchor them to the true instant, then
  // render in IST. Values with an explicit offset parse directly. Date-only
  // values (filter inputs, range labels) still parse as plain dates.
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
    if (!d) return value ? String(value).slice(0, 10) : '—';
    return d.toLocaleDateString('en-GB', { timeZone: IST_TZ, day: 'numeric', month: 'short', year: 'numeric' });
  }

  function fmtDay(value) {
    var d = toDate(value);
    if (!d) return String(value || '');
    return d.toLocaleDateString('en-GB', { timeZone: IST_TZ, day: 'numeric', month: 'short' });
  }

  function dateValue(d) {
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() + '-' + m + '-' + day;
  }

  function setStatus(text, isError) {
    statusEl.textContent = text || '';
    statusEl.className = 'exp-status' + (isError ? ' is-error' : '');
  }

  // Set expectations before the user commits to a long scan.
  function updateRangeHint() {
    if (!rangeHintEl) return;
    if (!sinceEl.value || !untilEl.value) {
      rangeHintEl.textContent = '';
      rangeHintEl.className = 'exp-range-hint';
      return;
    }
    var days = Math.round((new Date(untilEl.value) - new Date(sinceEl.value)) / 86400000) + 1;
    if (!(days > 0)) {
      rangeHintEl.textContent = '';
      rangeHintEl.className = 'exp-range-hint';
      return;
    }
    var text;
    var warn = false;
    if (days <= 3) {
      text = 'Fast — a couple of days of requests.';
    } else if (days <= 14) {
      text = 'Scans ' + days + ' days of requests · usually under 15s.';
    } else if (days <= 60) {
      text = 'Wide range — ' + days + ' days of requests · can take ~30s. Narrow the dates for a faster check.';
      warn = true;
    } else {
      text = 'Very wide range — ' + days + ' days of requests · expect a minute or more. Narrow the dates, or use Stop if needed.';
      warn = true;
    }
    rangeHintEl.textContent = text;
    rangeHintEl.className = 'exp-range-hint' + (warn ? ' is-warn' : '');
  }

  function setLoading(loading) {
    button.disabled = loading;
    button.textContent = loading ? 'Checking…' : 'Check requests';
    if (stopBtn) stopBtn.hidden = !loading;
    out.setAttribute('aria-busy', String(loading));
  }

  function showProgress(progress) {
    if (!progressEl || !barEl) return;
    progressEl.hidden = false;

    var percent;
    var text;

    if (progress.phase === 'fetching') {
      percent = 12;
      text = 'Fetching requests… ' + Number(progress.fetched || 0) + ' so far';
    } else {
      var total = Number(progress.total || 0);
      var checked = Number(progress.checked || 0);
      percent = total ? 12 + Math.round((checked / total) * 84) : 20;
      if (progress.done) {
        text = 'Checked ' + checked + ' approval chain' + (checked === 1 ? '' : 's') + '.';
      } else {
        text = 'Fetched ' + Number(progress.fetched || 0) + ' requests · checked ' + checked +
          (total ? ' of ' + total : '') + ' approval chain' + (checked === 1 ? '' : 's');
      }
    }

    // The candidate total grows while pages arrive, so never move backwards.
    percent = Math.max(lastPercent, Math.max(4, Math.min(100, percent)));
    lastPercent = percent;
    barEl.style.width = percent + '%';
    progressText.textContent = text;
  }

  function hideProgress() {
    if (progressEl) progressEl.hidden = true;
  }

  function rangeLabel(data) {
    if (!data.since && !data.until) return '';
    return fmtDay(data.since) + ' – ' + fmtDate(data.until).replace(/ \d{4}$/, '');
  }

  function render(data) {
    var results = Array.isArray(data.results) ? data.results : [];
    var scanned = Number(data.scanned || 0);
    var range = rangeLabel(data);

    if (!results.length) {
      out.innerHTML =
        '<div class="exp-empty">' +
        '<p class="exp-empty-title">Nothing pending or expired on ' + esc(data.email) + '</p>' +
        '<p class="exp-empty-hint">Scanned ' + scanned + ' request' + (scanned === 1 ? '' : 's') +
        (range ? ' raised ' + esc(range) : '') +
        '. Requests waiting on someone else are not listed here.</p>' +
        '</div>';
      setStatus('');
      return;
    }

    var head =
      '<div class="exp-summary">' +
      '<span class="exp-count exp-count--expired"><b>' + Number(data.expired || 0) + '</b> expired</span>' +
      '<span class="exp-count exp-count--pending"><b>' + Number(data.pending || 0) + '</b> pending</span>' +
      '<span class="exp-meta">' + scanned + ' request' + (scanned === 1 ? '' : 's') + ' scanned' +
      (range ? ' · ' + esc(range) : '') +
      '</span>' +
      '</div>';

    var rows = results.map(function (item) {
      var isExpired = item.kind === 'expired';
      var stageEmails = (item.stageEmails || []).join(' or ');
      var dateLabel = isExpired ? fmtDate(item.expiredAt) : fmtDate(item.raisedAt);
      var dateTitle = isExpired ? 'Expired on' : 'Raised on';
      // A request can expire and come back: the flow gets restarted and the
      // request is pending (or expired) again. Keep that history on the row.
      var restartTag = item.restartedAt
        ? '<small class="exp-restarted">\u21bb flow restarted ' + esc(fmtDate(item.restartedAt)) +
          '</small>'
        : '';

      return (
        '<div class="exp-item">' +
        '<a class="exp-id" href="/' + encodeURIComponent(item.requestId) + '" title="Open ' +
        esc(item.requestId) + '">' + esc(item.requestId) + '</a>' +
        '<span class="exp-badge exp-badge--' + (isExpired ? 'expired' : 'pending') + '">' +
        (isExpired ? 'Expired' : 'Pending') + '</span>' +
        '<span class="exp-who">' + esc(item.fullName || 'Unknown requester') +
        '<small>' + esc(item.officialEmail || item.typeOfRequest || '') + '</small></span>' +
        '<span class="exp-stage">' + esc(item.stageLabel || 'Approver') +
        (stageEmails ? '<small>' + esc(stageEmails) + '</small>' : '') + restartTag + '</span>' +
        '<span class="exp-date" title="' + esc(dateTitle) + '">' + esc(dateLabel) + '</span>' +
        '<button class="exp-copy" type="button" data-copy="' + esc(item.requestId) +
        '" aria-label="Copy ' + esc(item.requestId) + '">Copy ID</button>' +
        '</div>'
      );
    }).join('');

    out.innerHTML = head +
      '<div class="exp-list" role="list">' +
      '<div class="exp-item exp-item--head" aria-hidden="true">' +
      '<span>Request</span><span>Status</span><span>Requested by</span>' +
      '<span>Stuck with</span><span>Date</span><span></span></div>' +
      rows +
      '</div>';

    var note = data.truncated
      ? ' Stopped at the scan limit before the start date.'
      : '';
    setStatus('Scanned ' + scanned + ' request' + (scanned === 1 ? '' : 's') +
      (range ? ' raised ' + range : '') + '.' + note);
  }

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

  function buildQuery(email) {
    var parts = ['email=' + encodeURIComponent(email)];
    if (sinceEl && sinceEl.value) parts.push('since=' + encodeURIComponent(sinceEl.value));
    if (untilEl && untilEl.value) parts.push('until=' + encodeURIComponent(untilEl.value));
    if (scanId) parts.push('scanId=' + encodeURIComponent(scanId));
    return parts.join('&');
  }

  function loadJson(email, attemptNo) {
    attemptNo = attemptNo || 0;
    setLoading(true);
    scanId = newScanId();
    controller = (typeof AbortController === 'function') ? new AbortController() : null;
    showProgress({ phase: 'fetching' });
    setStatus('Scanning requests for ' + email + '…');

    fetch('/api/pending?' + buildQuery(email), controller ? { signal: controller.signal } : undefined)
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (body) {
          if (!res.ok) {
            var details = body.details && (body.details.since || body.details.until || body.details.email);
            var failure = new Error(details || body.error || 'Lookup failed (' + res.status + ')');
            failure.status = res.status;
            throw failure;
          }
          return body;
        });
      })
      .then(function (data) {
        hideProgress();
        setStatus('');
        render(data);
        notifyDone('IRF scan finished',
          Number(data.results && data.results.length || 0) + ' pending/expired on ' + (data.email || 'that email') + '.');
      })
      .catch(function (err) {
        if (err && err.name === 'AbortError') return; // stopped by the user
        // One quiet retry when JotForm (or the network) hiccups upstream.
        var retryable = err.status === 502 || err.status === 503 || err.status === 429 || err.status === undefined;
        if (retryable && attemptNo < 1) {
          setStatus('Retrying…');
          return new Promise(function (r) { setTimeout(r, 1500); })
            .then(function () { return loadJson(email, attemptNo + 1); });
        }
        hideProgress();
        out.innerHTML = '';
        setStatus(err.message || 'Could not load requests for that email.', true);
      })
      .then(function () { setLoading(false); });
  }

  function load(email) {
    setLoading(true);
    out.innerHTML = '';
    lastPercent = 0;
    scanId = newScanId();
    controller = (typeof AbortController === 'function') ? new AbortController() : null;
    showProgress({ phase: 'fetching' });
    setStatus('Scanning requests for ' + email + '…');

    var settled = false;
    var source;

    try {
      source = new EventSource('/api/pending/stream?' + buildQuery(email));
      activeSource = source;
    } catch (err) {
      loadJson(email);
      return;
    }

    function finish() {
      settled = true;
      try { source.close(); } catch (err) { /* already closed */ }
      if (activeSource === source) activeSource = null;
      hideProgress();
      setLoading(false);
    }

    source.addEventListener('progress', function (ev) {
      try { showProgress(JSON.parse(ev.data)); } catch (err) { /* ignore */ }
    });

    source.addEventListener('done', function (ev) {
      if (settled) return;
      var data;
      try {
        data = JSON.parse(ev.data);
      } catch (err) {
        finish();
        setStatus('Unexpected response from the server.', true);
        return;
      }
      finish();
      setStatus('');
      render(data);
      notifyDone('IRF scan finished',
        Number(data.results && data.results.length || 0) + ' pending/expired on ' + (data.email || 'that email') + '.');
    });

    source.addEventListener('failure', function (ev) {
      if (settled) return;
      var message = 'Lookup failed';
      try { message = JSON.parse(ev.data).error || message; } catch (err) { /* ignore */ }
      finish();
      out.innerHTML = '';
      setStatus(message + '.', true);
    });

    // A stream can be cut by a proxy; the plain JSON endpoint still works.
    source.onerror = function () {
      if (settled) return;
      finish();
      loadJson(email);
    };
  }

  function copyToClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text);
    }
    return new Promise(function (resolve, reject) {
      var area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
      document.body.removeChild(area);
      if (ok) resolve(); else reject(new Error('Copy failed'));
    });
  }

  out.addEventListener('click', function (e) {
    var button = e.target.closest('[data-copy]');
    if (!button) return;

    var id = button.getAttribute('data-copy');
    copyToClipboard(id).then(function () {
      button.textContent = 'Copied';
      button.classList.add('is-copied');
      setTimeout(function () {
        button.textContent = 'Copy ID';
        button.classList.remove('is-copied');
      }, 1400);
    }).catch(function () {
      setStatus('Could not copy ' + id + ' — select the ID and copy it manually.', true);
    });
  });

  stopBtn.addEventListener('click', function (e) {
    e.preventDefault();
    stopScan();
  });

  /* ---------- remembered searches (localStorage, private-mode safe) ---------- */

  var datalist = document.getElementById('recentEmails');
  var STORE_EMAIL = 'irf.pending.lastEmail';
  var STORE_RECENTS = 'irf.pending.recentEmails';
  var STORE_DATES = 'irf.pending.dates';

  function loadStored(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch (err) { return null; }
  }

  function saveStored(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (err) { /* private mode */ }
  }

  function renderRecents() {
    if (!datalist) return;
    var recents = loadStored(STORE_RECENTS) || [];
    datalist.innerHTML = recents.map(function (e) {
      return '<option value="' + esc(e) + '"></option>';
    }).join('');
  }

  function rememberSearch(email) {
    saveStored(STORE_EMAIL, email);
    saveStored(STORE_DATES, { since: sinceEl.value, until: untilEl.value });
    var recents = loadStored(STORE_RECENTS) || [];
    recents = recents.filter(function (e) { return e !== email; });
    recents.unshift(email);
    saveStored(STORE_RECENTS, recents.slice(0, 5));
    renderRecents();
  }

  (function restoreSearch() {
    var last = loadStored(STORE_EMAIL);
    if (last && EMAIL_RE.test(String(last))) input.value = String(last);

    // Restored dates only when they were used recently — a month-old range
    // coming back silently would just produce confusing empty results.
    var dates = loadStored(STORE_DATES);
    var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
    if (dates && DATE_RE.test(String(dates.since || '')) && DATE_RE.test(String(dates.until || ''))) {
      var ageDays = (Date.now() - new Date(dates.until + 'T00:00:00').getTime()) / 86400000;
      if (ageDays >= 0 && ageDays <= 7) {
        sinceEl.value = dates.since;
        untilEl.value = dates.until;
      }
    }
    renderRecents();
  })();

  // A link like /#pending=name%40pw.live&since=…&until=… runs that search on
  // open — that is the point of a shared link. Hash wins over localStorage.
  (function runFromHash() {
    var hashState = readHashState();
    var HASH_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
    var hashEmail = String(hashState.pending || '');
    if (!EMAIL_RE.test(hashEmail)) return;
    input.value = hashEmail;
    if (HASH_DATE_RE.test(String(hashState.since || '')) && HASH_DATE_RE.test(String(hashState.until || ''))) {
      sinceEl.value = hashState.since;
      untilEl.value = hashState.until;
    }
    updateRangeHint();
    load(hashEmail);
  })();

  /* ---------- date preset chips ---------- */

  var presetsEl = document.getElementById('expPresets');
  if (presetsEl) {
    presetsEl.addEventListener('click', function (e) {
      var chip = e.target.closest('[data-preset]');
      if (!chip || !sinceEl || !untilEl) return;
      e.preventDefault();
      var now = new Date();
      var until = dateValue(now);
      var since = until;
      if (chip.getAttribute('data-preset') === 'yesterday') {
        var back = new Date(now);
        back.setDate(back.getDate() - 1);
        since = dateValue(back);
        until = since;
      } else if (chip.getAttribute('data-preset') === '7d') {
        var week = new Date(now);
        week.setDate(week.getDate() - 6);
        since = dateValue(week);
      }
      sinceEl.value = since;
      untilEl.value = until;
      updateRangeHint();
    });
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var email = String(input.value || '').trim().toLowerCase();

    if (!EMAIL_RE.test(email)) {
      setStatus('Enter a valid email address, e.g. name@pw.live.', true);
      input.focus();
      return;
    }

    if (sinceEl && untilEl && sinceEl.value && untilEl.value && sinceEl.value > untilEl.value) {
      setStatus('The start date must be on or before the end date.', true);
      sinceEl.focus();
      return;
    }

    input.value = email;
    rememberSearch(email);
    writeHashState({ pending: email, since: sinceEl.value, until: untilEl.value });
    load(email);
  });

  // Default range: today and yesterday (two calendar days). Dates remain editable.
  (function initDates() {
    if (!sinceEl || !untilEl || sinceEl.value || untilEl.value) return;
    var now = new Date();
    untilEl.value = dateValue(now);
    var back = new Date(now);
    back.setDate(back.getDate() - 1);
    sinceEl.value = dateValue(back);
  })();

  [sinceEl, untilEl].forEach(function (el) {
    if (!el) return;
    el.addEventListener('input', updateRangeHint);
    el.addEventListener('change', updateRangeHint);
  });
  updateRangeHint();
})();
