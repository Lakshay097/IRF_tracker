#!/usr/bin/env bash
#Launcher for the PW IRF Tracker — starts the server if needed and opens the app
#Drag-click this from the desktop icon (IRF Tracker.desktop).

set -u

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
URL="http://localhost:3000"

browser_open() {
  xdg-open "$URL" >/dev/null 2>&1 || true
}

notify_error() {
  command -v notify-send >/dev/null 2>&1 && notify-send "IRF Tracker" "Server failed to start — check traveldesk/server.log"
  exit 1
}

# Already running? Just open the browser.
if curl -sf -o /dev/null --max-time 2 "$URL/"; then
  browser_open
  exit 0
fi

cd "$DIR"

# Start the server (PORT=3000 overrides the port in .env)
PORT=3000 nohup node server.js >> server.log 2>&1 &
disown

# Wait up to 15 seconds for the server to answer.
for _ in $(seq 1 30); do
  if curl -sf -o /dev/null --max-time 1 "$URL/"; then
    browser_open
    exit 0
  fi
  sleep 0.5
done

# Server never came up.
tail -n 5 server.log 2>/dev/null | head -n 5 >&2
notify_error
