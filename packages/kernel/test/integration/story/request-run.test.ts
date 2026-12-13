import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, git, jsonLines, MATH_FILE, MATH_GOOD, PROJECT_FILES, REQ, RED_TEST, RED_TEST_FILE, STEPS, withStoryRepo } from "../../support/story-repo.ts";

const S2_STORY = `${REQ}/stories/S-2.md`;

const SQUARE_TEST_FILE = "packages/kernel/test/unit/square.test.ts";
const SQUARE_TEST = [
  'import { expect, it } from "vitest";',
  'import { square } from "../../src/square.ts";',
  'it("REQ-010/S-2/AC-1 squares", () => { expect(square(3)).toBe(9); });',
  "",
].join("\n");
const SQUARE_FILE = "packages/kernel/src/square.ts";
const SQUARE_GOOD = "export function square(n: number): number { return n * n; }\n";

function indexOf(steps: readonly Record<string, unknown>[], target: string, step: string): number {
  return steps.findIndex((record) => record["target"] === target && record["step"] === step);
}

describe("REQ-022/S-1 fx request run", () => {
  it("REQ-022/S-1/AC-3 lands the stories of the request in dependency order", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [
        { write: { [RED_TEST_FILE]: RED_TEST } },
        { write: { [MATH_FILE]: MATH_GOOD } },
        { write: { [SQUARE_TEST_FILE]: SQUARE_TEST } },
        { write: { [SQUARE_FILE]: SQUARE_GOOD } },
      ]);
      const result = await fx(["request", "run", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain("request REQ-010: 2 stories landed");
      const steps = await jsonLines(repo.root, STEPS);
      const landed = indexOf(steps, "REQ-010/S-1", "landed");
      const started = indexOf(steps, "REQ-010/S-2", "started");
      expect(landed).toBeGreaterThanOrEqual(0);
      expect(started).toBeGreaterThan(landed);
    });
  });

  it("REQ-022/S-1/AC-3 an order problem is printed and exits with 1 before any story runs", async () => {
    await withStoryRepo(async (repo) => {
      const s2 = String(PROJECT_FILES[S2_STORY]).replace("depends_on: [S-1]", "depends_on: [S-1, S-9]");
      await writeFile(join(repo.root, S2_STORY), s2);
      await git(["commit", "-q", "-am", "S-2 depends on S-9"], repo.root);
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ exit: 1 }]);
      const result = await fx(["request", "run", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain("DEPENDENCY_UNKNOWN");
      expect(await fake.calls()).toEqual([]);
      expect(await jsonLines(repo.root, STEPS)).toEqual([]);
    });
  });

  it("REQ-022/S-1/AC-4 stops at the first story that does not land", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{}]);
      const result = await fx(["request", "run", "REQ-010"], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout).not.toContain("stories landed");
      const steps = await jsonLines(repo.root, STEPS);
      expect(steps.at(-1)).toMatchObject({ step: "defect", kind: "red_failed", target: "REQ-010/S-1" });
      expect(steps.filter((record) => record["target"] === "REQ-010/S-2")).toEqual([]);
    });
  });
});
