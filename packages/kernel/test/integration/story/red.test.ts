import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, git, jsonLines, RED_TEST, RED_TEST_FILE, STEPS, TARGET, withStoryRepo, type FakeRun, type StoryRepo } from "../../support/story-repo.ts";

const TEST_FILE = "packages/kernel/test/unit/math.test.ts";

function testFile(lines: readonly string[], imports = 'import { double, half } from "../../src/math.ts";'): string {
  return ['import { expect, it } from "vitest";', imports, ...lines, ""].join("\n");
}

const AC1 = 'it("REQ-010/S-1/AC-1 doubles", () => { expect(double(2)).toBe(4); });';
const AC2 = 'it("REQ-010/S-1/AC-2 halves", () => { expect(half(4)).toBe(2); });';
const GOOD: FakeRun = { write: { [TEST_FILE]: testFile([AC1, AC2]) } };

interface Red {
  readonly code: number;
  readonly stdout: string;
  readonly prompts: string[];
  readonly worktree: string;
}

async function red(repo: StoryRepo, runs: readonly FakeRun[]): Promise<Red> {
  const fake = await fakeClaude(join(repo.root, "..", "fake"), runs);
  const start = await fx(["story", "start", TARGET], repo.root);
  if (start.code !== 0) throw new Error(start.stdout + start.stderr);
  const result = await fx(["story", "red", TARGET], repo.root, fake.env);
  return { code: result.code, stdout: result.stdout + result.stderr, prompts: await fake.prompts(), worktree: join(repo.worktrees, "REQ-010-S-1") };
}

describe("REQ-004/S-3 red step and red gate", () => {
  it("REQ-004/S-3/AC-1 a good red is committed and recorded", async () => {
    await withStoryRepo(async (repo) => {
      const result = await red(repo, [GOOD]);
      expect(result.code, result.stdout).toBe(0);
      expect(await git(["log", "-1", "--format=%s", "fx/REQ-010/S-1"], repo.root)).toBe("test(REQ-010/S-1): red");
      expect(await git(["show", "--name-only", "--format=", "fx/REQ-010/S-1"], repo.root)).toBe(TEST_FILE);
      expect(await git(["status", "--porcelain"], result.worktree)).toBe("");
      const steps = await jsonLines(repo.root, STEPS);
      expect(steps.map((record) => record["step"])).toEqual(["started", "red"]);
      expect(Object.keys(steps[1]?.["fingerprints"] as Record<string, string>).sort()).toEqual(["packages/kernel/test/support/helper.ts", TEST_FILE]);
      expect(result.prompts).toHaveLength(1);
      expect(result.prompts[0]).toContain("### AC-2 — Halves");
      expect(result.prompts[0]).toContain("Every test names the full ID of the AC it proves.");
      expect(result.prompts[0]).toContain("packages/kernel/test/support/helper.ts");
    });
  });

  it("REQ-004/S-3/AC-2 touching code fails the red gate", async () => {
    await withStoryRepo(async (repo) => {
      const result = await red(repo, [{ write: { ...GOOD.write, "packages/kernel/src/index.ts": "export const name = 2;\n" } }]);
      expect(result.code).toBe(1);
      expect(result.stdout).toContain("RED_TOUCHED_CODE packages/kernel/src/index.ts");
    });
  });

  it("REQ-004/S-3/AC-3 every AC must be covered", async () => {
    await withStoryRepo(async (repo) => {
      const result = await red(repo, [{ write: { [TEST_FILE]: testFile([AC1]) } }]);
      expect(result.code).toBe(1);
      expect(result.stdout).toMatch(/RED_AC_UNCOVERED .*REQ-010\/S-1\/AC-2/);
      expect(result.stdout).not.toMatch(/RED_AC_UNCOVERED .*REQ-010\/S-1\/AC-1\b/);
    });
  });

  it("REQ-004/S-3/AC-4 a test that already passes is not red", async () => {
    await withStoryRepo(async (repo) => {
      const passing = 'it("REQ-010/S-1/AC-1 already true", () => { expect(1).toBe(1); });';
      const failing = 'it("REQ-010/S-1/AC-2 not yet", () => { expect(1).toBe(2); });';
      const result = await red(repo, [{ write: { [TEST_FILE]: testFile([passing, failing], "") } }]);
      expect(result.code).toBe(1);
      expect(result.stdout).toContain("RED_NOT_FAILING");
      expect(result.stdout).toContain("REQ-010/S-1/AC-1 already true");
      expect(result.stdout).not.toMatch(/RED_NOT_FAILING .*AC-2/);
    });
  });

  it("REQ-004/S-3/AC-5 one retry with the problems, then a defect", async () => {
    await withStoryRepo(async (repo) => {
      const result = await red(repo, [{ write: { [TEST_FILE]: testFile([AC1]) } }]);
      expect(result.code).toBe(1);
      expect(result.prompts).toHaveLength(2);
      expect(result.prompts[1]).toContain("RED_AC_UNCOVERED");
      expect(result.prompts[0]).not.toContain("RED_AC_UNCOVERED");
      const steps = await jsonLines(repo.root, STEPS);
      expect(steps.at(-1)).toMatchObject({ step: "defect", kind: "red_failed", target: TARGET });
      expect(steps.some((record) => record["step"] === "red")).toBe(false);
      expect(await git(["log", "-1", "--format=%s", "fx/REQ-010/S-1"], repo.root)).toBe("initial");
    });
  });

  it("REQ-004/S-3/AC-6 a missing predicted module is a valid red, another missing module is not", async () => {
    await withStoryRepo(async (repo) => {
      const predicted = await red(repo, [GOOD]);
      expect(predicted.stdout).not.toContain("RED_LOAD_ERROR");
      expect(predicted.code).toBe(0);
    });
    await withStoryRepo(async (repo) => {
      const other = testFile([AC1, AC2], 'import { double, half } from "../../src/other.ts";');
      const result = await red(repo, [{ write: { [TEST_FILE]: other } }]);
      expect(result.code).toBe(1);
      expect(result.stdout).toContain(`RED_LOAD_ERROR ${TEST_FILE}`);
    });
  });
});

describe("REQ-041/S-4 red step and it.each titles", () => {
  it("REQ-041/S-4/AC-3 a red whose only test of a criterion is an it.each test passes", async () => {
    await withStoryRepo(async (repo) => {
      const plain = 'it("REQ-010/S-1/AC-1 doubles", () => { expect(double(2)).toBe(4); });';
      const each = 'it.each([[1]])("REQ-010/S-1/AC-1 doubles %i", () => { expect(double(2)).toBe(4); });';
      expect(RED_TEST).toContain(plain);
      const result = await red(repo, [{ write: { [RED_TEST_FILE]: RED_TEST.replace(plain, each) } }]);
      expect(result.code, result.stdout).toBe(0);
      const mine = (await jsonLines(repo.root, STEPS)).filter((record) => record["target"] === TARGET);
      expect(mine.at(-1)?.["step"]).toBe("red");
      expect(result.stdout).not.toContain("RED_AC_UNCOVERED");
    });
  });
});
