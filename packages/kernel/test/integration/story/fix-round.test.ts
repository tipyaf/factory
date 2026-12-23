import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appendLine, fakeClaude, fx, git, greenDone, jsonLines, MATH_FILE, STEPS, TARGET, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";
import { commitHostTest, commitWithSubject, expectHostTestAt, expectTestsRecord, testFilesAt } from "../../support/tests-record.ts";

const FIX_TEST_FILE = "packages/kernel/test/unit/math-fix.test.ts";

/** Names AC-1 and fails on MATH_GOOD: double rounds to an integer only after the fix. */
const FAILING_FIX_TEST = [
  'import { expect, it } from "vitest";',
  'import { double } from "../../src/math.ts";',
  'it("REQ-010/S-1/AC-1 doubles to a whole number", () => { expect(double(1.25)).toBe(3); });',
  "",
].join("\n");

/** Names AC-1 and already passes on MATH_GOOD. */
const PASSING_FIX_TEST = [
  'import { expect, it } from "vitest";',
  'import { double } from "../../src/math.ts";',
  'it("REQ-010/S-1/AC-1 doubles three", () => { expect(double(3)).toBe(6); });',
  "",
].join("\n");

const MATH_FIXED =
  "export function double(n: number): number { return Math.round(n * 2); }\nexport function half(n: number): number { return n / 2; }\n";

function finding(kind: string): Record<string, unknown> {
  return {
    title: "Double is not a whole number",
    severity: "high",
    criterion: `${TARGET}/AC-1`,
    proof: { command: `grep -q Math.round ${MATH_FILE}`, output: "expected 3, got 2.5" },
    class: kind,
  };
}

async function reviewed(repo: StoryRepo, kind = "fix"): Promise<string> {
  const worktree = await greenDone(repo);
  await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [finding(kind)] });
  return worktree;
}

describe("REQ-011/S-4 fx story fix", () => {
  it("REQ-011/S-4/AC-3 a fix round commits a red and a fix", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await reviewed(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [
        { write: { [FIX_TEST_FILE]: FAILING_FIX_TEST } },
        { write: { [MATH_FILE]: MATH_FIXED } },
      ]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(2);
      expect(prompts[0]).toContain("Double is not a whole number");
      expect(prompts[1]).toContain("Double is not a whole number");
      const subjects = (await git(["log", "-2", "--format=%s"], worktree)).split("\n");
      expect(subjects).toEqual([`feat(${TARGET}): review fix`, `test(${TARGET}): review`]);
      const steps = (await jsonLines(repo.root, STEPS)).filter((record) => record["target"] === TARGET);
      const names = steps.map((record) => record["step"]);
      expect(names.slice(-2)).toEqual(["review_red", "review_fixed"]);
      const reviewRed = steps.find((record) => record["step"] === "review_red");
      const roundCommit = await git(["rev-parse", "HEAD~1"], worktree);
      expect(Object.keys(await testFilesAt(repo.root, roundCommit))).toEqual(
        expect.arrayContaining([FIX_TEST_FILE, "packages/kernel/test/unit/math.test.ts"]),
      );
      await expectTestsRecord(repo.root, reviewRed, roundCommit);
    });
  });

  it("REQ-011/S-4/AC-3 a review without a fix finding has nothing to fix", async () => {
    await withStoryRepo(async (repo) => {
      await reviewed(repo, "unproven");
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [{ write: { [FIX_TEST_FILE]: FAILING_FIX_TEST } }]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.stdout + result.stderr).toContain("FIX_NOTHING");
      expect(result.code).toBe(0);
      expect(await fake.prompts()).toHaveLength(0);
      const names = (await jsonLines(repo.root, STEPS)).map((record) => record["step"]);
      expect(names).not.toContain("review_red");
      expect(names).not.toContain("review_fixed");
    });
  });

  it("REQ-011/S-4/AC-4 a fix-round test that already passes is refused", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await reviewed(repo);
      const before = await git(["rev-parse", "HEAD"], worktree);
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [{ write: { [FIX_TEST_FILE]: PASSING_FIX_TEST } }]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(await fake.prompts()).toHaveLength(2);
      const steps = await jsonLines(repo.root, STEPS);
      expect(steps.at(-1)).toMatchObject({ step: "defect", kind: "review_red_failed", target: TARGET });
      expect(steps.some((record) => record["step"] === "review_red")).toBe(false);
      expect(await git(["rev-parse", "HEAD"], worktree)).toBe(before);
    });
  });
});

describe("REQ-056/S-2 the fix round record", () => {
  it("REQ-056/S-2/AC-2 holds one fingerprint of the test files without the host test, and the round's test commit", async () => {
    await withStoryRepo(async (repo) => {
      await commitHostTest(await reviewed(repo));
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [
        { write: { [FIX_TEST_FILE]: FAILING_FIX_TEST } },
        { write: { [MATH_FILE]: MATH_FIXED } },
      ]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);

      const commit = await commitWithSubject(repo.root, "fx/REQ-010/S-1", `test(${TARGET}): review`);
      await expectHostTestAt(repo.root, commit);
      const records = (await jsonLines(repo.root, STEPS)).filter((row) => row["target"] === TARGET && row["step"] === "review_red");
      expect(records).toHaveLength(1);
      await expectTestsRecord(repo.root, records[0], commit);
    });
  });
});
