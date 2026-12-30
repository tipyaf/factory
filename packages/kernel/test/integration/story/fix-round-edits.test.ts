import { join } from "node:path";
import { writeFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { testsFingerprint } from "../../../src/story/integrity.ts";
import {
  appendLine,
  fakeClaude,
  FIXTURES,
  fx,
  git,
  greenDone,
  jsonLines,
  MATH_FILE,
  RED_TEST,
  RED_TEST_FILE,
  STEPS,
  TARGET,
  withStoryRepo,
  type FakeRun,
  type StoryRepo,
} from "../../support/story-repo.ts";
import { testFilesAt } from "../../support/tests-record.ts";

const BUG_PROOF = `grep -q Math.round ${MATH_FILE}`;
const BUG_TITLE = "Half is not a whole number";
const DOUBLES = 'it("REQ-010/S-1/AC-1 doubles", () => { expect(double(2)).toBe(4); });\n';
const HALVES = 'it("REQ-010/S-1/AC-2 halves", () => { expect(half(4)).toBe(2); });';
const WHOLE = 'it("REQ-010/S-1/AC-2 halves to a whole number", () => { expect(half(5)).toBe(2); });\n';
/** The red test file without its AC-1 test. */
const WITHOUT_DOUBLES = RED_TEST.replace(DOUBLES, "").replace("{ double, half }", "{ half }");
/** The red test file without its AC-1 test, with one more failing test that names the finding's criterion. */
const WEAKENED = WITHOUT_DOUBLES + WHOLE;
/** The red test file plus one failing test that names the finding's criterion. */
const WITH_WHOLE = RED_TEST + WHOLE;
const RED_TEST_MORE = RED_TEST.replace(HALVES, 'it("REQ-010/S-1/AC-2 halves", () => { expect(half(4)).toBe(2); expect(half(5)).toBe(2); });');
const MATH_FIXED = "export function double(n: number): number { return n * 2; }\nexport function half(n: number): number { return Math.round(Math.floor(n / 2)); }\n";
const MOVED_FILE = "packages/kernel/test/unit/math-moved.test.ts";
const NEW_FILE = "packages/kernel/test/unit/math-new.test.ts";
const NEW_TEST = ['import { expect, it } from "vitest";', 'import { half } from "../../src/math.ts";', WHOLE].join("\n");
const DATA_FILE = "packages/kernel/test/support/data.ts";

async function reviewed(repo: StoryRepo): Promise<string> {
  const worktree = await greenDone(repo);
  const finding = { title: BUG_TITLE, severity: "medium", criterion: `${TARGET}/AC-2`, proof: { command: BUG_PROOF, output: "" }, class: "fix" };
  await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [finding] });
  return worktree;
}

async function targetSteps(repo: StoryRepo): Promise<Record<string, unknown>[]> {
  return (await jsonLines(repo.root, STEPS)).filter((record) => record["target"] === TARGET);
}

interface Refused {
  readonly prompts: string[];
  readonly code: number;
  readonly steps: Record<string, unknown>[];
  readonly headBefore: string;
  readonly headAfter: string;
  readonly status: string;
}

/** Runs `fx story fix` on a reviewed story whose author runs are all `run`. */
async function refusedRound(repo: StoryRepo, run: FakeRun): Promise<Refused> {
  const worktree = await reviewed(repo);
  const headBefore = await git(["rev-parse", "HEAD"], worktree);
  const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [run]);
  const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
  return {
    prompts: await fake.prompts(),
    code: result.code,
    steps: await targetSteps(repo),
    headBefore,
    headAfter: await git(["rev-parse", "HEAD"], worktree),
    status: await git(["status", "--porcelain"], worktree),
  };
}

function noReviewRedAfterReview(steps: readonly Record<string, unknown>[]): void {
  const review = steps.map((record) => record["step"]).lastIndexOf("review");
  expect(review).toBeGreaterThanOrEqual(0);
  expect(steps.slice(review).some((record) => record["step"] === "review_red")).toBe(false);
}

