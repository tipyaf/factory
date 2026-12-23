import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  appendLine,
  fakeClaude,
  fx,
  git,
  greenDone,
  jsonLines,
  MATH_FILE,
  MATH_GOOD,
  PROJECT_FILES,
  RED_TEST,
  RED_TEST_FILE,
  STEPS,
  TARGET,
  withStoryRepo,
} from "../../support/story-repo.ts";

const PROJECT = ".factory/project.yaml";
const REVIEW_ON = { [PROJECT]: (PROJECT_FILES[PROJECT] ?? "").replace("  max_green_runs: 3\n", "  max_green_runs: 3\n  review: true\n") };
const BUG_PROOF = `grep -q Math.floor ${MATH_FILE}`;
const REVIEW = ["format: 1", "findings:", "  - title: Half is not a whole number", "    severity: medium", `    criterion: ${TARGET}/AC-2`, "    proof:", `      command: ${BUG_PROOF}`, "      output: expected 2, got 2.5", ""].join("\n");
/** The red test file with one more AC-2 test, failing on MATH_GOOD. */
const RED_TEST_PLUS = RED_TEST + 'it("REQ-010/S-1/AC-2 halves to a whole number", () => { expect(half(5)).toBe(2); });\n';
const MATH_FIXED = "export function double(n: number): number { return n * 2; }\nexport function half(n: number): number { return Math.floor(n / 2); }\n";
const GAP_TEST_FILE = "packages/kernel/test/unit/math-gap.test.ts";
const GAP_TEST = ['import { expect, it } from "vitest";', 'import { double } from "../../src/math.ts";', 'it("REQ-010/S-1/AC-1 doubles a negative number", () => { expect(double(-3)).toBe(-6); });', ""].join("\n");

async function subjects(root: string, ref: string): Promise<string[]> {
  return (await git(["log", "--format=%s", ref], root)).split("\n");
}

describe("fix round resume (hotfix after REQ-012/S-7)", () => {
  it("REQ-017/S-3/AC-3 resumes after a stuck developer without the test author, and lands with one review commit", async () => {
    await withStoryRepo(async (repo) => {
      const first = await fakeClaude(join(repo.root, "..", "fake-1"), [
        { write: { [RED_TEST_FILE]: RED_TEST } },
        { write: { [MATH_FILE]: MATH_GOOD } },
        { write: { ".fx/review.yaml": REVIEW } },
        { write: { [RED_TEST_FILE]: RED_TEST_PLUS } },
        {},
        {},
        {},
      ]);
      const stopped = await fx(["story", "run", TARGET], repo.root, first.env);
      expect(stopped.code, stopped.stdout + stopped.stderr).toBe(1);
      expect((await jsonLines(repo.root, STEPS)).at(-1)).toMatchObject({ step: "defect", kind: "stuck" });
      expect((await fx(["story", "retry", TARGET, "--reason", "developer killed", "--cause", "environment"], repo.root)).code).toBe(0);
      const second = await fakeClaude(join(repo.root, "..", "fake-2"), [{ write: { [MATH_FILE]: MATH_FIXED } }]);
      const resumed = await fx(["story", "run", TARGET], repo.root, second.env);
      expect(resumed.code, resumed.stdout + resumed.stderr).toBe(0);
      const prompts = await second.prompts();
      expect(prompts).toHaveLength(1);
      expect(prompts[0]).toContain("Half is not a whole number");
      expect(prompts[0]).not.toContain("Write failing tests that prove the review findings");
      const log = await subjects(repo.root, "fx/REQ-010/integration");
      expect(log.filter((subject) => subject === `test(${TARGET}): review`)).toHaveLength(1);
      expect(log).toContain(`land(${TARGET})`);
    }, REVIEW_ON);
  });

  it("REQ-056/S-1/AC-5 refuses a resumed round whose latest record cannot be checked, before any agent run", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      const finding = { title: "Negative numbers are not tested", severity: "low", criterion: `${TARGET}/AC-1`, proof: { command: "false", output: "" }, class: "fix" };
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [finding] });
      await writeFile(join(worktree, GAP_TEST_FILE), GAP_TEST);
      await git(["add", "--", GAP_TEST_FILE], worktree);
      await git(["commit", "-q", "-m", `test(${TARGET}): review`], worktree);
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review_red", tests: { fingerprint: "", commit: "HEAD" } });
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [{ write: { [MATH_FILE]: MATH_FIXED } }]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout).toContain("RED_RECORD_INVALID");
      expect(await fake.prompts()).toEqual([]);
      const last = (await jsonLines(repo.root, STEPS)).at(-1);
      expect(last).toMatchObject({ step: "defect", kind: "test_tampering" });
      expect(JSON.stringify(last)).toContain("RED_RECORD_INVALID");
    });
  });

  it("REQ-017/S-3/AC-4 takes back a review commit that was never recorded, then runs a fresh round", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      const finding = { title: "Negative numbers are not tested", severity: "low", criterion: `${TARGET}/AC-1`, proof: { command: `git cat-file -e HEAD:${GAP_TEST_FILE}`, output: "" }, class: "fix" };
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [finding] });
      await appendLine(worktree, "packages/kernel/test/unit/stray.test.ts", { stray: true });
      await git(["add", "-A"], worktree);
      await git(["commit", "-q", "-m", `test(${TARGET}): review`], worktree);
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [{ write: { [GAP_TEST_FILE]: GAP_TEST } }]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await fake.prompts()).toHaveLength(1);
      expect(await git(["log", "-1", "--format=%s", "--name-only"], worktree)).toBe(`test(${TARGET}): review\n\n${GAP_TEST_FILE}`);
      expect((await subjects(worktree, "HEAD")).filter((subject) => subject === `test(${TARGET}): review`)).toHaveLength(1);
      const steps = (await jsonLines(repo.root, STEPS)).filter((record) => record["target"] === TARGET);
      expect(steps.find((record) => record["step"] === "discard")).toMatchObject({ paths: ["packages/kernel/test/unit/stray.test.ts"] });
      expect(steps.slice(-2).map((record) => record["step"])).toEqual(["review_red", "review_fixed"]);
    });
  });
});
