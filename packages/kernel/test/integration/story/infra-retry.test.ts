import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, git, jsonLines, PROJECT_FILES, redDone, RED_TEST, RED_TEST_FILE, STEPS, TARGET, withStoryRepo, type FakeRun } from "../../support/story-repo.ts";

const RUNS = ".factory/state/runs.jsonl";
const PROJECT = PROJECT_FILES[".factory/project.yaml"] ?? "";
const NO_DELAYS = { ".factory/project.yaml": `${PROJECT}  infra_retry_delays_ms: [0, 0, 0]\n` };
const CRASH: FakeRun = { exit: 1, output: "/dev/null" };

async function runsOf(root: string, step: string): Promise<Record<string, unknown>[]> {
  return (await jsonLines(root, RUNS)).filter((record) => record["step"] === step);
}

describe("REQ-012/S-3 infrastructure failures are retried", () => {
  it("REQ-012/S-3/AC-3 a transient failure is absorbed", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [CRASH, CRASH, { write: { [RED_TEST_FILE]: RED_TEST } }]);
      const start = await fx(["story", "start", TARGET], repo.root);
      expect(start.code, start.stdout + start.stderr).toBe(0);
      const result = await fx(["story", "red", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await git(["log", "-1", "--format=%s", "fx/REQ-010/S-1"], repo.root)).toBe("test(REQ-010/S-1): red");
      expect(await runsOf(repo.root, "red")).toHaveLength(3);
      expect(await fake.prompts()).toHaveLength(3);
    }, NO_DELAYS);
  });

  it("REQ-012/S-3/AC-4 a lasting failure stops the story", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-green"), [CRASH]);
      const result = await fx(["story", "green", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(await runsOf(repo.root, "green")).toHaveLength(4);
      const defect = (await jsonLines(repo.root, STEPS)).at(-1);
      expect(defect).toMatchObject({ step: "defect", kind: "infrastructure", target: TARGET });
      expect((defect?.["problems"] as { code: string }[]).map((problem) => problem.code)).toContain("ENGINE_FAILED");
      expect(await git(["log", "-1", "--format=%s", "fx/REQ-010/S-1"], repo.root)).toBe("test(REQ-010/S-1): red");
    }, NO_DELAYS);
  });
});
