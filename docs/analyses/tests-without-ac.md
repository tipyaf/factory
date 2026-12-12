# Inventory of tests that name no AC

- Data as of `f99e956` (`origin/main`, 2026-12-12)
- Scope: `packages/kernel/test/**/*.test.ts` — 181 files (unit and integration). `test/support/` and `test/fixtures/` hold helpers and data, no `.test.ts` file (checked with `find`). Read-only inventory; no file under `packages/kernel/` was changed.
- Purpose: feed the W2 story "own the remaining hotfix tests" ([W2-findings.md](../bootstrap/reviews/W2-findings.md), row 14; the pattern of the [W1 review](../bootstrap/reviews/W1.md) section 6, story 8: a request that owns the hotfix behaviours, so their tests name ACs).

## The rule the coverage check reads

From [packages/kernel/src/check/coverage.ts](../../packages/kernel/src/check/coverage.ts) (read only), quoted:

- line 19: `const CALL = /(?<![\w$.])(?:it|test)\(\s*(?:"([^"\n]*)"|'([^'\n]*)'|(`))/g;` — an `it(`/`test(` call whose first argument is a double-quoted string, a single-quoted string, or a template literal.
- line 20: `const AC_PREFIX = /^(REQ-\d+\/S-\d+)\/AC-\d+(?!\d)/;` — a title names an AC when it starts with a full AC ID (`REQ-nnn/S-n/AC-n`, not followed by another digit).
- lines 70-73 (the `testTitles` docstring): "Titles of the `it(` and `test(` calls whose first argument is a string literal, or a template literal with interpolations whose text before the first `${` starts with a full AC ID."
- lines 91-95 (`names`): a title names an AC when `title.startsWith(ac)` and the character after the AC ID is not a digit.
- `describe` titles are **not** read by the coverage check (`CALL` matches only `it|test`); they are listed here for context only.

## Totals

| Measure | Raw coverage reading | Fixture-aware reading |
|---|---|---|
| `it(`/`test(` calls (all forms) | 859 | 859 |
| Titles read by the rule | 798 | 713 (real calls only) |
| Titles naming an AC | 732 | 676 |
| Files with no AC-naming title | **2** | **5** |

The two readings differ on fixture strings: the raw regex reads `it("REQ-010/S-1/AC-1 doubles"` **inside a fixture string** (test data passed to a function under test) as a title. `REQ-010` is reserved for fixtures and is never a story ([W1 review](../bootstrap/reviews/W1.md): "REQ-010 reserved for fixtures"), so those matches never help coverage either — but at file level they hide three hotfix files from the raw reading: `lint-dispute.test.ts` (8 fixture matches), `fix-test-gap.test.ts` (2), `fix-round-plan.test.ts` (1). The table below uses the fixture-aware reading (a call whose preceding non-space character is a quote or a backtick is embedded in a string or template literal, not a real call). Both readings print from the appendix script.

## Files whose tests name no AC (fixture-aware reading)

| File | Real it/test titles | Titles (shortened) | Added by (`git log --follow`, oldest commit) |
|---|---|---|---|
| `packages/kernel/test/integration/story/fix-dispute.test.ts` | 1 | "is ruled with the code in place, and the fix round resumes and lands" | `82379f0` "fix(kernel): disputes of the fix round's developer" (2026-12-11) — hotfix **PR #21** (REQ-015/S-4) |
| `packages/kernel/test/integration/story/fix-test-gap.test.ts` | 5 | "closes a gap-only round with the tests alone…"; "judges only the new test of an edited test file, then the developer fixes…"; "closes a mixed round: the gap by its tests, the bug by the developer…"; "takes back a failed round's commit and records it…"; "lands a reviewed story whose review was closed by tests alone" | added by `672a291` "fix(review): close test-gap findings with tests alone" (2026-12-08) — hotfix **PR #12** (REQ-012/S-1); changed by `b022b02` — **PR #13** (REQ-012/S-4) |
| `packages/kernel/test/integration/story/green-lint-dispute.test.ts` | 2 | "disputes the test without another developer run, and lands once the test au…"; "keeps the failure with the developer while the code has linter messages too" | `685eff1` "fix(green): open a dispute when only the linter rejects a story test" (2026-12-09) — hotfix **PR #16** (REQ-013/S-2) |
| `packages/kernel/test/unit/story/fix-round-plan.test.ts` | 7 | "keeps only the tests whose title the file did not hold at the last commit"; "lets passing new tests through and stops on any other red-gate problem"; "lists every proof that still fails, times out or was not replayed"; "closes a test gap whose proof now passes"; "sends a mixed round's bug to the developer…"; "fails the round when a still-failing proof has no new failing test naming…"; "tells the test author how a test gap is closed" | `b022b02` "fix(review): judge only the round's new tests, commit before replay, split mixed rounds" (2026-12-08) — hotfix **PR #13** (REQ-012/S-4) |
| `packages/kernel/test/unit/story/lint-dispute.test.ts` | 12 | "names the test that holds the first message…"; "leaves the problem to the developer when a story test, a pattern or a sou…"; "leaves the problem to the developer when the changed source files have li…"; "opens nothing when no message is on a file under the test folder"; "leaves out the messages on files outside the test folder"; "opens nothing at the dispute limit or after a rejected ruling…"; "takes the whole criterion at the start of the title only"; "opens nothing when no test title of the file names a criterion"; "is the last test starting at or before the line, else the first test of t…"; "skips the tests whose title names no criterion"; "finds a title that is a prefix of the one before it on its own line"; "finds a title repeated in the file at its own call" | `685eff1` (2026-12-09) — hotfix **PR #16** (REQ-013/S-2) |

The PR attribution is verified by merge ancestry: each commit is an ancestor of the branch side (`^2`) of its earliest merge commit (PR #11 `4353979`, #12 `7f91a5a`, #13 `97f27ee`, #16 `bcde427`, #21 `8c26296`) and of no earlier one — the commands are in the appendix.

Their `describe` titles (not read by the coverage check, for context): fix-dispute — "a dispute of the fix round's developer (hotfix during REQ-015/S-4)"; fix-test-gap — "fix round: tests and proofs (hotfixes after REQ-012/S-1 and S-4)"; green-lint-dispute — "green opens a dispute when only the linter rejects a story test"; fix-round-plan — "fix round: the tests a round added", "fix round: proofs and plan"; lint-dispute — "the dispute the factory opens when only the linter rejects a story test", "the test title at a line".

## The partial case: `env.test.ts`

`packages/kernel/test/unit/engine/env.test.ts` is **not** in the table: its real titles include AC-naming ones (added by REQ-015/S-6 `3838238` and the REQ-017/S-2 renames of hotfix #11). But under `describe("agent environment")` the three tests added by hotfix **PR #11** (`ed12bfe` "fix(review): replay proofs with an allowlisted environment", 2026-12-08) name no AC: "drops the credentials and the variables without a value", "leaves the given environment unchanged", "gives an empty environment when none is given". REQ-017's request.md lists agentEnv as out of scope ("REQ-015/S-6 replaces it with an allowlist and its tests name that story's ACs"); [W2-findings.md](../bootstrap/reviews/W2-findings.md) row 14 still lists these tests among the ones that name no AC. A file-level count hides them; the owning story should decide whether the three old tests stay (re-titled) or go with the code they cover.

## What is already owned (context)

The W1 hotfix tests owned by REQ-017 (lot 2.0c) are not in the table: `red-lint.test.ts` (#7 → REQ-017/S-1), `env.test.ts` and `review-replay-isolation.test.ts` (#11 → REQ-017/S-2), `fix-round-start.test.ts` and `fix-resume.test.ts` (#14 → REQ-017/S-3), `equivalents.test.ts` (#16 → REQ-017/S-4). Note: `fix-resume.test.ts`'s integration `describe` is still titled "hotfix after REQ-012/S-7", but its `it` titles name ACs and `describe` titles are not read by the coverage check.

## Appendix: commands

Run from the repository root at `f99e956`. The script is kept in `/tmp` (not committed); recreate it with this heredoc, then run `node /tmp/tests-without-ac.mjs` (summary + the five files) or `node /tmp/tests-without-ac.mjs --all > /tmp/tests-full-inventory.txt` (every describe/it/test title of the 181 files, flagged `AC` / `--` and `(fixture string)`).

```bash
cat > /tmp/tests-without-ac.mjs <<'EOF'
// Inventory of test titles that name no AC, for docs/analyses/tests-without-ac.md.
// Rule mirrored from packages/kernel/src/check/coverage.ts (read only):
//   CALL (line 19): /(?<![\w$.])(?:it|test)\(\s*(?:"([^"\n]*)"|'([^'\n]*)'|(`))/g
//   AC_PREFIX (line 20): /^(REQ-\d+\/S-\d+)\/AC-\d+(?!\d)/
//   testTitles (lines 74-89): string-literal titles, or template titles kept only when the text
//     before the first ${ starts with a full AC ID; templateEnd/expressionEnd skip interpolations.
// Fixture-aware variant: an it(/test( call whose preceding non-space character is a quote or a
// backtick is embedded in a string or template literal (test data), not a real call.
// Run from the repo root: node /tmp/tests-without-ac.mjs
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith(".test.ts")) out.push(p);
  }
  return out;
}

// --- faithful copy of coverage.ts templateEnd / expressionEnd ---
function templateEnd(source, start) {
  let i = start;
  while (i < source.length) {
    const c = source.charAt(i);
    if (c === "\\") i += 2;
    else if (c === "`") return i;
    else if (c === "$" && source.charAt(i + 1) === "{") {
      const end = expressionEnd(source, i + 2);
      if (end === -1) return -1;
      i = end + 1;
    } else i += 1;
  }
  return -1;
}
function expressionEnd(source, start) {
  let depth = 1;
  let i = start;
  while (i < source.length) {
    const c = source.charAt(i);
    if (c === "`") { const end = templateEnd(source, i + 1); if (end === -1) return -1; i = end + 1; continue; }
    if (c === '"' || c === "'") {
      i += 1;
      while (i < source.length && source.charAt(i) !== c && source.charAt(i) !== "\n") i += source.charAt(i) === "\\" ? 2 : 1;
    } else if (c === "{") depth += 1;
    else if (c === "}") { depth -= 1; if (depth === 0) return i; }
    i += 1;
  }
  return -1;
}

const files = walk("packages/kernel/test").sort();
const AC_PREFIX = /^(REQ-\d+\/S-\d+)\/AC-\d+(?!\d)/;
const CALL = /(?<![\w$.])(?:it|test)\(\s*(?:"([^"\n]*)"|'([^'\n]*)'|(`))/g;
const DESCRIBE_CALL = /(?<![\w$.])describe\(\s*(?:"([^"\n]*)"|'([^'\n]*)'|(`))/g;

function precedingIsQuote(source, matchIndex) {
  for (let i = matchIndex - 1; i >= 0; i--) {
    const c = source.charAt(i);
    if (c === " " || c === "\t" || c === "\n" || c === "\r") continue;
    return c === '"' || c === "'" || c === "`";
  }
  return false;
}

function titlesOf(source, CALL_RE) {
  const out = [];
  for (const match of source.matchAll(CALL_RE)) {
    let title = match[1] ?? match[2];
    let embedded = false;
    if (title === undefined) {
      const start = match.index + match[0].length;
      const end = templateEnd(source, start);
      if (end === -1) continue;
      title = source.slice(start, end);
      const interpolation = title.indexOf("${");
      if (interpolation !== -1 && !AC_PREFIX.test(title.slice(0, interpolation))) continue;
      embedded = precedingIsQuote(source, match.index);
    } else {
      embedded = precedingIsQuote(source, match.index);
    }
    out.push({ title, embedded });
  }
  return out;
}

let raw = { files: 0, calls: 0, parsed: 0, named: 0, noAc: [] };
let real = { files: 0, calls: 0, parsed: 0, named: 0, noAc: [] };
const perFile = [];
for (const file of files) {
  const source = readFileSync(file, "utf8");
  const allCalls = (source.match(/(?<![\w$.])(?:it|test)\(/g) ?? []).length;
  const all = titlesOf(source, CALL);
  const realOnes = all.filter((t) => !t.embedded);
  const namedRaw = all.filter((t) => AC_PREFIX.test(t.title)).length;
  const namedReal = realOnes.filter((t) => AC_PREFIX.test(t.title)).length;
  const describes = titlesOf(source, DESCRIBE_CALL).map((t) => t.title);
  raw.files++; raw.calls += allCalls; raw.parsed += all.length; raw.named += namedRaw;
  real.files++; real.calls += allCalls; real.parsed += realOnes.length; real.named += namedReal;
  perFile.push({ file, allCalls, rawTitles: all, realTitles: realOnes, namedRaw, namedReal, describes });
  if (namedRaw === 0) raw.noAc.push(file);
  if (namedReal === 0) real.noAc.push(file);
}

console.log(`files scanned (*.test.ts under packages/kernel/test): ${raw.files}`);
console.log(`coverage.ts raw reading: it/test calls ${raw.calls}, titles read ${raw.parsed}, naming an AC ${raw.named} (fixture strings included)`);
console.log(`  files with no AC-naming title: ${raw.noAc.length}: ${raw.noAc.join(", ")}`);
console.log(`fixture-aware reading: titles of real calls ${real.parsed}, naming an AC ${real.named}`);
console.log(`  files whose real tests name no AC: ${real.noAc.length}`);

if (process.argv.includes("--all")) {
  console.log("\n## full inventory (every describe/it/test title; AC = names an AC under the coverage rule)");
  for (const f of perFile) {
    console.log(`\n${f.file}`);
    for (const t of f.rawTitles) console.log(`  it/test ${AC_PREFIX.test(t.title) ? "AC" : "--"}${t.embedded ? " (fixture string)" : ""}: ${t.title.slice(0, 100)}`);
    for (const d of f.describes) console.log(`  describe (not read by the coverage check): ${d.slice(0, 100)}`);
  }
}
for (const f of perFile.filter((x) => x.namedReal === 0).sort((a, b) => a.file.localeCompare(b.file))) {
  const short = (t) => (t.length > 76 ? t.slice(0, 73) + "..." : t);
  console.log(`\n${f.file}  (it/test calls: ${f.allCalls}, real titles: ${f.realTitles.length}, raw titles naming AC: ${f.namedRaw})`);
  if (f.describes.length) console.log(`  describe: ${f.describes.map(short).join(" | ")}`);
  for (const t of f.realTitles) console.log(`  - ${short(t.title)}`);
  const fixtureNamed = f.rawTitles.filter((t) => t.embedded && AC_PREFIX.test(t.title));
  if (fixtureNamed.length) console.log(`  (fixture strings the raw regex reads as AC titles: ${fixtureNamed.length}, e.g. ${short(fixtureNamed[0].title)})`);
}
EOF
node /tmp/tests-without-ac.mjs
```

The git attributions (oldest commit per file, and the merge that first contains it):

```bash
for f in packages/kernel/test/integration/story/fix-dispute.test.ts \
         packages/kernel/test/integration/story/fix-test-gap.test.ts \
         packages/kernel/test/integration/story/green-lint-dispute.test.ts \
         packages/kernel/test/unit/story/fix-round-plan.test.ts \
         packages/kernel/test/unit/story/lint-dispute.test.ts \
         packages/kernel/test/unit/engine/env.test.ts; do
  echo "== $f"; git log --follow --format='%h %ad %s' --date=short -- "$f" | tail -2
done

# PR attribution by merge ancestry (earliest merge whose branch side ^2 contains the commit):
for pr in 11 12 13 16 21; do git log --merges --format='%h %s' origin/main | grep "pull request #$pr " | head -1; done
# e.g. for 672a291: git merge-base --is-ancestor 672a291 7f91a5a^2   (PR #12's merge)
```