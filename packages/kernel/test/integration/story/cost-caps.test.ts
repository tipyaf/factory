import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, MATH_FILE, MATH_GOOD, PROJECT_FILES, RED_TEST, RED_TEST_FILE, TARGET, withStoryRepo } from "../../support/story-repo.ts";

describe("REQ-014/S-1 fx story run with cost caps", () => {
  it("REQ-014/S-1/AC-4 an invalid cap stops the loop before any run", async () => {
    const files = { ".factory/project.yaml": `${PROJECT_FILES[".factory/project.yaml"] ?? ""}cost_caps:\n  story: -1\n` };
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }, { write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code).toBe(1);
      expect(result.stdout + result.stderr).toContain("COST_CAP_INVALID");
      expect((await fake.calls()).filter((call) => "prompt" in call)).toEqual([]);
    }, files);
  });
});
