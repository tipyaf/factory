---
format: 1
request: REQ-067
---
## Modules
Three parts of the kernel. In each, pure functions of `src/check/**` decide on texts, and a thin module of `src/loop/**` reads git objects.

**Which checks a change needs** (S-1)
- `src/check/check-scope.ts` (business logic, new): the table, the kind of each changed file, the tests that read a document, and the checks that start.
- `src/loop/check-scope.ts` (io, new): the two commits, the list of changes, the tree of the head and the table of the base, all from git objects.
- `src/cli/commands/check.ts` (io): the action `scope`.

**Accepted findings that grow** (S-2)
- `src/check/accepted.ts` (business logic, new): reads the lists of the three tools and the reasons, and compares two states of the lists.
- `src/loop/accepted.ts` (io, new): reads the lists and the reasons from the two commits.
- `src/cli/commands/check.ts` (io): the action `accepted`.

**The box follows the table** (S-3)
- `src/check/box-ci.ts` (business logic): the status of a check that is not needed, and the text of the gate.
- `src/loop/box-ci.ts` (io): asks for the scope after the refusal rules, and runs only what it gives.

**By hand, outside the stories**: the files that the Notes of the request list. This plan adds these points to them.
- `.factory/check-scope.yaml` names each check by the ids that hosted CI, the preflight and `box/checks.yaml` use, so that one line holds for all places (`test-linux` and `test-box`, for example).
- Hosted CI and the merge script, in a pull request after the merge of the build, because the kernel of `main` must have the command. First step of `suite`, checked out with `fetch-depth: 2`: the kernel of the first parent is checked out and installed in a folder of the runner, and `fx check scope --base HEAD^1` is started from it in the change. A step is left out only when the output has the line `check <id> not-needed`.
- `packages/kernel/test/integration/box/box-checks-file.test.ts` compares the commands of `suite` with `box/checks.yaml`. A new step of `suite` that the box does not have needs a line there.
- `docs/bootstrap/02-spec-format.md`: `check-scope.yaml` and `quality/accepted.yaml` in the layout.

