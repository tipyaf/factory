---
format: 1
id: REQ-044
type: feature
title: Computed status - the plan as data, fx status and the exit check
wave: W2
components: [kernel]
rules: [CODE-002, CODE-003, CODE-004, TST-001, TST-003, TST-004, TST-005]
---
## Need
Lot 2.19 of W2 (UN-26, P-40, P-37, UN-24; the determinism principle, user 2026-12-16: "status is computed by a script, never declared by hand"). The user decided on 2026-12-17 that this request is built in W2, before the box lots 2.15 to 2.17 and the W2 close-out (lot 2.20), because both use it, and that it is specified tight: only what the close-out and lot tracking need, with a duration limit, everything else in W3.

Facts (checked on `main` at `2a173a2`, 2026-12-18):
- **The plan is hand-kept markdown.** The lot tables of `docs/bootstrap/03-waves.md` are the plan; seven requests and lot 2.12 were missing from them until the docs pull request #155 added them by hand (determinism impact study, 2026-12-18, rows 3 and 4). Story counts are copied by hand.
- **No command says where a lot stands.** `fx story status` is per story (`packages/kernel/src/loop/run.ts:103-126`); nothing aggregates a request or a lot. The external board marked lots 2.9 to 2.11 "in progress" because it counts a specs pull request as progress (`factory-board/build.mjs:247`, outside the repository), while `.factory/state/steps.jsonl` holds no `started` record for REQ-031, REQ-032 or REQ-033 and `origin` has no `fx/REQ-031|032|033/integration` branch (`git ls-remote origin 'refs/heads/fx/*'`).
- **The records already hold the facts.** `steps.jsonl` (1390 lines) carries `started`, `landed`, `request_checked` and `pr_opened` per target; `runs.jsonl` (1469 lines) carries `tokens` and `cost_computed` per run and target. Records reach `main` only with the merge of the request's integration branch (ADR-0062), so a request whose every story has a `landed` record on `main` is merged. REQ-001 to REQ-005 (W0) have no record at all: they predate the records, and their wave review `docs/bootstrap/reviews/W0.md` exists.
- **Record gaps exist.** REQ-027, REQ-036, REQ-037 and REQ-039 have `request_checked` and no `pr_opened` on `main` (impact study row 19).
- **No drift check runs.** `.github/workflows/ci.yml` runs lint, typecheck, tests and canaries; nothing checks the plan, the records or the documents against each other (impact study row 35).

## Scope
- The plan as a data file: `.factory/plan.yaml` (`format: 1`), the lots of W0, W1 and W2 with their wave, requests, dependencies, estimate, optional limit and summary text; its pure checker (S-1).
- The lot tables of `docs/bootstrap/03-waves.md` generated from the plan between markers, story counts counted from the `stories/` folders; `fx plan check` and `fx plan render` (S-2).
- The status rules, pure: each request's state (`planned`, `specified`, `building`, `built`, `pr_open`, `merged`) with the fact that decided it, its expected, done and remaining work, its last activity, its tokens and cost; each lot's state from its requests (S-3).
- `fx status`: reads the plan, the request folders, the records of `main` and of every integration branch it can see (local, `origin`, and other clones named with `--clone`), and prints the lots, `--json`, `--wave`, `--in-flight` (the lots-in-flight table: expected, done, remaining, last activity), and `--ci` (the pull request's checks through `gh`) (S-4).
- `fx status check`, the exit check: the invariants over the plan and the records (plan and request folders, generated tables current, record chain, record schemas, autonomy level, lots past their limit), with a workflow that runs it on `main` and every week (S-5); the invariants over the documents (no status words, gate freshness, the needs vocabulary, the ADR and analyses indexes, the command reference) (S-6).

## Out of scope
- The external board (`factory-board/build.mjs`, outside the repository) reading `fx status --json` instead of its own rules: a follow-up of the orchestrator once this request is merged (impact study rows 25 to 31).
- Per-lot state files instead of the shared append-only files (user proposal P1, 2026-12-17): decided against for this request, see Notes; W3.
- Typed coordination events, `fx report`, heartbeats and owner sessions (invariant 12, P-4, UN-7): W3.
- The tokens of the orchestrator and child sessions (`factory-tools/pilot-cost.mjs`, outside the repository): `fx status` reports the tokens and cost of the agent runs the kernel recorded; the join of session cost by lot id is W3.
- Repairing the record gaps (REQ-027, REQ-036, REQ-037, REQ-039) and making the exit check a required pull request check: the W2 close-out (lot 2.20).
- Append-only checks of the records against `main` (stay in `factory-tools/check-records.sh`); the lots of W3 to W6 (outlines in prose, no table yet).
- Writing any status to a file: every status is computed when asked.

## Stories
- S-1 — The plan as a data file and its checker
- S-2 — The lot tables of 03-waves generated from the plan, fx plan check and render
- S-3 — The status rules of a request and a lot
- S-4 — fx status reads the facts and prints the lots
- S-5 — fx status check, the invariants over the plan and the records, weekly on main
- S-6 — The exit check's invariants over the documents

## Notes
**Duration limit (user, 2026-12-17: "set a duration limit in the spec").** Lot 2.19 is built by 2026-12-22 (inclusive) for at most 30 USD of build runs (the kernel's `runs.jsonl`, specs gates excluded). The limit is also data: S-1 writes it into lot 2.19's entry of `.factory/plan.yaml` (`limit: { by: 2026-12-22, build_usd: 30 }`), and S-5's `LOT_OVER_LIMIT` reports it, so the limit itself is computed, not watched by hand. Cut order when the limit is near (20 USD spent or 2026-12-21 reached with stories left): S-6 first, then S-5's workflow file; what is cut goes to W3 by `fx spec amend`, decided by the orchestrator with the user. Estimate: 6 code stories; W2's recent requests cost 2.0 to 6.1 USD of build per story (`runs.jsonl`, steps other than `verify`: REQ-041 10.07 USD for 5, REQ-035 33.99 for 7, REQ-034 24.47 for 4), so 14.4 to 30 USD of build and about 2 USD of gates.

**Prior art first (README build process rules; research of 2026-12-17).**
- *Kubernetes spec and status* (kubernetes.io/docs/concepts/architecture/controller; API conventions, github.com/kubernetes/community, `contributors/devel/sig-architecture/api-conventions.md`): the spec is "a complete description of the desired state", the status "the most recent observations of actual state", written by the system, not by clients; conditions carry a programmatic `reason`, a human `message` and `lastTransitionTime`; `observedGeneration` says which spec version the status reflects. Adopted: the plan and the request folders are the spec (written by people and agents), the status is computed only by `fx status` and never stored, so it cannot drift; each state carries `reason` (the fact that decided it, a stable code) and `since` (the time of that fact), the shape of a condition. The gate fingerprints already play `observedGeneration`'s part (S-6, gate freshness). Not adopted: a controller that acts (`fx status` only reports; acting is the scheduler's, REQ-033) and a stored status (no storage means no stale copy).
- *Beads* (github.com/steveyegge/beads; Thoughtworks Radar "Trial"): an issue tracker for coding agents. Tool-selection rule: need fit partial (it tracks issues and ready work, not lots computed from our records and gates; we would keep two sources of truth); security and supply chain: a new binary installed by brew, npm or a curl script, and a Dolt database (`.beads/embeddeddolt/`), where `.beads/issues.jsonl` is "an export ... not the source of truth" (its README, read 2026-12-18); maintenance: MIT licence, active; exit plan: export to JSONL. Not adopted: it would add a second state store beside `.factory/state` before W3's database decision (ADR-0009, ADR-0038). Ideas taken: work that is ready is computed from dependencies (S-3's remaining work), and identifiers that do not collide across branches (already true: targets are `REQ-nnn/S-n`).

