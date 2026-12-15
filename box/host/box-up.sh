#!/bin/bash
# Create or update the factory box on this Mac or Linux computer (Lima). Idempotent: run it again to repair or upgrade.
# Needs `limactl` (Mac: brew install lima). The Ubuntu image is downloaded by Lima and checked against the SHA-256 in
# lima/factory.yaml. Nothing of this computer is mounted in the box.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
name="${FACTORY_BOX_NAME:-factory}"
command -v limactl >/dev/null || { echo "limactl not found. Mac: brew install lima" >&2; exit 1; }

work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
cp "$here/lima/factory.yaml" "$work/factory.yaml"
reach_file="${FACTORY_BOX_REACH:-$HOME/.config/factory-box/reach.list}"
{
  echo '#!/bin/bash'
  grep -v '^#' "$here/versions.env"
  # Private host:port pairs the box may reach (everything else private is refused). Empty by default.
  printf 'REACH_LIST=%q\n' "$(grep -v '^[[:space:]]*#' "$reach_file" 2>/dev/null || true)"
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
