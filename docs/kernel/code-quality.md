# Code quality by script

Copied code, unused code, import cycles, functions that are too complex or too long, and a few plain mistakes are refused by a script, not looked for by a reviewer. The same request (REQ-067) lets a check run only where it is useful. This page says what is checked, how to correct or accept a finding, and how the table of the checks works.

## What is checked

| Fault | Tool | Settings | Files looked at |
|---|---|---|---|
| A function above complexity 25, or longer than 100 lines | ESLint | `eslint.config.js` | `packages/*/src`, `scripts/*` |
| A `switch` that forgets a value, an array callback that returns nothing, a loop that can run once only, a loop condition that never changes | ESLint | `eslint.config.js` | all linted files, tests included; the `switch` rule on `.ts` files only |
| A test that a condition can leave out: `it`, `test`, `describe` or `suite` under an `if`, a `? :`, a `&&`, `\|\|` or `??`, a `case`, or after a `return`, `break` or `continue` | ESLint, rule `factory/no-conditional-test` | `eslint.config.js`, whose comment lists what the rule does not see | test files and the files of the `test` folders |
| Copied code | jscpd | `.jscpd.json` | the sources of the packages, not the tests |
| Unused file, export, type or dependency; import cycle | Knip | `knip.json` | everything |

| Command | What it runs | Where |
|---|---|---|
| `node scripts/lint-changed.ts <file> ...` | ESLint on these files (on all when a setting is among them), then the copied code | in a story and in a request check, by rule CODE-001 of the profile |
| `pnpm lint` | ESLint on all files, in two workers (one process alone runs out of memory in the box), then the copied code | before a merge: a type changed in one file can make a line of another file wrong |
| `pnpm unused` | Knip | in a request check, in the preflight, in CI and in the box. Not in a story: an export made for the next story is still unused there |

`node scripts/gate-canaries.ts` proves that each kind of defect is still refused: it runs these commands, with the real settings, on a small project that holds the defect and on one that does not.

Two limits. A known complex function may get worse, and a new one passes when a known one of the same file is corrected in the same change: ESLint counts per file and rule. The reviewer looks for both.

## When a check refuses your change

Correct the code: share the copied lines, remove what nobody uses, cut the function, break the cycle. A change on one side of a known copy is refused too, on purpose: a fix made on one side only is the defect that copies cause.

A finding that was corrected leaves an entry that matches nothing, and that is refused as well. Write the list again:

| List | Command |
|---|---|
| `eslint-suppressions.json` | `pnpm exec eslint . --concurrency 2 --prune-suppressions` |
| `.knip-suppressions.json` | `pnpm exec knip --prune-suppressions` |
| `.jscpd-baseline.json` | `node scripts/check-copies.ts --update` |

### Accept a finding

Only when the correction would make the code worse: the code is right as it is, and the reason says why. It is never a way to correct later ([ADR-0079](../decisions/ADR-0079-no-legacy.md)). Two steps, both in the same pull request:

1. Add the finding to the list of its tool. ESLint: `pnpm exec eslint <file> --suppress-rule <rule>`. Copied code: `node scripts/check-copies.ts --update`. Knip: write the entry by hand.
2. Say why in `.factory/quality/accepted.yaml`, one entry for each new or higher count:

```yaml
format: 1
accept:
  - list: eslint-suppressions.json
    entry: packages/kernel/src/check/example.ts complexity
    count: 1
    reason: One case for each message of the protocol, clearer in one place.
```

`fx check accepted --base origin/main` compares the three lists with those of the base commit. `entry` and `count` are written as this command prints them. The preflight runs it on every change.

| Code | Meaning |
|---|---|
| `ACCEPTED_WITHOUT_REASON` | an entry is new, or its count grew, and no reason names this count |
| `ACCEPTED_REASON_STALE` | a reason names an entry or a count that the list does not hold |
| `ACCEPTED_REASONS_INVALID` | `accepted.yaml` does not have the form above, or a reason has fewer than 10 characters |
| `ACCEPTED_LIST_INVALID` | a list does not have the form of its tool |
| `ACCEPTED_LIST_MISSING` | a list was removed: empty it instead |

A list that the base does not have yet is a start: the command asks for no reason and only gives the number of its entries. The rule stays the same ([ADR-0079](../decisions/ADR-0079-no-legacy.md)): each entry is code that is right as it is, and a known defect is corrected, not listed.

## Which checks a change needs

`fx check scope --base <commit>` gives the kind of a change, each check with `run` or `not-needed`, and why. It reads the table `.factory/check-scope.yaml` from the **base** commit, so a change never decides for itself.

| Kind | When | Code checks |
|---|---|---|
| `document` | every changed file is a document of the table, and no test reads it | none |
| `tested-document` | documents only, and a test reads one of them | the tests |
| `code` | everything else | those that the changed files start |

Always code, whatever the table says: a program file, a link, an executable file, the table itself, and every file that steers an agent (`CLAUDE.md`, `AGENTS.md`, `SKILL.md`, `.claude/`, playbooks, `.factory/rules/`). No table, a table that cannot be read and a list of changes that cannot be read are code too: when in doubt, everything runs.

The table has three parts.

- `documents`: a file, or a folder with a final `/`. The tests that read a document are found by the kernel: those that hold its name. An entry with `tests` gives its own list instead; use it where tests write invented files of the same name.
- `platform_tests`, optional: the signs of the integration tests that need macOS (below). A document that such a test reads is code.
- `checks`: the ids of the checks and what starts them. `always`; `code`, any code; `tests`, code or a document that a test reads; or a list of patterns. A code file that matches no pattern of the table starts every check that has a list. A check that the table does not name always runs.

