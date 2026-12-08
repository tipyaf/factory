import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, jsonLines, PROJECT_FILES, redDone, STEPS, TARGET, withStoryRepo, type FakeRun } from "../../support/story-repo.ts";

const PROJECT = PROJECT_FILES[".factory/project.yaml"] ?? "";
const ONE_RUN = PROJECT.replace("max_green_runs: 3", "max_green_runs: 1");
const DIAGNOSE = ONE_RUN.replace("max_green_runs: 1", "max_green_runs: 1\n  diagnose: true");

const MATH = "packages/kernel/src/math.ts";
const HALF_WRONG: FakeRun = {
  write: { [MATH]: "export function double(n: number): number { return n * 2; }\nexport function half(n: number): number { return n; }\n" },
};
const SUMMARY = "The test expects half of 4 to be 2 and the code returns 4; the test follows the AC.";
const DIAGNOSIS: FakeRun = {
  write: {
    ".fx/diagnosis.yaml": ["format: 1", "cause: test", `summary: ${SUMMARY}`, "recommendation: Read the test again, then retry.", ""].join("\n"),
  },
};

describe("REQ-012/S-4 a stuck story carries its diagnosis", () => {
  it("REQ-012/S-4/AC-3 the diagnosis lands on the stuck defect and in the status, and only with story_loop.diagnose", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await redDone(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-green"), [HALF_WRONG, DIAGNOSIS]);
      const result = await fx(["story", "green", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(2);
      expect(prompts[1]).toContain(".fx/diagnosis.yaml");
      const defect = (await jsonLines(repo.root, STEPS)).at(-1);
      expect(defect).toMatchObject({ step: "defect", kind: "stuck", target: TARGET });
      expect(defect?.["diagnosis"]).toMatchObject({ cause: "test", summary: SUMMARY });
      expect(existsSync(join(worktree, ".fx", "diagnosis.yaml"))).toBe(false);
      const status = await fx(["story", "status", TARGET], repo.root);
      expect(status.stdout).toContain(SUMMARY);
    }, { ".factory/project.yaml": DIAGNOSE });
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-green"), [HALF_WRONG, DIAGNOSIS]);
      const result = await fx(["story", "green", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(await fake.prompts()).toHaveLength(1);
      const defect = (await jsonLines(repo.root, STEPS)).at(-1);
      expect(defect).toMatchObject({ step: "defect", kind: "stuck", target: TARGET });
      expect(defect).not.toHaveProperty("diagnosis");
    }, { ".factory/project.yaml": ONE_RUN });
  });
});
