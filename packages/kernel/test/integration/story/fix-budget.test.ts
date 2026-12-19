import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  appendLine,
  fakeClaude,
  fx,
  git,
  greenDone,
  jsonLines,
  PROJECT_FILES,
  STEPS,
  STORY,
  TARGET,
  withStoryRepo,
  type StoryRepo,
} from "../../support/story-repo.ts";

const PROJECT = ".factory/project.yaml";
const AC1 = `${TARGET}/AC-1`;
const ROUND_TEST_FILE = "packages/kernel/test/unit/math-round.test.ts";

/** Names AC-1 and fails on the green code: one more AC-1 test than a budget of 1 allows. */
const ROUND_TEST = [
  'import { expect, it } from "vitest";',
  'import { double } from "../../src/math.ts";',
  'it("REQ-010/S-1/AC-1 doubles one into three", () => { expect(double(1)).toBe(3); });',
  "",
].join("\n");

const STORY_BUDGET_ONE = {
  [STORY]: (PROJECT_FILES[STORY] ?? "").replace("rules: [TST-001]", "test_budget: { max_tests_per_ac: 1 }\nrules: [TST-001]"),
};
const PROJECT_BUDGET_ONE = { [PROJECT]: `${PROJECT_FILES[PROJECT] ?? ""}tests:\n  budget: { max_tests_per_ac: 1 }\n` };

async function reviewed(repo: StoryRepo): Promise<string> {
  const worktree = await greenDone(repo);
  const finding = { title: "One does not double", severity: "medium", criterion: AC1, proof: { command: "exit 1", output: "" }, class: "fix" };
  await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [finding] });
  return worktree;
}

async function expectRefusedOverBudget(repo: StoryRepo): Promise<void> {
  const worktree = await reviewed(repo);
  const before = await git(["rev-parse", "HEAD"], worktree);
  const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [{ write: { [ROUND_TEST_FILE]: ROUND_TEST } }]);
  const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
  expect(result.code).toBe(1);
  const prompts = await fake.prompts();
  expect(prompts).toHaveLength(2);
  expect(prompts[1]).toContain("RED_OVER_BUDGET");
  expect(prompts[1]).toContain(AC1);
  const steps = await jsonLines(repo.root, STEPS);
  expect(steps.at(-1)).toMatchObject({ step: "defect", kind: "review_red_failed", target: TARGET });
  expect(JSON.stringify(steps.at(-1))).toContain("RED_OVER_BUDGET");
  expect(JSON.stringify(steps.at(-1))).toContain(AC1);
  expect(steps.some((record) => record["step"] === "review_red")).toBe(false);
  expect(await git(["rev-parse", "HEAD"], worktree)).toBe(before);
  expect(await git(["status", "--porcelain"], worktree)).toBe("");
}

describe("REQ-016/S-1 the fix round keeps to the test budget", () => {
  it("REQ-016/S-1/AC-2 a round over the story's budget is refused twice, then recorded as review_red_failed", async () => {
    await withStoryRepo(expectRefusedOverBudget, STORY_BUDGET_ONE);
  });

  it("REQ-016/S-1/AC-2 without a story budget, the project's budget applies", async () => {
    await withStoryRepo(expectRefusedOverBudget, PROJECT_BUDGET_ONE);
  });
});

describe("REQ-046/S-1 the fix round prompt carries the counts of the story branch", () => {
  it("REQ-046/S-1/AC-2 the first prompt says AC-1 is full at 1 of 1 titles used", async () => {
    await withStoryRepo(async (repo) => {
      await reviewed(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [{}]);
      await fx(["story", "fix", TARGET], repo.root, fake.env);
      const prompts = await fake.prompts();
      expect(prompts.length).toBeGreaterThan(0);
      expect(prompts[0]?.split("\n")).toContain(
        `- ${AC1}: 1 of 1 titles used (full: add no title; add the finding's assertion to one of its existing tests so it fails now, or repair its failing test that the finding's proof names)`,
      );
    }, STORY_BUDGET_ONE);
  });
});

describe("REQ-046/S-2 a round stopped by a full budget says to amend the spec", () => {
  it("REQ-046/S-2/AC-2 the review_red_failed defect and the second prompt hold FIX_BUDGET_FULL", async () => {
    await withStoryRepo(async (repo) => {
      await reviewed(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [{ write: { [ROUND_TEST_FILE]: ROUND_TEST } }]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code).toBe(1);
      const steps = await jsonLines(repo.root, STEPS);
      const last = steps.at(-1);
      expect(last).toMatchObject({ step: "defect", kind: "review_red_failed", target: TARGET });
      const problems = (last?.["problems"] ?? []) as readonly { code: string; message: string }[];
      expect(problems.map((problem) => problem.code)).toContain("RED_OVER_BUDGET");
      const full = problems.find((problem) => problem.code === "FIX_BUDGET_FULL");
      expect(full?.message.startsWith(`${AC1} holds 1 of 1 test titles`)).toBe(true);
      expect(full?.message).toContain(`fx spec amend ${TARGET}`);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(2);
      expect(prompts[1]).toContain("FIX_BUDGET_FULL");
    }, STORY_BUDGET_ONE);
  });
});