## Interfaces
- `check-scope.yaml` — file `.factory/check-scope.yaml`: `format: 1`, `documents`, `checks` and the optional `platform_tests`; no other key. `documents` is a list of `{ path, tests? }`: `path` is a file, or a folder with `/` at its end, and is used once; `tests` is a list of test files, and may be empty. `checks` is a list of `{ ids, starts }`: `ids` has at least one id `^[a-z0-9][a-z0-9.-]{0,39}$`, each used once in the file; `starts` is `always`, `code`, `tests` or a list of at least one start pattern. `platform_tests` is the path of a text file with one test file a line, `#` starting a comment line: the tests that the usual runs leave out because they need another platform.
- `start pattern` — a text of one of four forms: `a/b.ts` is that file; `a/b/` is every file under that folder; `**/name` is a file of that name in any folder, the root included; `**/*end` is a file whose name ends with `end`, in any folder. Hidden files and folders count like others, and upper and lower case differ. Any other `*` is refused.
- `ScopeTable` — the parsed table: `{ documents, checks, platformTests }`.
- `parseScopeTable` — `(text: string) => { readonly table: ScopeTable } | { readonly problems: readonly Problem[] }`, pure. `SCOPE_TABLE_INVALID` for each fault: not YAML, a wrong key, a wrong or repeated path or id, a path that is absolute or has a part `.` or `..`, a wrong pattern. The ids `secrets`, `emails`, `audit` and `gitleaks` accept `always` only.
- `ScopeChange` — `{ readonly path: string; readonly oldMode: string | undefined; readonly newMode: string | undefined }`: one entry of the diff. A mode is `undefined` on the side where the file is absent.
- `parseRawDiff` — `(output: string) => ScopeChange[] | undefined`, pure: the entries of `git diff --raw -z --no-renames`; `undefined` when one cannot be read. A renamed file is two entries.
- `alwaysCode` — `(change: ScopeChange) => string | undefined`, pure: why a file is code whatever the table says, else `undefined`. A mode other than `100644` on either side (a link, a submodule, an executable file); a control character in the path; the name `CLAUDE.md`, `AGENTS.md` or `SKILL.md` in any folder, whatever its case; a folder `.claude` or `playbooks` on the way; `.factory/rules/`; `.factory/check-scope.yaml`; the extension `.js`, `.jsx`, `.mjs`, `.cjs`, `.ts`, `.tsx`, `.mts` or `.cts`, whatever its case.
- `documentReaders` — `(path: string, files: readonly TreeFile[]) => { readonly tests: readonly string[] } | { readonly code: string }`, pure. A *file of the tests* has a folder `test` on its way or `.test.` in its name; a *test* has `.test.` in its name. A file of the tests reads the document when its text holds the name of the document and, when another file of the tree has the same name and the document is not at the root, also the name of the document's folder. When a file that is not a test does, the answer is `code` with its path; else `tests` holds the tests, sorted.
- `Scope` — `{ readonly kind: ScopeKind; readonly why: string; readonly files: readonly { path; kind; why }[]; readonly tests: readonly string[]; readonly checks: readonly { id; run: boolean; why }[]; readonly problems: readonly Problem[] }`. `ScopeKind` is `"document" | "tested-document" | "code"`.
- `decideScope` — `(input: { readonly tableText: string | undefined; readonly headTableText: string | undefined; readonly changes: readonly ScopeChange[] | undefined; readonly files: readonly TreeFile[] | undefined }) => Scope`, pure. `tableText` is the table of the base, `headTableText` the one of the head, `files` the tree of the head. The kind of the change is the highest of its files, in the order of `ScopeKind`.
- `kind of a file` — code when `alwaysCode` says so or when no entry of `documents` covers it. Among several entries the longest path wins. An entry with `tests` gives these tests, else `documentReaders` gives them. No test: `document`. At least one: `tested-document`. A test that is not a file of the head, or that `platform_tests` lists, makes the document code; so does a `platform_tests` file that is absent from the head.
- `whole scope` — kind `code` and every check of the table runs: the table of the base is absent or invalid (then `checks` is empty), the changes cannot be read or are none, the tree of the head cannot be read. `why` says which.
- `start of a check` — `always`: it runs. `code`: it runs when the change is code. `tests`: it runs unless the change is a `document`. A list: it runs when a changed file of any kind matches a pattern, or when a code file matches no pattern of any check of the table. A check that does not run has one of two fixed reasons, `only documents changed` when the change has no code file, else `no changed file starts it`.
- `scopeCheck` — `(scope: Scope, id: string) => { readonly run: boolean; readonly why: string }`, pure: the entry of `id`. An id that the table does not have runs.
- `scopeCommits` — `(root: string, base: string, head: string) => Promise<{ readonly base: string; readonly head: string } | { readonly problems: readonly Problem[] }>`, io, in `src/loop/check-scope.ts`: the two full commit ids. `SCOPE_COMMIT` when one is not a commit of the repository, or when `base` is not an ancestor of `head`.
- `readScope` — `(root: string, base: string, head: string) => Promise<{ readonly scope: Scope } | { readonly problems: readonly Problem[] }>`, io, in the same file. It reads git objects only, never a file on disk, with `readTree` for the tree of the head. The problems are those of `scopeCommits`.
- `fx check scope` — usage `fx check scope --base <commit> [--head <commit>] [--json]`; the head is `HEAD` by default. Text, each line through `oneLine`: `kind <kind> <why>`, then `test <path>` for each test when the kind is `tested-document`, then `check <id> run <why>` or `check <id> not-needed <why>` for each check in table order, then `<path>:<line> <CODE> <message>` for each problem. JSON: the `Scope`. Exit code 0; 1 when the scope has a problem; 2 on wrong usage, outside a project, or for `SCOPE_COMMIT`, with nothing on the standard output.
- `head table check` — when the change touches `.factory/check-scope.yaml` and the head has one, the problems of `parseScopeTable` on it are the `problems` of the scope. So a table that cannot be read never reaches `main` unseen.
- `ACCEPTED_LISTS` — constant of `src/check/accepted.ts`: `eslint-suppressions.json` (ESLint), `.knip-suppressions.json` (Knip) and `.jscpd-baseline.json` (jscpd), at the root of the repository. The kernel names them, so that no change can take one out of the comparison.
- `readAcceptedList` — `(path: string, text: string) => ReadonlyMap<string, number> | undefined`, pure: each accepted entry with its count, `undefined` when the text does not have the form of its tool. ESLint, `{ <file>: { <rule>: { count } } }`: entry `<file> <rule>`. Knip, `{ version: 1, suppressions: { <file>: { <kind>: { <name>: {} } } } }`, where a name may hold names in turn: one entry with count 1 for each empty map, its keys from the file down joined by one space. jscpd, `{ version: 2, fingerprints: { <fingerprint>: <count> } }`: entry `<fingerprint>`. A count is a whole number from 1.
- `accepted.yaml` — file `.factory/quality/accepted.yaml`: `format: 1` and `accept`, a list of `{ list: <path of ACCEPTED_LISTS>, entry: <entry>, count: <whole number from 1>, reason: <at least 10 characters once trimmed> }`; no other key, one entry per list and entry. A missing file gives no reason.
- `acceptedProblems` — `(input: { readonly base: AcceptedTexts; readonly head: AcceptedTexts; readonly reasons: string | undefined }) => { readonly problems: readonly Problem[]; readonly starts: readonly { path; entries: number }[]; readonly lists: number }`, pure. `AcceptedTexts` is a map from a path of `ACCEPTED_LISTS` to its text; `reasons` is the text of `accepted.yaml` of the head. A list that only the head has is a start: its entries need no reason. Codes: `ACCEPTED_LIST_INVALID`, `ACCEPTED_LIST_MISSING` (the base has the list and the head does not), `ACCEPTED_WITHOUT_REASON` (an entry whose count is higher than in the base, 0 when absent there, with no reason for exactly that count), `ACCEPTED_REASON_STALE` (a reason whose list does not hold the entry with exactly its count), `ACCEPTED_REASONS_INVALID`. A list of the base that cannot be read counts as empty.
- `readAccepted` — `(root: string, base: string, head: string) => Promise<ReturnType<typeof acceptedProblems> | { readonly commits: readonly Problem[] }>`, io, in `src/loop/accepted.ts`: the texts come from the two commits of `scopeCommits`. A list or a reasons file that is a link or a submodule is unreadable.
- `fx check accepted` — usage `fx check accepted --base <commit> [--head <commit>] [--json]`. Text, each line through `oneLine`: `<path>:<line> <CODE> <message>` per problem, `start <path> <n> entries` per start, then `<n> problems in <m> lists`. JSON: `{ "problems", "starts", "lists" }`. Exit code 0, 1 on any problem, 2 on wrong usage, outside a project, or for `SCOPE_COMMIT`.
- `notNeededStatus` — `(id: string, why: string) => BoxStatus`, pure, in `src/check/box-ci.ts`: `success`, context `factory-box/<id>`, description `not needed: <why>`.
- `gateStatus` — `(states: readonly BoxState[], main: string, notNeeded?: number) => BoxStatus`: `states` are those of the checks that ran. With `notNeeded` above 0 the two texts are `<n> checks passed, <k> not needed on main <m7>` and `<f> of <n> checks failed, <k> not needed on main <m7>`. Without it nothing changes.
- `scope of runBoxCi` — after the refusal rules and the cleaning of the work folder, `readScope(clone, main, sha)`. When it gives problems, every check runs. Each check that `scopeCheck` does not start gets `notNeededStatus` and is not run; a check that starts runs whole, `test-box` included. When no check of `checks` starts, there is no work clone and no install.
- `box_ci record` — an entry of `checks` for a check that was not needed is `{ "id", "state": "success", "not_needed": true }`; the others do not change. `install` is `null` when there was none, as today.

