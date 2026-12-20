---
format: 1
id: REQ-050
type: improvement
title: Kernel efficiency from the A0 audit - refused reds seen in the test author's session, specs verdict reuse, measures and a cap on specs rounds
wave: W2
components: [kernel]
rules: [CODE-002, CODE-004, TST-004, TST-005]
---
## Need
Lot 2.16b of `plan.yaml` (UN-31, checkpoint A0, findings P1-1 and P1-3). User decision 2026-12-20: it is built right after lot 2.16 (REQ-048) and before lot 2.17. Orchestrator ruling 2026-12-20 (coordination log): "P1-1: option A. One small story: a command the test author runs in its session that prints only the kernel-filtered red errors (same filter as story/red-types.ts, one source of truth, no copy), plus the measurement script (precheck refusals and red attempt-2 per 10 stories, from the records, split before/after hotfix-REQ-043 merge 12-18 13:01Z). State in request.md that A0's 60 USD figure was mostly pre-hotfix. P1-3 plan accepted: verdict reuse only on an exact key of rendered prompt + playbook + model/effort; validity fingerprints unchanged; cited request sections rendered into the prompt; spec check refuses an unknown heading; rounds cap script in specs-pr-check.sh."

**A0's figure for refused reds was mostly before the hotfix.** A0 reported 77 refused reds and 60.1 USD (8 % of the W2 kernel spend) without splitting the `precheck` flag of `red_refused`. 59 of the 77 predate hotfix-REQ-043/S-5 (landed 2026-12-18 14:01 +0100, 13:01Z; mostly 12-14 and 12-15) and were real attempt-2 re-runs of the test author. Since then (steps and runs records, 2026-12-18T13:01Z to 2026-12-20): 63 red commits for 52 stories, 18 pre-check refusals, every one fixed by the pre-check's fix run in the same attempt, and no red-gate refusal for `RED_TYPECHECK` or `RED_LINT`. The 18 fix runs cost 4.06 USD (0.23 USD and 7.8 turns on average). What is left is about 6 to 7 USD and about a minute per 100 reds.

**Why a pre-check refusal still happens.** `playbooks/test-author.md:28` asks the author to run `eslint` and `tsc`, and authors do. At red time the story's module does not exist, so raw `tsc` and `eslint` print 94 to 118 errors on a story (TS2307 and `no-unsafe-*` on error-typed imports: REQ-033/S-3 saw 118, REQ-033/S-5 saw 94), and the author cannot tell its own errors from the ones the kernel ignores. The kernel does tell them apart (`story/red-types.ts:13` and `:28`, `story/red.ts:181`, `loop/red.ts:50` and `:104`) but only after the run.

**Specs verdicts are paid again for an input that did not change.** A0 measured (W2): 146 stories with a specs gate record; a story's specs gate passes 3.7 times on average; across 591 consecutive pairs of gate records the story file was unchanged in 155 (26 %) and no fingerprinted file changed in 77 (13 %). Specs verify runs: 366 (124 USD, 0.34 USD on average); the re-runs after the first of a story: 289 runs, 100.4 USD. A0's estimate of the saving: 40 to 80 USD. Layer 3 (`verify()`, `cli/commands/gate.ts:171`) renders the prompt and runs the verifier (Opus 5.5, high) on every layer-1 and layer-2 pass of a stage in `gate.verify`, whatever changed.

**Specs rounds are not counted anywhere.** The red-team rounds of a specs pull request are subagent runs of the specs session; the only trace is free text in the coordination log.

## Scope
- S-1: `fx red-check <REQ-nnn/S-n> --root <main checkout>`, run by the test author in its session, prints the problems the kernel's pre-check would return on the story's changed test files (same functions, no copy), exit 0 when there are none; the red prompt and the fix prompt name it; the playbook's `eslint` and `tsc` line is replaced by it; the author's run can read the kernel folder to run it. The pre-check and its fix run stay as a safety net.
- S-2: `scripts/efficiency-report.ts` prints, for a window split at an instant (default `2026-12-18T13:01:00Z`), the red and specs-verify counts of the records per 10 stories: the measure before and after this lot.
- S-3: `verify()` reuses the previous verdict of the same stage and target when the verifier's exact input (rendered prompt, playbook text, model, effort) is unchanged; `--fresh` forces a run; validity fingerprints are unchanged.
- S-4: a story may cite the `##` sections of its request in `request_sections`; `fx spec check` refuses an unknown heading; the story prompt of the verifier renders them and asks it to refuse an uncited reliance.
- S-5: `scripts/specs-rounds.ts` counts the verification rounds of a specs pull request in the coordination log and refuses a third without a user ruling line.

## Out of scope
- P1-2 (the orchestrator's own process), P1-4 (model routing by A/B) and the A0 P2 items: W3.
- Any change of gate validity (`gate/fingerprint.ts:29-40`, `gateStatus`, `checkGateRecord`): the ruling keeps the fingerprints as they are.
- Removing the pre-check or its fix run (`loop/red.ts:177-181`), and any change of the red gate.
- Reading the real coordination log in a test, and the local tool `factory-tools/specs-pr-check.sh` (Notes: the orchestrator changes it).

## Stories
- S-1 — The test author sees only the red errors the kernel would refuse
- S-2 — A script measures refused reds and specs verify runs per 10 stories
- S-3 — A gate reuses the previous verdict when the verifier's exact input is unchanged
- S-4 — A story cites the request sections it relies on, and the verifier sees them
- S-5 — A script caps the verification rounds of a specs pull request at two

## Notes
**Count and order.** Five stories (ADR-0056: three to eight), one behaviour each. S-4 depends on S-3 (its AC reads the S-3 key); the others are independent. Order: S-3 before S-4; S-2 reads a field S-3 writes but only from fixture records, so it has no code dependency. REQ-050 is built after REQ-048 (lot 2.16) lands and before lot 2.17.

**Measure before and after.** S-2's script run on `origin/main` before this lot is the "before" (`node scripts/efficiency-report.ts` needs the lot's S-2 built; until then the figures above are the before, taken with the same definitions). The "after" is the same script after lot 2.16b has built 10 or more stories. The figures to compare: pre-check refusals and attempt-2 red runs per 10 stories; specs verify runs per 10 stories gated and verdict reuses.

