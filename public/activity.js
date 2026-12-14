/* Optional email-scoped activity search. No request is sent until submitted. */
(function () {
  'use strict';
  var form = document.getElementById('activityForm');
  if (!form) return;
  var emailInput = document.getElementById('activityEmail');
  var button = document.getElementById('activityBtn');
  var status = document.getElementById('activityStatus');
  var results = document.getElementById('activityResults');
  var empty = document.getElementById('activityEmpty');
  var emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function showStatus(message, isError) {
    status.textContent = message || '';
    status.classList.toggle('is-error', !!isError);
  }

  // JotForm event times arrive as bare wall-clock strings on the account's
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

  function render(data) {
    var events = Array.isArray(data.events) ? data.events : [];
    results.innerHTML = events.map(function (event) {
      var when = parseStamp(event.at);
      var dateLabel = when.toLocaleString('en-GB', { timeZone: IST_TZ, month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }) + ' IST';
      var ACTION_META = {
        'approved': { verb: 'approved', mark: '✓' },
        'rejected': { verb: 'rejected', mark: '×' },
        'not_required': { verb: 'marked not required', mark: '⊘' },
        'restarted': { verb: 'restarted', mark: '↻' }
      };
      var meta = ACTION_META[event.action] || { verb: 'updated', mark: '↻' };
      var verb = meta.verb;
      var requestLink = event.requestId
        ? '<a href="/' + encodeURIComponent(event.requestId) + '" class="activity-request">' + esc(event.requestId) + '</a>'
        : '<span class="activity-request">Submission ' + esc(event.submissionId) + '</span>';
      var isAttributed = event.action !== 'updated';
      var actor = isAttributed ? '<strong>' + esc(event.email) + '</strong> ' : '';
      return '<li class="activity-event activity-event--' + esc(event.action) + '">' +
        '<span class="activity-event-mark" aria-hidden="true">' + meta.mark + '</span>' +
        '<div class="activity-event-main"><div class="activity-event-title">' + actor + verb + ' ' + requestLink + '</div>' +
        (event.subject ? '<p class="activity-event-subject">' + esc(event.subject) + '</p>' : '') +
        (event.action === 'updated' ? '<p class="activity-event-note">This submission was updated, but Jotform does not identify the editor or provide changed-field details here.</p>' : '') +
        '</div><time class="activity-event-time" datetime="' + esc(event.at) + '">' + esc(dateLabel) + '</time></li>';
    }).join('');
    empty.hidden = events.length > 0;
    if (events.length === 0) {
      empty.textContent = data.truncated
        ? 'No matching actions found in the scanned submissions, but the scan limit was reached. Some results may be missing.'
        : 'No matching approvals, rejections, or attributable updates in the last 24 hours.';
    }
    if (data.truncated) showStatus('The scan limit was reached; some results may be omitted. Narrow the search if possible.', false);
    else showStatus(events.length + ' event' + (events.length === 1 ? '' : 's') + ' found in the last 24 hours.', false);
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var email = String(emailInput.value || '').trim().toLowerCase();
    if (!emailPattern.test(email)) {
      showStatus('Enter a valid approver email address.', true);
      emailInput.focus();
      return;
    }
    button.disabled = true;
    button.textContent = 'Searching…';
    results.innerHTML = '';
    empty.hidden = true;
    showStatus('Searching recent approval activity for ' + email + '…', false);
    fetch('/api/activity?email=' + encodeURIComponent(email), { headers: { Accept: 'application/json' } })
      .then(function (response) {
        return response.json().catch(function () { return {}; }).then(function (body) {
          if (!response.ok) throw new Error(body.error || 'Activity search failed (' + response.status + ').');
          return body;
        });
      })
      .then(render)
      .catch(function (error) { showStatus(error.message || 'Could not load activity.', true); })
      .finally(function () { button.disabled = false; button.textContent = 'Search activity'; });
  });
})();
