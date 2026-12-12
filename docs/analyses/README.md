# Analyses

Analyses that feed decisions. One bullet per file, in alphabetical order; each says what the file answers and the data it is as of.

- [backend-language-ts-vs-python.md](backend-language-ts-vs-python.md) — TypeScript/Node versus Python for the factory core (API, workers, scheduler, Runner, gate and measurement scripts), criterion by criterion; supports the backend-language decision. As of 2026-12-07.
- [claude-cli-cache-ttl.md](claude-cli-cache-ttl.md) — How the installed Claude Code CLI chooses between the 5-minute and the 1-hour prompt cache, and whether a caller can set it per run (flag, environment variable, setting); the evidence for REQ-021. Investigated 2026-12-12.
- [dependencies.md](dependencies.md) — What the dependency tree holds: outdated packages (current, latest, major jump or not) and audit advisories; data only, no recommendation. As of `f99e956` (2026-12-12).
- [design-dossier-sources.md](design-dossier-sources.md) — What the design docs and ADRs already fix for the design dossier (lot 2.10): its content, files, the design session, its gate and who validates it, with the contradictions and gaps between sources. As of `68be718` (2026-12-12).
- [review-findings.md](review-findings.md) — The reviewer's findings baseline: where findings live in the state files, and count, severity, kind, fate and cost per reviewed story; the input for the W2 effort-medium trial. As of `f99e956` (2026-12-12).
- [run-costs.md](run-costs.md) — Cost and cache analysis of the agent runs: cost by request, step, agent and model, and what the 5-minute cache saves. As of `4c0cd67` (2026-12-12).
- [scheduler-sources.md](scheduler-sources.md) — What the design docs and ADRs already fix for the scheduler: scheduling, parallelism, worktrees, priorities, caps and budgets, pauses on usage limits, who starts what — with the contradictions and gaps between sources; the raw input for lot 2.11. As of `f8cc749` (2026-12-12).
- [story-loop-map.md](story-loop-map.md) — The story loop of `fx story run` as a state diagram plus a transition table (condition, record written, file:line); the raw input for the W2 scheduler design. As of `f99e956` (2026-12-12).
- [stuck-detection-data.md](stuck-detection-data.md) — The raw data W2 needs to set stuck-detection thresholds: attempts per story-step, durations, wall-clock gaps with and without the record-less gaps; it proposes no threshold. As of `4c0cd67` (2026-12-12).
- [test-durations.md](test-durations.md) — The test suite measured twice: total time, the 30 slowest tests, time per test file, and tests above half their timeout. As of `f99e956` (2026-12-12).
- [tests-without-ac.md](tests-without-ac.md) — Inventory of the kernel test files: which `it`/`test` titles name no AC (the rule the coverage check reads); feeds the W2 hotfix-tests story. As of `f99e956` (2026-12-12).
