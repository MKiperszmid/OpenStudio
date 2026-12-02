#!/usr/bin/env bash
# Starts OpenStudio and opens it in the browser. Ctrl+C stops it.
set -euo pipefail
cd "$(dirname "$0")"

# Homebrew's node, when the shell has not loaded Homebrew
if ! command -v node >/dev/null 2>&1; then
  for b in /opt/homebrew/bin/brew /usr/local/bin/brew /home/linuxbrew/.linuxbrew/bin/brew; do
    if [ -x "$b" ]; then eval "$("$b" shellenv)"; break; fi
  done
fi

URL=http://127.0.0.1:4848
if curl -s -o /dev/null "$URL/api/status"; then
  echo "OpenStudio is already running: $URL"
else
  node server.mjs &
  SERVER=$!
  trap 'kill $SERVER 2>/dev/null' INT TERM
  for _ in $(seq 1 50); do curl -s -o /dev/null "$URL/api/status" && break; sleep 0.1; done
fi
(open "$URL" 2>/dev/null || xdg-open "$URL" 2>/dev/null || echo "Open $URL in your browser") &
wait
