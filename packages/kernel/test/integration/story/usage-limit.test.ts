import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  appendLine,
  fakeClaude,
  FIXTURES,
  fx,
  jsonLines,
  PROJECT_FILES,
  redDone,
  RED_TEST,
  RED_TEST_FILE,
  STEPS,
  TARGET,
  withStoryRepo,
  type StoryRepo,
} from "../../support/story-repo.ts";

const PROJECT = PROJECT_FILES[".factory/project.yaml"] ?? "";
const NO_DELAYS = { ".factory/project.yaml": `${PROJECT}  infra_retry_delays_ms: [0, 0, 0]\n` };
const USAGE_LIMIT_OUTPUT = join(FIXTURES, "usage-limit-2.1.307.jsonl");

/** Starts REQ-010/S-1 and pauses it until `until`. */
async function pausedStory(repo: StoryRepo, until: string): Promise<void> {
  const start = await fx(["story", "start", TARGET], repo.root);
  if (start.code !== 0) throw new Error(start.stdout + start.stderr);
  await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "paused", until });
}

describe("REQ-015/S-1 usage-limit pause", () => {
  it("REQ-015/S-1/AC-3 a refused run pauses the story without a defect", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-green"), [{ output: USAGE_LIMIT_OUTPUT, exit: 1 }]);
      const result = await fx(["story", "green", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain("USAGE_LIMIT");
      expect(await fake.prompts()).toHaveLength(1);
      const steps = await jsonLines(repo.root, STEPS);
      expect(steps.at(-1)).toMatchObject({ step: "paused", target: TARGET, until: "2026-12-07T23:50:00.000Z" });
      expect(steps.some((record) => record["step"] === "defect")).toBe(false);
    }, NO_DELAYS);
  });

  it("REQ-015/S-1/AC-3 a refused diagnosis run pauses the story without a defect", async () => {
    const diagnose = `${PROJECT.replace("max_green_runs: 3", "max_green_runs: 3\n  diagnose: true")}  infra_retry_delays_ms: [0, 0, 0]\n`;
    await withStoryRepo(async (repo) => {
      const passing = [
        'import { expect, it } from "vitest";',
        'it("REQ-010/S-1/AC-1 already true", () => { expect(1).toBe(1); });',
        'it("REQ-010/S-1/AC-2 already true", () => { expect(2).toBe(2); });',
        "",
      ].join("\n");
      const writes = { write: { [RED_TEST_FILE]: passing } };
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [writes, writes, { output: USAGE_LIMIT_OUTPUT, exit: 1 }]);
      const start = await fx(["story", "start", TARGET], repo.root, fake.env);
      expect(start.code, start.stdout + start.stderr).toBe(0);
      const result = await fx(["story", "red", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain("USAGE_LIMIT");
      expect(await fake.prompts()).toHaveLength(3);
      const steps = (await jsonLines(repo.root, STEPS)).filter((record) => record["target"] === TARGET);
      expect(steps.at(-1)).toMatchObject({ step: "paused", target: TARGET, until: "2026-12-07T23:50:00.000Z" });
      expect(steps.some((record) => record["step"] === "defect")).toBe(false);
    }, { ".factory/project.yaml": diagnose });
  });

  it("REQ-015/S-1/AC-4 fx story run waits while the story is paused, then resumes", async () => {
    await withStoryRepo(async (repo) => {
      await pausedStory(repo, "2999-01-01T00:00:00.000Z");
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain("STORY_PAUSED");
      expect(result.stdout + result.stderr).toContain("2999-01-01T00:00:00.000Z");
      expect((await fx(["story", "status", TARGET], repo.root)).stdout).toContain("paused until 2999-01-01T00:00:00.000Z");
      expect(await fake.prompts()).toHaveLength(0);
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "paused", until: "2000-01-01T00:00:00.000Z" });
      const resumed = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(resumed.stdout + resumed.stderr).not.toContain("STORY_PAUSED");
      const prompts = await fake.prompts();
      expect(prompts.length).toBeGreaterThan(0);
      expect(prompts[0]).toContain("### AC-2 — Halves");
    });
  });
});

describe("REQ-015/S-1 refused red attempts", () => {
  it("REQ-015/S-1/AC-5 a refused red attempt is recorded", async () => {
    await withStoryRepo(async (repo) => {
      const passing = [
        'import { expect, it } from "vitest";',
        'it("REQ-010/S-1/AC-1 already true", () => { expect(1).toBe(1); });',
        'it("REQ-010/S-1/AC-2 already true", () => { expect(2).toBe(2); });',
        "",
      ].join("\n");
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [RED_TEST_FILE]: passing } }, { write: { [RED_TEST_FILE]: RED_TEST } }]);
      const start = await fx(["story", "start", TARGET], repo.root);
      expect(start.code, start.stdout + start.stderr).toBe(0);
      const result = await fx(["story", "red", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const steps = (await jsonLines(repo.root, STEPS)).filter((record) => record["target"] === TARGET);
      expect(steps.map((record) => record["step"])).toEqual(["started", "red_refused", "committing", "red"]);
      expect(steps[1]).toMatchObject({ step: "red_refused", target: TARGET, attempt: 1 });
      expect((steps[1]?.["problems"] as { code: string }[]).map((problem) => problem.code)).toContain("RED_NOT_FAILING");
    });
  });
});
