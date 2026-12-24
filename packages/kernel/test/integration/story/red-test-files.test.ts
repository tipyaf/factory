import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  appendLine,
  fakeClaude,
  fx,
  git,
  jsonLines,
  LOCK_RUNNER_FOLDER,
  MATH_FILE,
  MATH_GOOD,
  PROJECT_FILES,
  RED_TEST,
  RED_TEST_FILE,
  redDone,
  STEPS,
  STORY,
  TARGET,
  unlockRunnerFolder,
  withStoryRepo,
  type FakeRun,
  type StoryRepo,
} from "../../support/story-repo.ts";

const BRANCH = "fx/REQ-010/S-1";
const OLDER_TEST_FILE = "packages/kernel/test/unit/area.test.ts";
const MOVED_TEST_FILE = "packages/kernel/test/unit/shapes/area.test.ts";
/** A test of another story, which imports nothing of the story. */
const OLDER_TEST = 'import { expect, it } from "vitest";\nit("REQ-009/S-1/AC-1 area", () => { expect(4 * 2).toBe(8); });\n';

const DISPUTED_MOVED = "packages/kernel/test/unit/numbers/math.test.ts";
const RED_TEST_MOVED = RED_TEST.replace("../../src/math.ts", "../../../src/math.ts");
const RULING = { ".fx/ruling.yaml": 'format: 1\nverdict: accepted\nreason: "The test is in the wrong folder."\n' };
const DISPUTE = {
  at: "2026-12-24T10:00:00.000Z",
  level: "L0",
  target: TARGET,
  step: "dispute",
  n: 1,
  test: RED_TEST_FILE,
  title: "REQ-010/S-1/AC-1 doubles",
  criterion: "REQ-010/S-1/AC-1",
  claim: "The test is in the wrong folder.",
  evidence: "packages/kernel/test/unit/math.test.ts",
};

/** The files of a story that writes tests only, for code that exists: its red tests run and pass. */
function testOnly(math: string): Record<string, string> {
  return { [STORY]: (PROJECT_FILES[STORY] ?? "").replace("component: kernel\n", "component: kernel\nkind: tests\n"), [MATH_FILE]: math };
}

interface Result {
  readonly code: number;
  readonly output: string;
  readonly prompts: string[];
  readonly steps: Record<string, unknown>[];
}

/** Runs one story command with a fake test author that plays `runs`. */
async function play(repo: StoryRepo, command: string, runs: readonly FakeRun[]): Promise<Result> {
  const fake = await fakeClaude(join(repo.root, "..", `fake-${command}`), runs);
  const result = await fx(["story", command, TARGET], repo.root, fake.env);
  return { code: result.code, output: result.stdout + result.stderr, prompts: await fake.prompts(), steps: await jsonLines(repo.root, STEPS) };
}

async function red(repo: StoryRepo, runs: readonly FakeRun[]): Promise<Result> {
  const start = await fx(["story", "start", TARGET], repo.root);
  expect(start.code, start.stdout + start.stderr).toBe(0);
  return play(repo, "red", runs);
}

/** A story with its red commit and an open dispute, then one arbitration. */
async function arbitrate(repo: StoryRepo, run: FakeRun): Promise<Result> {
  await redDone(repo);
  await appendLine(repo.root, STEPS, DISPUTE);
  return play(repo, "arbitrate", [run]);
}

/** The test files of the story branch, without the support folder. */
async function testsAt(repo: StoryRepo): Promise<string[]> {
  return (await git(["ls-tree", "-r", "--name-only", BRANCH, "--", "packages/kernel/test/unit"], repo.root)).split("\n");
}

function stepNames(result: Result): unknown[] {
  return result.steps.map((record) => record["step"]);
}

