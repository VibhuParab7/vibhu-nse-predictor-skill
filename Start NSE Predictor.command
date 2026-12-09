#!/bin/bash
# Double-click to start the NSE Predictor app in a Terminal window (macOS).
# Your browser opens http://127.0.0.1:8765 by itself. Close this window (or press Ctrl+C) to stop the app.
HERE="$(cd "$(dirname "$0")" && pwd)"
for RUN in "$HERE/launch/run.sh" "$HERE/NSE_Predictor_Files/launch/run.sh"; do
  if [ -f "$RUN" ]; then
    exec bash "$RUN"
  fi
done
echo "Could not find launch/run.sh. Keep this file next to the NSE_Predictor_Files folder."
read -r -p "Press Return to close."
