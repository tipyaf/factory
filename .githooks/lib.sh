# shellcheck shell=sh
# Shared by .githooks/pre-commit and .githooks/pre-push (docs/kernel/secret-guard.md).
# Fails closed: no gitleaks, no commit and no push.

require_gitleaks() {
  if ! command -v gitleaks >/dev/null 2>&1; then
    cat >&2 <<'MSG'
secret guard: gitleaks is not installed, so this commit or push is refused.
Install it, then retry:
  macOS:  brew install gitleaks
  other:  https://github.com/gitleaks/gitleaks#installing (pick a release, check its checksum)
See docs/kernel/secret-guard.md.
MSG
    exit 1
  fi
}

# The kernel's scans (fx check). Sets root and fx_bin; fails closed without the kernel.
require_kernel() {
  root=$(git rev-parse --show-toplevel) || exit 1
  fx_bin="$root/packages/kernel/bin/fx.js"
  if [ ! -f "$fx_bin" ]; then
    echo "secret guard: $fx_bin is missing, so fx check cannot run; refusing." >&2
    exit 1
  fi
}

gitleaks_config() {
  root=$(git rev-parse --show-toplevel) || exit 1
  if [ ! -f "$root/.gitleaks.toml" ]; then
    echo "secret guard: $root/.gitleaks.toml is missing, refusing." >&2
    exit 1
  fi
  printf '%s\n' "$root/.gitleaks.toml"
}

leak_message() {
  cat >&2 <<'MSG'
secret guard: gitleaks found a possible secret (value redacted above).
- A real secret: do not push. Remove it from the commit, then rotate it
  (docs/kernel/secret-guard.md, "After a leak").
- A fake test value: make it obviously fake, or add a precise allowlist entry
  (exact path and value, with the reason) to .gitleaks.toml.
MSG
}

# gitleaks exits 0 when its own `git` call fails: it logs "ERR ... stderr is not
# empty" and reports no leaks. Any ERR log line therefore counts as a failure.
run_gitleaks() {
  log=$(mktemp) || exit 1
  gitleaks "$@" 2>"$log"
  code=$?
  cat "$log" >&2
  esc=$(printf '\033')
  if sed "s/${esc}\[[0-9;]*m//g" "$log" | grep -qE '^[^ ]+ ERR '; then
    echo "secret guard: gitleaks reported an error, refusing (fail closed)." >&2
    code=2
  fi
  rm -f "$log"
  return "$code"
}