describe("REQ-029/S-2 fix round: an author that removes an existing test is refused", () => {
  it("REQ-029/S-2/AC-4 stops a round that deletes a test before it is committed", async () => {
    await withStoryRepo(async (repo) => {
      const round = await refusedRound(repo, { write: { [RED_TEST_FILE]: WEAKENED } });
      expect(round.code).toBe(1);
      expect(round.prompts).toHaveLength(2);
      expect(round.prompts[1]).toContain("ROUND_TEST_REMOVED");
      expect(round.prompts[1]).toContain("REQ-010/S-1/AC-1 doubles");
      const last = round.steps.at(-1);
      expect(last?.["step"]).toBe("defect");
      expect(last?.["kind"]).toBe("review_red_failed");
      expect(JSON.stringify(last)).toContain("ROUND_TEST_REMOVED");
      noReviewRedAfterReview(round.steps);
      expect(round.headAfter).toBe(round.headBefore);
      expect(round.status).toBe("");
    });
  });

  it("REQ-029/S-2/AC-5 refuses a test file moved with a staged rename as a deleted file", async () => {
    await withStoryRepo(async (repo) => {
      const round = await refusedRound(repo, { delete: [RED_TEST_FILE], write: { [MOVED_FILE]: WEAKENED }, stage: true });
      expect(round.code).toBe(1);
      expect(round.prompts).toHaveLength(2);
      expect(round.prompts[1]).toContain("ROUND_TEST_REMOVED");
      expect(round.prompts[1]).toContain(RED_TEST_FILE);
      expect(round.steps.at(-1)?.["step"]).toBe("defect");
      expect(round.steps.at(-1)?.["kind"]).toBe("review_red_failed");
      expect(round.headAfter).toBe(round.headBefore);
      expect(round.status).toBe("");
    });
  });

  it("REQ-029/S-2/AC-6 undoes the author's commit, so the baseline stays the tip before the round", async () => {
    await withStoryRepo(async (repo) => {
      const round = await refusedRound(repo, { write: { [RED_TEST_FILE]: WITHOUT_DOUBLES }, commit: "test: tidy", after: { [NEW_FILE]: NEW_TEST } });
      expect(round.code).toBe(1);
      expect(round.prompts).toHaveLength(2);
      expect(round.prompts[1]).toContain("ROUND_TEST_REMOVED");
      expect(round.prompts[1]).toContain("REQ-010/S-1/AC-1 doubles");
      expect(round.headAfter).toBe(round.headBefore);
      expect(round.status).toBe("");
      noReviewRedAfterReview(round.steps);
    });
  });

  it("REQ-029/S-2/AC-6 undoes the author's commit of a paused run, so the next round still refuses the deleted test", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await reviewed(repo);
      const headBefore = await git(["rev-parse", "HEAD"], worktree);
      const paused = await fakeClaude(join(repo.root, "..", "fake-paused"), [
        { write: { [RED_TEST_FILE]: WITHOUT_DOUBLES }, commit: "test: tidy", output: join(FIXTURES, "usage-limit-2.1.307.jsonl"), exit: 1 },
      ]);
      const first = await fx(["story", "fix", TARGET], repo.root, paused.env);
      expect(first.stdout + first.stderr).toContain("USAGE_LIMIT");
      expect(await git(["rev-parse", "HEAD"], worktree)).toBe(headBefore);
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [{ write: { [RED_TEST_FILE]: WEAKENED } }, { write: { [MATH_FILE]: MATH_FIXED } }]);
      const second = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(second.code).toBe(1);
      expect(await git(["show", `HEAD:${RED_TEST_FILE}`], worktree)).toContain("REQ-010/S-1/AC-1 doubles");
    });
  });
});

describe("REQ-029/S-2 fix round: an accepted round records what it changed", () => {
  async function acceptedRound(repo: StoryRepo, first: FakeRun): Promise<Record<string, unknown> | undefined> {
    await reviewed(repo);
    const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [first, { write: { [MATH_FILE]: MATH_FIXED } }]);
    const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
    expect(result.code, result.stdout + result.stderr).toBe(0);
    const steps = await targetSteps(repo);
    const review = steps.map((record) => record["step"]).lastIndexOf("review");
    return steps.slice(review).find((record) => record["step"] === "review_red");
  }

  it("REQ-029/S-2/AC-7 records the changed existing test and the support file on review_red, and neither key for a round that only adds a test", async () => {
    await withStoryRepo(async (repo) => {
      const record = await acceptedRound(repo, { write: { [RED_TEST_FILE]: RED_TEST_MORE, [DATA_FILE]: "export const DATA = [1, 2];\n" } });
      expect(record?.["changedTests"]).toEqual([{ file: RED_TEST_FILE, title: "REQ-010/S-1/AC-2 halves" }]);
      expect(record?.["supportChanged"]).toEqual([DATA_FILE]);
    });
    await withStoryRepo(async (repo) => {
      const record = await acceptedRound(repo, { write: { [RED_TEST_FILE]: WITH_WHOLE } });
      expect(record).toBeDefined();
      expect(record).not.toHaveProperty("changedTests");
      expect(record).not.toHaveProperty("supportChanged");
    });
  });
});

describe("REQ-046/S-3 fix round: a broken committed test is repaired", () => {
  const BROKEN_FILE = "packages/kernel/test/unit/math-broken.test.ts";
  const BROKEN_TITLE = "REQ-010/S-1/AC-1 doubles three";
  const broken = (expected: string): string =>
    ['import { expect, it } from "vitest";', 'import { double } from "../../src/math.ts";', `it("${BROKEN_TITLE}", () => { expect(double(3)).toBe(${expected}); });`, ""].join("\n");

  it("REQ-046/S-3/AC-2 a round that fixes the expected value of a broken test its finding's proof names closes the review", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      await writeFile(join(worktree, BROKEN_FILE), broken("7"));
      await git(["add", BROKEN_FILE], worktree);
      await git(["commit", "-m", "test: one more doubling"], worktree);
      // A record holds the broken test, as after an accepted dispute.
      const commit = await git(["rev-parse", "HEAD"], worktree);
      const tests = { fingerprint: testsFingerprint(await testFilesAt(repo.root, commit)), commit };
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "ruling", n: 1, verdict: "accepted", reason: "One more doubling.", tests });
      const proof = { command: `grep -q "toBe(6)" ${BROKEN_FILE}`, output: "" };
      const finding = { title: "Doubling three expects 7", severity: "medium", criterion: `${TARGET}/AC-1`, proof, class: "fix" };
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [finding] });
      const fake = await fakeClaude(join(repo.root, "..", "fake-fix"), [{ write: { [BROKEN_FILE]: broken("6") } }]);
      const result = await fx(["story", "fix", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const steps = await targetSteps(repo);
      const after = steps.slice(steps.map((record) => record["step"]).lastIndexOf("review"));
      const red = after.findIndex((record) => record["step"] === "review_red");
      expect(red).toBeGreaterThan(0);
      expect(after[red]?.["changedTests"]).toEqual([{ file: BROKEN_FILE, title: BROKEN_TITLE }]);
      expect(after.slice(red + 1).some((record) => record["step"] === "review_fixed")).toBe(true);
      expect(after.some((record) => record["step"] === "defect")).toBe(false);
    });
  });
});
