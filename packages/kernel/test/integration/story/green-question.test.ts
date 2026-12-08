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
  redDone,
  STEPS,
  TARGET,
  withStoryRepo,
  type FakeRun,
  type StoryRepo,
} from "../../support/story-repo.ts";

const STORY_BRANCH = "fx/REQ-010/S-1";
const QUESTION_FILE = ".fx/question.yaml";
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
      const result = await green(repo, [{ write: { [MATH_FILE]: MATH_GOOD, [QUESTION_FILE]: VALID } }]);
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

      expect(await git(["log", "-1", "--format=%s", STORY_BRANCH], repo.root)).toBe("test(REQ-010/S-1): red");
      expect(await git(["status", "--porcelain", "--untracked-files=all"], result.worktree)).toBe("");
      expect(await exists(join(result.worktree, QUESTION_FILE))).toBe(false);
    });
  });

  it("REQ-012/S-6/AC-3 an invalid question is sent back as a failed question file check and records no question", async () => {
    await withStoryRepo(async (repo) => {
      const result = await green(repo, [{ write: { [MATH_FILE]: MATH_GOOD, [QUESTION_FILE]: NO_RECOMMENDED } }, { write: { [MATH_FILE]: MATH_GOOD } }]);
      expect(result.code, result.stdout).toBe(0);
      expect(result.prompts).toHaveLength(2);
      expect(result.prompts[1]).toContain("question file");
      expect(result.prompts[1]).toContain("QUESTION_INVALID");
      expect(result.prompts[1]).toContain("recommended");
      expect(result.questions).toEqual([]);
      expect(ofStep(result.steps, "defect")).toEqual([]);
      expect(await git(["log", "-1", "--format=%s", STORY_BRANCH], repo.root)).toBe("feat(REQ-010/S-1): green");
      expect((await git(["show", "--name-only", "--format=", STORY_BRANCH], repo.root)).split("\n")).not.toContain(QUESTION_FILE);
    });
  });
});
