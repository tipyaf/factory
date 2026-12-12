# ADR-0067 — Kernel hotfix lane

- Status: Accepted (two open questions below)
- Date: 2026-12-12
- Builds on: ADR-0016, ADR-0052, ADR-0062
- Amends: `docs/bootstrap/03-waves.md` ("merge each lot before starting the next": a hotfix request may run while a lot is stopped)

## Context
The factory is built by its own story loop (`fx story run`: specs gate, red, green, review, fix round, landing), one lot at a time, one PR per lot (ADR-0016). When the loop's kernel has a defect, the story that meets it stops with a defect record and the lot cannot go on.

In W1 this happened seven times. Each time an interactive session wrote the fix by hand, outside the loop, and opened a hotfix PR to `main` (#4, #7, #11, #12, #13, #14, #16); one more followed in lot 2.0a (#21). The [W1 review](../bootstrap/reviews/W1.md) counts what that cost (sections 1, 2.2 and 3):
- 3 of the 13 W1 overrides were kernel defects in a new mechanism (REQ-014/S-2, REQ-012/S-1, REQ-012/S-4), each cleared by a hotfix (#4, #12, #13). Hotfixes also cleared overrides of other causes: #7 (REQ-008/S-3, S-7), #14 (REQ-012/S-7), #16 (REQ-013/S-2), and #21 in lot 2.0a (REQ-015/S-4).
- After each hotfix, `main` was merged by hand into the stopped lot's integration branch, twice with conflicts resolved by hand in `loop/fix.ts` (`2000f86`, `c014405`); later `2cd2a5d` (#16) and `ab10bfa` (#21).
- The hotfixes left no run, gate or step record: their cost is unknown, three named equivalent mutants nobody recorded (#11, #13, #16), and three added behaviour that no story owns, so their tests name no acceptance criterion (#7, #11, #14; REQ-017 now owns them).
- Fast: from the stopped story's defect record to its retry, 11 to 42 minutes (#4 18, #7 42, #12 14, #13 15, #16 20, #21 11), PRs open for 4 to 18 minutes.

At L2, a hand change that skips the gates is a bypass, and a bypass demotes one level (ADR-0052). Finding 11 and the W2 process changes of the W1 review therefore require the hotfix lane to be written down before any promotion, with two options: a kernel fix goes through the loop as a one-story request, or a named, recorded exception.

## Decision
Taken by the user on 2026-12-12: **a kernel defect that blocks the loop is fixed by a one-story request, built by `fx story run` like any story** (specs gate, red, green, review, fix round, landing, full suite, PR to `main`), never by a hand change. The named-exception option is not taken.

Rules, all with the kernel as it is (no new command):
1. **Trigger.** A story stops with a defect record (`stuck`, `review_red_failed`, `review_failed`, a refused dispute ruling…) and the cause is the kernel, not the story: its code, its tests or its spec. A bug of the story's own code goes through the fix round or a retry, as before.
2. **Id.** The hotfix is a new request with the next free `REQ-nnn`: the next number not used under `.factory/requests/` on `main` nor on any open integration branch (`REQ-010` stays reserved for fixtures). Type `bug`, component `kernel`, wave the current one.
3. **Its one story.** The story names the defect and its evidence: the defect record of the stopped story (target, step, problem codes) or the failing test. Its ACs fail before the fix, on `main` and on the stopped lot's integration branch (the fail-before-code rule: checked by the verifier on the specs gate once REQ-016/S-2 is on `main`, by the session before that). Its predicted files are the kernel files of the fix; its rules are those of a kernel story. One story only: a defect that needs more is split, and the parts that do not unblock the loop wait for a lot.
4. **Specs.** Written and gated like any lot's specs (`fx spec check`, `fx gate specs`). Until REQ-016 is on `main`, they go to `main` in their own PR first, as every lot's specs do. Once it is, `fx spec amend <REQ-nnn>/S-1` gates them and commits them on the request's integration branch (REQ-016/S-3), so one PR carries specs and code.
5. **The stopped lot waits.** While the hotfix runs, the stopped story keeps its defect: no `fx story retry`, no `fx gate override`, no other story of that lot started. Only the hotfix request runs, so the loop still runs one story at a time and the main checkout's records stay in order.
6. **Build and merge.** `fx story run <REQ-nnn>/S-1`, then the lot steps of `03-waves.md`: full suite on the integration branch, `fx check coverage`, PR to `main`, CI green, merged by the human (L1) or after the human's PR review (L2). After the merge, `fx state sync` in the main checkout: the loop runs the main checkout's kernel, so the fix applies to the next run.
7. **The stopped lot takes `main`.** `main` is merged into the stopped lot's integration branch, as after every W1 hotfix: the kernel has no command for it. The records files of `.factory/state/` conflict, since both sides appended records (the hotfix's landing committed the main checkout's records, which hold the lot's too); each is resolved by taking `main`'s text, which extends the branch's, the rule `fx state sync` applies (`planSync`). A conflict in any other file: open question 2.
8. **Resume.** `fx story retry <target> --reason "<text>"` naming the hotfix request and PR, with `--cause kernel` once REQ-016/S-4 is on `main` (the option is then required; `kernel` is its value for "a defect of the factory itself"); then `fx story run <target>`. The lot goes on.

## Consequences
- **Cost.** A hotfix becomes one story with review: in lots 1.4, 1.5 and 2.0a, a story that needed no correction cost 0.74 to 3.15 USD (notional) and took 3 to 14 minutes from `started` to `landed`; add the verifier on its specs gate (0.2 to 0.6 USD in lot 2.0b) and the session that writes the specs, which is not recorded (W1 finding 9). The hand hotfixes cost an interactive session each, never measured.
- **Wall time.** About 45 to 90 minutes from the defect record to the retry, against 11 to 42 for a hand hotfix: specs and their gate, the story, the full suite, CI and the merge, plus a specs PR until REQ-016 is on `main`. W1's two long lots (1.2 and 1.4, 12.2 and 8.6 hours) waited on human decisions, hotfix PRs and usage resets together; the lane adds about an hour per hotfix to such a wait.
- **Measured.** A hotfix leaves run, gate, step and landing records, so its cost, its first-pass result and its corrections are in `fx runs report` and the wave review. Its tests name ACs (no new TST-001 gap like #7, #11, #14), and its mutants are in the request's mutation pass (ADR-0014), equivalents recorded with a reason.
- **Counted by `fx level check`.** A hotfix story that lands with no override adds one to the L1 → L2 count, like any story. The stopped story's retry is still an override, so the count restarts there (ADR-0052 unchanged, W1 decision 1); with `cause` `kernel`, the W2 review can count those restarts apart. A hand hotfix leaves no landing record, so `fx level check` could not see it, not even as a bypass: the lane closes that blind spot.
- **Process.** A hotfix request is the one request allowed to run while another lot is open, because that lot runs nothing meanwhile. The hotfix is built by the main checkout's kernel, the one with the defect: if the hotfix story meets the same defect, open question 1 applies.

## Open questions
1. **The defect stops the loop from building the hotfix itself.** For example `fx story run` fails before red, the specs gate or the build gate refuses every story, landing fails, or the hotfix story meets the defect it fixes. No one-story request can then land.
   - A. A hand fix, limited to what lets `fx story run` build a story again, in its own PR, recorded as an exception (PR body, and an override with `cause` `kernel` on the stopped story); then, at once, a one-story request through the loop that owns the behaviour, its tests naming ACs (as REQ-017 does for #7, #11, #14). At L2, ADR-0052 would need to say that this exception does not demote.
   - B. Run the hotfix story with an older kernel: a checkout of `main` before the PR that brought the defect, when the defect is recent. No hand code, but that kernel lacks the latest mechanisms and its records must reach the main checkout.
   - C. Always demote: the hand fix is a bypass, the level drops one step, and the counter restarts.
   - **Recommendation: A.** It keeps the hand part to the smallest change, makes every such case visible and gives the behaviour an owner within the same day; B is fragile and C punishes a case the lane cannot avoid. It needs a short amendment of ADR-0052 before L2.
2. **`main` conflicts with the stopped lot in a source file.** When the hotfix and the lot changed the same kernel file (as `loop/fix.ts` in W1), merging `main` into the integration branch needs a resolution, which is a hand change that no gate checks before the full suite.
   - A. Resolve by hand, keeping both sides' lines with no new code; run the full suite on the integration branch before the next story; a resolution that needs new code becomes a hotfix story on the integration branch instead.
   - B. Specify the hotfix against the lot's integration branch rather than `main`, so it lands there and reaches `main` with the lot's PR; the lot's PR then carries the hotfix (one PR instead of two, but the fix waits for the whole lot).
   - **Recommendation: A**, with the spec writer checking the hotfix's predicted files against the lot's diff (`git diff main...fx/<REQ>/integration --name-only`) and naming the overlap in the story's notes.
