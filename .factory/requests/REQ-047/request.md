---
format: 1
id: REQ-047
type: bug
title: Kernel hotfix of the commit order - a person's commit of host tests only does not break the commit order
wave: W2
components: [kernel]
rules: [CODE-002, CODE-004, TST-004, TST-005]
---
## Need
Kernel hotfix request of ADR-0067 for the defect that blocks REQ-045 (lot 2.15). Its story S-1 passed its fix round on the kernel of REQ-046 (`main` `3853a2e`), but `fx story land REQ-045/S-1` refuses `COMMIT_ORDER` (coordination log 2026-12-19 16:18Z, `[build-REQ-045]`): the person commit `2741218` "test(REQ-045/S-1): person restore of the describe.runIf form in the host probe test" changes one file, `packages/kernel/test/integration/host/linux-sandbox-probe.test.ts`, after the red commit. A person wrote it under the orchestrator's ruling A (10:06Z) because no agent can write the host folder. No kernel command gets past it: `fx gate override build` does not help, since the landing recomputes the gate (`src/gate/run.ts:162`), and `fx story correct` refuses a story that has not landed (`CORRECT_NOT_LANDED`, `src/story/correct.ts:43`). The user chose this hotfix on 2026-12-19 (~16:33Z, answer "Correctif") over a restart of S-1 (about 20 USD) or moving REQ-045 to W3.

`checkCommitOrder` (`src/story/land.ts:53-97`) refuses any later commit that changes a file under the component's `test/` folder, except the review, review fix and dispute commits (`src/story/land.ts:93`). REQ-046/S-4 already let a person's commit of a host test pass the integrity check (`compareHostTests`, `src/story/integrity.ts:29`; `checkIntegrity`, `src/loop/integrity.ts:28-39`); the two rules now disagree on the same commit.

Evidence, replayed on 2026-12-19: `checkCommitOrder` of `origin/main` `3853a2e` on the six commits of `fx/REQ-045/S-1` (clone `factory-b045`, tip `25a359c`: red `6ddce43`, green `0e51c07`, review `c6915ba`, `2741218`, review `1eae4e1`, review fix `25a359c`; one superseded round) gives exactly one problem: `COMMIT_ORDER 2741218 "test(REQ-045/S-1): person restore of the describe.runIf form in the host probe test" changes packages/kernel/test/integration/host/linux-sandbox-probe.test.ts after the red commit`.

## Scope
- S-1: a commit after the red commit, other than a red, green, review, review fix or dispute commit, whose changed paths are all host test paths of the story's component no longer breaks the commit order; any other commit is checked as today.

## Out of scope
- A person's commit of host tests on the story branch before the red commit (the first commit must still be the red commit): REQ-045 commits those on the integration branch before the story starts (`5478506`, `8839510`), which works today.
- A test-only story (`kind: tests`): it still holds the red commit alone.
- Person commits that change anything outside the host folder after red, such as `scripts/macos-integration-tests.txt` together with a host test: they stay mixed commits, refused for their host paths (see Notes, macOS list).
- Recording who made a commit, signing person commits, or any new state record.
- Leaving the host folder out of the kernel's own commits (`git add -A`): already W3 (REQ-046/S-4, Out of scope).

## Stories
- S-1 — A person's commit of host tests only does not break the commit order

## Notes
**Count of stories.** One story (ADR-0067 rule 3). The brief allowed an optional second story for REQ-045/S-5's person work; it is not needed: REQ-045/S-5 (`stories/S-5.md`, "Person-written files") gives the person only the 19 sandbox files of `packages/kernel/test/integration/host/`, while `test/support/temp-root.ts` (`testTempRoot()`), `scripts/macos-integration-tests.txt`, `vitest.integration.macos.config.ts` and `ci.yml` are the developer's. So S-5's person commit changes host files only and S-1 covers it, as it covers REQ-045/S-3's two person host files (`command-sandbox-linux.test.ts`, `egress-deny.test.ts`), provided each person commit holds host files and nothing else.

