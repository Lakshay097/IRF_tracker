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

  function render(data) {
    var events = Array.isArray(data.events) ? data.events : [];
    results.innerHTML = events.map(function (event) {
      var when = new Date(event.at);
      var dateLabel = when.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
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
