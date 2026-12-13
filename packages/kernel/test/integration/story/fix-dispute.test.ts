import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, git, jsonLines, MATH_FILE, MATH_GOOD, PROJECT_FILES, RED_TEST, RED_TEST_FILE, STEPS, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const PROJECT = ".factory/project.yaml";
const REVIEW_ON = { [PROJECT]: (PROJECT_FILES[PROJECT] ?? "").replace("  max_green_runs: 3\n", "  max_green_runs: 3\n  review: true\n") };
const REVIEW = [
  "format: 1",
  "findings:",
  "  - title: Half is not a whole number",
  "    severity: medium",
  `    criterion: ${TARGET}/AC-2`,
  "    proof:",
  `      command: grep -q Math.floor ${MATH_FILE}`,
  "      output: expected 2, got 2.5",
  "",
].join("\n");
const TITLE = "REQ-010/S-1/AC-2 halves to a whole number";
/** The fix round's test, with a wrong expectation that the developer disputes. */
const ROUND_WRONG = RED_TEST + `it("${TITLE}", () => { expect(half(5)).toBe(3); });\n`;
/** The same test after the accepted ruling: it still fails on MATH_GOOD. */
const ROUND_RULED = RED_TEST + `it("${TITLE}", () => { expect(half(5)).toBe(2); });\n`;
const MATH_FIXED = "export function double(n: number): number { return n * 2; }\nexport function half(n: number): number { return Math.floor(n / 2); }\n";
const DISPUTE = [
  "format: 1",
  `test: ${RED_TEST_FILE}`,
  `title: ${JSON.stringify(TITLE)}`,
  `criterion: ${TARGET}/AC-2`,
  'claim: "Half of five rounded down is two, not three."',
  'evidence: "expected 2 to be 3"',
  "",
].join("\n");
const RULING = ["format: 1", "verdict: accepted", 'reason: "Half of five rounded down is two."', ""].join("\n");

describe("a dispute of the fix round's developer (hotfix during REQ-015/S-4)", () => {
  it("REQ-024/S-4/AC-11 is ruled with the code in place, and the fix round resumes and lands", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [
        { write: { [RED_TEST_FILE]: RED_TEST } },
        { write: { [MATH_FILE]: MATH_GOOD } },
        { write: { ".fx/review.yaml": REVIEW } },
        { write: { [RED_TEST_FILE]: ROUND_WRONG } },
        { write: { ".fx/dispute.yaml": DISPUTE } },
        { write: { [RED_TEST_FILE]: ROUND_RULED, ".fx/ruling.yaml": RULING } },
        { write: { [MATH_FILE]: MATH_FIXED } },
      ]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(7);
      expect(prompts[6]).toContain("Ruling on your dispute");
      const steps = (await jsonLines(repo.root, STEPS)).filter((record) => record["target"] === TARGET).map((record) => record["step"]);
      expect(steps.filter((step) => step === "dispute" || step === "ruling" || step === "defect")).toEqual(["dispute", "ruling"]);
      expect(steps.at(-1)).toBe("landed");
      const log = (await git(["log", "--reverse", "--format=%s", `main..fx/REQ-010/S-1`], repo.root)).split("\n");
      expect(log).toEqual([`test(${TARGET}): red`, `feat(${TARGET}): green`, `test(${TARGET}): review`, `test(${TARGET}): dispute 1`, `feat(${TARGET}): review fix`]);
    }, REVIEW_ON);
  });
});
