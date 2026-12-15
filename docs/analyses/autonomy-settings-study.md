---
consumer: W4 specs (UN-14)
expires: when the W4 autonomy request is specified
---
# Autonomy settings: what ai-framework does, and what we take

Source: `github.com/sco34/ai-framework` (read-only shallow clone of the default branch, nothing executed). Main files: `scripts/automation.py` (catalogue, presets, validation), `templates/framework-config.json`, `_docs/configuration.html` §04, `_docs/factory-reference.html` §10, `factory/page/v2/p-settings.js`, `factory/data_repo.py` (`save_level`), `factory/runner.py`, `rules/ask_dev.md`.
Their sliders are a **five-position segmented control** (Manual, Guided, Balanced, Autopilot, Full auto), not a continuous range. Everything below the control is a flat catalogue the control fills in.

## 1. What is adjustable there

One JSON block `automation` in `framework-config.json`, five sections. Every entry left out keeps "today's" value (the built-in default), so no key means unchanged behaviour. Only the **diff from today** is written.

| Section | Values | What it controls |
|---|---|---|
| `level` | `manual` `guided` `balanced` `autopilot` `full` `custom` | Master level last picked. A preset **replaces every other section at once** (models excluded); `custom` = any single entry differs. |
| `ask` | `ask` `product` `needed` `end`, per command (15 commands) | How much a command may interrupt: every open point / product choices only / only if stuck / never, list at the end. |
| `gates` | `wait` `auto` `skip`, per gate (~14) | Where a human yes is needed: features cut, plan check, screens approval, review open questions, fix by hand, promote diff, merge, one `deploy:<env>` per environment. |
| `chain` | `true` `false`, per link (~25) | What starts by itself after what (`build_after_refine`, `merge_after_manual`, `deploy_after_promote`, …). |
| `limits` | enums | `parallel`, `fix_review` (0/1), `suite_passes`, `green_sessions`, `on_fail` (keep/stop), `chain_len`, `time_cap`, `token_cap`, branch cleanup, notifications. |
| `models` | model + effort per agent | Not part of a level: set one by one. |

**Floors ("never")**: five gates cannot move and are greyed in the UI and refused by `check`: full test run before promote (`validate_req`), manual tests before merge, merge conflict when a story lands (never resolved by an agent), start while the folder is off the merge branch, destructive or outside-repo actions. Some commands also forbid some levels (`write-spec` never `end`: only the human gives product words; build and review stages cannot ask mid-run, so `ask`/`product` are refused for them).

**Global and per item.** The level has three scopes, and the most precise wins: **story > pool (group of fixes) > plan > user's settings > project config > built-in**. A run started for a story, pool or plan gets the env var `FRAMEWORK_LEVEL=<preset>`, and every step chained after it inherits it. Only the **master level** is overridable per item, not single gates. Per-item levels are stored as `{"story:<id>": "<level>"}` in the user's own settings branch of a *data repo* (per git user, not in the project file); without a data repo the feature is disabled. The UI page "Own levels" lists them with a Remove button ("takes the level above again"); setting one is done from the plan, pool or story in Work. Per-user settings win over the project's `automation` block.

## 2. What a level does at run time

- A skill reads its `ask` level once at start (`automation.py level <skill>`) and its gate/chain values at its start and end. It then asks **only before its work or at its end, never mid-run**.
- The runner (`next_step`) starts the next command only if the reply names a `Next:` command, **asks nothing**, and the chain link is on. A reply that asks, or a link that is off, stops and waits for a click.
- Gate `wait` = the human starts or approves; `auto` = proceeds once the script check passes (the script still refuses anything open, e.g. `merge_feature.py`); `skip` = step removed, only where its absence is safe.
- Presets: Manual = all waits, chains only the board refresh; Balanced = today (build, review, fix chain; rest waits); Autopilot = gates `auto` for features cut, plan check, promote diff, first deploy environment, chains to promote; Full auto = idea to merge, stops only at the five floors. Presets also set caps (`chain_len` 3/3/6/none, `time_cap` none/none/4h/8h, `token_cap` none/none/5M/20M).
- **Timeout**: none found. A `wait` waits indefinitely and notifies (inbox, optional desktop push). The only automatic stops are the caps above, `on_fail: stop`, and a bounded loop (same failure twice, tampered test reverts the pass). There is no wait that times out into `auto`.
- **Demotion**: none; levels are preferences, not earned.

