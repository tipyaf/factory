import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { fakeClaude, fx, git, MATH_FILE, MATH_GOOD, PROJECT_FILES, REQ, RED_TEST, RED_TEST_FILE, STORY, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const INTEGRATION = "fx/REQ-010/integration";
const PROJECT = ".factory/project.yaml";
const REVIEW_ON = { [PROJECT]: (PROJECT_FILES[PROJECT] ?? "").replace("  max_green_runs: 3\n", "  max_green_runs: 3\n  review: true\n") };

const REVIEW = [
  "format: 1",
  "findings:",
  "  - title: Double is not a whole number",
  "    severity: high",
  `    criterion: ${TARGET}/AC-1`,
  "    proof:",
  `      command: grep -q Math.round ${MATH_FILE}`,
  "      output: expected 3, got 2.5",
  "",
].join("\n");

const FIX_TEST_FILE = "packages/kernel/test/unit/math-fix.test.ts";
const FIX_TEST = [
  'import { expect, it } from "vitest";',
  'import { double } from "../../src/math.ts";',
  'it("REQ-010/S-1/AC-1 doubles to a whole number", () => { expect(double(1.25)).toBe(3); });',
  "",
].join("\n");
const MATH_FIXED =
  "export function double(n: number): number { return Math.round(n * 2); }\nexport function half(n: number): number { return n / 2; }\n";

function line(step: string): RegExp {
  return new RegExp(`^${step} ${TARGET}: done`, "m");
}

async function reviewItem(root: string): Promise<{ id: string; state: string; anchor?: string } | undefined> {
  const checklist = parse(await readFile(join(root, REQ, "checklists", "build-S-1.yaml"), "utf8")) as { items: { id: string; state: string; anchor?: string }[] };
  return checklist.items.find((item) => item.id === "review-closed");
}

describe("REQ-011/S-5 fx story run with the review", () => {
  it("REQ-011/S-5/AC-3 a reviewed story runs the review and the fix, then lands", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [
        { write: { [RED_TEST_FILE]: RED_TEST } },
        { write: { [MATH_FILE]: MATH_GOOD } },
        { write: { ".fx/review.yaml": REVIEW } },
        { write: { [FIX_TEST_FILE]: FIX_TEST } },
        { write: { [MATH_FILE]: MATH_FIXED } },
      ]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      for (const step of ["start", "red", "green", "review", "fix", "land"]) expect(result.stdout).toMatch(line(step));
      expect(await fake.prompts()).toHaveLength(5);
      expect(await git(["log", "-1", "--format=%s", `${INTEGRATION}^`], repo.root)).toBe("land(REQ-010/S-1)");
      const item = await reviewItem(repo.root);
      expect(item?.state).toBe("covered");
      expect(item?.anchor?.startsWith(STORY)).toBe(true);
    }, REVIEW_ON);
  });

  it("REQ-011/S-5/AC-4 without the setting, the run has no review and the item points to the project file", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }, { write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toMatch(line("land"));
      expect(result.stdout).not.toMatch(line("review"));
      expect(await fake.prompts()).toHaveLength(2);
      expect(await git(["log", "-1", "--format=%s", `${INTEGRATION}^`], repo.root)).toBe("land(REQ-010/S-1)");
      const item = await reviewItem(repo.root);
      expect(item?.state).toBe("covered");
      expect(item?.anchor).toMatch(/^\.factory\/project\.yaml(#|$)/);
    });
  });

  it("REQ-011/S-3 a review file left in the worktree before the reviewer runs is not taken for its review", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [
        { write: { [RED_TEST_FILE]: RED_TEST } },
        { write: { [MATH_FILE]: MATH_GOOD, ".fx/review.yaml": "format: 1\nfindings: []\n" } },
        { write: {} },
        { write: {} },
      ]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.stdout + result.stderr).toContain(".fx/review.yaml was not written");
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout).not.toMatch(line("land"));
    }, REVIEW_ON);
  });
});