## Data changes
- New file `.factory/check-scope.yaml`, written by hand and reviewed like code. A project without it runs every check.
- New file `.factory/quality/accepted.yaml`, by hand.
- The record lines of `fx box ci` may hold `not_needed: true`. No line already written changes.

## Stories
### S-1 — Say with `fx check scope` which checks a change needs, from the table of the base commit
Component: kernel
Depends on: none
Interfaces: check-scope.yaml, start pattern, ScopeTable, parseScopeTable, ScopeChange, parseRawDiff, alwaysCode, documentReaders, Scope, decideScope, kind of a file, whole scope, start of a check, scopeCheck, scopeCommits, readScope, fx check scope, head table check
Predicted files:
- packages/kernel/src/check/check-scope.ts
- packages/kernel/src/loop/check-scope.ts
- packages/kernel/src/cli/commands/check.ts

### S-2 — Refuse with `fx check accepted` a list of accepted findings that grew without a reason
Component: kernel
Depends on: S-1
Interfaces: ACCEPTED_LISTS, readAcceptedList, accepted.yaml, acceptedProblems, readAccepted, fx check accepted, scopeCommits
Predicted files:
- packages/kernel/src/check/accepted.ts
- packages/kernel/src/loop/accepted.ts
- packages/kernel/src/cli/commands/check.ts

