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
  RED_TEST,
  RED_TEST_FILE,
  STEPS,
  TARGET,
  withStoryRepo,
  type StoryRepo,
} from "../../support/story-repo.ts";

const BUG_PROOF = `grep -q Math.round ${MATH_FILE}`;
const BUG_TITLE = "Half is not a whole number";
const HALVES = 'it("REQ-010/S-1/AC-2 halves", () => { expect(half(4)).toBe(2); });';
/** The red test file whose AC-2 test has one more assertion, failing on the committed half. */
const RED_TEST_MORE = RED_TEST.replace(HALVES, 'it("REQ-010/S-1/AC-2 halves", () => { expect(half(4)).toBe(2); expect(half(5)).toBe(2); });');
const MATH_FIXED = "export function double(n: number): number { return n * 2; }\nexport function half(n: number): number { return Math.round(Math.floor(n / 2)); }\n";

async function reviewed(repo: StoryRepo): Promise<string> {
  const worktree = await greenDone(repo);
  const finding = { title: BUG_TITLE, severity: "medium", criterion: `${TARGET}/AC-2`, proof: { command: BUG_PROOF, output: "" }, class: "fix" };
  await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [finding] });
  return worktree;
}

async function targetSteps(repo: StoryRepo): Promise<Record<string, unknown>[]> {
  return (await jsonLines(repo.root, STEPS)).filter((record) => record["target"] === TARGET);
}

describe("fix round: a test whose body changed", () => {
  it("REQ-029/S-1/AC-4 sends the developer to a bug proved by an assertion added to an existing test", async () => {
    expect(RED_TEST_MORE).not.toBe(RED_TEST);
    await withStoryRepo(async (repo) => {
      const worktree = await reviewed(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [{ write: { [RED_TEST_FILE]: RED_TEST_MORE } }, { write: { [MATH_FILE]: MATH_FIXED } }]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(2);
      expect(prompts[0]).toContain(BUG_TITLE);
      expect((await git(["log", "-2", "--format=%s"], worktree)).split("\n")).toEqual([`feat(${TARGET}): review fix`, `test(${TARGET}): review`]);
      expect(await git(["log", "-1", "--format=", "--name-only", "HEAD~1"], worktree)).toBe(RED_TEST_FILE);
      const steps = await targetSteps(repo);
      expect(steps.slice(-2).map((record) => record["step"])).toEqual(["review_red", "review_fixed"]);
      expect(steps.some((record) => record["step"] === "defect")).toBe(false);
    });
  });

  it("REQ-029/S-1/AC-5 stops a developer that rewrites the changed test as tampering", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await reviewed(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [
        { write: { [RED_TEST_FILE]: RED_TEST_MORE } },
        { write: { [RED_TEST_FILE]: RED_TEST, [MATH_FILE]: MATH_FIXED }, force: true },
      ]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code).toBe(1);
      expect(await fake.prompts()).toHaveLength(2);
      expect(result.stdout + result.stderr).toContain(`TEST_CHANGED ${RED_TEST_FILE}`);
      const steps = await targetSteps(repo);
      expect(steps.at(-1)?.["step"]).toBe("defect");
      expect(steps.at(-1)?.["kind"]).toBe("test_tampering");
      const reviewRed = steps.findIndex((record) => record["step"] === "review_red");
      expect(reviewRed).toBeGreaterThanOrEqual(0);
      expect(reviewRed).toBeLessThan(steps.length - 1);
      expect(await git(["log", "-1", "--format=%s"], worktree)).toBe(`test(${TARGET}): review`);
    });
  });
});
