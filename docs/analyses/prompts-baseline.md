# Baseline of the agents' prompt texts

Purpose: a data-only baseline of every fixed text piece the kernel emits into an agent prompt, so lot 2.2 (REQ-021, moving the prompt texts out of `packages/kernel/src/story/prompts.ts` into playbook files) can be checked afterwards for lost or changed text. Data only; no recommendation.

As of `b0b8381` (2026-12-12), the `origin/main` commit this file was extracted from. All paths are relative to the repo root. Every `file:line` was read directly; every sha256 was computed by the script in the appendix and cross-checked with `shasum -a 256`.

## How this baseline was made

Search for prompt-building files in `packages/kernel/src/**` (commands, run from `packages/kernel`):

```text
grep -rln "prompt" src --include="*.ts"          # 11 files mention "prompt"
grep -rn "redPrompt\|disputePrompt\|reviewPrompt\|fixRedPrompt\|diagnosisPrompt\|verdictPrompt\|greenPrompt\|findingLines\|factSections\|answerSection" src test --include="*.ts"
grep -rn "loadPlaybook\|playbook(" src --include="*.ts"
grep -rn "greenPrompt\|runAgent\|runAgentWithRetry" src --include="*.ts"
```

Result: the only `src/**` files that build agent-prompt text are `src/story/prompts.ts` and `src/story/green.ts` (`greenPrompt`). Every other file that mentions "prompt" only imports a prompt function and forwards it to `runAgent`/`runAgentWithRetry` (`src/loop/{red,arbitrate,review,fix,diagnose,green,agent}.ts`, `src/cli/commands/gate.ts`) or builds engine flags/permission rules, not instruction text (`src/engine/claude-code.ts`, `src/engine/engine.ts`). The list of how each was checked is in the appendix.

Extraction: each string literal and template literal of the two files was walked with the TypeScript compiler API (TypeScript 6.0.3, `createSourceFile`), attributed to its enclosing top-level declaration, and hashed. Definition used here:

