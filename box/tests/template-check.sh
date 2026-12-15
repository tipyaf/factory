#!/bin/bash
# Fails if a Lima template (default: box/lima/factory.yaml) enables SSH agent forwarding. Host-side, no VM needed.
# Usage: box/tests/template-check.sh [template.yaml]    Also run it in CI-like checks before every release of the recipe.
set -u
t="${1:-$(cd "$(dirname "$0")/.." && pwd)/lima/factory.yaml}"
if grep -Eq '^[[:space:]]*forwardAgent:[[:space:]]*true' "$t"; then
  echo "FAIL: $t sets forwardAgent: true. Agent forwarding is a box option (box-up.sh --forward-agent), off by default." >&2; exit 1
fi
grep -Eq '^[[:space:]]*forwardAgent:[[:space:]]*false' "$t" || { echo "FAIL: $t does not set forwardAgent: false explicitly" >&2; exit 1; }
echo "ok   $t: forwardAgent false"
