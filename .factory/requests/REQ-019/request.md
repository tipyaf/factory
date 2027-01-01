---
format: 1
id: REQ-019
type: improvement
title: Mutation debt, the rest and the equivalent mutants
wave: W2
components: [kernel]
rules: [TST-001, TST-004, TST-005]
---
## Need
The second part of the mutation-debt request of decision 3 of the W1 review (`docs/bootstrap/reviews/W1.md`, section 7, and the "Mutation debt" paragraph of section 6). REQ-018 takes the files the review names, in its order; this request takes "the rest", the files under 80 % on `main` at `77a3e19` that the review did not name or that lot 2.0 pushed under (REQ-018's Notes hold the measurement). It also records the equivalent mutants found while writing both requests: survivors no test can kill, which `pnpm mutation` counts against the score until `.factory/mutation/equivalent.yaml` names them (REQ-008/S-8). One of them is the twin of the mutant REQ-017/S-4 recorded, in `reachDispute` (`src/story/dispute.ts:200`).

## Scope
- Test-only stories (`kind: tests`, REQ-016/S-6) for `measure/mutation.ts`, `check/coverage.ts`, `check/forbidden.ts` with `story/scope.ts`, `spec/project.ts` with `spec/playbook.ts`, and `story/reach.ts`; each AC names, in its story's `Notes`, the file, line and mutants it kills.
- One test-only story that records the equivalent mutants listed below, with a test that ties each entry to its expression, as REQ-017/S-4 did.

## Out of scope
- Any change to the code, and `story/prompts.ts` (question 1 of the specs PR).
- Mutants that differ only on input their callers never give (an invalid target, a diff whose hunk counts are wrong, a carriage return inside a line): left with a reason in each story's `Notes`, neither tested nor recorded as equivalent.

## Stories
- S-1 — The equivalents file is validated and matched exactly
- S-2 — Template titles are scanned like the source they come from
- S-3 — Diff hunks and writable globs are matched exactly
- S-4 — The project and playbook files are checked exactly
- S-5 — Failure places are read from ESLint and compiler output
- S-6 — The equivalent mutants are recorded

## Notes
Runs after REQ-018 (lot 2.0's order: each request merged before the next). S-1 to S-5 do not depend on each other. S-6 depends on all of them and on REQ-018's stories: an entry of `.factory/mutation/equivalent.yaml` matched every surviving mutant with the same file, line, mutator and replacement (`scoreMutants`; since REQ-049/S-7 it exempts one mutant, found by the text of its line), and some equivalent mutants share that key with a mutant an AC kills (marked "twin" below). Recorded before the twin is killed, the entry would hide a mutant a test can kill.

**Candidate equivalent mutants** (61 survivors under 53 entries, on `main` at `77a3e19`; the reasons are argued in the `Notes` of the story that covers each file, REQ-018's included):

| File (`packages/kernel/src/`) | Line | Mutator → replacement | Why no test can tell |
|---|---|---|---|
| `story/dispute.ts` | 200 | `StringLiteral` → `"Stryker was here!"` | twin of line 252 (REQ-017/S-4) in `reachDispute`: neither text holds a test title |
| `gate/run.ts` | 65 | `LogicalOperator` ×2, `ConditionalExpression` → `false` (3 of 4; twin) | a story that parses has a summary; no project or no component reads as no component |
| `gate/run.ts` | 73 | `OptionalChaining` `summary.criteria`, `ArrayDeclaration` | `summary` is defined there |
| `gate/run.ts` | 92 | `StringLiteral` → `"Stryker was here!"` | every problem of `checkProjectSpecs` has a path |
| `gate/run.ts` | 101, 102, 120, 121 | `ArrayDeclaration` → `["Stryker was here"]` | names no file; fingerprints skip missing files |
| `gate/run.ts` | 111 | `StringLiteral` → `"Stryker was here!"` | neither text has front matter |
| `gate/run.ts` | 112 | `StringLiteral` → `` `` `` | only the summary's unused `id` depends on the file name |
| `gate/verdict.ts` | 30 | `BlockStatement` → `{}` | `data` stays undefined, not a mapping either |
| `gate/verdict.ts` | 41, 57 | `ConditionalExpression` → `true` (1 of 3 each; twin) | a number or a text has no `id` property either |
| `gate/verdict.ts` | 65 | `StringLiteral` → `"Stryker was here!"` | `split` always gives a first element |
| `gate/override.ts` | 21 | `StringLiteral` → `"Stryker was here!"` (both) | with four arguments none is missing |
| `story/config.ts` | 58 | `ArrayDeclaration` | a text as first repository has no `main_branch` either |
| `story/config.ts` | 100 | `BlockStatement` → `{}` | the `catch` returns nothing either way |
| `story/config.ts` | 120 | `ConditionalExpression` → `true` | `includes` is false for a value that is not a text |
| `story/config.ts` | 144 | `ConditionalExpression` → `true` (1 of 2; twin) | `Number.isFinite` is false for a value that is not a number |
| `story/run.ts` | 9 | `EqualityOperator` → `green <= red` | red and green subjects never share an index |
| `story/run.ts` | 20, 28 | `ArrayDeclaration` | a text has no `message` and no `id` |
| `story/run.ts` | 34 | `ConditionalExpression` → `true` | answer records always have an `id` |
| `story/review.ts` | 68 | `LogicalOperator` ×3, `ConditionalExpression` → `false` (4 of 5; twin) | every case they change already pushed a problem |
| `story/review.ts` | 86 | `BlockStatement` → `{}` | `data` stays undefined, not a mapping either |
| `story/review.ts` | 104, 171 | `ArrayDeclaration` | a text has no `severity` and no `class` |
| `story/review.ts` | 108, 161 | `ConditionalExpression` → `true` | an undefined finding only comes with problems; `includes(undefined)` is false |
| `story/scope.ts` | 16, 22 | `ConditionalExpression` → `false` | `matchesWritable` matches a path equal to its glob |
| `story/scope.ts` | 24 | `EqualityOperator` → `index <= glob.length` | the extra character is `""`, which adds nothing |
| `story/reach.ts` | 24 | `Regex` → `… error TS\d/` | the pattern has no end anchor |
| `story/reach.ts` | 44 (both), 49, 55 (both) | `StringLiteral` → `"Stryker was here!"` | a capture group of a match is never undefined |
| `story/reach.ts` | 52 | `StringLiteral` → `"Stryker was here!"` | neither text is an ESLint message |
| `story/reach.ts` | 53 | `MethodExpression` → `text` (1 of 2; twin) | a line of white space only fails `!/^\s/` either way |
| `check/coverage.ts` | 25, 46 | `EqualityOperator` → `i <= source.length` | the extra character is `""`, which matches no case |
| `check/coverage.ts` | 84 | `MethodExpression` → `title` | the prefix pattern is anchored and the next character is `$` |
| `spec/playbook.ts` | 32 | `ConditionalExpression` → `true` | `includes` is false for a value that is not a text |
| `spec/project.ts` | 15, 19 | `ObjectLiteral` → `{}`, `OptionalChaining` → `error.linePos[0]` | `yaml` keeps a line counter of its own for pretty errors, so every parse error has a position |
| `spec/project.ts` | 21, 52 | `BooleanLiteral` → `false` | a map comes back as a node, a scalar is not a map either way |
| `spec/project.ts` | 45 | `ConditionalExpression` → `true` | a value that is not a text never reads as `L0` to `L4` |

The table's exact replacements and the expression each line holds are in S-6's `Notes`.

**Cost.** 6 test-author runs at 1.0 to 1.8 USD, S-6 the longest (53 entries and their expressions), about 9 USD with one retry in three, under the 40 USD request cap.
