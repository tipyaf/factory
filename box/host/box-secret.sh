#!/bin/bash
# BLOCKED. Storing a secret in the box is refused for every name (openrouter, github, anything), until an ADR allows it.
# Why: the box has one user (`dev`) and interactive agent sessions (Claude Desktop over SSH, `claude` from `limactl shell`)
# run without the per-run sandbox, so any file under ~dev is readable by an agent. ADR-0065 also requires its own ADR for
# OpenRouter and Ollama, and a stored key is a new secret under SEC-091. What must exist first: that ADR, a runner user, a
# root-owned /etc/factory-box/secrets/ (0640 root:runner), managed Claude Code settings denying it to every session, and a
# canary on that path. The earlier implementation (hidden prompt, key sent over SSH stdin to ~dev/.config/factory-box/secrets)
# was removed, not just disabled: see git history of PR #132 and box/MEASUREMENTS.md A6.3. Checked by tests/secret-blocked-check.sh.
set -u
cat >&2 <<'MSG'
Blocked: the box does not store secrets yet, for any name. The box has one user and interactive agent sessions are not sandboxed, so an agent could read the file. ADR-0065 requires its own ADR for OpenRouter and Ollama, and a stored key is a new secret under SEC-091. Needs: that ADR, a runner user, a root-owned /etc/factory-box/secrets/, managed settings denying it, a canary. See ADR-0071 (amendment 11) and box/MEASUREMENTS.md A6. Nothing was stored; nothing was read.
MSG
exit 3
