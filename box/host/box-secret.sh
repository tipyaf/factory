#!/bin/bash
# Store a secret in the box, typed by the user once, never shown. Usage: box/host/box-secret.sh openrouter
# The value is read from the terminal without echo (never an argument, never in the shell history), sent over the SSH
# connection on standard input, and written to ~dev/.config/factory-box/secrets/<name>.key (folder 0700, file 0600).
# The agent's sandbox must deny reading that folder (same rule as ~/.ssh); see box/MEASUREMENTS.md, A6.
# For a test with a fake value: FACTORY_BOX_SECRET_STDIN=1 echo fake | box/host/box-secret.sh <name> (no prompt).
set -euo pipefail
name="${1:?usage: box-secret.sh <name>, for example openrouter}"
case "$name" in *[!a-z0-9-]*|"") echo "bad name" >&2; exit 2 ;; esac
box="${FACTORY_BOX_NAME:-factory}"
if [ "${FACTORY_BOX_SECRET_STDIN:-0}" = 1 ]; then
  IFS= read -r value
else
  [ -t 0 ] || { echo "run this in a terminal (the value is typed hidden)" >&2; exit 1; }
  IFS= read -rsp "$name key (hidden): " value; echo
fi
[ -n "$value" ] || { echo "empty value, nothing stored" >&2; exit 1; }
printf '%s' "$value" | limactl shell "$box" bash -c '
  set -e; umask 077; d="$HOME/.config/factory-box/secrets"; mkdir -p "$d"; chmod 700 "$d"
  cat > "$d/'"$name"'.key.tmp"; mv "$d/'"$name"'.key.tmp" "$d/'"$name"'.key"; chmod 600 "$d/'"$name"'.key"'
unset value
echo "stored (not shown). Reachable only by the box user's own processes outside the agent sandbox."
