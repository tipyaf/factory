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

Today the kernel raises an alert for one long run of an agent and step, whatever the size of the work. It keeps no list of open errors. It reads the usage limits only when the engine refuses a run, although each run reports them ([probe](probe.md)). A test that fails once and passes later is not noticed.

Everything here is computed by script from records. No model decides that something is an alert, and no model closes an error.

The lot also pays two debts of the [W2 review](../../../docs/bootstrap/reviews/W2-debt.md): row A2-L-3 (one bad line in one checkout stops the copy of all of them) and row A2-L-5 (a status check blocks the server of the copy).

## Scope
- S-1: a checkout with a problem keeps what was last copied from it, the others are imported, and a status check no longer blocks the server.
- S-2: a run record keeps the usage limits the provider reports, and the kernel's alert formula is exported with a second, lower level.
- S-3: `core usage` puts runs in groups that can be compared, and shows the latest known limits of each project, or says they are unknown.
- S-4: `core alerts` names each cause once, with its figures and its proposals.
- S-5: `core errors` lists every error with its owner; only evidence closes one.
- S-6: `core errors --by-model` names an agent and model that make too many errors, and proposes a model.
- S-7: a failing test of a kernel check runs once more; two different results are recorded as flaky.
- S-8: near a usage limit the scheduler starts only the requests a person marked urgent.

## Out of scope
- Anything that sends a message to a person, or runs on a schedule: the service of lot 3.5 and the inbox of W4. Until then a person runs `core import` and then a command.
- Hosted CI results, the journal of the box CI and the journal of the pull request reviews: they are not state records, so the ledger does not see them. Lot 3.10 gives them a record.
- Changing a configuration, a model or an effort by itself.
- Counting how often an agent reads the same file again (ADR-0028 names it): runs do not record it.
- Writing alerts into the improvement backlog.
- A new table, migration, record file or API route, and a screen (W4).
- P-49.
- A usage-limit pause for the gate verifier, the spec writer, the planner, the architect and the designer: today only the story loop writes `paused`.

## Stories
- S-1 — A broken checkout keeps its last copy, and a status check does not block the server
- S-2 — A run record keeps the limits the provider reports
- S-3 — The copy groups comparable runs and shows the known usage limits
- S-4 — Each cause of an alert is named once, with figures and proposals
- S-5 — Every error stays open until evidence closes it
- S-6 — The factory names a model that makes too many errors
- S-7 — A failing test runs once more, and two different results are recorded as flaky
- S-8 — Near the usage limit the scheduler starts only urgent requests

## Notes
**Items this request cites**: SEC-011, SEC-023, SEC-061, SEC-133

**Probe**: probe.md

**Where the code goes.** S-3 to S-6 are pure rules in `packages/core/src/rules/`, read by commands of `core`, each with `--json`. The kernel never imports core. A fact about a request (type, component, stack, predicted files, criteria) is read from the spec files of the listed checkouts with the parsers of the kernel; a request that is not found is in the group `unknown`, which is counted, shown and never compared. The time of "now" is an input of every rule.

**What a command prints.** Ids, codes, numbers, and names of projects, agents, steps and models. Never a title, a message or another free text of a record, and no path outside the listed checkouts.

**Alert levels.** One formula, the one of `packages/kernel/src/measure/thresholds.ts`, at two levels: immediate (median + 4 × the larger of the median absolute deviation and half the median, as today) and digest (median + 2 × the larger of that deviation and a quarter of the median). The kernel's own alerts do not change.

**SEC-133.** S-4 computes the immediate alert of a secret finding with no minimum sample and keeps it out of the digest. Nothing sends it before lot 3.5 and W4.

**Build order.** S-1 is alone. S-2, S-3, S-4, S-5, S-6 follow one another. S-7 and S-8 come last and start only when REQ-070 and S-3 of REQ-066 are on `main`: they change `packages/kernel/src/loop`, and two lots that change it never run at the same time. S-7 and S-8 do not run at the same time either.

**Cut order**, when the lot takes too long: first S-8 goes after lot 3.5, then S-7.

**Mutation score of the core rules** (W2-debt row A2-O-10). Before the first build, a person runs `node_modules/.bin/stryker run --mutate 'packages/core/src/rules/*.ts'` once; it blocks nothing. The score and the survivors go in the pull request of the first story and here. A survivor in a file that a story changes is killed by the tests of that story; the others go to the close-out of W3 (lot 3.11).

**By hand in the pull request** (no agent writes them): in `docs/core/core-commands.md`, the new import rule and the commands `usage`, `alerts` and `errors`; in `docs/kernel/fx-commands.md`, the step `flaky` and the reason `usage` of the scheduler; where the backlog file is documented, its list `urgent`; where run records are documented, `rate_limit`; one host test of S-1 (the socket answers another request while a check runs).
