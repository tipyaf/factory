#!/bin/sh
# Runs the cheap checks on the committed head and prints one summary block (see scripts/preflight.ts).
# Usage: scripts/preflight.sh   (from any folder of the repository to check)
exec node "$(dirname "$0")/preflight.ts" "$@"
