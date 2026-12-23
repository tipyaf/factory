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
  redDone,
  RED_TEST,
  RED_TEST_FILE,
  STEPS,
  TARGET,
  withStoryRepo,
  type StoryRepo,
} from "../../support/story-repo.ts";

const PROJECT = ".factory/project.yaml";
const REVIEW_ON = { [PROJECT]: (PROJECT_FILES[PROJECT] ?? "").replace("  max_green_runs: 3\n", "  max_green_runs: 3\n  review: true\n") };
const STORY_BRANCH = "fx/REQ-010/S-1";
const INTEGRATION = "fx/REQ-010/integration";
const ROUND_COMMIT = `test(${TARGET}): review`;
/** The red test file plus one failing test that names the finding's criterion. */
const WITH_WHOLE = RED_TEST + 'it("REQ-010/S-1/AC-2 halves to a whole number", () => { expect(half(5)).toBe(2); });\n';

async function reviewed(repo: StoryRepo): Promise<string> {
  const worktree = await greenDone(repo);
  const finding = {
    title: "Half is not a whole number",
    severity: "medium",
    criterion: `${TARGET}/AC-2`,
    proof: { command: `grep -q Math.round ${MATH_FILE}`, output: "" },
    class: "fix",
  };
  await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [finding] });
  return worktree;
}

async function targetSteps(repo: StoryRepo): Promise<Record<string, unknown>[]> {
  return (await jsonLines(repo.root, STEPS)).filter((record) => record["target"] === TARGET);
}

async function subjects(ref: string, cwd: string): Promise<string[]> {
  return (await git(["log", "--format=%s", ref], cwd)).split("\n");
}

describe("REQ-029/S-3 the story lands only from its own branch", () => {
  it("REQ-029/S-3/AC-2 stops a developer that switches branch", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-green"), [{ git: [["switch", "-c", "evil"]], write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "green", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain("STORY_BRANCH_MOVED");
      const last = (await targetSteps(repo)).at(-1);
      expect(last?.["step"]).toBe("defect");
      expect(last?.["kind"]).toBe("branch_moved");
      expect(await subjects(STORY_BRANCH, repo.root)).not.toContain(`feat(${TARGET}): green`);
    });
  });

  it("REQ-029/S-3/AC-3 stops a fix round whose test author detaches HEAD", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await reviewed(repo);
      const tipBefore = await git(["rev-parse", STORY_BRANCH], repo.root);
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [{ git: [["switch", "--detach"]], write: { [RED_TEST_FILE]: WITH_WHOLE } }]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(await fake.prompts()).toHaveLength(1);
      const steps = await targetSteps(repo);
      expect(steps.at(-1)?.["step"]).toBe("defect");
      expect(steps.at(-1)?.["kind"]).toBe("branch_moved");
      const review = steps.map((record) => record["step"]).lastIndexOf("review");
      expect(review).toBeGreaterThanOrEqual(0);
      expect(steps.slice(review).some((record) => record["step"] === "review_red")).toBe(false);
      expect(await git(["rev-parse", STORY_BRANCH], repo.root)).toBe(tipBefore);
      expect(await subjects(STORY_BRANCH, repo.root)).not.toContain(ROUND_COMMIT);
      expect(await subjects("HEAD", worktree)).not.toContain(ROUND_COMMIT);
    }, REVIEW_ON);
  });

  it("REQ-029/S-3/AC-4 refuses to land a story whose worktree left its branch", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      await git(["switch", "-q", "--detach"], worktree);
      const before = await git(["rev-parse", INTEGRATION], repo.root);
      const result = await fx(["story", "land", TARGET], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain("STORY_BRANCH_MOVED");
      expect((await jsonLines(repo.root, STEPS)).some((record) => record["step"] === "landed")).toBe(false);
      expect(await git(["rev-parse", INTEGRATION], repo.root)).toBe(before);
    });
  });

  it("REQ-029/S-3/AC-5 refuses to land a reviewed story without the round's commit", async () => {
    await withStoryRepo(async (repo) => {
      await reviewed(repo);
      // The round's record carries the fingerprint of the tests, here that of the red commit: no test changed.
      const red = (await targetSteps(repo)).find((record) => record["step"] === "red");
      expect(red?.["tests"]).toBeDefined();
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review_red", tests: red?.["tests"] });
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review_fixed" });
      const result = await fx(["story", "land", TARGET], repo.root);
      const output = result.stdout + result.stderr;
      expect(result.code, output).toBe(1);
      expect(output).toContain("STORY_BRANCH_MOVED");
      expect(output).toContain(ROUND_COMMIT);
      expect((await jsonLines(repo.root, STEPS)).some((record) => record["step"] === "landed")).toBe(false);
    }, REVIEW_ON);
  });
});
