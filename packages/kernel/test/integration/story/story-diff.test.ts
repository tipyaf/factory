import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, git, jsonLines, MATH_FILE, MATH_GOOD, redDone, STEPS, TARGET, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";

const INTEGRATION = "fx/REQ-010/integration";
const STORY_BRANCH = "fx/REQ-010/S-1";
const LEGACY = "packages/kernel/src/legacy.ts";
const LEGACY_FILES = { [LEGACY]: "// eslint-disable-next-line no-console\nexport const legacy = 1;\n" };

/** Deletes the legacy file on the integration branch, after the story started. */
async function deleteOnIntegration(repo: StoryRepo): Promise<void> {
  const build = join(repo.root, "..", "follow-up");
  await git(["worktree", "add", "-q", build, INTEGRATION], repo.root);
  await git(["rm", "-q", LEGACY], build);
  await git(["commit", "-q", "-m", "chore: drop legacy"], build);
  await git(["worktree", "remove", "--force", build], repo.root);
}

async function targetSteps(repo: StoryRepo): Promise<Record<string, unknown>[]> {
  return (await jsonLines(repo.root, STEPS)).filter((record) => record["target"] === TARGET);
}

describe("REQ-039/S-3 the story's diff reads from the merge base", () => {
  it("REQ-039/S-3/AC-1 a file the integration branch deleted after the story started is not the story's change", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      await deleteOnIntegration(repo);
      const developer = await fakeClaude(join(repo.root, "..", "fake-green"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const green = await fx(["story", "green", TARGET], repo.root, developer.env);
      expect(green.code, green.stdout + green.stderr).toBe(0);
      expect(await git(["log", "-1", "--format=%s", STORY_BRANCH], repo.root)).toBe("feat(REQ-010/S-1): green");
      const afterGreen = await targetSteps(repo);
      expect(afterGreen.at(-1)?.["step"]).toBe("green");
      expect(afterGreen.some((record) => record["step"] === "defect")).toBe(false);

      const reviewer = await fakeClaude(join(repo.root, "..", "fake-review"), [{ write: { ".fx/review.yaml": "format: 1\nfindings: []\n" } }]);
      const review = await fx(["story", "review", TARGET], repo.root, reviewer.env);
      expect(review.code, review.stdout + review.stderr).toBe(0);
      const prompt = (await reviewer.prompts())[0] ?? "";
      expect(prompt).toContain(MATH_FILE);
      expect(prompt).not.toContain("legacy.ts");
      expect(prompt).not.toContain("eslint-disable");
    }, LEGACY_FILES);
    // a forbidden line the story adds still fails
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      await deleteOnIntegration(repo);
      const developer = await fakeClaude(join(repo.root, "..", "fake-green"), [{ write: { [MATH_FILE]: `// @ts-ignore\n${MATH_GOOD}` } }]);
      const green = await fx(["story", "green", TARGET], repo.root, developer.env);
      expect(green.code, green.stdout + green.stderr).toBe(1);
      const last = (await targetSteps(repo)).at(-1);
      expect(last?.["step"]).toBe("defect");
      expect(last?.["kind"]).toBe("stuck");
      const problems = (last?.["problems"] ?? []) as { code?: string; message?: string }[];
      const failed = problems.filter((problem) => problem.code === "GREEN_CHECK_FAILED");
      expect(failed.some((problem) => (problem.message ?? "").includes("forbidden patterns fails"))).toBe(true);
      expect(await git(["log", "-1", "--format=%s", STORY_BRANCH], repo.root)).toBe("test(REQ-010/S-1): red");
    }, LEGACY_FILES);
  });
});
