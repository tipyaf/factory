import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { exists } from "../../../src/loop/util.ts";
import {
  appendLine,
  fakeClaude,
  fx,
  git,
  jsonLines,
  MATH_FILE,
  MATH_GOOD,
  redDone,
  RED_TEST_FILE,
  STEPS,
  TARGET,
  withStoryRepo,
  type FakeRun,
  type StoryRepo,
} from "../../support/story-repo.ts";

const STORY_BRANCH = "fx/REQ-010/S-1";
const DISPUTE_FILE = ".fx/dispute.yaml";
const AT = "2026-12-07T10:00:00.000Z";

const FIELDS = {
  test: RED_TEST_FILE,
  title: "REQ-010/S-1/AC-1 doubles",
  criterion: "REQ-010/S-1/AC-1",
  claim: "The AC asks for a double; the test expects a triple.",
  evidence: "expected 4 to be 6",
};

function disputeText(fields: Readonly<Record<string, string>>): string {
  return ["format: 1", ...Object.entries(fields).map(([key, value]) => `${key}: ${JSON.stringify(value)}`), ""].join("\n");
}

const VALID = disputeText(FIELDS);
const NO_CLAIM = disputeText({ test: FIELDS.test, title: FIELDS.title, criterion: FIELDS.criterion, evidence: FIELDS.evidence });

interface Green {
  readonly worktree: string;
  readonly code: number;
  readonly stdout: string;
  readonly prompts: string[];
  readonly steps: Record<string, unknown>[];
}

async function green(repo: StoryRepo, runs: readonly FakeRun[], before: readonly Record<string, unknown>[] = []): Promise<Green> {
  const worktree = await redDone(repo);
  for (const record of before) await appendLine(repo.root, STEPS, record);
  const fake = await fakeClaude(join(repo.root, "..", "fake-green"), runs);
  const result = await fx(["story", "green", TARGET], repo.root, fake.env);
  return { worktree, code: result.code, stdout: result.stdout + result.stderr, prompts: await fake.prompts(), steps: await jsonLines(repo.root, STEPS) };
}

async function subject(repo: StoryRepo): Promise<string> {
  return git(["log", "-1", "--format=%s", STORY_BRANCH], repo.root);
}

function ofStep(steps: readonly Record<string, unknown>[], step: string): Record<string, unknown>[] {
  return steps.filter((record) => record["target"] === TARGET && record["step"] === step);
}

