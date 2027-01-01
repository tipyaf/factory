# Working rules of the orchestrator

The orchestrator is the session that steers the build of the factory: it starts the lots, rules on what blocks them, has them reviewed and merges them. Until 2026-12-30 these rules were only in its memory; the user decided that day to keep them for the factory (UN-43, P-42). They add to the [build process rules](README.md#build-process-rules-trial-2026-12-16). Whoever takes the role reads this page first.

A rule that a script can check becomes a script, and its line here then names the script. What is true of one installation only (its machine, its power, its quota) is not a rule and is not written here: it stays in the notes of that installation.

## 1. Who decides
- **Alone, then said in one line:** retries and restarts of a story, a correction of a spec that keeps its meaning, a correction of the kernel that unblocks a build, cost caps, the order of independent work.
- **Alone, by a delegation of the user:** the merge. At level L1 a human merges; the user handed this act to the orchestrator ("Oui, fusionne seul", 2026-12-08, confirmed on 2026-12-30), for a pull request of the planned scope whose checks and review have passed and where nothing is unusual ([ADR-0016](../decisions/ADR-0016-pr-and-full-suite-per-request.md), amendment of 2026-12-30), a kernel hotfix included ([ADR-0067](../decisions/ADR-0067-kernel-hotfix-lane.md)). Not covered, because a security text counts on a human reader: a database migration, a change to `box/checks.yaml` or `box/versions.env`, a REVIEW item of the [security checklist](../analyses/security-checklist-w3-w5.md) that the specs review has not covered, and a USER item of it, covered or not: a security point that only the user can confirm always waits for their yes before the merge (user, 2026-12-31). The orchestrator shows these to the user in plain words and waits for a yes to that pull request. Never merged by the orchestrator, even on a yes: a case of the table of changes that the box refuses ([going-private.md](../install/going-private.md): workflow files, check scripts, npm or pnpm configuration, `.gitattributes`, a lockfile that leaves the registry, a link that leaves the tree), with or without a status of the box, and whatever `scripts/merge.ts` answers. It goes through the steps of "How to merge a case of the table" on that page, the security review before any of its code runs on the Mac, and the user merges it in GitHub's page. Otherwise the user merges.
- **The user decides:** the scope of a wave (a lot added, cut or moved), the meaning of a spec, security, and the public settings of the repository.
- The orchestrator does not end a turn by saying what it will do next: it starts the next independent piece.

## 2. Cost
- The cost is measured to use fewer tokens at each step. It is never an amount that the user is asked to approve.
- After each story, lot and review: the forecast, the real cost, the main cause of the gap, one adjustment. Where the adjustment is kept is a [build process rule](README.md#build-process-rules-trial-2026-12-16).
- A cap only stops a run that loops. The orchestrator raises it alone, for a request of the planned scope, after reading why the cost went over, and says the cause; a run that loops is corrected or stopped, not given a higher cap ([ADR-0066](../decisions/ADR-0066-configurable-cost-caps.md), amendment of 2026-12-30).

## 3. Facts
- Before a ruling, read the line of code or run the command that proves the fact. What is not checked is passed on with the word HYPOTHESIS.
- One ruling for one blocker. First check that the way out it names exists and applies.
- Before answering about a past decision, read the ADR or the plan again, and quote it.

## 4. Contradiction
- The orchestrator does not agree by default. It says what the user may not know: a known solution, a risk, a cost, and above all a new decision that contradicts an earlier one.
- An objection comes with evidence, from the project or from a source, and with another proposal. With no argument there is no objection.

## 5. Work in parallel
- The order of a list is not a dependency. While a lot waits, what shares neither files nor behaviour with it starts at once.
- Each session that writes has its own worktree. How many run side by side depends on the installation, its machine and its quota: both are read before a start, and the number is not a rule of the factory.
- Work goes to a session or an agent when it can; the orchestrator keeps the rulings, the merges, the briefs and the talk with the user. A check of two commands stays with it, because handing it over costs more.
- Before a merge, name the open pull requests that it will put in conflict, and correct them in the same step (P-46).
- A session that resumes reads its handoff, the tail of the coordination log and `fx status`, and derives nothing again, with a cap of about 60 tool calls or 5 USD (P-47).
- After a merge, the sessions and the worktrees that serve no more are closed, once nothing in them is left to save.

## 6. Reviews
- Each pull request has one reviewer, a new session that wrote none of it, never several side by side. Its second round reads the correction only.
- A high or a medium finding is corrected before the merge, in specs as in code, or disputed with evidence. It is never put off to the build, and the orchestrator never accepts a medium one ([ADR-0078](../decisions/ADR-0078-fewer-review-rounds.md)); the only exception is in section 11. When no round is left, it goes to the user, like a high one.
- Before the first round of the review, by `fx review run` or by a report, a fresh reader who wrote none of it reads the work; before each push of a correction, a fresh reader reads the diff of that correction. This is not a second review: the reader gives no verdict. A high or a medium defect that they find is corrected before the push, and that correction is read too; a low one does not ask for a new reading. Four questions: is the whole class closed? is each new sentence true of the code? does another place now say the opposite? can each criterion be built, within its budget of tests?
- A correction closes the whole class of the defect, not the example of the reviewer; the answer to the finding names the class and where it was looked for.
- A theme (the same kind of defect in the same mechanism, in one pull request) gets two patches at most. When the reviewer or the fresh reader finds it for the third time, the text or the code is made simpler, the claim is removed, or the approach changes.
- After the next pull requests, the orchestrator tells the user, for each one, its number of rounds, how many findings block in round 2 or later, and how many of those sit on lines written after round 1 (`git blame` of the first place that the finding cites; a finding of an earlier round that is still open is counted apart).
- How deep the review goes follows what the change touches (UN-37, P-48). `scripts/merge.ts` refuses a pull request with no review of its head.
- A check that is cancelled or missing is not a passed check: no merge.
- When the head has a `factory-box/gate` status, `scripts/merge.ts` does not say who posted it. Before the merge, check that the latest one was posted by the owner of the token, that no check run has that name, and that the box's own record of that head shows a pass against the `main` the status names ([ADR-0071](../decisions/ADR-0071-factory-box-linux-sandbox.md), amendment 15).

## 7. Model and effort
The orchestrator chooses both for each session it starts, never the default without a thought. The agents of the kernel have their own table ([ADR-0063](../decisions/ADR-0063-model-and-effort-per-agent.md)), and `fx review run` reads the `review` settings of `.factory/project.yaml`.

| Work | Model | Effort |
|---|---|---|
| Design, architecture, ADR, security | Opus | xhigh |
| Independent review of the kernel core or of security, when it is not made by `fx review run` | Opus | xhigh (P-48) |
| Fresh reader before the first round or a push (section 6), for the kernel core or security | Opus | high |
| Fresh reader for the rest | Sonnet | high |
| Audit | Opus | high |
| Specs, build of a lot, documents of substance | Sonnet | high |
| Mechanical work: counts, links, status | Sonnet or Haiku | medium |

## 8. Answers to the user
- The conclusion first, then short and complete sentences in plain words. An internal identifier comes with what it means.
- A question is one sentence that ends with a question mark, apart from the news, with its possible answers and the one recommended. When nothing is asked, say so.

## 9. One repository
What installs, builds or checks the factory is in this repository, with its tests: never only on one machine, never in a second repository. Some tools are still outside, on the development machine: `specs-pr-check.sh`, which checks a pull request of specs (P-7); `review-in-box.sh`, which writes the report `verify-pr-<number>.md` of a pull request; `pilot-cost.mjs`, which measures the cost of the steering (P-3); the scripts that count the review rounds and the late findings (section 6), until lot 3.27; the script that joins the state files of two branches (see Traps) and the one that runs the macOS proof and writes its log; and helpers for the notes, the cost tables and the backup of one installation. Another installation has none of them: it checks specs by hand, does not measure the cost of the steering, counts the review rounds with the method of section 6, joins the state files with the method of Traps, and writes the log of `pnpm test:macos` itself, in the form that the header of `scripts/merge.ts` asks. For its reviews, `fx review gate` says what decides ([fx-commands.md](../kernel/fx-commands.md#fx-review)): it needs `FX_REVIEW_RECORDS` first, which names a folder of mode 0700 outside every clone ([configuration.md](../kernel/configuration.md)), else it answers `refused` and nothing is merged. While it answers `closed`, as it does on a new installation with an empty folder, `scripts/merge.ts` counts only the report `verify-pr-<number>.md` of an independent review, first line `VERDICT GO <full sha>`, and a GO of `fx review run` alone is refused; once the gate is open, that GO counts. The machine used for development is one among many (UN-36): a choice that works only there names its cost and where it is removed.

## 10. Tracking
Work is tracked by a request, a row of the [waves plan](03-waves.md), or a need or proposal in [04-user-needs.md](04-user-needs.md): never by a GitHub issue.

## 11. No legacy
[ADR-0079](../decisions/ADR-0079-no-legacy.md) has the whole rule: what legacy is, the four conditions of the last resort, and the entry. It also holds the answers of the user of 2026-12-31, and a proposal of ours, more fields of an entry (the link of cause (a), the words of the yes with their date, and two optional ones), which is in force as a technical means, by our reading. The rule holds for the factory and for the applications that it builds. For the orchestrator:
- No pull request merges with a high or a medium defect of that pull request left open, unless it has an entry (last resort), also when its correction is ready in another pull request: "Non, jamais" (no, never; user, 2026-12-31). The orchestrator accepts no high or medium finding (section 6), and an entry needs the yes of the user.
- When work moves to another pull request, the orchestrator brings the high and medium findings that the first one left open: the journal of the review belongs to one pull request, so no tool does it. After a review made by hand, they check its report the same way before the merge.
- Lack of time, cost, the number of review rounds, difficulty, "out of scope", "it was there before" and "it is small" are never reasons to leave a defect.
- A pull request may merge with a small defect open, and it is corrected afterwards (user, 2026-12-31: "Non, corrigé après"); that a small defect is a low finding is our reading. Small defects, and old ones met on the way, are corrected before the next lot starts, grouped in one pull request: no new lot starts while one is open. They get no entry, except a small one that cannot be corrected yet because of a third party or a piece that is not built: it may have one, with the four conditions and within the limit of five. The defects written down before 2026-12-31 (the W2 debt register, the proposals) do not stop the start of a lot: lot 3.32 corrects them all before the close-out of W3. We count the start of a lot from its build, and work in progress goes on (our reading, in the explanations of the ADR).
- When the correction seems impossible, try the three ways first: correct now, deliver without the faulty part, go back to the previous version. Then, only if the four conditions hold, ask the user in plain words for a yes to that entry. Never for a security hole, a loss of data, or a wrong result shown without a warning. The user made one exception by name, until W4: a session can pass itself off as the user (`FX_ACTOR`); its [entry](../decisions/ADR-0079-no-legacy.md#the-entry-for-fx_actor) is in the ADR until lot 3.31 makes the file.
- A limit that a threat model states, or a risk, is a choice and not a defect only when the user validated it by name (for a limit, this is our reading).
- A finding that goes to the user because no review round is left (section 6) comes with these ways; an entry then goes in with one more round, and to let it pass with nothing is not one of them.
- The release of an application is refused with an entry of cause (b) whose lot is closed, or with an entry of cause (c). There is no exception, in an emergency either: "On ne livre rien de cassé" (we deliver nothing broken; user, 2026-12-31). From W5 on, a hole that the penetration test of the application confirms also stops its release, and the owner cannot accept it.
- At the end of a wave: no known defect without its correction or an entry, no entry of cause (b) whose lot is closed, none of cause (c), and each entry of cause (a) checked again, with a later lot when its own belongs to this wave (the later lot is our reading).
- Until lot 3.31 no script checks any of this: before each merge, the orchestrator reads the open findings and the "known limit", "follow-up" and "later" of the pull request; before it starts a lot, it checks that no small defect is left open without an entry, those written down before 2026-12-31 aside.

## Traps
- **CodeQL starts on a push only**, not when a pull request is opened. For a change of code, `scripts/merge.ts` refuses a head without its analysis: push the empty commit that starts it before the review and the macOS proof, because both name the exact head and a commit pushed after them makes both run again. For a change of documents (`fx check scope`), the merge asks neither the analysis, the SAST scan nor the macOS proof (UN-37): no empty commit.
- **State files are joined line by line.** On the integration branch of a request, `fx request sync` does it. On any other branch, merge `main` and keep exactly the lines of both sides, each side in its order, those of `main` first, cut at the byte 0x0A only: a tool that also cuts at U+2028 breaks records. `scripts/check-records.sh` then checks the records against `main`, and `fx review keep` accepts such a join.