**Threat model** (brief-template §5; this relaxes an integrity rule).
- *What `COMMIT_ORDER` guards.* After the red commit, no agent may weaken, delete or add a test so that the green check passes: tests change only in the red commit, the review commit of a fix round and dispute commits, each of them a kernel step with its own checks (REQ-004/S-6).
- *Why a commit that changes only host test paths is a person's.* Every agent run in a story worktree has `.git` and each component's host folder read-only and protected (`src/engine/claude-code-run.ts:235-239`, readOnlyPaths and protectedPaths), and every command the kernel runs in the worktree has them protected too (`src/loop/sandboxed.ts:187-188`). An agent can neither write a host file nor make a commit; the kernel commits agent work only under its own subjects (`commitAll`, `src/loop/worktree.ts:43-46`, called by red, green, review fix, dispute and acceptance fix; the review commit, `src/loop/fix.ts:139`, limited to the `test/` folder), and only what agents could write. So a commit that changes host test paths only was made outside the loop, by a person; S-1 still keeps the red and green subjects out of the exemption, so the exemption never widens a kernel step.
- *Why exempting it does not weaken the green check.* The loop never runs host tests: they are left out of the story tests (`src/loop/story-tests.ts:109`), the impacted tests (`src/loop/green.ts:44`) and the request check (`src/loop/request-check.ts:82`). Changing a host test cannot make a story's green check pass.
- *What the exemption does not cover, each kept refused by S-1's canaries:* a commit that changes a host path and any other path (an agent test, a source file, the macOS list): every test path of it is refused, host paths included; a commit under a step subject (red, green, review fix) that changes host paths: checked as today; a path that only looks like a host path (`test/integration/hostile/`, a case variant `Host/`, a `..` segment): not a host path; the deletion or the rename of an agent test: `git diff-tree --name-only -r` (`storyCommits`, `src/loop/land.ts:29`, no rename detection) lists the old path outside the host folder, so the commit is mixed.
- *Which other layers cover what remains.* An uncommitted change, addition or deletion of a host test is still refused by the integrity check (`compareHostTests`, REQ-046/S-4). A person's host test is run by CI (Linux job, and the macOS job for the files on the list) and reviewed in the lot's PR by the orchestrator's verifier and the user. The review proofs of a fix round are replayed by the kernel and do not depend on host tests.
- *Prior art.* The same trust boundary as REQ-046/S-4 (host files are a person's, enforced by the sandbox, ADR-0068 security baseline); git itself cannot tell a person's commit from a tool's (author and committer are free text), so the exemption rests on the sandbox, not on the commit's author or subject text.

**macOS list.** `scripts/macos-integration-tests.txt` is not part of the exemption: it is outside the `test/` folder, so `checkCommitOrder` never refused it (a later commit that changes it alone gives no problem today, `src/story/land.ts:93` checks test paths only); adding it to the exemption would let a mixed commit pass. A person who must change a host test and the list after red makes two commits.

**Overlap** (ADR-0067 rule 7), checked on 2026-12-19 with `git diff <merge base> <branch> --name-only -- packages/kernel/src scripts`: `fx/REQ-032/integration` (`5faa4ad`, clone `factory-b032`, build running) and `fx/REQ-045/integration` (`0557158`, clone `factory-b045`, blocked) change neither `src/story/land.ts` nor `src/story/host-tests.ts`. Both change `scripts/macos-integration-tests.txt`, which S-1 extends by one line (its new integration test file); a merge keeps both sides' lines. Once this request is on `main`, REQ-045 merges `main` into its integration branch and retries the landing of S-1 (`--cause kernel`).

**Fail before the code.** Each AC fails on `origin/main` (`3853a2e`); S-1's Notes say how. S-1 has integration tests through `fx story land` on the story repository of `test/support/story-repo.ts`.

**Size.** About 1.5 to 3 USD of build, under the story cap.