describe("REQ-009/S-4 the green step stops on a dispute", () => {
  it("REQ-009/S-4/AC-1 records the dispute, discards the code and stops with DISPUTE_OPEN", async () => {
    await withStoryRepo(async (repo) => {
      const result = await green(repo, [{ write: { [MATH_FILE]: MATH_GOOD, [DISPUTE_FILE]: VALID } }]);
      expect(result.code, result.stdout).toBe(1);
      expect(result.stdout).toContain("DISPUTE_OPEN");
      expect(result.stdout).toContain(`fx story arbitrate ${TARGET}`);
      const disputes = ofStep(result.steps, "dispute");
      expect(disputes).toHaveLength(1);
      expect(disputes[0]).toMatchObject({ n: 1, ...FIELDS });
      const dispute = result.steps.indexOf(disputes[0] ?? {});
      const discard = result.steps.findIndex((record, index) => index > dispute && record["target"] === TARGET && record["step"] === "discard");
      expect(discard).toBeGreaterThan(dispute);
      expect(await git(["status", "--porcelain", "--untracked-files=all"], result.worktree)).toBe("");
      expect(await exists(join(result.worktree, DISPUTE_FILE))).toBe(false);
      expect(await exists(join(result.worktree, MATH_FILE))).toBe(false);
      expect(await subject(repo)).toBe("test(REQ-010/S-1): red");
    });
  });

  it("REQ-009/S-4/AC-1 a dispute stops green even when the tests pass, and no green record is made", async () => {
    await withStoryRepo(async (repo) => {
      const result = await green(repo, [{ write: { [MATH_FILE]: MATH_GOOD, [DISPUTE_FILE]: VALID } }]);
      expect(result.code, result.stdout).toBe(1);
      expect(result.prompts).toHaveLength(1);
      expect(ofStep(result.steps, "green")).toEqual([]);
      expect(await git(["log", "--format=%s", STORY_BRANCH], repo.root)).not.toContain("feat(REQ-010/S-1): green");
    });
  });

  it("REQ-009/S-4/AC-2 an invalid dispute is sent back and the next run makes green", async () => {
    await withStoryRepo(async (repo) => {
      const result = await green(repo, [{ write: { [DISPUTE_FILE]: NO_CLAIM } }, { write: { [MATH_FILE]: MATH_GOOD } }]);
      expect(result.code, result.stdout).toBe(0);
      expect(result.prompts).toHaveLength(2);
      expect(result.prompts[0]).not.toContain("DISPUTE_INVALID");
      expect(result.prompts[1]).toContain("DISPUTE_INVALID");
      expect(result.prompts[1]).toContain("dispute file");
      expect(ofStep(result.steps, "dispute")).toEqual([]);
      expect(await subject(repo)).toBe("feat(REQ-010/S-1): green");
      expect((await git(["show", "--name-only", "--format=", STORY_BRANCH], repo.root)).split("\n")).not.toContain(DISPUTE_FILE);
      expect(await exists(join(result.worktree, DISPUTE_FILE))).toBe(false);
    });
  });

  it("REQ-009/S-4/AC-2 an invalid dispute fails the run even when its tests pass", async () => {
    await withStoryRepo(async (repo) => {
      const result = await green(repo, [{ write: { [MATH_FILE]: MATH_GOOD, [DISPUTE_FILE]: NO_CLAIM } }, { write: { [MATH_FILE]: MATH_GOOD } }]);
      expect(result.code, result.stdout).toBe(0);
      expect(result.prompts).toHaveLength(2);
      expect(result.prompts[1]).toContain("DISPUTE_INVALID");
      expect(await subject(repo)).toBe("feat(REQ-010/S-1): green");
    });
  });

  it("REQ-009/S-4/AC-3 a third dispute becomes a dispute_limit defect", async () => {
    const before = [1, 2].flatMap((n) => [
      { at: AT, level: "L0", target: TARGET, step: "dispute", n, ...FIELDS },
      { at: AT, level: "L0", target: TARGET, step: "ruling", n, verdict: "rejected", reason: "The test matches the AC." },
    ]);
    await withStoryRepo(async (repo) => {
      const result = await green(repo, [{ write: { [DISPUTE_FILE]: VALID } }], before);
      expect(result.code, result.stdout).toBe(1);
      expect(ofStep(result.steps, "dispute")).toHaveLength(2);
      const defect = result.steps.at(-1);
      expect(defect).toMatchObject({ step: "defect", kind: "dispute_limit", target: TARGET });
      const problems = (defect?.["problems"] ?? []) as { code?: string; message?: string }[];
      const limit = problems.find((problem) => problem.code === "DISPUTE_LIMIT");
      expect(limit?.message).toContain(FIELDS.criterion);
      expect(limit?.message).toContain(FIELDS.claim);
      expect(result.prompts).toHaveLength(1);
    });
  });
});

const BAD_YAML = [
  "format: 1",
  `test: ${RED_TEST_FILE}`,
  "title: the test: halves",
  "criterion: REQ-010/S-1/AC-1",
  "claim: The AC asks for a double.",
  "evidence: expected 4 to be 6",
  "",
].join("\n");

describe("REQ-041/S-1 an invalid dispute file does not hide the failing checks", () => {
  it("REQ-041/S-1/AC-2 the next prompt shows the YAML line and the failing story tests, and the stuck defect names DISPUTE_INVALID", async () => {
    await withStoryRepo(async (repo) => {
      const runs = [1, 2, 3].map(() => ({ write: { [DISPUTE_FILE]: BAD_YAML } }));
      const result = await green(repo, runs);
      expect(result.code, result.stdout).toBe(1);
      const second = result.prompts[1] ?? "";
      expect(second).toContain("DISPUTE_INVALID");
      expect(second).toContain("line 3");
      expect(second).toContain("story tests");
      const defect = result.steps.filter((record) => record["target"] === TARGET).at(-1);
      expect(defect).toMatchObject({ step: "defect", kind: "stuck" });
      const problems = (defect?.["problems"] ?? []) as { code?: string; message?: string }[];
      expect(problems.some((problem) => problem.code === "DISPUTE_INVALID" && (problem.message ?? "").includes("line 3"))).toBe(true);
      expect(problems.some((problem) => problem.message === "dispute file fails")).toBe(false);
    });
  });
});
