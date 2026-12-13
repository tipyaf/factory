import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, MATH_FILE, MATH_GOOD, PROJECT_FILES, STORY, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const TEST_FILE = "packages/kernel/test/unit/math-owned.test.ts";
const PASSING_TEST = [
  'import { expect, it } from "vitest";',
  'import { double, half } from "../../src/math.ts";',
  'it("REQ-010/S-1/AC-1 doubles", () => { expect(double(2)).toBe(4); });',
  'it("REQ-010/S-1/AC-2 halves", () => { expect(half(4)).toBe(2); });',
  "",
].join("\n");

/** S-1 a test-only story, and `math.ts` already built. */
const FILES = {
  [STORY]: (PROJECT_FILES[STORY] ?? "").replace("component: kernel\n", "component: kernel\nkind: tests\n"),
  [MATH_FILE]: MATH_GOOD,
};

async function expectRefused(step: string): Promise<void> {
  await withStoryRepo(async (repo) => {
    const result = await fx(["story", step, TARGET], repo.root);
    const output = result.stdout + result.stderr;
    expect(result.code, output).toBe(1);
    expect(output.match(/STORY_KIND_TESTS/g)).toHaveLength(1);
    expect(output).toContain(`${TARGET} is a test-only story: it has no ${step} step`);
  }, FILES);
}

describe("REQ-024/S-7 the code steps and the status of a test-only story", () => {
  it("REQ-024/S-7/AC-1 fx story green exits 1 with one STORY_KIND_TESTS problem", async () => {
    await expectRefused("green");
  });

  it("REQ-024/S-7/AC-1 fx story review exits 1 with one STORY_KIND_TESTS problem", async () => {
    await expectRefused("review");
  });

  it("REQ-024/S-7/AC-1 fx story fix exits 1 with one STORY_KIND_TESTS problem", async () => {
    await expectRefused("fix");
  });

  it("REQ-024/S-7/AC-2 gives land once the story branch holds the red commit", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [TEST_FILE]: PASSING_TEST } }]);
      for (const step of ["start", "red"]) {
        const result = await fx(["story", step, TARGET], repo.root, fake.env);
        expect(result.code, result.stdout + result.stderr).toBe(0);
      }
      const status = await fx(["story", "status", TARGET], repo.root);
      expect(status.stdout).toContain(`${TARGET}: next step land`);
    }, FILES);
  });

  it("REQ-024/S-7/AC-2 does not give land before the red commit", async () => {
    await withStoryRepo(async (repo) => {
      const start = await fx(["story", "start", TARGET], repo.root);
      expect(start.code, start.stdout + start.stderr).toBe(0);
      const status = await fx(["story", "status", TARGET], repo.root);
      expect(status.stdout).toContain(`${TARGET}: next step`);
      expect(status.stdout).not.toContain(`${TARGET}: next step land`);
    }, FILES);
  });
});