**Per-lot state files (P1, user 2026-12-17: assess and decide in this spec).** Decision: not in this request; W3. Reasons: (1) migration cost: 28 kernel source files read or write the shared files (`grep -rl` of `steps.jsonl`, `readSteps`, `appendRecord`, `GATES_FILE`, `RUNS_FILE` under `packages/kernel/src`), plus `check-records.sh` and the board; (2) W3 moves the records into the database (03-waves.md W3; 02-spec-format.md, "From W3 the records in `state/` move to the database"), so a file split now is a second migration within weeks; (3) the conflicts it would remove are already handled: `fx state sync` merges records both sides extended (REQ-020/S-4), and the coordination log names about a dozen conflicts on the state files (2026-12-13 to 2026-12-15), each resolved by a merge of `main`; (4) this request writes no record at all. What this request does for it: `fx status` reads every record through one module (S-4's reader), so W3 changes one reader; S-5's schema invariant keeps the files mergeable meanwhile.

**Reuse, no second reader (impact study rows 37 and 38).** `fx story status`'s rules (`loop/run.ts:103-126`) stay the per-story view; S-3 counts stories from the same records. REQ-033 (lot 2.11, specified, not built, after lots 2.9 and 2.10) specifies a request standing over seven stages (S-2) and its reader with `fx schedule status` (S-7). Lot 2.19 is built first and needs only the build end of the pipeline (`specified` to `merged`), so it cannot wait for REQ-033. To avoid two readers, REQ-033/S-7 is amended before lot 2.11 builds so that its reader takes the records, branches and story lists from S-4's `readStatusFacts` (`loop/status-facts.ts`) and adds only its stage gates; `fx schedule status` stays the per-stage view, `fx status` the per-lot one. The amendment is the orchestrator's (`fx spec amend`), listed in this pull request's body.

**Where status words stood.** The docs pull request #155 already removed the status words from `03-waves.md`, `README.md` and `docs/bootstrap/README.md` and added the rows of lots 2.15 to 2.20; this request does not edit `docs/bootstrap/03-waves.md`'s text or `docs/bootstrap/04-user-needs.md`, except S-2 replacing the lot tables of `03-waves.md` by the generated ones (same rows, markers around them). The 2.19 row naming REQ-044 and UN-26 and P-40 reading `specified (REQ-044)` are folded by the orchestrator.

**Tests and platform.** No story uses `withStoryRepo` or `fx gate` in a test: the integration tests build a plain git repository in a temporary folder (`git init`, files, records, branches, commits) with S-4's helper `packages/kernel/test/support/status-repo.ts`, and run `fx` through `fx()` of `test/support/story-repo.ts`, so they run in the Linux job and are not added to `scripts/macos-integration-tests.txt`. No test reaches the network: `--ci` is tested with a fake `gh` script first on `PATH`, `origin` is a local bare repository. Every story's Notes say how each AC fails on `main` at `2a173a2`.

**Order.** S-1: none; S-2: S-1; S-3: S-1 (the plan types); S-4: S-2 (the plan reader `loop/plan-file.ts`, and `cli/commands.ts` and `docs/kernel/fx-commands.md` after S-2's edit) and S-3; S-5: S-4; S-6: S-5. Build and gate order S-1, S-2, S-3, S-4, S-5, S-6. Files shared by two stories are edited in that chain only: `cli/commands.ts` (S-2, S-4), `docs/kernel/fx-commands.md` (S-2, S-4, S-5), `cli/commands/status.ts` (S-4, S-5), `check/exit-check.ts` (S-5, S-6). Other live work: REQ-043 (pull request #153) changes `scripts/`, `.claude/` hooks and kernel story files, none of these files.
