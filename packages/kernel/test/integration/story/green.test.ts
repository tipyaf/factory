import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, git, jsonLines, redDone, RED_TEST, RED_TEST_FILE, STEPS, TARGET, withStoryRepo, type FakeRun, type StoryRepo } from "../../support/story-repo.ts";

const MATH = "packages/kernel/src/math.ts";
const DOUBLE = "export function double(n: number): number { return n * 2; }";
const GOOD: FakeRun = { write: { [MATH]: `${DOUBLE}\nexport function half(n: number): number { return n / 2; }\n` } };
const HALF_WRONG: FakeRun = { write: { [MATH]: `${DOUBLE}\nexport function half(n: number): number { return n; }\n` } };
const TYPE_ERROR: FakeRun = {
  write: { [MATH]: `${DOUBLE}\nexport function half(n: number): number { const label: string = 1; return label === "" ? 0 : n / 2; }\n` },
};

interface Green {
  readonly code: number;
  readonly stdout: string;
  readonly prompts: string[];
  readonly steps: Record<string, unknown>[];
}

async function green(repo: StoryRepo, runs: readonly FakeRun[]): Promise<Green> {
  await redDone(repo);
  const fake = await fakeClaude(join(repo.root, "..", "fake-green"), runs);
  const result = await fx(["story", "green", TARGET], repo.root, fake.env);
  return { code: result.code, stdout: result.stdout + result.stderr, prompts: await fake.prompts(), steps: await jsonLines(repo.root, STEPS) };
}

async function subject(repo: StoryRepo): Promise<string> {
  return git(["log", "-1", "--format=%s", "fx/REQ-010/S-1"], repo.root);
}

describe("REQ-004/S-5 green step", () => {
  it("REQ-004/S-5/AC-1 green on the second run, with the failing output in its prompt", async () => {
    await withStoryRepo(async (repo) => {
      const result = await green(repo, [HALF_WRONG, GOOD]);
      expect(result.code, result.stdout).toBe(0);
      expect(result.prompts).toHaveLength(2);
      expect(result.prompts[1]).toContain("expected 4 to be 2");
      expect(result.prompts[0]).not.toContain("expected 4 to be 2");
      expect(result.prompts[0]).toContain("### AC-2 — Halves");
      expect(result.prompts[0]).toContain(MATH);
      expect(await subject(repo)).toBe("feat(REQ-010/S-1): green");
      expect(await git(["show", "--name-only", "--format=", "fx/REQ-010/S-1"], repo.root)).toBe(MATH);
      expect(result.steps.map((record) => record["step"])).toEqual(["started", "committing", "red", "committing", "green"]);
      expect(result.steps.at(-1)).toMatchObject({ target: TARGET, level: "L0" });
    });
  });

  it("REQ-004/S-5/AC-2 stuck after max_green_runs runs", async () => {
    await withStoryRepo(async (repo) => {
      const result = await green(repo, [HALF_WRONG]);
      expect(result.code).toBe(1);
      expect(result.prompts).toHaveLength(3);
      const defect = result.steps.at(-1);
      expect(defect).toMatchObject({ step: "defect", kind: "stuck", target: TARGET });
      expect((defect?.["problems"] as unknown[]).length).toBeGreaterThan(0);
      expect(await subject(repo)).toBe("test(REQ-010/S-1): red");
    });
  });

  it("REQ-004/S-5/AC-3 a test edit stops at once as tampering", async () => {
    await withStoryRepo(async (repo) => {
      const tamper: FakeRun = { force: true, write: { ...GOOD.write, [RED_TEST_FILE]: RED_TEST.replace("toBe(2)", "toBe(4)") } };
      const result = await green(repo, [tamper, GOOD]);
      expect(result.code).toBe(1);
      expect(result.prompts).toHaveLength(1);
      expect(result.stdout).toContain(`TEST_CHANGED ${RED_TEST_FILE}`);
      expect(result.steps.at(-1)).toMatchObject({ step: "defect", kind: "test_tampering", target: TARGET });
      expect(await subject(repo)).toBe("test(REQ-010/S-1): red");
    });
  });

  it("REQ-004/S-5/AC-4 type errors block green and reach the next prompt", async () => {
    await withStoryRepo(async (repo) => {
      const result = await green(repo, [TYPE_ERROR, GOOD]);
      expect(result.code, result.stdout).toBe(0);
      expect(result.prompts).toHaveLength(2);
      expect(result.prompts[1]).toContain("TS2322");
      expect(await git(["rev-list", "--count", "fx/REQ-010/S-1~1..fx/REQ-010/S-1"], repo.root)).toBe("1");
      expect(await git(["log", "-2", "--format=%s", "fx/REQ-010/S-1"], repo.root)).toBe("feat(REQ-010/S-1): green\ntest(REQ-010/S-1): red");
      expect(await git(["show", "fx/REQ-010/S-1:" + MATH], repo.root)).toBe((GOOD.write?.[MATH] ?? "").trim());
    });
  });
});
