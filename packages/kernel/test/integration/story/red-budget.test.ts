import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, git, PROJECT_FILES, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const TEST_FILE = "packages/kernel/test/unit/math.test.ts";
const PROJECT = ".factory/project.yaml";

function source(doubles: number): string {
  const ac1 = Array.from({ length: doubles }, (_, index) => `it("REQ-010/S-1/AC-1 doubles ${String(index + 1)}", () => { expect(double(${String(index)})).toBe(${String(index * 2)}); });`);
  return [
    'import { expect, it } from "vitest";',
    'import { double, half } from "../../src/math.ts";',
    ...ac1,
    'it("REQ-010/S-1/AC-2 halves", () => { expect(half(4)).toBe(2); });',
    "",
  ].join("\n");
}

describe("REQ-008/S-3 the red step enforces the test budget", () => {
  it("REQ-008/S-3/AC-3 a red over the budget goes back to the test author once", async () => {
    const project = `${PROJECT_FILES[PROJECT] ?? ""}tests:\n  budget: { max_tests_per_ac: 3 }\n`;
    await withStoryRepo(
      async (repo) => {
        const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [TEST_FILE]: source(4) } }, { write: { [TEST_FILE]: source(3) } }]);
        const start = await fx(["story", "start", TARGET], repo.root);
        expect(start.code, start.stdout + start.stderr).toBe(0);
        const result = await fx(["story", "red", TARGET], repo.root, fake.env);
        const prompts = await fake.prompts();
        expect(prompts).toHaveLength(2);
        expect(prompts[0]).not.toContain("RED_OVER_BUDGET");
        expect(prompts[1]).toContain("RED_OVER_BUDGET");
        expect(result.code, result.stdout + result.stderr).toBe(0);
        expect(await git(["log", "-1", "--format=%s", "fx/REQ-010/S-1"], repo.root)).toBe("test(REQ-010/S-1): red");
      },
      { [PROJECT]: project },
    );
  });
});
