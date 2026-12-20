# ADR-0011 — TDD: tests written before code by a dedicated agent, off-limits to the dev

- Status: Accepted
- Date: 2026-12-06
- Amends: ADR-0003 (adds the "test author" agent)

## Context
A dev who can modify tests can bend them to fit their code instead of the reverse. Tests must prove the spec, not the implementation.

## Decision
1. **"Test author" agent**, distinct from the dev. It writes tests from the spec, the AC and the interfaces of the architecture plan, **without reading the implementation**. It never touches production code.
2. **Red phase checked by script**: tests exist, cover every AC, **fail**, and fail for the right reason (no import or syntax error, no trivial failure such as `assert False`). Dedicated red commit.
3. **Physical lock**: test files are mounted **read-only** in the dev container (ADR-0008).
4. **Integrity check**: at the gate, a script compares the test fingerprints of the red commit and the green commit. Any difference means refusal. Commit order is checked: red precedes green.
5. **The dev writes no tests.** Any test need goes through the test author.
6. **Dispute**: if the dev considers a test wrong, it returns an evidenced dispute (AC, spec, test output). The test author or the independent verifier decides; **only the test author fixes**, through a new red commit. Beyond 2 disputes on a story, human escalation.
7. **The full suite is run by scripts, never by agents.** Agents only run their story's tests.

## Consequences
- A wrong test does not block the night as long as the dispute resolves it.
- Test quality rests on the test author: a good-quality model by default.
- Review checks consistency between tests and AC, not their existence (guaranteed by script).

## Amendment (2026-12-19) — host tests
Host tests are the test files under a component's `test/integration/host/` folder (REQ-026/S-7): they apply a sandbox themselves, the loop never runs them, and no agent can write them (the agent and command sandboxes keep the host folders read-only and protected), so they are written and committed outside the kernel sandbox. Rule 4 is narrowed for them only. The integrity check compares the host folder with the committed files instead of the red commit's fingerprints (REQ-046/S-4). After the red commit, a commit whose subject is not a kernel step's (red, green, review, review fix, dispute) and whose changed paths are all host test files (name matching `/\.test\.[cm]?[jt]sx?$/`, no `..` segment) does not break the commit order (REQ-047/S-1). A commit that changes a host test file and any other path, or a non-test file under the host folder, is refused as before; so is a red, green or review fix commit that changes host test files. Review and dispute commits keep their own rules (they may change test files, host test files included). The trust basis is the sandbox, not the commit's author or subject.

## Amendment (2026-12-20) — the host folder as a whole
The exception above is widened from host test files to the folder as a whole, the extent the integrity check already has (REQ-046/S-4), with one exclusion. After the red commit, a commit whose subject is not a kernel step's (red, green, review, review fix, dispute) and whose changed paths are all inside `<component>/test/integration/host/` (compared by segment, no `..` segment), whatever the file name, does not break the commit order (REQ-049/S-1). A helper or fixture a person adds there is covered. A declaration file (`.d.ts`, `.d.mts`, `.d.cts`) is not: a declaration file without `export` is a global script that changes the type check of `src/`, which no lint rule on syntax can see, so the commit order keeps refusing it. A commit that also changes any path outside the host folder is refused as before, host paths included, and so is a non-host support file under `test/`. Lint keeps the folder to what a helper needs: no `declare global`, module augmentation, namespace or triple-slash `lib`, `types` or `path` reference in any file of the folder, host fixtures included (the global ignore of `fixtures` folders is lifted for it); no export in a host test file, while a helper exports what the host tests import; and no import of the folder from `src/` or from a test outside it. A dynamic import of a host path (`import()`, `vi.mock`, `require`) and a bare import of a package whose declaration files augment globals are not caught. The trust basis is unchanged: the sandbox, not the commit's author or subject.
