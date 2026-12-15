#!/bin/bash
# Store a secret in the box, typed by the user once, never shown. Usage: box/host/box-secret.sh openrouter
# The value is read from the terminal without echo (never an argument, never in the shell history), sent over the SSH
# connection on standard input, and written to ~dev/.config/factory-box/secrets/<name>.key (folder 0700, file 0600).
# # For a test with a fake value: echo fake | FACTORY_BOX_SECRET_STDIN=1 box/host/box-secret.sh <name> (no prompt).
# BLOCKED for "openrouter" (and any real key) until its own ADR, a runner user and a root-owned secrets folder exist:
# the box has one user and interactive agent sessions are not sandboxed, so agents could read the file.
set -euo pipefail
if [ "${1:-}" = openrouter ]; then
  cat >&2 <<'MSG'
OpenRouter is blocked: ADR-0065 says OpenRouter and Ollama return with their own ADR (terms, confidentiality levels), and a stored key is a new secret under SEC-091. The box has one user and interactive agent sessions run without the per-run sandbox, so a key in the box would be readable by agents. Needs: that ADR, a runner user and a root-owned /etc/factory-box/secrets/. See docs/decisions/ADR-0071 (amendment 11) and box/MEASUREMENTS.md A6. Nothing was stored.
MSG
  exit 3
fi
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
echo "stored (not shown). Not protected from interactive agent sessions of the same user."
