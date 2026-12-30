import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, git, jsonLines, MATH_FILE, MATH_GOOD, redDone, STEPS, TARGET, withStoryRepo, type FakeRun, type StoryRepo } from "../../support/story-repo.ts";

const INDEX_FILE = "packages/kernel/src/index.ts";
const INDEX_TEST_FILE = "packages/kernel/test/unit/index.test.ts";
const FILES = {
  [INDEX_TEST_FILE]: [
    'import { expect, it } from "vitest";',
    'import { name } from "../../src/index.ts";',
    'it("names the component", () => { expect(name).toBe("kernel"); });',
    "",
  ].join("\n"),
};
/** The same older file with a test that skips itself at run time, as one does on a disk that cannot make its case. */
const SKIPPING_FILES = {
  [INDEX_TEST_FILE]: `${FILES[INDEX_TEST_FILE]}it("needs another disk", (context) => { context.skip(); });\n`,
};
const SKIPPED = `${INDEX_TEST_FILE}: "needs another disk" was skipped`;
/** Changes `src/index.ts`, so that the older test stays impacted, and keeps what it expects. */
const CHANGES_INDEX: FakeRun = { write: { [MATH_FILE]: MATH_GOOD, [INDEX_FILE]: 'export const name = "kernel";\nexport const short = "k";\n' } };
const BREAKS_INDEX: FakeRun = { write: { [MATH_FILE]: MATH_GOOD, [INDEX_FILE]: 'export const name = "core";\n' } };
const KEEPS_INDEX: FakeRun = { write: { [MATH_FILE]: MATH_GOOD, [INDEX_FILE]: 'export const name = "kernel";\n' } };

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

describe("REQ-015/S-3 impacted tests at green", () => {
  it("REQ-015/S-3/AC-2 a broken existing test fails the developer run", async () => {
    await withStoryRepo(async (repo) => {
      const result = await green(repo, [BREAKS_INDEX]);
      expect(result.code, result.stdout).toBe(1);
      expect(result.prompts.length).toBeGreaterThanOrEqual(2);
      expect(result.prompts[0]).not.toContain("### impacted tests");
      expect(result.prompts[1]).toContain("### impacted tests");
      expect(result.prompts[1]).toContain("index.test.ts");
      expect(await subject(repo)).toBe("test(REQ-010/S-1): red");
      const defect = result.steps.at(-1);
      expect(defect).toMatchObject({ step: "defect", kind: "stuck", target: TARGET });
      const problems = (defect?.["problems"] ?? []) as { code?: string; message?: string }[];
      expect(problems.some((problem) => (problem.message ?? "").includes("impacted tests fails"))).toBe(true);
    }, FILES);
  });

  it("REQ-015/S-3/AC-2 an impacted test that still passes lets the run be green", async () => {
    await withStoryRepo(async (repo) => {
      const result = await green(repo, [BREAKS_INDEX, KEEPS_INDEX]);
      expect(result.code, result.stdout).toBe(0);
      expect(result.prompts).toHaveLength(2);
      expect(await subject(repo)).toBe("feat(REQ-010/S-1): green");
      expect(result.steps.at(-1)).toMatchObject({ step: "green", target: TARGET });
    }, FILES);
  });

  it("REQ-015/S-3/AC-2 an impacted test that skips itself does not fail the run and is named", async () => {
    await withStoryRepo(async (repo) => {
      const result = await green(repo, [BREAKS_INDEX, CHANGES_INDEX]);
      expect(result.code, result.stdout).toBe(0);
      expect(result.prompts).toHaveLength(2);
      expect(result.prompts[1]).toContain(SKIPPED);
      expect(result.stdout).toContain(SKIPPED);
      expect(result.steps.at(-1)).toMatchObject({ step: "green", target: TARGET, skipped: [SKIPPED] });
    }, SKIPPING_FILES);
  });
});
