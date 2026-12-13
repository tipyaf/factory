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