### S-3 — Let `fx box ci` run only the checks that the table gives
Component: kernel
Depends on: S-1
Interfaces: notNeededStatus, gateStatus, scope of runBoxCi, box_ci record, readScope, scopeCheck
Predicted files:
- packages/kernel/src/check/box-ci.ts
- packages/kernel/src/loop/box-ci.ts

## Decisions
- D-1 — The verdicts are pure functions on texts; the loop modules only read git objects (cites: CODE-004)
- D-2 — Everything unknown is code: only a listed document can make a check unneeded, and a failure to read never does (cites: CODE-002, ADR-0068)
- D-3 — The files that steer an agent are refused as documents by the kernel, not by the table, so that a line too wide in the table cannot let one pass (cites: ADR-0068)
- D-4 — The table comes from the base commit; the table of the head is only checked for its form (cites: ADR-0068)
- D-5 — The kernel has its own four pattern forms instead of `matchesGlob`. Measured on Node 26.14.0, macOS: `**` there leaves out hidden files (`.github/workflows/ci.yml` does not match `**/*.yml`) and `A.TS` matches `**/*.ts` (cites: CODE-002)
- D-6 — The tests that read a document are computed from the text of the tests; a table entry can replace the computed list, because tests write fixtures with the names of our specs and records (cites: TST-004, ADR-0068)
- D-7 — A helper or a fixture that names a document makes it code: finding the tests behind a helper needs the import graph, which reads the disk, and the box judges a commit it has not checked out (cites: ADR-0071)
- D-8 — `secrets`, `emails`, `audit` and `gitleaks` can only be `always`: a secret, a private address or an advisory does not depend on the kind of file. How much of the history gitleaks reads is the business of its step, not of the table (cites: ADR-0068)
- D-9 — A check without a line in the table runs, and a check that does not run says why in the output and in its status (cites: CODE-002)
- D-10 — The three lists of accepted findings are named by the kernel, and each tool keeps its own format, so that the tool itself reads its list in the sandbox without git (cites: ADR-0068)
- D-11 — A reason is tied to an exact count, like an entry of the `sast` baseline: it goes stale when the list changes, in either direction (cites: ADR-0068, CODE-002)
- D-12 — A list that the base does not have is a start and is printed as one; a list cannot be removed, only emptied, so a second start is refused (cites: ADR-0068)
- D-13 — A check that the box does not need is posted as `success` with its reason, because GitHub has no neutral commit status and a missing one would block (cites: ADR-0071)
- D-14 — The box asks for the scope after its refusal rules: a change of a workflow, of the scripts or of the install settings is refused before any check is left out (cites: ADR-0071, ADR-0068)
- D-15 — The box runs `test-box` whole for a document that a test reads: the command is a fixed text of `main`, and to add files to it would open it to the commit (cites: ADR-0071)

## Risks
- **A test that reads a document without holding its name is not found**: a folder listing or a name built at run time. A push on `main` runs every test and shows it after the merge. The request accepts this.
- **A `tests` list of the table can be wrong.** It replaces the computed list, so a missing test is not seen before the merge. It is reviewed, and the same push on `main` is the net.
- **A renamed file has a new entry** in the lists of ESLint and Knip, because these lists hold paths. It needs a reason. Rare, and cheap.
- **The form of an empty list is not tried** for Knip and jscpd. If a tool removes its file when nothing is left, `ACCEPTED_LIST_MISSING` refuses it, and the file is kept by hand with an empty map.
- **`readTree` reads the whole tree**, 37 MiB today, for each `fx check scope`. Above its limit the change is code.
- **S-2 and S-3 share no file.** S-2 waits for S-1 because both change `check.ts`.
