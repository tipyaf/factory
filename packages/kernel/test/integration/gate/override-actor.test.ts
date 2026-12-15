import { describe, expect, it } from "vitest";
import { appendLine, fx, jsonLines, STEPS, TARGET, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";

const GATES = ".factory/state/gates.jsonl";
const OVERRIDES = ".factory/state/overrides.jsonl";
const CORRECTIONS = ".factory/state/corrections.jsonl";
const REASON = "the build failure is a known flake";

async function failingBuild(repo: StoryRepo): Promise<void> {
  await appendLine(repo.root, GATES, {
    at: new Date().toISOString(),
    level: "L0",
    stage: "build",
    target: TARGET,
    result: "fail",
    problems: [{ code: "TESTS_FAILED", message: "a test failed", line: 0 }],
    fingerprints: {},
    overridden: false,
  });
}

function override(repo: StoryRepo, actor: string): ReturnType<typeof fx> {
  return fx(["gate", "override", "build", TARGET, "--reason", REASON, "--cause", "test"], repo.root, { FX_ACTOR: actor });
}

describe("REQ-025/S-4 overrides and corrections name their actor", () => {
  it("REQ-025/S-4/AC-2 an override records the declared actor, and none without FX_ACTOR", async () => {
    await withStoryRepo(async (repo) => {
      await failingBuild(repo);
      const first = await override(repo, "orchestrator");
      expect(first.code, first.stdout + first.stderr).toBe(0);
      await failingBuild(repo);
      const second = await override(repo, "");
      expect(second.code, second.stdout + second.stderr).toBe(0);
      const overrides = await jsonLines(repo.root, OVERRIDES);
      expect(overrides).toHaveLength(2);
      expect(overrides[0]).toMatchObject({ stage: "build", target: TARGET, actor: "orchestrator", by: "Ada" });
      expect(overrides[1]).toMatchObject({ stage: "build", target: TARGET, by: "Ada" });
      expect(overrides[1]).not.toHaveProperty("actor");
    });
  });

  it("REQ-025/S-4/AC-3 a retry and a correction record the declared actor", async () => {
    await withStoryRepo(async (repo) => {
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "defect", kind: "stuck", problems: [] });
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: "REQ-010/S-2", step: "landed" });
      const env = { FX_ACTOR: "user" };
      const retry = await fx(["story", "retry", TARGET, "--reason", "playbook fixed, try again", "--cause", "kernel"], repo.root, env);
      expect(retry.code, retry.stdout + retry.stderr).toBe(0);
      const correct = await fx(["story", "correct", "REQ-010/S-2", "--reason", "fixture spelled apart by hand", "--cause", "kernel"], repo.root, env);
      expect(correct.code, correct.stdout + correct.stderr).toBe(0);
      expect((await jsonLines(repo.root, OVERRIDES)).at(-1)).toMatchObject({ target: TARGET, actor: "user", by: "Ada" });
      expect((await jsonLines(repo.root, CORRECTIONS)).at(-1)).toMatchObject({ target: "REQ-010/S-2", actor: "user", by: "Ada" });
    });
  });

  it("REQ-025/S-4/AC-4 an invalid actor stops the override before it writes", async () => {
    await withStoryRepo(async (repo) => {
      await failingBuild(repo);
      const gatesBefore = await jsonLines(repo.root, GATES);
      const overridesBefore = await jsonLines(repo.root, OVERRIDES);
      const result = await override(repo, "Ada");
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain("ACTOR_INVALID");
      expect(await jsonLines(repo.root, GATES)).toEqual(gatesBefore);
      expect(await jsonLines(repo.root, OVERRIDES)).toEqual(overridesBefore);
    });
  });
});
