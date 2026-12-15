import { readFile } from "node:fs/promises";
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
  RED_TEST,
  RED_TEST_FILE,
  STEPS,
  TARGET,
  withStoryRepo,
  type StoryRepo,
} from "../../support/story-repo.ts";

const FIX_TEST_FILE = "packages/kernel/test/unit/math-fix.test.ts";

/** Names AC-1 and fails on MATH_GOOD: double rounds to an integer only after the fix. */
const FAILING_FIX_TEST = [
  'import { expect, it } from "vitest";',
  'import { double } from "../../src/math.ts";',
  'it("REQ-010/S-1/AC-1 doubles to a whole number", () => { expect(double(1.25)).toBe(3); });',
  "",
].join("\n");

const MATH_FIXED =
  "export function double(n: number): number { return Math.round(n * 2); }\nexport function half(n: number): number { return n / 2; }\n";

/** Passes the round's test and the red tests, but has no `Math.round`. */
const MATH_CEIL = `export function double(n: number): number { return Math.ceil(n * 2); }\n${MATH_GOOD.split("\n")[1] ?? ""}\n`;

const ROUND_COMMENT = "// checked by the review round";

/** Reads line 1 of the red test file: it fails once the round prepends its comment there. */
const PROOF = `sed -n 1p ${RED_TEST_FILE} | grep -q '^import' && grep -q Math.round ${MATH_FILE}`;

async function reviewed(repo: StoryRepo): Promise<string> {
  const worktree = await greenDone(repo);
  const finding = {
    title: "Double is not a whole number",
    severity: "high",
    criterion: `${TARGET}/AC-1`,
    proof: { command: PROOF, output: "expected 3, got 2.5" },
    class: "fix",
  };
  await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [finding] });
  return worktree;
}

const AUTHOR_RUN = { write: { [FIX_TEST_FILE]: FAILING_FIX_TEST, [RED_TEST_FILE]: `${ROUND_COMMENT}\n${RED_TEST}` } };

async function worktreePaths(root: string): Promise<string[]> {
  return (await git(["worktree", "list", "--porcelain"], root)).split("\n").filter((line) => line.startsWith("worktree "));
}

async function targetSteps(repo: StoryRepo): Promise<Record<string, unknown>[]> {
  return (await jsonLines(repo.root, STEPS)).filter((record) => record["target"] === TARGET);
}

describe("REQ-039/S-2 the fix round replays the review proofs on the tests the review saw", () => {
  it("REQ-039/S-2/AC-1 replays a proof that reads a test file the round changed on the reviewed text, and keeps a failing one open", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await reviewed(repo);
      const pathsBefore = await worktreePaths(repo.root);
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [AUTHOR_RUN, { write: { [MATH_FILE]: MATH_FIXED } }]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const subjects = (await git(["log", "-2", "--format=%s"], worktree)).split("\n");
      expect(subjects).toEqual([`feat(${TARGET}): review fix`, `test(${TARGET}): review`]);
      const names = (await targetSteps(repo)).map((record) => record["step"]);
      expect(names.slice(-2)).toEqual(["review_red", "review_fixed"]);
      const redTest = await readFile(join(worktree, RED_TEST_FILE), "utf8");
      expect(redTest.split("\n")[0]).toBe(ROUND_COMMENT);
      expect(await git(["status", "--porcelain"], worktree)).toBe("");
      const pathsAfter = await worktreePaths(repo.root);
      expect(pathsAfter).toEqual(pathsBefore);
      expect(pathsAfter.some((line) => line.endsWith(".proofs"))).toBe(false);
    });
    // a proof that still fails on the reviewed tests keeps the bug open
    await withStoryRepo(async (repo) => {
      const worktree = await reviewed(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [AUTHOR_RUN, { write: { [MATH_FILE]: MATH_CEIL } }]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const last = (await targetSteps(repo)).at(-1);
      expect(last?.["step"]).toBe("defect");
      expect(last?.["kind"]).toBe("stuck");
      const problems = (last?.["problems"] ?? []) as { code?: string; message?: string }[];
      const failed = problems.filter((problem) => problem.code === "GREEN_CHECK_FAILED");
      expect(failed.some((problem) => (problem.message ?? "").includes("review proofs fails"))).toBe(true);
      expect(await git(["log", "-1", "--format=%s"], worktree)).toBe(`test(${TARGET}): review`);
    });
  });

  it("REQ-039/S-2/AC-1 clears a locked replay worktree left by an interrupted run", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await reviewed(repo);
      const leftover = `${worktree}.proofs`;
      await git(["worktree", "add", "--detach", "--quiet", leftover, "HEAD"], repo.root);
      await git(["worktree", "lock", "--reason", "initializing", leftover], repo.root);
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [AUTHOR_RUN, { write: { [MATH_FILE]: MATH_FIXED } }]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await git(["log", "-1", "--format=%s"], worktree)).toBe(`feat(${TARGET}): review fix`);
      const pathsAfter = await worktreePaths(repo.root);
      expect(pathsAfter.some((line) => line.endsWith(".proofs"))).toBe(false);
    });
  });
});
