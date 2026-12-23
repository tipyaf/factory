---
format: 1
id: REQ-056
type: improvement
title: Small state records, and a named actor for each decision
wave: W3
components: [kernel]
rules: [CODE-002, CODE-004, TST-004, TST-005]
---
## Need
First W3 request (ruling R1 of the [W2 review](../../../docs/bootstrap/reviews/W2.md), before 2027-01-05). Facts read on `main` at `621dcb6b`.

**State records grow too fast.** `steps.jsonl` is 21.2 MB. 449 of its records (`red`, `review_red` and accepted `ruling`) take 19.6 MB, and 19.5 MB of that is one hash per test file, repeated in every record. The file may pass GitHub's limit of 100 MB in five to six weeks (estimate of the W2 review).

**Nobody can tell who decided.** 0 of the 289 records of `overrides.jsonl`, `corrections.jsonl` and `amendments.jsonl` name an actor. `by` is `git config user.name`, the same for the user and for every Claude session. `FX_ACTOR` (REQ-025/S-4) is optional for an override, a correction and a retry; a restart and an amendment do not read it. An agent run also receives `FX_ACTOR` from the shell that started it, because every `FX_` variable is passed on.

## Scope
- A new `red`, `review_red` or accepted `ruling` record holds one fingerprint of the test files under the component's `test/` folder, host tests left out, and the commit that holds these files, in place of one hash per file. Its size does not depend on the number of test files.
- The check of the tests after red gives the same decision as today for a changed, a deleted and an added test file, and still names the files. A record that cannot be checked is refused, never read as "no change". Records written before this request stay readable and keep protecting their story.
- `fx gate override`, `fx story correct`, `fx story retry` and `fx story restart` are refused when no actor is declared, before anything is written, and their records name the actor.
- An amendment is refused when no actor is declared, before anything is written and before any agent run, and its record names the actor. This covers `fx spec amend` and every command that amends at its end: `fx spec breakdown`, `fx spec architect`, `fx spec write`, `fx design`, and `fx schedule run`, which starts them.
- An agent run does not receive the actor of the shell that started it, and a command that needs an actor is refused inside an agent run.

## Out of scope
- Rewriting or shrinking existing records: the state files are append-only; the move to the database shrinks them (ruling R3 of the W2 review).
- The `fingerprints` of `gates.jsonl` and of `design_validated` records: they list a few specification files.
- Proving who the actor is. `FX_ACTOR` is a declaration, like `by`.
- An actor on the other records: `design_validated` (already bound to a person at a terminal), `schedule_held` and `schedule_resumed`, inbox answers. Candidates for the database lot.
- The level count (`packages/kernel/src/measure/level.ts`): an override or a correction counts whoever made it, with or without an actor.

## Stories
- S-1 — The check of the tests after red reads one fingerprint and a commit
- S-2 — Red, fix round and ruling records hold one fingerprint and a commit
- S-3 — Override, correct, retry and restart require a declared actor
- S-4 — An amendment requires a declared actor before any write or agent run
- S-5 — An agent run has no actor and cannot make a decision that needs one

## Notes
**Design step skipped**: this request changes no screen. It changes state records, command refusals and their messages, so there is no dossier, and no `dossier/` folder (rule of 2026-12-22 for W3).

**Threat model.** Protected: a developer agent, or a mistake, changing the tests after red without it being seen; a decision recorded without saying who declared it. Not protected: someone who can write `.factory/state` in the main checkout can forge any record, before and after this request. The layer that stops an agent there is the OS sandbox of its run (REQ-026, SEC-089 of ADR-0068), not these records.

**Fingerprint, chosen form.** sha256 over the sorted list of (path, file fingerprint) pairs, encoded so that no path can imitate a separator (for example the JSON text of the list of pairs), with `fingerprintText` as today (CRLF read as LF). Files come from the same listing as today (`filesUnder`), so a file that git ignores is not seen, as today.

**Forms not chosen**
- The commit alone, compared through git: the decision would depend on git objects, and a pruned commit would block a story whose tests are intact.
- A git tree identifier: sha1, blind to untracked files, and it does not read CRLF as LF.
- The per-file map in a side file: the same bytes, moved.
- A file count in the record: it decides nothing that the fingerprint does not.

**Threats of the fingerprint record** (each needs a criterion or a stated limit)
1. One test edited, deleted or added after red: refused, and the file is named.
2. The fingerprint differs and the recorded commit cannot be read (restart, fresh clone, pruned): refused with a message that says so and names no file.
3. The fingerprint differs and the comparison with the commit finds no difference: refused too.
4. A story started with an old record and continued with this kernel; an old and a new record for the same story: the latest one decides, alone.
5. The fingerprint or the commit is absent, empty or malformed: refused, before a developer run is paid.
6. Host tests stay out of the fingerprint and keep their own check against the branch's last commit.
7. The recorded commit is the one that holds the fingerprinted files, in each of the three writers (`loop/red.ts`, `loop/fix.ts`, `loop/arbitrate.ts`). In `loop/fix.ts` the round may add no commit; the commit is then the current tip.

**Limits kept from today**: a file that cannot be read is treated as absent; a file that is not UTF-8 text is compared after a lossy decoding; the mode of a file is not compared.

**Actor.** The accepted values stay `user` and `orchestrator`. An unset or empty `FX_ACTOR` becomes a refusal with a stable problem code. This replaces the behaviour of REQ-025/S-4 (AC-1 and AC-2: no actor, no problem); its tests change with it. Reading an old record without an actor stays valid.
- The stage commands run a paid agent first and amend afterwards, so the check belongs at the start of the command, not only in the amendment. With `--no-gate` they amend nothing and need no actor.
- `fx story run` and `fx request run` make no decision and need no actor.
- A test helper that starts `fx` must declare an actor by default, or about thirty integration test files fail; a test of the refusal passes an empty value.
- The documentation must tell the user to write `FX_ACTOR=user` in front of the command and never in a shell profile: a Claude session started from that shell would inherit it.
- Refusing `user` when a Claude Code variable is present was considered and left out: a command the user types from inside a session would be refused too.
- An agent can set any variable in its own shell. Hiding `FX_ACTOR` and refusing under `FX_AGENT_RUN` stop a mistake, not an attack; the sandbox denies the write to the main checkout.

**Callers outside the kernel**: no script of `box/`, `scripts/` or `.github/` runs one of these commands. `docs/kernel/fx-commands.md` and `README.md` describe them.
