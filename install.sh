#!/usr/bin/env bash
# OpenStudio installer: installs Node.js, ffmpeg and whisper.cpp when they are
# missing (with Homebrew), then sets the app up (speech model, Claude Code).
#   ./install.sh            install and set up
#   DRY_RUN=1 ./install.sh  only say what it would install
set -euo pipefail
cd "$(dirname "$0")"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
run() { if [ "${DRY_RUN:-}" = 1 ]; then echo "  would run: $*"; else "$@"; fi }
has() { command -v "$1" >/dev/null 2>&1; }

say "OpenStudio: checking Node.js, ffmpeg and whisper.cpp"

# Homebrew installs them; it may be installed but not on this shell's PATH
if ! has brew; then
  for b in /opt/homebrew/bin/brew /usr/local/bin/brew /home/linuxbrew/.linuxbrew/bin/brew; do
    if [ -x "$b" ]; then eval "$("$b" shellenv)"; break; fi
  done
fi

node_ok() { has node && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ]; }
missing=()
node_ok || missing+=(node)
has ffmpeg || missing+=(ffmpeg)
has whisper-cli || missing+=(whisper-cpp)

if [ ${#missing[@]} -gt 0 ]; then
  if has brew; then
    say "Installing ${missing[*]}"
    run brew install "${missing[@]}"
    eval "$(brew shellenv)"
  else
    echo
    echo "Missing: ${missing[*]}. Install them, then run ./install.sh again:"
    for m in "${missing[@]}"; do
      case $m in
        node) echo "  - Node.js 22 or newer: https://nodejs.org" ;;
        ffmpeg) echo "  - ffmpeg: https://ffmpeg.org/download.html" ;;
        whisper-cpp) echo "  - whisper.cpp (whisper-cli): https://github.com/ggml-org/whisper.cpp" ;;
      esac
    done
    echo "  (or install Homebrew from https://brew.sh and run ./install.sh again: it installs them for you)"
    exit 1
  fi
else
  echo "  all three are installed"
fi

# The speech model, Chrome check, the Claude Code connection and /openstudio
say "Setting OpenStudio up"
if [ "${DRY_RUN:-}" = 1 ]; then echo "  would run: node scripts/setup.mjs"; exit 0; fi
chmod +x start.sh
OPENSTUDIO_INSTALLER=1 node scripts/setup.mjs || { echo; echo "Fix what is listed as MISSING above, then run ./install.sh again."; exit 1; }

say "Everything is installed."
echo "Start OpenStudio with:"
echo
echo "    ./start.sh"
echo
echo "Then, in Claude Code, type /openstudio so Claude listens to your notes."
