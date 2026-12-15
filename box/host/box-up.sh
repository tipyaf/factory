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
# open (openrouter.ai is a public host). --with-openrouter is BLOCKED until its own ADR exists (see below).
opts_file="${FACTORY_BOX_OPTIONS:-$HOME/.config/factory-box/options}"
# --forward-agent: forward the Mac's SSH agent into the box. OFF by default and never needed by the recipe. RISK: while a
# session is open, any process in the box (an agent, a postinstall script) can sign with the Mac's keys.
with_ollama=0; with_openrouter=0; forward_agent=false
for o in $(grep -v '^[[:space:]]*#' "$opts_file" 2>/dev/null || true) "$@"; do
  case "${o#--with-}" in --forward-agent|forward-agent) forward_agent=true ;; ollama) with_ollama=1 ;; openrouter) with_openrouter=1 ;; *) echo "unknown option: $o" >&2; exit 2 ;; esac
done

if [ "$with_openrouter" = 1 ]; then
  # Code path kept below, blocked on purpose.
  cat >&2 <<'MSG'
OpenRouter is blocked: ADR-0065 says OpenRouter and Ollama return with their own ADR (terms, confidentiality levels), and a stored key is a new secret under SEC-091. The box has one user and interactive agent sessions run without the per-run sandbox, so a key in the box would be readable by agents. Needs: that ADR, a runner user and a root-owned /etc/factory-box/secrets/. See docs/decisions/ADR-0071 (amendment 11) and box/MEASUREMENTS.md A6. Nothing was stored.
MSG
  exit 3
fi

work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
cp "$here/lima/factory.yaml" "$work/factory.yaml"
"$here/tests/template-check.sh" "$work/factory.yaml" || exit 4  # the committed template must keep forwardAgent false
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
  # Also set forwardAgent (false unless --forward-agent) on existing VMs: other template changes (cpus, memory) are not re-applied (edit them with limactl).
  limactl edit --tty=false "$name" --set ".ssh.forwardAgent = $forward_agent | .provision = [{\"mode\": \"system\", \"script\": $script_json}]"
  limactl start "$name"
else
  limactl create --tty=false --name "$name" "$work/factory.yaml" --set ".ssh.forwardAgent = $forward_agent"
  limactl start "$name"
fi
echo "box '$name' is up. Check: box/host/box-status.sh"
[ "$forward_agent" = true ] && echo "WARNING: SSH agent forwarding is ON (--forward-agent): any process in the box can sign with your Mac's keys while a session is open." >&2
if [ "$with_openrouter" = 1 ]; then
  limactl shell "$name" test -s .config/factory-box/secrets/openrouter.key 2>/dev/null \
    || echo "OpenRouter key not set yet: run box/host/box-secret.sh openrouter (you type it once, hidden)."
fi