- A **fixed text piece** is a string literal or template literal a function emits as prompt text. It is quoted in full below (TypeScript-decoded value; for a template with substitutions the `${expression}` is shown inline as written).
- Its **sha256** is the SHA-256 of the UTF-8 bytes of that exact string. For a template, the hash covers the whole literal including the `${...}` placeholders, so a piece that interpolates is pinned as a unit and its **variable parts** are listed separately.
- Pieces are listed per function in source order; each line is `L<line> <sha256>` followed by the exact text on the next line(s). Fences use four backticks because some pieces are themselves ` ``` ` fences.

Excluded deliberately (not emitted prompt text): import specifiers; literals in type position (e.g. the `Pick<Problem, "code" | "message">` keys); control values that are compared but never emitted (`"tests"`, `"kind"`, `"ac-verifiable"`, `"passed"`); the empty-string blank-line separators (every blank line in an output is an empty string, sha256 `e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855`, the SHA-256 of the empty string — positions are between the listed pieces); the `lines.join("\n") + "\n"` join separators and trailing newlines (sha256 of `\n` is `01ba4719c80b6fe911b091a7c05124b64eeece964e09c058ef8f9805daca546b`, see appendix); and the data-formatting helpers of `green.ts` that do not build prompt text (`readProfileChecks`, `ruleCommand`, the `green.ts` `problemLines`, `greenWritablePaths`, `storyTestsPass`, `checkProblems`).

## How a prompt reaches an agent

Two channels, both assembled in `src/engine/claude-code.ts` `buildInvocation` (`:53`):

- **User prompt** — the text a prompt function below returns; sent as the engine `stdin` (`claude-code.ts:81`).
- **System prompt** — the agent playbook body, a markdown file under `packages/kernel/playbooks/`, sent via `--append-system-prompt` (`claude-code.ts:72-73`). Loaded by `loadPlaybook` (`src/loop/red.ts:32`, path `../../playbooks/${name}.md` at `:26`).

Playbook files present at `b0b8381` (the destination lot 2.2 moves text into; their own text is not part of this baseline, which covers the prompt functions):

| File | Lines | Loaded for |
| --- | --- | --- |
| `playbooks/developer.md` | 58 | `loadPlaybook("developer", …)` — `src/loop/green.ts:85` |
| `playbooks/test-author.md` | 54 | `loadPlaybook("test-author", …)` — `src/loop/red.ts:136`, `src/loop/fix.ts:147`, `src/loop/arbitrate.ts:53` |
| `playbooks/reviewer.md` | 41 | `loadPlaybook("reviewer", …)` — `src/loop/review.ts:88` |
| `playbooks/verifier.md` | 37 | `loadPlaybook("verifier", …)` — `src/loop/diagnose.ts:25`, `src/cli/commands/gate.ts:124` |
| `playbooks/spec-writer.md` | 48 | no `src/**` loader found (searched `grep -rn "spec-writer" src`); referenced only by tests |

## `src/story/prompts.ts` — exported symbols

All 17 exports, in file order. The seven `…PromptInput`/`…Runner`/`…Answer` interfaces carry no text (they are input shapes) and are listed without pieces.

| Symbol | Kind | file:line |
| --- | --- | --- |
| `PromptRunner` | interface | `src/story/prompts.ts:6` |
| `PromptAnswer` | interface | `src/story/prompts.ts:31` |
| `RedPromptInput` | interface | `src/story/prompts.ts:43` |
| `DisputePromptInput` | interface | `src/story/prompts.ts:97` |
| `ReviewPromptInput` | interface | `src/story/prompts.ts:148` |
| `FixRedPromptInput` | interface | `src/story/prompts.ts:198` |
| `DiagnosisPromptInput` | interface | `src/story/prompts.ts:236` |
| `VerdictPromptInput` | interface | `src/story/prompts.ts:269` |

### `factSections` — `src/story/prompts.ts:12`

- **Used by / agent & step:** shared section builder (`## Project layout`, `## Test commands`); no single agent — called by redPrompt, disputePrompt, reviewPrompt, fixRedPrompt and greenPrompt
- **Caller:** inside prompts.ts at `:84`, `:141`, `:175`, `:229`; `src/story/green.ts:78`
- **Variable parts interpolated:** `${component}`, `${runner.name}`, `${runner.command}` (with its `{files}` replaced by `<test files>`)
- **Fixed text pieces:**

````text
L17 adc2993164c4f242d197c07fe6d6b4bb8749dec7270c06c1eb1b970896c4fc5b
## Project layout
L19 cb9bfd7a949e58af4e234bba80f1f10b05bad9482abc7a8c126496a770028955
- Component: ${component}
L20 4fcf10ce141bb9c032e237b91c83a08010d8c8aa0245dbc38fbc4b21376467ba
- Source folder: ${component}/src/
L21 1523b2c7f7d9f339b65326ef92f102be8712fb3bdc1a26386eb602ff46b8df55
- Unit tests: ${component}/test/unit/
L22 7377420fce4e343da9ba8dc13b23201e7442d0f424527ce6021cc329654d890f
- Integration tests: ${component}/test/integration/
L26 5468d6e3e1a8a7f2d695bfa96d5aca70051377e6b9cf726a7190cf4005d8f2f2
## Test commands
L26 e44a770cc7459f0dfb7a82d68c3427733621be1ab33feedcef404952903181ba
${runner.name}: ${runner.command.replaceAll("{files}", "<test files>")}
L26 12d6b80805363d374f3ec994dfa1db4b82437fd982ce8b47888ba4d84b244678
{files}
L26 371e0f43fe745c9fc43e8d214ceb3bb6125f15c0e199834a12a89fafb744e9f3
<test files>
````

### `answerSection` — `src/story/prompts.ts:38`

- **Used by / agent & step:** shared section builder (`## Answers to your questions`); no single agent — called by redPrompt and greenPrompt
- **Caller:** inside prompts.ts at `:86`; `src/story/green.ts:83`
- **Variable parts interpolated:** `${item.id}`, `${item.question}`, `${item.text}`
- **Fixed text pieces:**

````text
L40 f5604f9033154bfa7b96f571c182726bba023d5934fdac916dfdb33b03e7cfd2
## Answers to your questions
L40 c27a760ce271fe53890ed4b4a0b04d84d465fbdedb2412ab14412d6d7c7f6eb6
### ${item.id}
L40 6f0c5cffa900774023d6ad984ed5e5831a5ce20d9d0ce9062f2404b9f103f892
Question: ${item.question.trim()}
L40 a50ba646d46fe7374ed2386e549b70623367fb8f6115a558bd7e8400580e92a8
Answer: ${item.text.trim()}
````

### `redPrompt` — `src/story/prompts.ts:70`

- **Used by / agent & step:** test-author agent, **red** step (REQ-004/S-3)
- **Caller:** `src/loop/red.ts:148` (redStep)
- **Variable parts interpolated:** `${input.target}`, `${input.testDir}`, `${input.writableFiles}`, `${input.storyPath}`, `${input.storyText}`, `${rule.id}`, `${rule.text}`, `${input.component}`, `${input.runners}`, `${input.budget}`, `${path}` (helpers), `${item.code}`/`${item.message}` (problems, via problemLines), `${item.id}`/`${item.question}`/`${item.text}` (answers); `input.kind` selects the tests-only opening (control)
- **Fixed text pieces:**

````text
L74 4c3e73162910adba4eb745311d29ad826003d7f09653e59eb896222c692d8315
Write the tests of story ${input.target}. The tests prove behaviour the current code already has, so each must pass on the current code. You may only change files under ${input.testDir}/${(input.writableFiles ?? []).length > 0 ? ` and these predicted files: ${(input.writableFiles ?? []).join(", ")}` : ""}.
L74 7514d4d661488832df55f9f85b0ef863b356bd2eae0e9a2988590b5385e2d457
 and these predicted files: ${(input.writableFiles ?? []).join(", ")}
L74 0a07f659461970d8d8dcefe4fff96a1745599810dc7d47391e95c803b7b2072c
, 
L75 9de21ee42431d6d32c395f19eaa23b36bef0e79bb31034460325b00a8280fbbe
Write the failing tests of story ${input.target}. You may only change files under ${input.testDir}/.
L77 02fd98c85de8f6408a516023676164568683c57b004565d10d0827805774a6bc
## Story (${input.storyPath})
L81 b66542635d2ad70de4ec8139e147d08ed26bde020bb9540555f55b7612efdeb2
## Rules
L83 b1942d10f097bd43fe9705cde591ad30d0cbafdabd4ec8e943cfee973f750866
### ${rule.id}
L85 1499d7a42a07640b77617785e0b4f6acbba8ebd714faf0f3287720f901060bcd
## Test budget
L85 a67b35f7af200ad8818be02c6ae77fc92d8da187b60f5fede307e3ae29e3e051
At most ${String(input.budget)} tests per AC.
L87 f1daa97724eb8ba4cc3074a47d11f17ac115933f65346f18cd13b9686b3433a2
## Existing test helpers
L87 552e423045fcbd949252397b4bee754f0b8f99b1bbbe41edc9b25dbfc81b146a
(none)
L87 05ae8b254411f12a05b19b8b3a8153893ed5a6a51c3bb6dc2bf225ba3712bbaa
- ${path}
L89 26ddd27be5d56ac104b8cc2e036c2e935e916a6d8791b1d7ac670bf40a81f7c2
## The previous attempt failed the red gate
L92 99de0f88ebfa2ea1987dd4132e336d5c3d86003ec71fa424c9f3fe8ac476cbbb
## The previous attempt failed the check: question file
````

### `disputePrompt` — `src/story/prompts.ts:118`

- **Used by / agent & step:** test-author agent, **arbitrate** step (REQ-009/S-5)
- **Caller:** `src/loop/arbitrate.ts:61` (arbitrateStep)
- **Variable parts interpolated:** `${input.target}`, `${String(input.n)}`, `${input.testDir}`, `${dispute.test}`, `${dispute.title}`, `${dispute.criterion}`, `${dispute.claim}`, `${dispute.evidence}`, `${input.storyPath}`, `${input.storyText}`, `${rule.id}`, `${rule.text}`, `${input.component}`, `${input.runners}`, `${item.code}`/`${item.message}` (problems)
- **Fixed text pieces:**

````text
L121 7db03f5db7253e61ec62b933fe40b0d4abf7695f17b7d7a08718e28dc59752a1
The developer disputed a test of story ${input.target}: rule on dispute ${String(input.n)}.
L122 0c9c9e09c13662d2880df70cbc050f051197084552738421f2df2cc93df1593a
Write `.fx/ruling.yaml` with `format: 1`, `verdict` (`accepted` or `rejected`) and `reason`.
L123 196f0a7c527f8f112cb518945e59236b66643a3206d43e44edbb803e7aeedc5f
- `accepted`: the test is wrong; fix it. You may only change files under ${input.testDir}/ and the fixed test must still fail for the right reason.
L124 965013e5b27a4d4154a42aa5ffdf8271963cc555d3addd6a8c315a221fda9235
- `rejected`: the test matches its criterion; change no file.
L126 d7adc7cbcf16b99ab37345881d9f794e98bccc2be2807a2106a1f5c17501c8ff
## The dispute
L128 83a3141b0e9fdd970e068be8da1a1940acb4275f8edcd82bce8ced5f0d297048
- Test: ${dispute.test}
L129 c0df8ac8b4b5f84094b86617d1c3c5f1e21632248eb31d3567dba148260953c8
- Title: ${dispute.title}
L130 693774ec562163f0019245663771ff8265e989aa716a50c7a12d9d063af08860
- Criterion: ${dispute.criterion}
L131 a5945bf7855975aafe9a395e126adc721a04e99d19aab915659ab511ba4263a8
- Claim: ${dispute.claim}
L132 2b23600fbb31bf6c2cf26629ddf74481e58b724d0ad47efeb7ed9d23bb368cf4
- Evidence: ${dispute.evidence}
L134 02fd98c85de8f6408a516023676164568683c57b004565d10d0827805774a6bc
## Story (${input.storyPath})
L138 b66542635d2ad70de4ec8139e147d08ed26bde020bb9540555f55b7612efdeb2
## Rules
L140 b1942d10f097bd43fe9705cde591ad30d0cbafdabd4ec8e943cfee973f750866
### ${rule.id}
L143 cb45759a6530753f267045e18a4f031da0ea0f952c78ce055748033707ab1272
## The previous ruling was refused
````

### `reviewPrompt` — `src/story/prompts.ts:164`

- **Used by / agent & step:** reviewer agent, **review** step (REQ-011/S-3)
- **Caller:** `src/loop/review.ts:96` (reviewStep)
- **Variable parts interpolated:** `${input.target}`, `${input.storyPath}`, `${input.storyText}`, `${rule.id}`, `${rule.text}`, `${input.component}`, `${input.runners}`, the diff (tail-cut at `DIFF_LIMIT` = 12000, `:176`), `${item.code}`/`${item.message}` (problems)
- **Fixed text pieces:**

````text
L166 60974be26e01352fb92767ada613b6af10619808289cce80b7727618483afb80
Review the work of story ${input.target}. Write at most 8 proven findings in `.fx/review.yaml`; change no other file.
L168 02fd98c85de8f6408a516023676164568683c57b004565d10d0827805774a6bc
## Story (${input.storyPath})
L172 b66542635d2ad70de4ec8139e147d08ed26bde020bb9540555f55b7612efdeb2
## Rules
L174 b1942d10f097bd43fe9705cde591ad30d0cbafdabd4ec8e943cfee973f750866
### ${rule.id}
L176 3382f1edff7bcaa59e6d595f67671aeb7b1e1cb7b1e3dfaf90ff73daf6560b3b
## Diff of the story branch
L176 5b12ed2ca49281bce4615fd595a6df67e7f37474c765056e4b44c78b7171b0d9
```diff
L176 f1b901847390b0ed7e374e7c1e464ec17b46a427c487a5ad6cbd2906405083d5
```
L178 69e3cce97bf95cecd42a7342cf9346f668b42f869aba651e2bd2b0a38fbd5968
## The previous review file was refused
````

### `findingLines` — `src/story/prompts.ts:184`

- **Used by / agent & step:** shared finding-block builder; no single agent — called by fixRedPrompt and greenPrompt
- **Caller:** inside prompts.ts at `:220`; `src/story/green.ts:84`
- **Variable parts interpolated:** `${String(index + 1)}`, `${item.title}`, `${item.criterion}`, `${item.proof.command}`, the proof output (tail-cut, `:193`)
- **Fixed text pieces:**

````text
L187 175b219a4ec42629f0b7c81e5f96f2fc05227a48b9c3e583d2251d726090f78e
### Finding ${String(index + 1)}: ${item.title}
L189 4282063f9ea9298db4da31612c372c1479b3fd0e1de71331d584091f6bae4055
- Criterion: ${item.criterion ?? "(none)"}
L189 552e423045fcbd949252397b4bee754f0b8f99b1bbbe41edc9b25dbfc81b146a
(none)
L190 84c09d32073138c4ed43cd26bbd0f1ac5fc8c3c06867db8ef01beb5d3d8fd8ba
- Proof command: ${item.proof.command}
L192 b4a313791c1fbca2c1410d1d5b1190af4087723ec1b6c1c4ba776298d6dd6228
```text
L194 f1b901847390b0ed7e374e7c1e464ec17b46a427c487a5ad6cbd2906405083d5
```
````

### `fixRedPrompt` — `src/story/prompts.ts:212`

- **Used by / agent & step:** test-author agent, **review_red** step (fix round, REQ-011/S-4)
- **Caller:** `src/loop/fix.ts:155` (fixStep)
- **Variable parts interpolated:** `${folder}` (testDir, else `${input.component}/test`, else "the test folder"), `${input.target}`, the findings (via findingLines), `${input.storyPath}`, `${input.storyText}`, `${rule.id}`, `${rule.text}`, `${input.component}`, `${input.runners}`, `${item.code}`/`${item.message}` (problems)
- **Fixed text pieces:**

````text
L213 7122a7ab2a0ba0a7335e0d7309485e311aaa8ed145068f4fa3f0d48321ee48f1
the test folder
L213 cc4b2e9c267b893c6ac2c44f59f1c0943fcac86a2dfcb7fc84b39c64bfb6fa12
${input.component}/test
L215 80fd5a586d15bc54e9cf478189f3839e5022f2adcb0a0099dc2519cf195ab8e0
Write failing tests that prove the review findings of story ${input.target}. You may only change files under ${folder}/.
L216 39e972c18adeb383e5fb7a920051366040bd4f1148af88cf98f5750a9e3cc53f
Each test title must start with the full ID of the finding's criterion and must fail now.
L217 8b73f2c136254ac1ce9790db28fcdf3a7253125fa1b7697ad1ea4f90081962fa
Only for a test gap, where the code is right but the tests miss it (a surviving mutant, a missing test), the tests pass now and the finding's proof command must succeed once they exist.
L219 bd202bcdef8ddef42892c4f51724ce893ea23b1d9572ed32e00e1bffd4c17460
## Findings to prove
L222 02fd98c85de8f6408a516023676164568683c57b004565d10d0827805774a6bc
## Story (${input.storyPath})
L226 b66542635d2ad70de4ec8139e147d08ed26bde020bb9540555f55b7612efdeb2
## Rules
L228 b1942d10f097bd43fe9705cde591ad30d0cbafdabd4ec8e943cfee973f750866
### ${rule.id}
L231 26ddd27be5d56ac104b8cc2e036c2e935e916a6d8791b1d7ac670bf40a81f7c2
## The previous attempt failed the red gate
````

### `diagnosisPrompt` — `src/story/prompts.ts:246`

- **Used by / agent & step:** verifier agent, **diagnose** step (REQ-012/S-4)
- **Caller:** `src/loop/diagnose.ts:27` (diagnose, called from appendDefect `:43`)
- **Variable parts interpolated:** `${input.target}`, `${input.kind}`, `${input.storyPath}`, `${input.storyText}`, `${item.code}`/`${item.message}` (problems), the check output (tail-cut, `:265`)
- **Fixed text pieces:**

````text
L248 3212a0260872707e8cea3547f12e74a1ea55923cd69e03255b583d4c6b514a66
Story ${input.target} is about to stop on a `${input.kind}` defect. Diagnose why, independently of the producer, and write `.fx/diagnosis.yaml`; change no other file.
L250 26e24e29bb736603b7fe2879756fbf74f74dcf4930a8ed702771f3f41b6db0c7
The file is a YAML mapping with exactly these keys:
L252 0452d4e6f1b0ff00cf3c6cb189eac34722300723d28ab6b94a18d8fda545d8d2
- `format`: 1
L253 b4f8b188fa4d7144c18adcdda78a833410136f27b58e052d010e1a177418b797
- `cause`: one of `test`, `code`, `spec`, `environment`
L254 15b63acd7b3ee8c832b3c69a9d4bc3f69df393ee1f1450643aac06b9ce863065
- `summary`: what went wrong, in a non-empty text
L255 2363655cfdc5bc7e8c7b2b71bb633faef2df858dec1f593e861c6a9afb34264e
- `recommendation`: what the human should do first, in a non-empty text
L257 02fd98c85de8f6408a516023676164568683c57b004565d10d0827805774a6bc
## Story (${input.storyPath})
L261 c08b914a39e6560075a0ffb2de2ef49e1b06b65d80509748eac02d6485c17aff
## Defect: ${input.kind}
L265 1ea2382f925487f3d88f8d57bebc550209b3370b3d0d717b36675584101fc5c1
## Last check output
L265 b4a313791c1fbca2c1410d1d5b1190af4087723ec1b6c1c4ba776298d6dd6228
```text
L265 f1b901847390b0ed7e374e7c1e464ec17b46a427c487a5ad6cbd2906405083d5
```
````

### `verdictPrompt` — `src/story/prompts.ts:304`

- **Used by / agent & step:** verifier agent, **verify** step (gate layer 3, REQ-012/S-5)
- **Caller:** `src/cli/commands/gate.ts:128` (verify, called from recordGate `:154`; reached by `fx gate <stage>` and `fx spec amend` via `src/loop/amend.ts:86`)
- **Variable parts interpolated:** `${input.target}`, `${item}` (items), `${input.storyPath}`, `${rule.id}`, `${rule.text}`, `${input.checklistText}`; `isTestsStory(input.storyText)` selects the rule block (control)
- **Fixed text pieces:**

````text
L306 4878187165fc64cba85791dfa1728a3e16c96f8826577847f303fd744b8e1c69
Judge the semantic items of the gate of story ${input.target}, independently of the producer, and write `.fx/verdict.yaml`; change no other file.
L308 3793578fafeec0e47761d3e1b3e409e3568f3aa3425a32862901d47e67cab312
The file is a YAML mapping with `format: 1` and `items`, a list with one entry per item below, each with:
L310 7971fccc4d233148377fc5602c6370bea5d9b5c8cfdf3921959e8b0d3459e279
- `id`: the item
L311 6eeb561e1d38979f355e4137c174ac412f328b305b4a93ea6494d45bbb6f834c
- `verdict`: `pass` or `refuse`
L312 372e8e6768fb0d0c36b3e4961db2846497f547d6107ee6fde25a371b0798be26
- `reason`: a non-empty text, required when the verdict is `refuse`
L314 f6eb8c3db524f175ecf25b287323165cc9623245c16090b748870ebb08fba67c
## Items to judge
L316 cb6a3afe60d5b1e7bd5bf23208125ab7ea288ea8d75ecfb64f28b74db4885d6b
- ${item}
L319 02fd98c85de8f6408a516023676164568683c57b004565d10d0827805774a6bc
## Story (${input.storyPath})
L323 b66542635d2ad70de4ec8139e147d08ed26bde020bb9540555f55b7612efdeb2
## Rules
L325 b1942d10f097bd43fe9705cde591ad30d0cbafdabd4ec8e943cfee973f750866
### ${rule.id}
L326 106278a3bebdd27c18f5a28464440ea8fc2502d7c3d516531a7adc04f09e64e6
## Checklist
L326 8f8e0b1e2de94ab6346f8c33cb1a442a1b6209fe8a34e5a3a38d2b2209a84fc6
```yaml
L326 f1b901847390b0ed7e374e7c1e464ec17b46a427c487a5ad6cbd2906405083d5
```
````

## `src/story/prompts.ts` — internal symbols that emit fixed text

Not exported, but they contribute fixed text to the prompts above, so they are baselined too.

### `problemLines` — `src/story/prompts.ts:65` (internal)

- Emits one `- code message` line per problem; called at `:89`, `:92`, `:143`, `:178`, `:231`, `:263`.
- Variable parts: `${item.code}`, `${item.message}`.

````text
L66 5343fd067e3eddd193fd96f6fb3521582ccd8b171ea74fccc02c25a24f4f48ec
- ${item.code} ${item.message}
````

### `DIFF_LIMIT` — `src/story/prompts.ts:161` (internal)

- Numeric constant `12_000`; no text. It is the character limit `reviewPrompt` tail-cuts the diff to (`:176`).

### `HOLD_ON_CURRENT_CODE_LINES` — `src/story/prompts.ts:278` (internal)

- A fixed rule block emitted by `verdictPrompt` (`:318`) when the story is `kind: tests` and `ac-verifiable` is judged. No variable parts.

````text
L279 4ae6ab06232ea7d2908ddb30f252b3115eba6cc79faff52d0fdb9878dc0e010c
## Rule `hold-on-current-code` for `ac-verifiable`
L281 9d4a80f14a5b340499a5a572cc72e43bd563d212a602413aeb066359ae8fbde7
This story has `kind: tests`: its tests prove behaviour the current code already has. Every AC must hold on the current code. Refuse `ac-verifiable`, naming the AC and why:
L283 a8fbc8b5619c14377a85a529b5b31c79d3d682d4f366db87aa3a4dd07dd8f366
- for an AC that does not hold on the current code;
L284 3a32e8c82c508dfdfa18f68f5ad4b708cf07e0168bb7bf045a75f0733127d402
- for a story whose `Notes` do not say, for each AC, which code gives the behaviour today and why no test names the AC yet.
````

### `FAIL_BEFORE_CODE_LINES` — `src/story/prompts.ts:288` (internal)

- The other fixed rule block, emitted by `verdictPrompt` (`:318`) for a normal story when `ac-verifiable` is judged. No variable parts.

````text
L289 be71d5a164d90913d276bb9e3369313b84feb5b9910179aee51883a65954e804
## Rule `fail-before-code` for `ac-verifiable`
L291 ebb0c2782ad711b82bda8901c0c6ea6844f219aaec471ad7b635a7534f6d3045
Every AC must fail once the stories in its `depends_on` (stories of the same request) have landed and before the story's own code exists. Refuse `ac-verifiable`, naming the AC and why:
L293 680875cb2aff1fc7dccd9b4d914f8fbd84663063a44586258480f3ed2b5d06fa
- for an AC that can hold before the story's code exists;
L294 66da42b29fb48c4b7780407226bb0908091eb7674f16f4682993dec83f19ef9e
- for a story whose `Notes` do not say, under "How each AC fails today", how each AC fails on the current code.
````

### `isTestsStory` — `src/story/prompts.ts:298` (internal)

- Control only (parses the story text and reads its `kind`); emits no text. Its literals (`"kind"`, `"tests"`) are excluded.

## `src/story/green.ts` — the other prompt-building file

### `greenPrompt` — `src/story/green.ts:67`

- **Used by / agent & step:** developer agent, **green** step (REQ-004/S-5) and **review_fixed** step (fix round).
- **Caller:** `src/loop/green.ts:95` (developerStep; step `"green"` or `"review_fixed"`, the latter from `src/loop/fix.ts:124` and `:175`).
- **Variable parts interpolated:** `${input.target}`, `${input.srcDir}`, `${input.testDir}`, `${input.predictedFiles}` (and `${path}`), `${input.storyPath}`, `${input.storyText}`, `${rule.id}`, `${rule.text}`, `${input.component}`, `${input.runners}`, the failing-tests output and each failed-check output (tail-cut via `block`/`tail`), `${input.answers}`, the findings (via findingLines), `${String(input.ruling.n)}`, `${input.ruling.verdict}`, `${input.ruling.reason}`.
- **Fixed text pieces:**

````text
L69 fcba113b12aa77ddf824406890c53b6201c7a7715f61d0baf0c271cd95011bcd
Make the failing tests of story ${input.target} pass. You may change files under ${input.srcDir}/; the predicted files outside it may also be changed; the tests under ${input.testDir}/ are read-only.
L71 02fd98c85de8f6408a516023676164568683c57b004565d10d0827805774a6bc
## Story (${input.storyPath})
L75 b66542635d2ad70de4ec8139e147d08ed26bde020bb9540555f55b7612efdeb2
## Rules
L77 b1942d10f097bd43fe9705cde591ad30d0cbafdabd4ec8e943cfee973f750866
### ${rule.id}
L79 d8e3b39e3bfab2198fb0f4fa06833216debb5f045aca9996c2b306d19ca9b33a
## Predicted files
L79 552e423045fcbd949252397b4bee754f0b8f99b1bbbe41edc9b25dbfc81b146a
(none)
L79 05ae8b254411f12a05b19b8b3a8153893ed5a6a51c3bb6dc2bf225ba3712bbaa
- ${path}
L81 ea107e4abd45134f2b11732e3eef653c80d0c3570057e413d9d6ab371be4d8ed
## Ruling on your dispute
L81 4ce698096c0a0c797a1919fe83de0ba7f60aa0cb05d9453da45978545537b5c8
Dispute ${String(input.ruling.n)} was ${input.ruling.verdict}.
L84 df593fdd04ecbd3f6c1b421a87cfc03ffa123a70b3a24d13bc30a66bb8857602
## Review findings to fix
L86 ea7fc93122e4bb631039448981ace2c1c8a35980a382bdd5a3b4510c7acfce88
## Failing story tests
L86 ef433617a75235caa11243f11b30b9a5806f5324e2cf4b71cd05f4c353a5a587
story tests
L88 55e40f4b487cf0ef2bd37a592d3c334a9002c6c4e88c9f7af9c3dffea00f711b
## The previous run failed these checks
````

### `block` — `src/story/green.ts:62` (internal helper)

- Wraps a titled ` ```text ` block; emits `### ${title}`, the ` ```text `/` ``` ` fences and the tail-cut text. Called by greenPrompt at `:86`, `:89`.

````text
L63 41a4dd187c672ced2fa3f4c7bbdf1949ed4b57c5b2d53e947a29de69297ddf26
### ${title}
L63 b4a313791c1fbca2c1410d1d5b1190af4087723ec1b6c1c4ba776298d6dd6228
```text
L63 f1b901847390b0ed7e374e7c1e464ec17b46a427c487a5ad6cbd2906405083d5
```
````

### `tail` — `src/story/green.ts:17` (internal helper)

- Keeps the end of a long output; emits the `[… N characters cut]` marker plus the kept tail. Used by `reviewPrompt` (`prompts.ts:176`), `diagnosisPrompt` (`:265`), `findingLines` (`:193`) and green.ts `block` (`:63`).
- Variable parts: `${String(text.length - limit)}`, `${text.slice(-limit)}`. The `\n` after the marker is part of the piece (shown as a line break).

````text
L18 f29331d54eb7fda83281bd247fc6e82eb0170211dbb4090b42c443d7754967b9
[… ${String(text.length - limit)} characters cut]
${text.slice(-limit)}
````

## Which agent and step uses each prompt

| Prompt function | file:line | Agent | Step | Caller (file:line) | Playbook |
| --- | --- | --- | --- | --- | --- |
| `redPrompt` | `src/story/prompts.ts:70` | test-author | red | `src/loop/red.ts:148` | test-author |
| `disputePrompt` | `src/story/prompts.ts:118` | test-author | arbitrate | `src/loop/arbitrate.ts:61` | test-author |
| `reviewPrompt` | `src/story/prompts.ts:164` | reviewer | review | `src/loop/review.ts:96` | reviewer |
| `fixRedPrompt` | `src/story/prompts.ts:212` | test-author | review_red | `src/loop/fix.ts:155` | test-author |
| `diagnosisPrompt` | `src/story/prompts.ts:246` | verifier | diagnose | `src/loop/diagnose.ts:27` | verifier |
| `verdictPrompt` | `src/story/prompts.ts:304` | verifier | verify | `src/cli/commands/gate.ts:128` | verifier |
| `greenPrompt` | `src/story/green.ts:67` | developer | green / review_fixed | `src/loop/green.ts:95` | developer |

`factSections`, `answerSection` and `findingLines` are shared section builders used by several of the above; `problemLines`, `HOLD_ON_CURRENT_CODE_LINES`, `FAIL_BEFORE_CODE_LINES`, `DIFF_LIMIT` and `isTestsStory` are internal to prompts.ts; `block` and `tail` are internal to green.ts.

## Tests that pin prompt text

Unit tests that assert prompt output directly (`packages/kernel/test/unit/story/`). Each row is the `it(...)` title's `file:line`.

| file:line | Title | Pins |
| --- | --- | --- |
| `test/unit/story/red.test.ts:57` | REQ-004/S-3/AC-5 the retry prompt lists the previous problems | redPrompt full output + retry problems section |
| `test/unit/story/prompt-facts.test.ts:19` | REQ-007/S-3/AC-1 the red prompt has the layout, the test commands and the budget after the rules | redPrompt section order + factSections |
| `test/unit/story/prompt-facts.test.ts:39` | REQ-007/S-3/AC-3 the green prompt has the layout and the test commands after the rules | greenPrompt section order + factSections |
| `test/unit/story/answers.test.ts:29` | REQ-012/S-8/AC-1 an answer adds a section with its ID, question and answer, to the green and red prompts; with no answers it is absent | answerSection in greenPrompt + redPrompt |
| `test/unit/story/arbitrate.test.ts:34` | REQ-009/S-5/AC-1 the prompt asks for a ruling file and holds the dispute and the story | disputePrompt ruling file, dispute fields, story |
| `test/unit/story/arbitrate.test.ts:41` | REQ-009/S-5/AC-1 the prompt names the dispute number and the target | disputePrompt dispute number + target |
| `test/unit/story/review-prompt.test.ts:23` | REQ-011/S-3/AC-1 holds the review file, the cap, the story, its rule and the tail of the diff | reviewPrompt + DIFF_LIMIT tail |
| `test/unit/story/review-prompt.test.ts:36` | REQ-011/S-3/AC-1 a short diff is kept whole | reviewPrompt short-diff path |
| `test/unit/story/fix-prompt.test.ts:37` | REQ-011/S-4/AC-1 holds both titles, criteria and proof commands | fixRedPrompt + findingLines |
| `test/unit/story/fix-prompt.test.ts:47` | REQ-011/S-4/AC-1 holds the story, its rule and each proof output | fixRedPrompt story/rule/proof output |
| `test/unit/story/fix-round-plan.test.ts:82` | tells the test author how a test gap is closed | fixRedPrompt test-gap sentence (exact) |
| `test/unit/story/diagnosis.test.ts:58` | REQ-012/S-4/AC-2 the prompt asks for the diagnosis file and holds the story, the kind, the problem and the check output | diagnosisPrompt fields |
| `test/unit/story/diagnosis.test.ts:65` | REQ-012/S-4/AC-2 a long check output keeps only its end | diagnosisPrompt tail cut |
| `test/unit/story/verdict-prompt.test.ts:14` | REQ-016/S-2/AC-1 states the rule when ac-verifiable is judged | FAIL_BEFORE_CODE_LINES |
| `test/unit/story/verdict-prompt.test.ts:22` | REQ-016/S-2/AC-1 states the rule only when ac-verifiable is judged | conditional rule block |
| `test/unit/story/verdict-prompt-kind.test.ts:19` | REQ-016/S-6/AC-5 kind tests asks for hold-on-current-code instead of fail-before-code | HOLD_ON_CURRENT_CODE_LINES switch |
| `test/unit/story/green.test.ts:37` | REQ-004/S-5/AC-1 the first prompt shows the failing story tests | greenPrompt full output |
| `test/unit/story/green.test.ts:65` | REQ-004/S-5/AC-4 the next prompt shows every failed check, cut to its end | greenPrompt retry + tail cut |
| `test/unit/story/green-helpers.test.ts:62` | REQ-018/S-1/AC-4 the ruling section has its exact lines and a trimmed reason | greenPrompt ruling section |
| `test/unit/story/green-helpers.test.ts:67` | REQ-018/S-1/AC-5 the findings section follows the predicted files when there is a finding | greenPrompt findings section |
| `test/unit/story/green-helpers.test.ts:72` | REQ-018/S-1/AC-5 no findings section without a finding | greenPrompt findings absence |
| `test/unit/story/green-writable.test.ts:33` | REQ-006/S-5/AC-2 the first line names the source folder and allows the predicted files outside it | greenPrompt first line + Predicted files |
| `test/unit/story/green-ruling.test.ts:26` | REQ-009/S-6/AC-1 a ruling adds a section with its verdict and reason | greenPrompt ruling section |

Note: `test/unit/story/prompt-facts.test.ts:32` (budget wins over project over 3) and `test/unit/story/green.test.ts:44` (defect names each failed check) pin budget resolution and defect text, not prompt text, and are not listed above.

Integration tests that assert the content of a captured prompt (via the fake engine's `prompts()`), end to end (`packages/kernel/test/integration/`):

| file:line | Title |
| --- | --- |
| `test/integration/story/red-prompt-facts.test.ts:15` | REQ-007/S-3/AC-4 the test author's prompt names the test commands and the default budget |
| `test/integration/story/red.test.ts:31` | REQ-004/S-3/AC-1 a good red is committed and recorded |
| `test/integration/story/red.test.ts:77` | REQ-004/S-3/AC-5 one retry with the problems, then a defect |
| `test/integration/story/red-types.test.ts:79` | REQ-015/S-2/AC-2 the red gate refuses a type error in a red test |
| `test/integration/story/red-budget.test.ts:20` | REQ-008/S-3/AC-3 a red over the budget goes back to the test author once |
| `test/integration/story/red-lint.test.ts:17` | REQ-017/S-1/AC-4 sends a lint error in a red test back to the test author |
| `test/integration/story/run-kind-tests.test.ts:36` | REQ-016/S-6/AC-4 runs from red to land with one agent run and no green commit |
| `test/integration/story/green.test.ts:32` | REQ-004/S-5/AC-1 green on the second run, with the failing output in its prompt |
| `test/integration/story/green.test.ts:72` | REQ-004/S-5/AC-4 type errors block green and reach the next prompt |
| `test/integration/story/green-dispute.test.ts:94` | REQ-009/S-4/AC-2 an invalid dispute is sent back and the next run makes green |
| `test/integration/story/green-dispute.test.ts:109` | REQ-009/S-4/AC-2 an invalid dispute fails the run even when its tests pass |
| `test/integration/story/green-question.test.ts:105` | REQ-012/S-6/AC-3 a stale question from a crashed run is dropped and an invalid question fails the question file check |
| `test/integration/story/green-question.test.ts:135` | REQ-012/S-6/AC-3 in the red step an invalid question is sent back as a failed question file check |
| `test/integration/story/green-checks.test.ts:42` | REQ-008/S-6/AC-2 a forbidden pattern blocks green until removed |
| `test/integration/story/green-checks.test.ts:54` | REQ-008/S-6/AC-3 a failing profile rule blocks green |
| `test/integration/story/green-checks.test.ts:67` | REQ-008/S-6/AC-4 a file outside business_logic and io blocks green |
| `test/integration/story/green-impacted.test.ts:37` | REQ-015/S-3/AC-2 a broken existing test fails the developer run |
| `test/integration/story/green-lint-dispute.test.ts:49` | disputes the test without another developer run, and lands once the test author fixed it |
| `test/integration/story/green-lint-dispute.test.ts:71` | keeps the failure with the developer while the code has linter messages too |
| `test/integration/story/red-existing.test.ts:10` | REQ-006/S-8/AC-3 a broken existing test blocks green |
| `test/integration/story/review-step.test.ts:55` | REQ-011/S-3/AC-2 an invalid review twice is a review_failed defect |
| `test/integration/story/fix-round.test.ts:43` | REQ-011/S-4/AC-3 a fix round commits a red and a fix |
| `test/integration/story/fix-test-gap.test.ts:57` | closes a gap-only round with the tests alone, once the committed tests make the proof succeed |
| `test/integration/story/fix-test-gap.test.ts:84` | closes a mixed round: the gap by its tests, the bug by the developer, each by its proof |
| `test/integration/story/fix-test-gap.test.ts:103` | takes back a failed round's commit and records it, so no stray commit lands |
| `test/integration/story/fix-budget.test.ts:62` | REQ-016/S-1/AC-2 a round over the story's budget is refused twice, then recorded as review_red_failed |
| `test/integration/story/fix-budget.test.ts:66` | REQ-016/S-1/AC-2 without a story budget, the project's budget applies |
| `test/integration/story/fix-resume.test.ts:35` | REQ-017/S-3/AC-3 resumes after a stuck developer without the test author, and lands with one review commit |
| `test/integration/story/fix-dispute.test.ts:36` | is ruled with the code in place, and the fix round resumes and lands |
| `test/integration/story/arbitrate.test.ts:72` | REQ-009/S-5/AC-3 an accepted dispute commits the fixed test and records its new fingerprint |
| `test/integration/story/arbitrate.test.ts:114` | REQ-009/S-5/AC-4 a rejection that edits the test is retried once, then becomes a ruling_failed defect |
| `test/integration/story/run-dispute.test.ts:62` | REQ-009/S-6/AC-2 a rejected dispute adds no dispute commit and the developer gets the ruling |
| `test/integration/story/run-dispute.test.ts:81` | REQ-009/S-6/AC-3 a run after an unruled dispute starts with the arbitration |
| `test/integration/story/run-dispute.test.ts:97` | REQ-009/S-6/AC-3 a run after a ruled dispute starts with the developer, who gets the ruling |
| `test/integration/story/run-answers.test.ts:42` | REQ-012/S-8/AC-2 a story stopped by Q-1, once answered, lands and the developer's prompt holds the answer |
| `test/integration/story/run-answers.test.ts:63` | REQ-012/S-8/AC-2 the developer gets every answer of its story, oldest first, and none of another story or unanswered |
| `test/integration/story/diagnosis.test.ts:23` | REQ-012/S-4/AC-3 the diagnosis lands on the stuck defect and in the status, and only with story_loop.diagnose |
| `test/integration/story/scope.test.ts:25` | REQ-015/S-4/AC-2 a developer run that writes outside its paths is taken back and fails |
| `test/integration/story/usage-limit.test.ts:68` | REQ-015/S-1/AC-4 fx story run waits while the story is paused, then resumes |
| `test/integration/gate/verifier.test.ts:28` | REQ-012/S-5/AC-3 the verifier refuses a story with gates.verify, and never runs without it |
| `test/integration/gate/verifier.test.ts:58` | REQ-012/S-5/AC-3 a missing verdict fails the gate with VERDICT_INVALID |
| `test/integration/gate/verifier.test.ts:83` | REQ-012/S-5/AC-3 no verifier runs when layers 1-2 already fail |
| `test/integration/engine/run-agent.test.ts:28` | REQ-004/S-2/AC-3 saves the raw output and records the run |
| `test/integration/engine/run-agent.test.ts:49` | REQ-004/S-2/AC-4 another Claude Code version stops before the run |

The playbook `.md` files have their own integration tests (`test/integration/spec/*playbook*.test.ts`, e.g. `developer-playbook.test.ts:26`, `verifier-playbook.test.ts:11`); those pin the playbook text, not the prompt functions above, so they are out of this baseline's scope.

## Appendix — commands

```text
# extraction (walks every string/template literal, attributes it to its top-level declaration, hashes it)
node /tmp/t27-extract.mjs packages/kernel/src/story/prompts.ts > /tmp/t27-literals.json
node /tmp/t27-extract.mjs packages/kernel/src/story/green.ts  > /tmp/t27-green-literals.json

# hash cross-check (a few pieces, against shasum)
printf '%s' '## Rules' | shasum -a 256
printf '%s' '## Story (${input.storyPath})' | shasum -a 256
printf '' | shasum -a 256   # empty string
printf '\n' | shasum -a 256 # join separator / trailing newline

# callers and tests
grep -rn "redPrompt\|disputePrompt\|reviewPrompt\|fixRedPrompt\|diagnosisPrompt\|verdictPrompt\|greenPrompt" packages/kernel/src packages/kernel/test --include="*.ts"
grep -rln "prompts.ts\|greenPrompt" packages/kernel/test --include="*.ts"
```

The extraction script is the TypeScript-compiler-API walker described in "How this baseline was made"; it lives in `/tmp` (not committed) per the working rules.