describe("REQ-064/S-1 a test file that the test author moves or deletes", () => {
  it("REQ-064/S-1/AC-3 a red that moves an older test file is accepted at the first attempt", async () => {
    await withStoryRepo(async (repo) => {
      const result = await red(repo, [{ write: { [RED_TEST_FILE]: RED_TEST, [MOVED_TEST_FILE]: OLDER_TEST }, delete: [OLDER_TEST_FILE] }]);
      expect(result.code, result.output).toBe(0);
      expect(result.prompts).toHaveLength(1);
      expect(await testsAt(repo)).toEqual([RED_TEST_FILE, MOVED_TEST_FILE]);
    }, { [OLDER_TEST_FILE]: OLDER_TEST });
  });

  it("REQ-064/S-1/AC-3 a link to nothing is not a deleted file: a test file that it adds or replaces still needs a result", async () => {
    const links = { [OLDER_TEST_FILE]: "/nowhere/area.test.ts", [MOVED_TEST_FILE]: "/nowhere/area.test.ts" };
    await withStoryRepo(async (repo) => {
      const result = await red(repo, [{ write: { [RED_TEST_FILE]: RED_TEST }, delete: [OLDER_TEST_FILE], symlinks: links }, { write: { [RED_TEST_FILE]: RED_TEST } }]);
      expect(result.code, result.output).toBe(0);
      expect(result.prompts).toHaveLength(2);
      for (const path of Object.keys(links)) expect(result.prompts[1]).toMatch(new RegExp(`RED_NO_RESULT.*${path}`));
    }, { [OLDER_TEST_FILE]: OLDER_TEST });
  });

  it("REQ-064/S-1/AC-3 an accepted ruling may move the disputed test", async () => {
    await withStoryRepo(async (repo) => {
      const result = await arbitrate(repo, { write: { [DISPUTED_MOVED]: RED_TEST_MOVED, ...RULING }, delete: [RED_TEST_FILE] });
      expect(result.code, result.output).toBe(0);
      expect(result.prompts).toHaveLength(1);
      expect(stepNames(result)).toContain("ruling");
      expect(await testsAt(repo)).toEqual([DISPUTED_MOVED]);
    });
  });

  it("REQ-064/S-1/AC-3 a ruling that deletes the only test of the story is refused for its criteria, not for a missing result", async () => {
    await withStoryRepo(async (repo) => {
      const result = await arbitrate(repo, { write: RULING, delete: [RED_TEST_FILE] });
      expect(result.code, result.output).toBe(1);
      for (const criterion of ["AC-1", "AC-2"]) expect(result.output).toContain(`RED_AC_UNCOVERED ${TARGET}/${criterion} is named by no test title`);
      expect(result.output).not.toContain("RED_NO_RESULT");
      expect(stepNames(result)).not.toContain("ruling");
      expect(await testsAt(repo)).toEqual([RED_TEST_FILE]);
    });
  });
});

describe("REQ-064/S-1 the folder that the test runner leaves in the worktree", () => {
  it("REQ-064/S-1/AC-4 never hides the result of the tests when it cannot be removed", async () => {
    await withStoryRepo(async (repo) => {
      const result = await red(repo, [{ write: { [RED_TEST_FILE]: LOCK_RUNNER_FOLDER + RED_TEST } }]);
      await unlockRunnerFolder(join(repo.worktrees, "REQ-010-S-1"));
      expect(result.code, result.output).toBe(0);
      expect(stepNames(result)).toContain("red");
    }, testOnly(MATH_GOOD));
  });
});

describe("REQ-064/S-1 the red of a test-only story and the verdict on its run", () => {
  it("REQ-064/S-1/AC-3 a rejection with no handler is refused although every test passes", async () => {
    const late = 'export function double(n: number): number { void Promise.reject(new Error("the cache did not close")); return n * 2; }\nexport function half(n: number): number { return n / 2; }\n';
    await withStoryRepo(async (repo) => {
      const result = await red(repo, [{ write: { [RED_TEST_FILE]: RED_TEST } }]);
      expect(result.code, result.output).toBe(1);
      expect(result.output).toMatch(/TEST_RUN_FAILED[^]*the cache did not close/);
      expect(stepNames(result)).not.toContain("red");
    }, testOnly(late));
  });
});