**Threat model** (brief-template §5; S-3 and S-4 relax a re-verification, S-1 widens a read).
- *S-3 guards*: an identical input gets an identical verdict, so the Opus run is not paid twice for it. The key is the hash of the rendered prompt (items, story, cited rules, cited sections, checklist), the playbook text and the resolved model and effort; a change of any of them changes the key and runs the verifier. Pass and refuse verdicts are both reused, so a story that was refused and is gated again unchanged gets the same refusal for free, and `--fresh` is the way out when a person doubts a verdict.
- *S-3 does NOT cover*: what the verifier reads with its own tools and is not in the prompt: the code on `main`, the sections of `request.md` a story does not cite, the sibling stories. That is the blind spot that gate validity already accepts today (a passing gate stays valid when code changes), no larger. An overridden record (`overridden: true`) and a record with no `verifier` (an invalid verdict, an unreadable verdict, `gate.verify` off) are never reused.
- *Other layers*: the request-level specs gate (`requestVerdictPrompt`, `story/prompts.ts:290`) holds `request.md` and every story, so its key changes on any `request.md` change and it re-runs; layer 1 and 2 of every gate run each time; the validity fingerprints (`gate/fingerprint.ts:29-40`) still invalidate a passing gate when its inputs change.
- *S-4 silent-miss rule*: a story can start to depend on a new section only through an edit of the story (which changes the key), and the verifier is asked to refuse uncited reliance; an unknown heading, a renamed heading and a heading that no longer exists fail `fx spec check` (`REQUEST_SECTION_UNKNOWN`). It does NOT cover a story that relies on a request statement the verifier fails to notice (the check stays a judgement of the verifier).
- *S-1 widens a read*: the author's run can read the kernel folder (read-only) to run the command. In this repository the story's worktree already holds the kernel source; for another project the kernel's own source becomes readable, never the project's secrets (`story/sandbox.ts:98-117` still refuses the home folder and its secret folders). The playbook's "Never read the code the story will create" stays.

**Overlap** (ADR-0067 rule 7, "the spec writer checks the hotfix's predicted files against the lot's diff"), checked on 2026-12-20 against `origin/main` `49122e01` and the stories of REQ-048 (lot 2.16, building now in its own clone). REQ-048 predicts `packages/kernel/src/cli/commands.ts`, `src/loop/sandboxed.ts`, `src/story/sandbox.ts`, `src/story/toolchain.ts`, `package.json` and `packages/kernel/src/loop/request-pr.ts` among others. REQ-050 shares `cli/commands.ts` (S-1 registers `red-check`: one `import` line and one `registry.register(...)` line, a union of two lines in either order) and may touch `story/sandbox.ts` and `story/toolchain.ts` only if the build finds the command needs a change there (it should not: `fx red-check` is not in `toolsOf`, so `checkToolchain` asks for Node only). REQ-050 is built after REQ-048 lands, so the second merge is a rebase of those lines. REQ-049 is merged in `main` (`story/steps.ts` documents its S-5): REQ-050 changes `loop/red.ts`, `story/steps.ts` (no change planned), `scripts/macos-integration-tests.txt` and `.factory/plan.yaml` after it, so nothing is concurrent.

**Orchestrator changes outside the repository** (not built by this lot): `factory-tools/specs-pr-check.sh` calls `node scripts/specs-rounds.ts check <PR> --log /Users/yannickb/Dev/factory-coord.md` after the mechanical checks; the specs session's playbook runs `node scripts/specs-rounds.ts start <PR> --log <coord file> --tag <session tag>` before each red-team round; the orchestrator's brief for a specs writer names both.

**Platform.** macOS and Linux. Tests that run `fx`, an agent or `withStoryRepo` are macOS-only and go in `scripts/macos-integration-tests.txt` (S-1 AC-1, AC-2, AC-3, AC-5; S-3 AC-4 if it runs `fx gate` with a fake verifier); the unit tests and the script tests run on both.

**Size.** Five stories at about 2.4 USD of build each: 12 USD, plus five specs gates at about 0.4 USD: 2 USD (`estimate` in `plan.yaml`). Cap: the story cap is 5 USD and the request cap 40 USD (`.factory/project.yaml`, `cost_caps`).

**Fail before the code.** Each AC fails on `origin/main` (`49122e01`); each story's Notes say how.

**Known, out of scope (FIX-CANDIDATE).**
- Reusing the verdict of the architecture, breakdown and design gates is the same code path (`verify()` serves every stage in `gate.verify`): S-3 applies to all of them by construction; their re-run rate was not measured by A0 (HYPOTHESIS: lower than specs, the request-level files change more often).
- A verdict reused across a change of the `verifier` playbook is impossible by the key; a verdict reused across a change of `claude` version is not (the engine version is not in the key): W3.
