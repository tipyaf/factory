# Configuration reference

- Data as of `origin/main` commit `a47e406` (2026-12-12), verified with `git rev-parse --short origin/main`. Every `file:line` below was read at that commit. Facts from code only; no recommendation.
- Scope: every key of `.factory/project.yaml`, of `.factory/profiles/node-ts.yaml` (the only profile file), and of `.factory/mutation/equivalent.yaml`. The lots 2.1 (REQ-020) and 2.2 (REQ-021) add keys (`test_checks`, `cache_ttl`); this reference describes only what is on `origin/main`.
- The readers are pure functions over the parsed text; the call sites that read the files from disk are named where they matter.

## `.factory/project.yaml`

A file that does not parse as YAML (syntax error, duplicate key, second document, unresolved alias) gives `PROJECT_INVALID`, with the parser's line, and starts no agent.

| Key path | Current value | Code that reads it | Validation (problem code when invalid) | Default when absent |
|---|---|---|---|---|
| `format` | `1` | none — see [keys read by no code](#keys-present-in-a-file-but-read-by-no-code) | — | — |
| `project.id` | `factory` | none — see below | — | — |
| `project.confidentiality` | `internal` | none — see below | — | — |
| `project.autonomy_level` | `L1` | [spec/project.ts:41](../../packages/kernel/src/spec/project.ts) `readProjectLevel`; [story/config.ts:57,71](../../packages/kernel/src/story/config.ts) `readLoopConfig`. Callers: [cli/commands/inbox.ts:96](../../packages/kernel/src/cli/commands/inbox.ts), [cli/commands/gate.ts:60](../../packages/kernel/src/cli/commands/gate.ts), [cli/commands/level.ts:33](../../packages/kernel/src/cli/commands/level.ts), [state/runs.ts:28](../../packages/kernel/src/state/runs.ts) | matches `/^L[0-4]$/`, else the level reads `"unknown"` ([story/config.ts:71](../../packages/kernel/src/story/config.ts)) | `"unknown"` |
| `project.repositories[0].main_branch` | `main` | [story/config.ts:58-59,72](../../packages/kernel/src/story/config.ts) (`readLoopConfig`; caller [loop/amend.ts:94](../../packages/kernel/src/loop/amend.ts)) | a non-empty string, else the default | `"main"` |
| `paths.decisions` | `docs/decisions` | none — see below | — | — |
| `components.<id>.path` | `packages/kernel` (kernel), `packages/spike` (spike) | [story/config.ts:64,66](../../packages/kernel/src/story/config.ts); [spec/project.ts:48](../../packages/kernel/src/spec/project.ts) `readComponentPaths` ([spec/check.ts:52](../../packages/kernel/src/spec/check.ts)) | a string is required; a component without one is skipped ([story/config.ts:66](../../packages/kernel/src/story/config.ts)) | the component is skipped (no default) |
| `components.<id>.stack_profile` | `profiles/node-ts.yaml` | [story/config.ts:65,68](../../packages/kernel/src/story/config.ts); the profile text is read at [loop/story-tests.ts:41,55,67](../../packages/kernel/src/loop/story-tests.ts) | an optional string; the functions below return empty when it is absent ([loop/story-tests.ts:40,54,66](../../packages/kernel/src/loop/story-tests.ts)) | absent: no profile functions run |
| `components.<id>.business_logic` | kernel: `src/spec/**`, `src/gate/**`, `src/story/**`, `src/measure/**`, `src/check/**`; spike: `src/compare/**` | [story/config.ts:67](../../packages/kernel/src/story/config.ts) (`textList`, [:29-31](../../packages/kernel/src/story/config.ts)); consumers [gate/run.ts:66](../../packages/kernel/src/gate/run.ts), [check/decisions.ts](../../packages/kernel/src/check/decisions.ts), [scripts/mutation.ts:16-27](../../scripts/mutation.ts) (the mutation scope) | non-string items are filtered out ([story/config.ts:30](../../packages/kernel/src/story/config.ts)) | `[]` |
| `components.<id>.io` | kernel: `src/loop/**`, `src/cli/**`, `src/engine/**`, `src/state/**`, `src/git/**`, `src/index.ts`; spike: `src/providers/**`, `src/cli.ts` | [story/config.ts:67](../../packages/kernel/src/story/config.ts) | non-string items are filtered out | `[]` |
| `agents.<name>.model` | test-author/reviewer/verifier/architect/designer `opus@latest`; developer/spec-writer/planner `sonnet@latest` | [story/config.ts](../../packages/kernel/src/story/config.ts) `readAgentSettings`, resolved by [measure/models.ts](../../packages/kernel/src/measure/models.ts); every command reads it through [loop/agent-settings.ts](../../packages/kernel/src/loop/agent-settings.ts) `loadAgentSettings` | a non-empty string: an exact model ID or CLI alias (no `@`, unchanged), `<name>@<8 digits>` (dated ID, unchanged), or `<family>@latest`, for example `opus@latest`: the family's highest version in the [pricing table](../../.factory/pricing) of the run's date, which is the list of models (dated IDs ignored). Refused: any other `@` form and a family absent from the table (`AGENT_MODEL_INVALID`), no table for the date (`PRICE_TABLE_MISSING`), an invalid table of the run's month or earlier (`PRICE_TABLE_INVALID`) | absent: the playbook/engine default (resolution [story/config.ts:194-199](../../packages/kernel/src/story/config.ts), caller [loop/red.ts:37](../../packages/kernel/src/loop/red.ts)) |
| `agents.<name>.effort` | test-author/developer/reviewer/spec-writer `medium`; verifier `high` | [story/config.ts:171-175](../../packages/kernel/src/story/config.ts) | one of `low`, `medium`, `high`, `xhigh`, `max` ([story/config.ts:105](../../packages/kernel/src/story/config.ts)), else `AGENT_EFFORT_INVALID` ([story/config.ts:174](../../packages/kernel/src/story/config.ts)) | absent: the playbook header's effort, else none ([story/config.ts:195](../../packages/kernel/src/story/config.ts)) |
| `tests.budget.max_tests_per_ac` | `3` | [story/config.ts:91-103](../../packages/kernel/src/story/config.ts) `readTestBudget` / `readProjectBudget`; callers [cli/commands/check.ts:107,120](../../packages/kernel/src/cli/commands/check.ts), [loop/fix.ts:45](../../packages/kernel/src/loop/fix.ts), [loop/red.ts:11](../../packages/kernel/src/loop/red.ts) | a positive integer, else the value is absent ([story/config.ts:93](../../packages/kernel/src/story/config.ts)) | the story's front matter, else the project's, else `3` ([story/config.ts:86-88](../../packages/kernel/src/story/config.ts)) |
| `tests.mutation.threshold` | `0.8` | none — see below | — | — |
| `tests.mutation.blocking` | `false` | none — see below | — | — |
| `cost_caps.story` | `5` | [story/config.ts:141-149](../../packages/kernel/src/story/config.ts) `readCostCaps`; callers [loop/story-context.ts:39](../../packages/kernel/src/loop/story-context.ts), [engine/claude-code.ts:135](../../packages/kernel/src/engine/claude-code.ts) (via [measure/caps.ts](../../packages/kernel/src/measure/caps.ts)) | a finite number greater than 0, else `COST_CAP_INVALID` ([story/config.ts:145](../../packages/kernel/src/story/config.ts)); `null` means no cap ([story/config.ts:142](../../packages/kernel/src/story/config.ts)) | `null`: no cap (ADR-0066) |
| `cost_caps.request` | `40` | same reader | same | `null`: no cap |
| `context.<key>` | `mode` `measure`, `working_window` `150000`, `watch` `35`, `handoff` `55`, `hard` `60`, `max_restarts` `2` | [story/context-config.ts](../../packages/kernel/src/story/context-config.ts) `readContextConfig`; `effectiveContextConfig` lays the last `context_tuned` record over it (only `mode`, downwards, and `watch`) | whole numbers, forced to the bounds `watch` 30–50, `handoff` 50–55, `hard` 60, `working_window` 100000–400000 (multiple of 25000), `max_restarts` 0–3 (`CONTEXT_CONFIG_CLAMPED`); a wrong type or a `mode` other than `measure`/`enforce` keeps the default (`CONTEXT_CONFIG_INVALID`); an unknown key gives `CONTEXT_CONFIG_UNKNOWN`; problems are warnings | the defaults (ADR-0070) |
| `story_loop.max_green_runs` | `2` | [story/config.ts:60,73](../../packages/kernel/src/story/config.ts) | a positive integer, else the default ([story/config.ts:73](../../packages/kernel/src/story/config.ts)) | `3` |
| `story_loop.review` | `true` | [story/config.ts:76](../../packages/kernel/src/story/config.ts) | only the literal `true` sets it | absent: off (the review and fix round do not run) |
| `story_loop.diagnose` | `true` | [story/config.ts:77](../../packages/kernel/src/story/config.ts) | only the literal `true` sets it | absent: off (no verifier diagnosis before a defect) |
| `gates.verify` | `[specs]` | [story/config.ts:38-44](../../packages/kernel/src/story/config.ts) `readGateVerify`; caller [cli/commands/gate.ts:114](../../packages/kernel/src/cli/commands/gate.ts) | a list of strings ([story/config.ts:40](../../packages/kernel/src/story/config.ts)) | `[]`: gate layer 3 never runs |

The `readLoopConfig` callers above are not exhaustive: [cli/commands/state.ts:24](../../packages/kernel/src/cli/commands/state.ts), [cli/commands/check.ts:44,125](../../packages/kernel/src/cli/commands/check.ts) and [loop/story-context.ts:37](../../packages/kernel/src/loop/story-context.ts) (the story loop's own context) also read the file.

## `.factory/profiles/node-ts.yaml`

| Key path | Current value | Code that reads it | Validation (problem code when invalid) | Default when absent |
|---|---|---|---|---|
| `format` | `1` | none — see below | — | — |
| `runners.unit.command` | `pnpm vitest run {files}` | [loop/story-tests.ts:42-46](../../packages/kernel/src/loop/story-tests.ts) `namedTestRunners` (only `unit` and `integration`, [:44](../../packages/kernel/src/loop/story-tests.ts)); `{files}` replaced at [:129](../../packages/kernel/src/loop/story-tests.ts); callers [loop/red.ts:138](../../packages/kernel/src/loop/red.ts), [loop/fix.ts:149](../../packages/kernel/src/loop/fix.ts), [loop/review.ts:91](../../packages/kernel/src/loop/review.ts), [loop/arbitrate.ts:55](../../packages/kernel/src/loop/arbitrate.ts), [loop/green.ts:89](../../packages/kernel/src/loop/green.ts) | a string, else the runner is skipped ([loop/story-tests.ts:45-46](../../packages/kernel/src/loop/story-tests.ts)) | the runner is absent |
| `runners.integration.command` | `pnpm vitest run -c vitest.integration.config.ts {files}` | same reader | same | same |
| `runners.full_suite.command` | `pnpm test` | none — see below | — | — |
| `mutation.tool` | `stryker` | [story/review.ts:131-136](../../packages/kernel/src/story/review.ts) `readMutationSetting`; via [loop/story-tests.ts:64-73](../../packages/kernel/src/loop/story-tests.ts) `profileMutation`; caller [loop/review.ts:108](../../packages/kernel/src/loop/review.ts) (mutation proofs class `advisory`, [story/review.ts:142-144,158](../../packages/kernel/src/story/review.ts)) | both `tool` and `command` must be text, else the setting is `undefined` ([story/review.ts:134-135](../../packages/kernel/src/story/review.ts)) | `undefined`: no mutation-proof classification |
| `mutation.command` | `pnpm mutation` | same reader | same | same |
| `rules[].id`, `rules[].check` | `CODE-001`: `pnpm typecheck && pnpm lint` | [story/green.ts:101-108](../../packages/kernel/src/story/green.ts) `readProfileChecks`; via [loop/story-tests.ts:52-61](../../packages/kernel/src/loop/story-tests.ts) `profileChecks`; caller [loop/green.ts:44](../../packages/kernel/src/loop/green.ts); `{changed}` replaced by [story/green.ts](../../packages/kernel/src/story/green.ts) `ruleCommand`, each file name quoted for the shell: write `{changed}` without quotes around it | `id` and `check` must both be strings, else the rule is skipped ([story/green.ts:104-107](../../packages/kernel/src/story/green.ts)) | `[]`: no checkable rules |
| `forbidden_patterns` | 6 patterns: `eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `\.skip\(`, `\.only\(`, `\.todo\(` | [story/green.ts:108-109](../../packages/kernel/src/story/green.ts) (same reader); consumers [check/forbidden.ts](../../packages/kernel/src/check/forbidden.ts) (`CODE-002`), [loop/land.ts:63](../../packages/kernel/src/loop/land.ts) | non-string items are filtered out ([story/green.ts:109](../../packages/kernel/src/story/green.ts)) | `[]` |

## `.factory/mutation/equivalent.yaml`

| Key path | Current value | Code that reads it | Validation (problem code when invalid) | Default when absent |
|---|---|---|---|---|
| `format` | `1` | [measure/mutation.ts:71](../../packages/kernel/src/measure/mutation.ts) `readEquivalents` ([:57](../../packages/kernel/src/measure/mutation.ts)) | must be `1`, else `EQUIVALENT_INVALID` ("`format` must be 1") | — |
| `mutants` | 54 entries (run.ts 12, review.ts 9, reach.ts 6, project.ts 5, story/run.ts 4, story/config.ts 4, …) | [measure/mutation.ts:72](../../packages/kernel/src/measure/mutation.ts); consumed by [scripts/mutation.ts:42-44](../../scripts/mutation.ts) (`pnpm mutation`; scoring [measure/mutation.ts:91](../../packages/kernel/src/measure/mutation.ts) `scoreMutants`) | must be a list, else `EQUIVALENT_INVALID` ("`mutants` must be a list") | — |
| `mutants[].file`, `.line`, `.mutator`, `.replacement`, `.reason` | e.g. `gate/run.ts`, `102`, `ArrayDeclaration`, `["Stryker was here"]`, a reason | [measure/mutation.ts:44-55](../../packages/kernel/src/measure/mutation.ts) `isComplete` + [:76-84](../../packages/kernel/src/measure/mutation.ts) | `file`/`mutator`/`replacement`/`reason` strings, `line` an integer, else `EQUIVALENT_INVALID` ("an entry needs `file`, `line`, `mutator`, `replacement` and `reason`", [:80](../../packages/kernel/src/measure/mutation.ts)); `reason` shorter than 10 characters (`MIN_REASON`, [:7](../../packages/kernel/src/measure/mutation.ts)) gives `EQUIVALENT_NO_REASON` ([:82](../../packages/kernel/src/measure/mutation.ts)). An entry no surviving mutant matches gives `EQUIVALENT_STALE` ([:114](../../packages/kernel/src/measure/mutation.ts)) | an invalid entry is left out of the scoring |

## Keys present in a file but read by no code

Found by grepping `packages/kernel/src` and `scripts` for every key name at `a47e406`:

- `.factory/project.yaml`: `format` (the readers of `project.yaml` never check it; `FORMAT_UNSUPPORTED` ([spec/common.ts:48-52](../../packages/kernel/src/spec/common.ts)) applies to the spec files — rules, request, playbook, story — not to `project.yaml`); `project.id`; `project.confidentiality`; `paths.decisions` (the layout note is ADR-0055's, but no code reads the key); `tests.mutation.threshold` and `tests.mutation.blocking` — [scripts/mutation.ts:3](../../scripts/mutation.ts) states "Never blocking: exits with 0 whatever the score", and the script never reads the two keys (it prints the score without comparing it to `threshold`).
- `.factory/profiles/node-ts.yaml`: `format`; `runners.full_suite.command` — `namedTestRunners` reads only `unit` and `integration` ([loop/story-tests.ts:44](../../packages/kernel/src/loop/story-tests.ts)); the full suite is `pnpm test` from `package.json`, not from the profile.

## Keys read by the code but absent from every file

- `story_loop.infra_retry_delays_ms` — read at [story/config.ts:61,75](../../packages/kernel/src/story/config.ts) (an array of non-negative integers, else absent); absent from `project.yaml`, so the default `DEFAULT_INFRA_DELAYS = [1000, 4000, 16000]` ([story/config.ts:46](../../packages/kernel/src/story/config.ts)) applies (the wait before each retry of an infrastructure failure, ADR-0042).

## Appendix — commands

Run at `origin/main` `a47e406` (read-only):

```bash
git rev-parse --short origin/main                          # a47e406
cat .factory/project.yaml .factory/profiles/node-ts.yaml   # the current values
grep -c "  - file:" .factory/mutation/equivalent.yaml      # 54 entries
grep -rn "readLoopConfig(\|readGateVerify(\|readCostCaps(\|readAgentSettings(\|readProjectBudget(\|testBudget(\|readProjectComponents(\|readComponentPaths(\|readProjectLevel(\|readProfileChecks(\|readMutationSetting(\|readEquivalents(\|checkFormat(" packages/kernel/src scripts --include="*.ts" | grep -v "export function"
grep -rn "full_suite\|confidentiality\|infra_retry_delays_ms" packages/kernel/src scripts --include="*.ts"
sed -n '3p' scripts/mutation.ts                            # "Never blocking: exits with 0 whatever the score"
```
