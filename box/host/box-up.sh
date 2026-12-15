#!/bin/bash
# Create or update the factory box on this Mac or Linux computer (Lima). Idempotent: run it again to repair or upgrade.
# Needs `limactl` (Mac: brew install lima). The Ubuntu image is downloaded by Lima and checked against the SHA-256 in
# lima/factory.yaml. Nothing of this computer is mounted in the box.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
name="${FACTORY_BOX_NAME:-factory}"
command -v limactl >/dev/null || { echo "limactl not found. Mac: brew install lima" >&2; exit 1; }

# Options (same idempotent recipe; the base install is unchanged without them): flags or ~/.config/factory-box/options,
# one word per line. --with-ollama: the box may reach the host Ollama (Lima gateway 192.168.5.2:11434 -> host loopback;
# Ollama keeps listening on 127.0.0.1 only, this script never changes its bind address). --with-openrouter: nothing to
# open (openrouter.ai is a public host); the key is entered once with host/box-secret.sh (hidden prompt).
opts_file="${FACTORY_BOX_OPTIONS:-$HOME/.config/factory-box/options}"
with_ollama=0; with_openrouter=0
for o in $(grep -v '^[[:space:]]*#' "$opts_file" 2>/dev/null || true) "$@"; do
  case "${o#--with-}" in ollama) with_ollama=1 ;; openrouter) with_openrouter=1 ;; *) echo "unknown option: $o" >&2; exit 2 ;; esac
done

work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
cp "$here/lima/factory.yaml" "$work/factory.yaml"
reach_file="${FACTORY_BOX_REACH:-$HOME/.config/factory-box/reach.list}"
reach="$(grep -v '^[[:space:]]*#' "$reach_file" 2>/dev/null || true)"
if [ "$with_ollama" = 1 ]; then
  bind="$(lsof -nP -iTCP:11434 -sTCP:LISTEN 2>/dev/null | awk 'NR>1{print $9; exit}')"
  case "$bind" in
    "") echo "note: nothing listens on host port 11434 yet (Ollama not running). The box rule is added anyway." >&2 ;;
    127.0.0.1:*|localhost:*|"[::1]:"*) ;;
    *) echo "WARNING: host Ollama listens on $bind, not on loopback: it is reachable from your network. Not changed. Set it back to 127.0.0.1." >&2 ;;
  esac
  printf '%s\n' "$reach" | grep -qx '192.168.5.2:11434' || reach="${reach:+$reach$'\n'}192.168.5.2:11434"
fi
{
  echo '#!/bin/bash'
  grep -v '^#' "$here/versions.env"
  # Private host:port pairs the box may reach (everything else private is refused). Empty by default.
  printf 'REACH_LIST=%q\n' "$reach"
  sed '1d' "$here/install.sh"
} > "$work/recipe.sh"

if limactl list -q 2>/dev/null | grep -qx "$name"; then
  # The recipe is stored in the instance (system provision): replace it, then restart so it runs again.
  echo "box '$name' exists: replacing its recipe and restarting"
  limactl stop "$name" >/dev/null 2>&1 || true
  script_json="$(jq -Rs . < "$work/recipe.sh")"
  limactl edit --tty=false "$name" --set ".provision = [{\"mode\": \"system\", \"script\": $script_json}]"
  limactl start "$name"
else
  limactl create --tty=false --name "$name" "$work/factory.yaml"
  limactl start "$name"
fi
echo "box '$name' is up. Check: box/host/box-status.sh"
if [ "$with_openrouter" = 1 ]; then
  limactl shell "$name" test -s .config/factory-box/secrets/openrouter.key 2>/dev/null \
    || echo "OpenRouter key not set yet: run box/host/box-secret.sh openrouter (you type it once, hidden)."
fi
