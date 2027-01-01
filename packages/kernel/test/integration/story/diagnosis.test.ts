import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CUT, fakeClaude, fx, jsonLines, PROJECT_FILES, RED_TEST_FILE, redDone, STEPS, TARGET, withStoryRepo, type FakeRun } from "../../support/story-repo.ts";
import { withoutCodes } from "../../support/prompt-quotes.ts";

const PROJECT = PROJECT_FILES[".factory/project.yaml"] ?? "";
const ONE_RUN = PROJECT.replace("max_green_runs: 3", "max_green_runs: 1");
const DIAGNOSE = ONE_RUN.replace("max_green_runs: 1", "max_green_runs: 1\n  diagnose: true");
const RED_DIAGNOSE = PROJECT.replace("max_green_runs: 3", "max_green_runs: 3\n  diagnose: true");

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
      const retried = await fx(["story", "retry", TARGET, "--reason", "Halve in half(), not in its caller.", "--cause", "code"], repo.root);
      expect(retried.code, retried.stdout + retried.stderr).toBe(0);
      const again = await fakeClaude(join(repo.root, "..", "fake-again"), [HALF_WRONG, DIAGNOSIS]);
      await fx(["story", "green", TARGET], repo.root, again.env);
      const developer = withoutCodes((await again.prompts())[0] ?? "");
      expect(developer).toContain("--- BEGIN retry reason ---\nHalve in half(), not in its caller.\n--- END retry reason ---");
      expect(developer).toContain(`Summary: ${SUMMARY}`);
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

  const ONE_PASSES: FakeRun = {
    write: {
      [RED_TEST_FILE]: [
        'import { expect, it } from "vitest";',
        'it("REQ-010/S-1/AC-1 already true", () => { expect(1).toBe(1); });',
        'it("REQ-010/S-1/AC-2 not yet", () => { expect(1).toBe(2); });',
        "",
      ].join("\n"),
    },
  };

  it("REQ-012/S-4/AC-2 the verifier of a red_failed defect gets the red gate's check output", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake-red"), [ONE_PASSES, ONE_PASSES, DIAGNOSIS]);
      const start = await fx(["story", "start", TARGET], repo.root, fake.env);
      expect(start.code, start.stdout + start.stderr).toBe(0);
      const result = await fx(["story", "red", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      const defect = (await jsonLines(repo.root, STEPS)).at(-1);
      expect(defect).toMatchObject({ step: "defect", kind: "red_failed", target: TARGET });
      expect(defect?.["diagnosis"]).toMatchObject({ cause: "test" });
      const verifier = (await fake.prompts()).at(-1) ?? "";
      expect(verifier).toContain(".fx/diagnosis.yaml");
      expect(verifier).toContain("expected 1 to be 2");
    }, { ".factory/project.yaml": RED_DIAGNOSE });
  });

  it("REQ-012/S-4/AC-3 the diagnosis of a run that did not end is not recorded", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-green"), [HALF_WRONG, { ...DIAGNOSIS, ...CUT }]);
      const result = await fx(["story", "green", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(await fake.prompts()).toHaveLength(2);
      expect((await jsonLines(repo.root, STEPS)).at(-1)).toMatchObject({ step: "defect", kind: "stuck", diagnosis: null });
    }, { ".factory/project.yaml": DIAGNOSE });
  });
});
