import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { exists } from "../../../src/loop/util.ts";
import {
  fakeClaude,
  fx,
  git,
  jsonLines,
  MATH_FILE,
  MATH_GOOD,
  PROJECT_FILES,
  RED_TEST,
  RED_TEST_FILE,
  redDone,
  STEPS,
  TARGET,
  withStoryRepo,
  type FakeRun,
  type StoryRepo,
} from "../../support/story-repo.ts";

const STORY_BRANCH = "fx/REQ-010/S-1";
const QUESTION_FILE = ".fx/question.yaml";
const DISPUTE_FILE = ".fx/dispute.yaml";
const QUESTIONS = ".factory/state/questions.jsonl";

const FIELDS = {
  question: "Should half round down odd numbers?",
  blocks: "REQ-010/S-1/AC-2 cannot be met without knowing the rounding.",
  recommended: "Round down, as integer division does.",
  why: "The story only speaks of even numbers.",
};

function questionText(fields: Readonly<Record<string, string>>): string {
  return ["format: 1", ...Object.entries(fields).map(([key, value]) => `${key}: ${JSON.stringify(value)}`), ""].join("\n");
}

const VALID = questionText(FIELDS);
const NO_RECOMMENDED = questionText({ question: FIELDS.question, blocks: FIELDS.blocks, why: FIELDS.why });
const DISPUTE = questionText({
  test: RED_TEST_FILE,
  title: "REQ-010/S-1/AC-2 halves",
  criterion: "REQ-010/S-1/AC-2",
  claim: "The test is wrong.",
  evidence: "See the story.",
});

interface Green {
  readonly worktree: string;
  readonly code: number;
  readonly stdout: string;
  readonly prompts: string[];
  readonly steps: Record<string, unknown>[];
  readonly questions: Record<string, unknown>[];
}

async function green(repo: StoryRepo, runs: readonly FakeRun[]): Promise<Green> {
  const worktree = await redDone(repo);
  const fake = await fakeClaude(join(repo.root, "..", "fake-green"), runs);
  const result = await fx(["story", "green", TARGET], repo.root, fake.env);
  return {
    worktree,
    code: result.code,
    stdout: result.stdout + result.stderr,
    prompts: await fake.prompts(),
    steps: await jsonLines(repo.root, STEPS),
    questions: await jsonLines(repo.root, QUESTIONS),
  };
}

function ofStep(steps: readonly Record<string, unknown>[], step: string): Record<string, unknown>[] {
  return steps.filter((record) => record["target"] === TARGET && record["step"] === step);
}

describe("REQ-012/S-6 a blocking question stops the story", () => {
  it("REQ-012/S-6/AC-3 records question Q-1, appends a question defect, makes no green commit and exits 1", async () => {
    await withStoryRepo(async (repo) => {
      const result = await green(repo, [{ write: { [MATH_FILE]: MATH_GOOD, [QUESTION_FILE]: VALID, [DISPUTE_FILE]: DISPUTE } }]);
      expect(result.code, result.stdout).toBe(1);
      expect(result.prompts).toHaveLength(1);

      expect(result.questions).toHaveLength(1);
      const record = result.questions[0] ?? {};
      expect(record).toMatchObject({ record: "question", id: "Q-1", target: TARGET, ...FIELDS });
      expect(typeof record["at"]).toBe("string");
      expect(typeof record["level"]).toBe("string");
      expect(typeof record["agent"]).toBe("string");

      const defect = ofStep(result.steps, "defect");
      expect(defect).toHaveLength(1);
      expect(defect[0]).toMatchObject({ kind: "question" });
      const problems = (defect[0]?.["problems"] ?? []) as { code?: string; message?: string }[];
      expect(problems.some((problem) => problem.code === "QUESTION_OPEN" && (problem.message ?? "").includes("Q-1"))).toBe(true);
      expect(ofStep(result.steps, "discard")).toHaveLength(1);
      expect(ofStep(result.steps, "green")).toEqual([]);
      expect(ofStep(result.steps, "dispute")).toEqual([]);

      expect(await git(["log", "-1", "--format=%s", STORY_BRANCH], repo.root)).toBe("test(REQ-010/S-1): red");
      expect(await git(["status", "--porcelain", "--untracked-files=all"], result.worktree)).toBe("");
      expect(await exists(join(result.worktree, QUESTION_FILE))).toBe(false);
      expect(await exists(join(result.worktree, DISPUTE_FILE))).toBe(false);
    });
  });

  it("REQ-012/S-6/AC-3 a stale question from a crashed run is dropped and an invalid question fails the question file check", async () => {
    const project = PROJECT_FILES[".factory/project.yaml"] ?? "";
    await withStoryRepo(
      async (repo) => {
        const worktree = await redDone(repo);
        const crash = await fakeClaude(join(repo.root, "..", "fake-crash"), [{ write: { [QUESTION_FILE]: VALID }, exit: 1, output: "/dev/null" }]);
        expect((await fx(["story", "green", TARGET], repo.root, crash.env)).code).toBe(1);

        const fake = await fakeClaude(join(repo.root, "..", "fake-green"), [
          {},
          { write: { [MATH_FILE]: MATH_GOOD, [QUESTION_FILE]: NO_RECOMMENDED } },
          { write: { [MATH_FILE]: MATH_GOOD } },
        ]);
        const result = await fx(["story", "green", TARGET], repo.root, fake.env);
        expect(result.code, result.stdout + result.stderr).toBe(0);
        const prompts = await fake.prompts();
        expect(prompts).toHaveLength(3);
        expect(prompts[2]).toContain("question file");
        expect(prompts[2]).toContain("QUESTION_INVALID");
        expect(prompts[2]).toContain("recommended");
        expect(await jsonLines(repo.root, QUESTIONS)).toEqual([]);
        expect(ofStep(await jsonLines(repo.root, STEPS), "defect").map((record) => record["kind"])).toEqual(["infrastructure"]);
        expect(await git(["log", "-1", "--format=%s", STORY_BRANCH], repo.root)).toBe("feat(REQ-010/S-1): green");
        expect((await git(["show", "--name-only", "--format=", STORY_BRANCH], repo.root)).split("\n")).not.toContain(QUESTION_FILE);
        expect(await exists(join(worktree, QUESTION_FILE))).toBe(false);
      },
      { ".factory/project.yaml": `${project}  infra_retry_delays_ms: [0]\n` },
    );
  });

  it("REQ-012/S-6/AC-3 in the red step an invalid question is sent back as a failed question file check", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake-red"), [
        { write: { [RED_TEST_FILE]: RED_TEST, [QUESTION_FILE]: NO_RECOMMENDED } },
        { write: { [RED_TEST_FILE]: RED_TEST } },
      ]);
      expect((await fx(["story", "start", TARGET], repo.root, fake.env)).code).toBe(0);
      const result = await fx(["story", "red", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(2);
      expect(prompts[1]).toContain("question file");
      expect(prompts[1]).toContain("QUESTION_INVALID");
      expect(prompts[1]).toContain("recommended");
      expect(await jsonLines(repo.root, QUESTIONS)).toEqual([]);
      expect(await git(["log", "-1", "--format=%s", STORY_BRANCH], repo.root)).toBe("test(REQ-010/S-1): red");
    });
  });
});
