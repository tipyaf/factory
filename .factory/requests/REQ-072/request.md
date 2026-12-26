---
format: 1
id: REQ-072
type: feature
title: The factory measures its own runs, names its alerts and errors, and watches the usage limits
wave: W3
components: [core, kernel]
rules: [CODE-002, CODE-004, TST-001, TST-004, TST-005]
---
## Need
[Lot 3.7](../../../docs/bootstrap/03-waves.md) and four [user needs](../../../docs/bootstrap/04-user-needs.md):

- **UN-5** — no forgotten errors: an error is followed until evidence closes it.
- **UN-11** — usage limits: the factory warns about them and plans work around them. A limit may exist or not.
- **P-1** — an error ledger. The user must see which model or agent makes many errors; the factory warns on its own, names it and proposes another one.
- **P-13** — the factory must know whether limits exist.

Today the kernel raises an alert for one long run of an agent and step, whatever the size of the work. It keeps no list of open errors. It reads the usage limits only when the engine refuses a run, although each run reports them ([probe](probe.md)).

Everything here is computed by script from records. No model decides that something is an alert, and no model closes an error.

The lot also pays one debt of the [W2 review](../../../docs/bootstrap/reviews/W2-debt.md): row A2-L-3 (one bad line in one checkout stops the copy of all of them).

## Scope
- S-1: a checkout with a problem keeps what was last copied from it, and the others are imported.
- S-2: the kernel records what the copy needs: the usage windows of a run, the rule of one window, the two alert levels, and what a correction closes.
- S-3: `core usage` puts runs in groups that can be compared, and shows the latest known limits of each project, or says they are unknown.
- S-4: `core alerts` names each cause once, with its figures and its proposals.
- S-5: `core errors` lists every error with its owner; only evidence closes one.
- S-6: `core errors --by-model` names an agent and model that make too many errors and proposes a model; `core alerts` says so too.

## Out of scope
- Anything that sends a message to a person, or runs on a schedule. Until the service of lot 3.5, a person runs `core import` and then a command.
- Flaky tests and usage-aware scheduling.
- Any change of `packages/kernel/src/loop`.
- Changing a configuration, a model or an effort by itself.
- A new table, migration, record file or API route, and a screen (W4).
- P-49.

## Stories
- S-1 — A broken checkout keeps its last copy
- S-2 — The kernel records what the copy needs
- S-3 — The copy groups comparable runs and shows the known usage limits
- S-4 — Each cause of an alert is named once, with figures and proposals
- S-5 — Every error stays open until evidence closes it
- S-6 — The factory names a model that makes too many errors

## Notes
**Items this request cites**: SEC-011, SEC-023, SEC-061, SEC-133. Of SEC-133 it covers only the secret found by an import (`RECORD_SECRET`): the alert is immediate, and nothing sends it before lot 3.5 and W4. A secret scan refused in the kernel (`SECRET_FOUND`) is not covered.

**Probe**: probe.md

**Left out, and where it goes.**
- A status check that does not block the server (W2-debt A2-L-5, named by row 3.7 of the waves): no user need or ADR asks for it. It stays an open debt; the close-out of W3 (lot 3.11) gives it a lot (recommended: W4, with the first client of the API).
- Flaky tests of ADR-0043 (the second test run, the record, the ledger source `flaky`, the alert cause `flaky` and the queued test-author story): REQ-073, so that no rule here reads a record that nothing writes.
- Usage-aware scheduling (UN-11, P-13: urgent requests go on, the rest waits): REQ-073.
- The record of a secret scan refused in the kernel (part of SEC-133): REQ-073.
- A list of the kernel's own `alert` and `context_alert` steps: they are printed when the run happens, and a screen is W4.
- The improvement backlog (ADR-0028): the deferral is an amendment of the ADR.
- Counting how often an agent reads the same file again (ADR-0028): runs do not record it.
- Hosted CI results, the journal of the box CI and the journal of the pull request reviews: they are not state records. Lot 3.10 gives them one.
- Anything sent or run on a schedule: lot 3.5 and W4.
- A usage-limit pause for the gate verifier, the spec writer, the planner, the architect and the designer: today only the story loop writes `paused`.

**Known limit.** A usage limit belongs to an account, but it is read per project from run records. No record names the provider, the plan or the account. No answer is "no limit": a limit that no run reports is unknown. A refused run with no utilization stays `unknown`; the ledger shows the failed run.