**A new check comes with its line in the table.** It covers the changed files only; a wider one needs a reason, which is that its fault can show in a file that did not change. The reasons of today's checks are in [the request](../../.factory/requests/REQ-067/request.md), "Perimeter of each check".

A document that a test reads through a name built at run time is not seen. Name it in the table with its `tests`.

### The integration tests that need macOS

The kernel computes them from the texts of the head: the `*.test.*` files under `packages/` or `scripts/` with a `test` and an `integration` folder in their path. `platform_tests` gives four lists of texts:

- `only`, required, not empty: texts that work on macOS alone;
- `helpers`: functions that need macOS. An exported function of a `test/support/` folder that calls one, directly or through another, counts as one;
- `split`: texts by which a test says that it handles both systems itself;
- `mentions`, optional: texts that name a system, such as `process.platform`.

A file with a text of `split` is for both systems. Else a file with a text of `only`, or a call of a helper, with type arguments or without, needs macOS. Else a file with a text of `mentions` is for both. Else it does not need macOS. A right line of a need (below) gives "needs macOS" also in a file with a text of `split` or `mentions`. The files for both run in both places: on Linux with the others, and on macOS beside the files that need it.

A test that needs macOS for a reason that its text does not show says so in one line of comment of its own: `// needs-macos (<why>): <the reason, in words>`, where `<why>` is `fails on Linux` or `not on CI`. A test whose branch on the system is hidden, for example in a helper, says `its macOS part`: it is for both systems. A line is refused with another word, without a reason, twice in a file, or when the signs already say that the file needs macOS; `its macOS part` also when the text already shows both systems. A comment that looks like the line and is not read as it is refused too, so that a slip never leaves a file out in silence: one that starts with the name or a near spelling of it (`needs macOS`, `needs-macOS`), or that holds one of the three words in brackets. Nobody reads the line in a `test/support/` file, so it is refused there, and so is a comment that looks like it.

A refused line, or signs that show no test that needs macOS, make the change code and every check runs. A project without `platform_tests` has no such test.

The commands and scripts of this repository that run the tests of one system ask the same computation each time (`scripts/test-platform.ts`): there is no list to keep. The macOS configuration names no file: it takes the files that need macOS, the files for both, and the files at the top of the `host/` folders. The Linux and macOS configurations of Vitest fail before any test on a refused line, on missing signs or on signs that find nothing; so does `scripts/check-platform-tests.ts`, which also prints the files that need macOS with `--list`. Off macOS, the step `flaky` of the preflight leaves these files out, and fails on a refused line or on signs that find nothing.

Who follows the table:

- `fx box ci`, with the table of `main`: see [the factory box](../install/factory-box.md).
- Hosted CI (`.github/workflows/ci.yml`), on a pull request onto `main`. Each of the three parts first runs `.github/scripts/scope.sh`, which asks the kernel and the table of the base commit (the first parent of the test merge that CI checks out). For a document that no test reads the parts run no command; for a tested document they run its tests only, the unit tests in the part of the unit tests and the others in the first integration part. The `secrets` job is whole for every kind. The parts and the required check still end in success, so the ruleset and `scripts/merge.ts` see the same checks for every kind. A pull request onto another branch, a push on `main`, a manual run and any doubt run everything: GitHub starts no run when only the base branch changes, so a reduced result must never be one of a comparison with another branch. The summary of the run says the kind, why and what did not run. The decision is per pull request, not per check: a change of code runs every command of the parts. The workflow and the script are those of the pull request, as for every workflow of a pull request; a change of them is code.
- `scripts/preflight.sh`, with the table of `origin/main`. Its step `scope` names the kind and why; a check that is not needed is `skip not needed for this change`, and a tested document runs its tests only. `scripts/preflight-check.ts` does not read the table again: it accepts that skip for `sast` and the other light steps also when the kind is `code`, so the reviewer reads the skipped steps in the block.
- `scripts/merge.ts`, to know whether a pull request is code, which also needs CodeQL, no open alert, the macOS proof, a head that holds `main` and `fx check sast` with 0 problems, which the script runs itself on the Mac. It asks the kernel of `main` with the table `main` has now, on the result of the merge. A pull request that changes the table is code, and its own version acts only after its merge. No clear answer is code too. The SAST rules and the pin of Opengrep are those of `main` too. A change of the SAST rules or of the pin of Opengrep that changes what is found carries its change of `.factory/security/sast-baseline.yaml`, so that the commit's own `check sast` (preflight, box, the exception procedure) is green. `scripts/merge.ts` scans with the rules and the pin of `main` and refuses it (`SAST_BASELINE_INVALID`, `SAST_BASELINE_STALE`, `SAST_BASELINE_COUNT` or `SAST_FINDING`). This is on purpose: no pull request passes the gate by changing its judge. A person then decides: a security review, every other condition of `scripts/merge.ts` met, that refusal the only one left, and the person's explicit yes before a merge outside the script. A change of the rules that changes nothing that is found passes as usual. For a new pin that decision does not apply: the pin is in a `package.json`, so the box refuses the commit (`install config changed`) before any check, and that refusal stays. A new pin goes by the exception procedure of `docs/install/going-private.md`, where the user merges. The baseline is the pull request's own, so an entry added there is seen by the review only. After the merge of a new pin, the Mac needs that Opengrep.
