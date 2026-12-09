# Claude Code output fixtures

Copied from `packages/kernel/test/fixtures/claude-code/` (see its README for how they were captured and redacted).
Stream-JSON output of headless Claude Code 2.1.307 runs; the last line of each file is the engine's result object (`"type": "result"`).

- `success-2.1.307.jsonl`: a one-turn run on `claude-opus-5-5`.
- `auth-error-2.1.307.jsonl`: a run that failed to authenticate (`is_error: true`).