**Known limit: the time of the commands.** Measured on 2026-12-26 on the records of this repository (8574 records, 65 requests), on a MacBook on battery with no other heavy work: `core import` 0.8 s, `core usage` 12.6 s, `core alerts` 12.7 s, `core errors` 20.1 s, `core errors --by-model` 12.4 s. The likely cause, read in the code and not profiled: the facts of a request are read from the main commit, and each spec file starts git three times. The time grows with the number of requests. One git process for all the files (`git cat-file --batch`) should remove most of it; that is a follow-up, not a part of this lot.

**For the user to decide** (each one is what the stories do, and is recommended):
- U-1: a person's correction that names the entry and an existing commit closes a finding. Recommended: yes.
- U-2: the weekly window is `near` at 95 %, not 90 %. Recommended: yes.
- U-3: limits are known only when the engine reports them, else unknown. Recommended: this is enough for P-13.
- U-4: a long or costly run is an alert, not an error of its model. Recommended: yes.
- U-5: unanswered advisory review remarks are kept in the ledger as `advisory`, outside the open list, until a correction names them. Recommended: yes.

**Limits of P-1.** P-1 names "CI red" as a failure signal: hosted CI, box CI and pull request review results enter the ledger only with lot 3.10. The factory warns "on its own" only once the service of lot 3.5 starts the import; until then a person runs `core import` and the command.

**Where the code goes.** S-3 to S-6 are pure rules in `packages/core/src/rules/`, read by commands of `core`, each with `--json`. The kernel never imports core. A fact about a request (type, component, stack, predicted files, criteria) is read from the spec files of the listed checkouts; a request that is not found is in the group `unknown`, which is counted, shown and never compared. The time of "now" is an input of every rule.

**What a command prints.** Ids, codes, numbers, times, commit names, the names of projects, agents, steps, stacks, windows and models, and no path outside the listed checkouts. Never a title, a message or another free text of a record.

**Alert levels.** One formula, the one of `packages/kernel/src/measure/thresholds.ts`, at two levels: immediate (median + 4 × the larger of the median absolute deviation and half the median, as today) and digest (median + 2 × the larger of that deviation and a quarter of the median). The kernel's own alerts do not change.

**Build order.** S-1 and S-2 depend on nothing. S-3 follows S-2, S-4 follows S-1, S-2 and S-3, S-5 follows S-2, S-3 and S-4, S-6 follows S-3, S-4 and S-5.

**Mutation score of the core rules** (W2-debt row A2-O-10). Before the first build, a person runs `node_modules/.bin/stryker run --mutate 'packages/core/src/rules/*.ts'` once; it blocks nothing. The score and the survivors go in the pull request of the first story and here. A survivor in a file that a story changes is killed by the tests of that story; the others go to the close-out of W3 (lot 3.11).

Measured on 2026-12-26, with the six stories and ten tests by hand (`packages/core/test/unit/rules/ledger-edges.test.ts`):

| Tests | Score | On covered code only | Survived | No unit test reaches it |
|---|---|---|---|---|
| Before the first build | 62.56 % | 86.81 % | 243 | 714 |
| After the six stories | 66.04 % | 85.90 % | 453 | 966 |
| With the ten tests | 70.33 % | 89.66 % | 339 | 901 |

The rule above did not hold. Before the build, 85 mutants of `boundary.ts` survived; every one of them had to be killed by the stories, which change that file, and the stories killed 1. The ten tests killed 26 more, so 58 of the 85 still survive, with 26 others in the code that the stories added. In `ledger.ts`, a new file, the ten tests bring the survivors from 46 to 29. No more tests are written by hand in this lot.

All 339 survivors go to lot 3.11. In files that this lot adds or changes, 181: `boundary.ts` 84, `alerts.ts` 43, `ledger.ts` 29, `groups.ts` 11, `model-errors.ts` 8, `usage.ts` 5, `copy.ts` 1. In the other files, 158: `migrations.ts` 48, `data-path.ts` 20, `inputs.ts` 15, `responses.ts` 14, `routes.ts` 13, `sources.ts` 13, `status.ts` 11, `live.ts` 9, `events.ts` 6, `compare.ts` 5, `socket.ts` 3, `limits.ts` 1. The command above lists each one.

**By hand in the pull request** (no agent writes them): in `docs/core/core-commands.md`, the new import rule and the commands `usage`, `alerts` and `errors`; in `docs/kernel/fx-commands.md`, the option `--closes` of `fx story correct` and the check of `--commit`; where run and correction records are documented, `rate_limit` and `closes`; one amendment line in ADR-0028, which defers the improvement backlog.
