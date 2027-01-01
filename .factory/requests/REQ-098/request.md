---
format: 1
id: REQ-098
type: improvement
title: "The tests of a code pull request opened by hand run in the sandbox"
wave: W3
components: [kernel]
rules: [CODE-002, CODE-004, TST-001, TST-004, TST-005]
---
## Need
The tests of a code pull request opened by hand also run in the sandbox, and the merge is refused without that result (user, 2027-01-01: answer "A" to this question, asked in French; they were told that each such merge then takes more time, not measured). This is all they said on it: the command, its place, the reuse of a result and the limits below are our reading.

Today the command sandbox runs the tests of the factory's own work only (the story loop and `fx request check`). Of a code pull request, `scripts/merge.ts` asks a macOS proof and `fx check sast`; `pnpm test:macos` runs without the sandbox. So the tests of a pull request opened by hand never run in the sandbox before its merge, and a test that passes only outside it reaches `main`, where the next request check fails on it.

## Scope
- One command runs every unit and integration test of a commit in the command sandbox and keeps the result
- The merge refuses a code pull request without a passing result for its head
- `fx request check` keeps the same result, so a request pull request whose code did not change after its check needs no second run (on the last 13 with a passing check: 6 at most)
- The written procedure puts the sandbox run before the macOS proof

## Out of scope
- A pull request that changes documents only: no run.
- The tests of a host folder (`test/integration/host/`): they apply a sandbox themselves and cannot run in one. The macOS proof and CI run them.
- The macOS proof in the sandbox, and holding the order of the two runs in the merge.
- The tests of the change only: every test runs (ADR-0076: no test is left out for its duration).
- The merge queue (lot 3.10).
- Protecting the computer from a hostile test (see the threat model).

## Stories
- S-1 — One command runs the tests of a commit in the sandbox and keeps the result
- S-2 — The merge refuses a code pull request without that result
- S-3 — The request check keeps the same result

## Notes
**Items this request cites**: SEC-089, SEC-098, SEC-097.

- SEC-089: the engine sandbox of an agent run does not change.
- SEC-098: the factory runs no code of a pull request it did not create. The command takes a commit and does not know where it comes from: who runs it holds this rule, as for the macOS proof. The limit is written in the command's page (S-1, AC-6).
- SEC-097: the install of the run is the one of the request check (offline, frozen lockfile, in the sandbox).

**Threat model.** What is protected: `main`, against a change whose tests pass only outside the sandbox, or did not run. Who acts: a session or a person who opens a pull request by hand, by mistake or with too little care.

| Risk | What answers it |
|---|---|
| The pull request judges itself with its own kernel or settings | the reader of the merge is the kernel of `main`, and a result names the kernel and the settings that made it: another one is refused, and the command stops before any work from another kernel (S-1, AC-1 and AC-4; S-2, AC-1) |
| Nothing ran and the result says pass | refused: no sandbox, no test file, a given file that the report does not name, a runner where no test passed, a test file that no runner gets (S-1, AC-2 and AC-3) |
| The tests ran outside the sandbox | no option replaces the sandbox, and one criterion runs the real one (S-1, AC-7) |
| A test changes what the next one judges | the tracked files are those of the commit each time a runner starts (S-1, AC-8) |
| The result of another commit is taken | the result is keyed by the content of the commit, the records of the checks aside (S-1, AC-5) |
| An agent writes a result | refused inside an agent run; the folder of the results is outside every clone and no sandbox writes it (S-1, AC-1) |

**Not protected.** This does **not** protect the computer from a hostile or careless test: the same tests already run outside the sandbox while the code is written, in the preflight and in the macOS proof. A test of the head runs in the process that writes the report, and the head holds the settings of its test runner: a head that wants to fake its report can, and the review stands against that. Any process of the user outside a sandbox can write the result, as it can write a proof log. Nothing holds the order of the sandbox run and the proof. The host tests do not run. A test can still differ between the sandbox and CI.

**Prior art.** GitHub Security Lab, [preventing pwn requests](https://securitylab.github.com/resources/github-actions-preventing-pwn-requests/): run code of a pull request only where no secret or write right is in reach. Bazel [sandboxing](https://bazel.build/docs/sandboxing): an action that cannot be sandboxed should fail, not run unsandboxed; a sandbox that still reads the host does not hide it. Bazel [remote caching](https://bazel.build/remote/caching): a result is reused by a key made of its inputs, and an input left out of the key gives a wrong reuse; hence the kernel and the settings are checked besides the content. GitHub [secure use](https://docs.github.com/en/actions/reference/security/secure-use): a machine that persists can be changed by untrusted code; ours does, which is the first limit above.

**What lot 3.10 must follow.** Its proof step asks this result before it starts a proof, and starts no proof without it. Its queue still runs no code of a pull request opened by hand (REQ-085): a session runs the command for one. Both lots change `scripts/merge.ts`: they are not built at the same time.

**A new request, not an amendment of REQ-085**: it does not depend on the queue, it is smaller, and an amendment would cancel the gates of REQ-085.

**Time.** One run of every test in the sandbox took 23 minutes in two lanes (measures.md), on top of the macOS proof. The merge refuses a head that is behind `main`, so each merge to `main` makes every other open code pull request need a new run.
