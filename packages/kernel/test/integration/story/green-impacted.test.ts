import { chmod, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { adopted, dropSteps, ofStep, STORY_BRANCH } from "../../support/adopt-state.ts";
import { appendLine, fakeClaude, FIXTURES, fx, git, jsonLines, MATH_FILE, MATH_GOOD, RED_TEST, RED_TEST_FILE, redDone, STEPS, TARGET, withStoryRepo, type FakeRun, type StoryRepo } from "../../support/story-repo.ts";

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

const MATH_FIXED = "export function double(n: number): number { return n * 2; }\nexport function half(n: number): number { return Math.floor(n / 2); }\n";
/** The red test file with one more AC-2 test, failing on MATH_GOOD. */
const RED_TEST_PLUS = RED_TEST + 'it("REQ-010/S-1/AC-2 halves to a whole number", () => { expect(half(5)).toBe(2); });\n';
const GAP_TEST_FILE = "packages/kernel/test/unit/math-gap.test.ts";
const GAP_TEST = ['import { expect, it } from "vitest";', 'import { double } from "../../src/math.ts";', 'it("REQ-010/S-1/AC-1 doubles a negative number", () => { expect(double(-3)).toBe(-6); });', ""].join("\n");

/** A green story whose older test skipped itself; `src/index.ts` is changed, so that it stays impacted. */
async function skippedGreen(repo: StoryRepo): Promise<{ worktree: string; commit: string }> {
  const result = await green(repo, [CHANGES_INDEX]);
  expect(result.code, result.stdout).toBe(0);
  return { worktree: join(repo.worktrees, "REQ-010-S-1"), commit: await git(["rev-parse", STORY_BRANCH], repo.root) };
}

async function reviewed(repo: StoryRepo, criterion: string, command: string): Promise<void> {
  const finding = { title: "Half is not a whole number", severity: "medium", criterion: `${TARGET}/${criterion}`, proof: { command, output: "" }, class: "fix" };
  await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [finding] });
}

describe("REQ-015/S-3 a skipped impacted test in every record of a passing run", () => {
  it("REQ-015/S-3/AC-2 a green commit adopted after its checks names the skipped test", async () => {
    await withStoryRepo(async (repo) => {
      const { commit } = await skippedGreen(repo);
      await dropSteps(repo.root, ["committing", "green"]);
      const fake = await fakeClaude(join(repo.root, "..", "fake-adopt"), [{ exit: 1 }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain(`${adopted("green", commit)}; ${SKIPPED}\n`);
      expect(await ofStep(repo.root, "green")).toMatchObject([{ skipped: [SKIPPED] }]);
      expect(await fake.prompts()).toEqual([]);
    }, SKIPPING_FILES);
  });

  it("REQ-015/S-3/AC-2 a green commit adopted from its committing record keeps the skipped test", async () => {
    await withStoryRepo(async (repo) => {
      const { commit } = await skippedGreen(repo);
      await dropSteps(repo.root, ["green"]);
      expect((await ofStep(repo.root, "committing")).at(-1)).toMatchObject({ of: "green", skipped: [SKIPPED] });
      const fake = await fakeClaude(join(repo.root, "..", "fake-adopt"), [{ exit: 1 }]);
      const result = await fx(["--json", "story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const entry = result.stdout.split("\n").find((line) => line.includes('"adopted"'));
      expect(JSON.parse(entry ?? "{}")).toMatchObject({ step: "adopted", record: "green", commit, skipped: [SKIPPED] });
      expect(await ofStep(repo.root, "green")).toMatchObject([{ skipped: [SKIPPED] }]);
    }, SKIPPING_FILES);
  });

  it("REQ-015/S-3/AC-2 a fix round closed on resume names the skipped test", async () => {
    await withStoryRepo(async (repo) => {
      const { worktree } = await skippedGreen(repo);
      await reviewed(repo, "AC-2", `grep -q Math.floor ${MATH_FILE}`);
      const paused = await fakeClaude(join(repo.root, "..", "fake-paused"), [
        { write: { [RED_TEST_FILE]: RED_TEST_PLUS } },
        { output: join(FIXTURES, "usage-limit-2.1.307.jsonl"), exit: 1 },
      ]);
      await fx(["story", "fix", TARGET], repo.root, paused.env);
      expect((await jsonLines(repo.root, STEPS)).at(-1)).toMatchObject({ step: "paused" });
      await chmod(join(worktree, MATH_FILE), 0o644);
      await writeFile(join(worktree, MATH_FILE), MATH_FIXED);
      await git(["commit", "-q", "-m", "chore: by hand", "--", MATH_FILE], worktree);
      const fake = await fakeClaude(join(repo.root, "..", "fake-resume"), [{ exit: 1 }]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain(`review closed on resume: 1 proof pass; ${SKIPPED}`);
      expect((await jsonLines(repo.root, STEPS)).at(-1)).toMatchObject({ step: "review_fixed", skipped: [SKIPPED] });
      expect(await fake.prompts()).toEqual([]);
    }, SKIPPING_FILES);
  });

  it("REQ-015/S-3/AC-2 a fix round closed by its tests, then one with a developer run, names the skipped test", async () => {
    await withStoryRepo(async (repo) => {
      await skippedGreen(repo);
      await reviewed(repo, "AC-1", `git cat-file -e HEAD:${GAP_TEST_FILE}`);
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [{ write: { [GAP_TEST_FILE]: GAP_TEST } }]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain(`review closed by tests: 1 proof now pass; ${SKIPPED}`);
      expect((await jsonLines(repo.root, STEPS)).at(-1)).toMatchObject({ step: "review_fixed", skipped: [SKIPPED] });

      // A new review, after the first one is withdrawn: its proof is not closed by the tests alone, so the developer runs.
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review_superseded", source: "retry", reason: "The story is reviewed once more." });
      await reviewed(repo, "AC-2", `grep -q Math.floor ${MATH_FILE}`);
      const developed = await fakeClaude(join(repo.root, "..", "fake-developed"), [{ write: { [RED_TEST_FILE]: RED_TEST_PLUS } }, { write: { [MATH_FILE]: MATH_FIXED } }]);
      const fixed = await fx(["story", "fix", TARGET], repo.root, developed.env);
      expect(fixed.code, fixed.stdout + fixed.stderr).toBe(0);
      expect(fixed.stdout).toContain(`fix committed after 1 run; ${SKIPPED}`);
      expect((await jsonLines(repo.root, STEPS)).at(-1)).toMatchObject({ step: "review_fixed", skipped: [SKIPPED] });
    }, SKIPPING_FILES);
  });
});
