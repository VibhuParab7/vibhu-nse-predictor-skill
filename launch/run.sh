#!/bin/bash
# Starts the NSE Predictor app. Used by "NSE Predictor.app" and "Start NSE Predictor.command".
#   bash launch/run.sh               # in this Terminal window, with the server's messages
#   bash launch/run.sh --background  # no window; stops by itself 5 minutes after the last tab closes
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SERVER="$ROOT/app/server.py"
PORT=8765
BG=0
[ "${1:-}" = "--background" ] && BG=1
if [ "$(uname)" = "Darwin" ]; then
  SUPPORT="$HOME/Library/Application Support/NSE-Predictor"
else
  SUPPORT="${XDG_DATA_HOME:-$HOME/.local/share}/nse-predictor"
fi
VENV="$SUPPORT/venv"
mkdir -p "$SUPPORT"

say() {
  echo "$*"
  if [ "$BG" = 1 ] && command -v osascript >/dev/null 2>&1; then
    osascript -e "display notification \"$*\" with title \"NSE Predictor\"" >/dev/null 2>&1
  fi
}
fail() {
  echo ""
  echo "  $*"
  echo ""
  if [ "$BG" = 1 ] && command -v osascript >/dev/null 2>&1; then
    osascript -e "display alert \"NSE Predictor\" message \"$*\"" >/dev/null 2>&1
  fi
  exit 1
}
open_url() { (open "$1" 2>/dev/null || xdg-open "$1" 2>/dev/null) >/dev/null 2>&1; }

[ -f "$SERVER" ] || fail "Could not find app/server.py next to this launcher. Keep the NSE_Predictor_Files folder beside it."

WANT="$(sed -n 's/^VERSION = "\(.*\)"/\1/p' "$ROOT/nse-timemachine/nse_data.py" 2>/dev/null)"
if command -v curl >/dev/null 2>&1; then
  META="$(curl -s -m 1 "http://127.0.0.1:$PORT/api/meta" 2>/dev/null)"
  if echo "$META" | grep -q nse-predictor; then
    if [ -n "$WANT" ] && echo "$META" | grep -q "\"version\":\"$WANT\""; then
      say "NSE Predictor is already running: opening it."
      open_url "http://127.0.0.1:$PORT/"
      exit 0
    fi
    say "Stopping the older NSE Predictor that is still running..."
    curl -s -m 2 -X POST "http://127.0.0.1:$PORT/api/shutdown" >/dev/null 2>&1
    sleep 2
  fi
fi

ok_py() { [ -n "$1" ] && [ -x "$1" ] && "$1" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)' >/dev/null 2>&1; }
pick_python() {
  local c
  if ok_py "$VENV/bin/python3"; then echo "$VENV/bin/python3"; return; fi
  for c in /opt/homebrew/bin/python3 /usr/local/bin/python3 \
           /Library/Frameworks/Python.framework/Versions/3.{14,13,12,11,10,9,8}/bin/python3 \
           "$HOME/.pyenv/shims/python3" "$(command -v python3 2>/dev/null)"; do
    if [ "$c" != "/usr/bin/python3" ] && ok_py "$c"; then echo "$c"; return; fi
  done
  # Apple's /usr/bin/python3 only works once the Command Line Tools are installed
  if [ "$(uname)" != "Darwin" ] || xcode-select -p >/dev/null 2>&1; then
    if ok_py /usr/bin/python3; then echo /usr/bin/python3; return; fi
  fi
  echo ""
}

PY="$(pick_python)"
[ -n "$PY" ] || fail "Python 3.8 or newer is needed. Install it from https://www.python.org/downloads/ and start NSE Predictor again."

if ! "$PY" -c "import numpy" >/dev/null 2>&1; then
  say "First start: installing NumPy for the fast engine (about a minute)..."
  if [ ! -x "$VENV/bin/python3" ]; then
    "$PY" -m venv "$VENV" >/dev/null 2>&1 || "$PY" -m venv --without-pip "$VENV" >/dev/null 2>&1
  fi
  if [ -x "$VENV/bin/python3" ] && "$VENV/bin/python3" -m pip install -q --disable-pip-version-check numpy certifi >/dev/null 2>&1; then
    PY="$VENV/bin/python3"
    say "NumPy installed."
  else
    say "Could not install NumPy, so the app uses its slower exact engine. Everything still works."
  fi
fi

if [ "$BG" = 1 ]; then
  nohup "$PY" "$SERVER" --port "$PORT" --idle-exit 5 >> "$SUPPORT/server.log" 2>&1 &
  exit 0
fi
exec "$PY" "$SERVER" --port "$PORT"