## 3. Mapping onto our model

**Different axis.** Our L0–L4 (ADR-0052) says what the factory has **earned**: promoted by measured evidence, demoted automatically on an escaped bug or a hand-bypassed gate, one value for the project, in `.factory/project.yaml` `autonomy_level`. Theirs is what the user **chooses**, with no evidence or demotion. UN-14 needs the second, bounded by the first.

| Their preset | Closest ours | Note |
|---|---|---|
| Manual | L1 | human validates every gate result |
| Balanced | L2 | design + PR review stay human; stages chain |
| Autopilot / Full auto | L3 / L4 | L4 adds auto merge on green CI (ADR-0017) |

**Fits as-is**
- Run and gate records already carry `level`; add the effective setting next to it.
- "Never asks mid-run, stops the story with a named defect, question goes to the inbox" (ADR-0017) equals their rule exactly; our `ask` collapses to one switch (see §4).
- Their five floors have equivalents: mandatory rules that cannot be overridden (ADR-0019), full suite once per request (ADR-0016), conflict resolution by a human.
- Overrides on a versioned core with a check that they still apply (ADR-0034).

**Missing**
- Per-stage granularity: `autonomy_level` is one project-wide value. No per-stage or per-story setting exists.
- A story-level field: story front matter is `format: 1` with unknown keys refused, so a new key needs a format bump with a migration (ADR-0034, ADR-0054).
- A defined set of human approval points per stage (today implied by the level table).
- A UI-writable settings path with audit.

**Conflicts**
1. **Raising autonomy above the earned level.** Their Full auto is available on day one. Ours must be clipped by the ceiling `autonomy_level`; a setting above it is a **validation error**, not silently reduced.
2. **Security floors (ADR-0068).** Their floors are five fixed gates. Ours must include at least: `fx check secrets` (SEC-001, "cannot be overridden"), mandatory rules, the lockfile and new-dependency review item, migration review items (human PR review), no agent holds a secret, GitHub App merge by kernel scripts only, passkey step-up for sensitive UI actions from W5 (including this setting), production approval (ADR-0025, ADR-0032). **No notch of any slider may lower these; the UI must render them as locked, and the kernel must refuse the config, not only the UI.**
3. **A setting must not fail open.** Their `skip` removes steps; we have no `skip` except where a floor allows. An autonomy setting is not a "gate bypass" (which demotes, ADR-0052): it must be recorded so a lowered gate under a setting is never read as a hand bypass, and the counters (10 stories, 20 PRs) are computed per effective setting.
4. **Name clash.** In our docs "override" = a recorded human correction of a gate result (`overrides.jsonl`, ADR-0052). Call the new thing `autonomy`, never "override".
5. **Where per-item data lives.** Theirs sits in a per-user data repo: invisible to the PR review. A story's autonomy changes what the gates do, so it belongs in git (story file), where the PR review sees it.
6. **UI as a write path.** The settings change what the kernel does without a human: a Maintainer role, CSRF middleware, an audit event on every change (ADR-0068 §3, §7).

## 4. Recommendation: minimal design for W4 specs

**Scale.** Three positions per stage, drawn as a slider with locked notches greyed out (not five, not a flat catalogue of 60 options):
- `human`: the stage's output waits for a human yes before the next stage starts;
- `gate`: the kernel gate decides; the human is informed, can contest (default at L2);
- `auto`: the next stage starts at once on a green gate; no wait.

The ask behaviour is not a second dial: at any position an open question parks the story with a named defect and goes to the inbox (ADR-0017); a single boolean `on_question: park | recommend` (default `park`) takes the recommended answer and lists it for the PR review.

**Adjustable steps** (first cut; one slider each): `specs` (human validates or not), `red`, `green`, `review`, `fix`, `land` (merge on green CI). `design` and `acceptance` keep their human step in L0–L3. Chaining is implied by `gate`/`auto`, no per-link table.

