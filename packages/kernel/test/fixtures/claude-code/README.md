# Claude Code output fixtures

Stream-JSON output of headless Claude Code 2.1.307 runs (`claude -p ... --output-format stream-json --verbose`).

Captured from real runs, then redacted: the init event keeps only its identity fields (`cwd` replaced, tool and server lists emptied), and hook, rate-limit, command-list and summary events are removed.

- `success-2.1.307.jsonl`: a one-turn run on `claude-opus-5-5`. Its cache writes are all 1-hour.
- `auth-error-2.1.307.jsonl`: a run that failed to authenticate. Its result event has `subtype: "success"` and `is_error: true`.

Derived from `success-2.1.307.jsonl` by hand, not captured:

- `success-2.1.307-cut.jsonl`: without the result event, as when a run is killed.
- `success-2.1.307-garbage.jsonl`: with a `not json` line after the init event.
- `two-models-2.1.307.jsonl`: a second model (`claude-haiku-5-5`) added to the per-model usage, the run totals raised to match, and 80% of cache writes marked 1-hour. Costs use the 2026-12 published prices.