**Floors, fixed in kernel code, never in the config:** ADR-0068 gates (§1.3 secret scan, dependency and migration review items, sandbox flags), mandatory rules, human PR review for risk-bearing diffs while below L4, human contest after merge at L4, conflict resolution and destructive actions always `human`, the full suite once per request. The floor list is a constant in the kernel, shown read-only by the UI, with a test that no config key can name it.

**Schema** (`.factory/project.yaml`, new key; a story file takes the same key):

```yaml
autonomy:                         # clipped by autonomy_level, never above it
  profile: balanced               # cautious | balanced | autopilot | full: fills every stage
  stages:                         # only the stages that differ from the profile
    specs: human
    land: gate
  on_question: park               # park | recommend
  caps: { chain_len: 6, time_cap: 4h, token_cap: 5M }   # optional, as theirs
```
Story front matter (and optionally `request.md`): `autonomy: { stages: { green: human } }`, format bump to 2 with a migration, since unknown keys are refused today.

**Precedence, highest first:** floors and ceiling (refuse) > story > request > project stages > project profile > built-in default (today's behaviour at the current `autonomy_level`). A story or request may only **lower or equal** the project setting unless the ceiling allows more; raising a story above the project profile needs the Maintainer role and an audit event.

**Behaviour rules:** a `human` wait never times out into `auto`: after a delay it re-notifies and the story stays parked while the others continue. Run and gate records carry `autonomy_effective` (the resolved value per stage) beside `level`. `fx level check` counts only stories at or above the setting being promoted to. A UI change is a PR or a signed config commit by the machine account, never a direct file write, with a passkey step-up from W5.

**Take from them:** the diff-only storage with "no key = unchanged", the preset that replaces all values, `custom` when one differs, greyed invalid values backed by a `check` that refuses them, inherited level through chained steps, the "own levels" list with Remove.
**Do not take:** the 60-option flat catalogue, per-user storage of per-item levels, `skip`, a single scale with no earned ceiling, a per-link chain table.

## Open for W4 (the user decides)
- Do `design` and `acceptance` get a slider at L4, or stay `human`?
- Does `land` at `auto` mean merge on green CI without any PR review before L4? (Proposed: no, the ceiling applies.)
- Is the per-story setting editable from the UI, or only through the story file and its PR?

## Proposals: other practices worth a look (for discussion, not decisions)

Paths are in `sco34/ai-framework`. Cost: S ≤ 1 story, M = a few stories, L = a lot. Not checked against our kernel code beyond a keyword search, so each needs a quick "do we already have it" check before specifying.

| # | Practice | Where | What it brings us | Cost / risk |
|---|---|---|---|---|
| P1 | **Gate canaries**: a harness that runs each real gate script against known-good and known-bad fixtures and reads the real exit code. Born after an audit found three gates inoperative on every story while the old harness (greps of a copy of the rule) stayed green. | `_meta/test_framework_rules.sh`, `_meta/fixtures/` | Proves a gate rejects what it should, not only that its code is covered (we mutate gate code, ADR-0014; this checks the wiring: root resolution, argument parsing). Directly protects the autonomy floors: a gate that silently passes is worse at L3+. | S–M. Fixtures must be kept in step with gates. |
| P2 | **Breaking-change fix-ups**: every breaking config or format change ships an idempotent migration (`[CHANGE]` / `[SKIP]` / `[FAIL]` lines, looks before it acts, writes project files only, no git); one `upgrade` command runs all in version order. | `rules/breaking_changes.md`, `scripts/migrations/` | A concrete contract for ADR-0034's "versioned migration scripts". Needed at once for the story front matter bump the autonomy key requires. | S to write the rule; M per migration. Low risk. |
| P3 | **Bounded retry loops with a progress measure**: each retry is a fresh session; the loop stops when the failing count stops falling or the same failure repeats; a guard fails the pass if a test was weakened or a gate/CI file changed. | `scripts/fix_loop.py`, `scripts/check_test_tampering.py` | A safe way to allow more than `max_green_runs: 2` at higher autonomy, with a stop rule from data instead of a fixed count. The guard fits our tamper checks. | M. Extra tokens per pass; the tamper guard must be strict, or the loop learns to game tests. |
| P4 | **Review findings must have a test**: each bug proved by the review needs a failing `test(bug)` commit or an explicit "not reproduced", checked by a script. | `scripts/check_review_tests.py` | Closes the gap where a fix round fixes the code but leaves the bug untested (happened to them 2026-11-27). Fits our single fix round (ADR-0017). | S. Low risk; may add a few tests per story, within the test budget. |
| P5 | **Stale-lock sweep with proof of death**: every lock records pid, host and session; a lock is cancelled only if its holder is provably gone on this machine; cancel moves it aside, re-reads, then deletes. Plus a build lock in git's common dir, shared by all worktrees. | `scripts/stale_locks.py`, `scripts/build_lock.py` | We run several `fx` builds in sibling worktrees. Prevents two builders in one tree and a 30-minute wait on a dead run (their incident 2026-12-04). | S–M. Subtle races; port the move-aside protocol as is. |
| P6 | **Precomputed stage context**: a script, not the agent, checks the test environment before RED and lists fixtures and helpers, one line each. Measured: agents re-read story files, opened `conftest.py` 16 times, three builds died on a Docker engine nobody had checked. | `scripts/stage_context.py` | Tokens and failed runs saved; an environment failure becomes a named stop, not a red story. | S–M. Needs a per-stack hook in the profile (ADR-0022). |
| P7 | **Decision log injected by scope**: a short table (date, layer/path, decision, harm if unknown); the prompt builder hands an agent only the rows naming its layer or files; no agent writes it, a review may only propose a line. | `LESSONS.md` (template), `build_state.py prepare` | Durable project memory without agents self-writing notes; small prompt cost. Our ADRs are global and long. | S. Low risk if humans only edit it. |
| P8 | **Executable rules for classic failure classes**: silent catch returning `[]`/`{}` without log or rethrow; mocks (`MagicMock`, `fakeredis`) banned under integration test dirs; test-to-code line budget. | `scripts/check_silent_catch.py`, `scripts/scan_for_fakes.py`, `scripts/check_test_budget.py` | Cheap stack-profile rules (CODE-/TST- ids, ADR-0022) for bugs agents produce often. Silent catches also hide failures from gates. | S each. Possible false positives; start as warnings. |
| P9 | **Per-reading memo of git calls**: within one read of the project, repeated read-only git commands are answered once; any writing command clears the memo. They cut 430 git processes (60 reads of each feature file) per view. | `scripts/once.py` | Matters for the W4 UI and board reads over many stories. | S. Stale-read risk; scope the memo to one request. |
| P10 | **Local-first rules**: never move a checked-out branch with `update-ref` or a temp index; no commit in another clone left behind its folder; a script checks the repo is up to date and the factory refuses to start while it is behind. | `rules/local_first.md`, `scripts/local_sync.py` | Matches our worktree and parallel-session setup; avoids silently stale checkouts. | S. Policy rather than code; check against ADR-0031/0062 first. |
| P11 | **Friction findings**: after each run, three findings as "a number against a limit, with evidence", never opinions; a rule compares with history only after a minimum number of earlier runs of the same step. | `scripts/friction.py`, `scripts/run_record.py` | A cheap way to see where time goes per stage; feeds our review-effort trial (ADR-0047). | M. Value depends on our measurement design (06); defer to W4+. |
| P12 | **Small upstream fix allowed, judged by script**: a build may fix a small bug in another story's delivered code in the same run, under that story's tag; a script says whether the fix may stand. | `scripts/check_upstream_fix.py` | Fewer stalled stories than parking on a defect. | M, and risky: contradicts ADR-0017's "stop with a named defect" and widens blast radius. Probably not at low autonomy. |

**Not taken:** their removal of hooks in favour of prose rules (`rules/no_hooks.md`; we enforce by script, ADR-0022); "metrics written by the work, numbers and ids only" is good privacy hygiene, already close to our design 06.
