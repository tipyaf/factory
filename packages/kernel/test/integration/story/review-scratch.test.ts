import { access } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  fakeClaude,
  FIXTURES,
  fx,
  greenDone,
  jsonLines,
  PROJECT_FILES,
  STEPS,
  TARGET,
  withStoryRepo,
  type FakeRun,
  type StoryRepo,
} from "../../support/story-repo.ts";

const PROJECT = ".factory/project.yaml";
/** A run over its context band is stopped and never restarted. */
const NO_RESTART = { [PROJECT]: `${PROJECT_FILES[PROJECT] ?? ""}context:\n  mode: enforce\n  max_restarts: 0\n` };
const SCRATCH = { ".fx/proofs/scratch.test.ts": "export const scratch = 1;\n" };

/** A run that reaches 100000 tokens of context, over 60 % of the default window, then a safe point where it can be stopped. */
const OVER_CONTEXT: FakeRun["stream"] = [
  { line: JSON.stringify({ type: "system", subtype: "init", session_id: "s-1", model: "claude-opus-5-5", claude_code_version: "2.1.307", tools: [] }) },
  {
    line: JSON.stringify({
      type: "assistant",
      message: {
        id: "m1",
        model: "claude-opus-5-5",
        role: "assistant",
        content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } }],
        usage: { input_tokens: 2, cache_creation_input_tokens: 1000, cache_read_input_tokens: 98998, output_tokens: 10 },
        stop_reason: null,
      },
      parent_tool_use_id: null,
      session_id: "s-1",
    }),
    delayMs: 100,
  },
  {
    line: JSON.stringify({
      type: "user",
      message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "ok", is_error: false }] },
      parent_tool_use_id: null,
      session_id: "s-1",
    }),
  },
  { line: JSON.stringify({ type: "system", subtype: "status", session_id: "s-1" }), delayMs: 5000 },
];

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

describe("REQ-041/S-2 the reviewer's scratch", () => {
  it("REQ-041/S-2/AC-3 the review removes .fx/proofs from the story worktree", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-review"), [
        { write: { ".fx/review.yaml": "format: 1\nfindings: []\n", ".fx/proofs/scratch.test.ts": "export const scratch = 1;\n" } },
      ]);
      const result = await fx(["story", "review", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await fake.prompts()).toHaveLength(1);
      expect((await jsonLines(repo.root, STEPS)).at(-1)).toMatchObject({ step: "review", target: TARGET });
      expect(await exists(join(worktree, ".fx", "proofs"))).toBe(false);
    });
  });
});

interface Reviewed {
  readonly code: number;
  readonly output: string;
  readonly prompts: string[];
  /** The step records written by the review. */
  readonly steps: Record<string, unknown>[];
  readonly scratchLeft: boolean;
}

/** Runs `fx story review` on a green story whose reviewer runs are all `run`. */
async function reviewWith(repo: StoryRepo, run: FakeRun): Promise<Reviewed> {
  const worktree = await greenDone(repo);
  const before = (await jsonLines(repo.root, STEPS)).length;
  const fake = await fakeClaude(join(repo.root, "..", "fake-review"), [run]);
  const result = await fx(["story", "review", TARGET], repo.root, fake.env);
  return {
    code: result.code,
    output: result.stdout + result.stderr,
    prompts: await fake.prompts(),
    steps: (await jsonLines(repo.root, STEPS)).slice(before),
    scratchLeft: await exists(join(worktree, ".fx", "proofs")),
  };
}

function expectNoReviewNorDefect(steps: readonly Record<string, unknown>[]): void {
  const names = steps.map((record) => record["step"]);
  expect(names).not.toContain("review");
  expect(names).not.toContain("defect");
}

describe("REQ-058/S-2 the reviewer's scratch on the other exits of the review", () => {
  it("REQ-058/S-2/AC-1 a review stopped for its context removes .fx/proofs and records no review", async () => {
    await withStoryRepo(async (repo) => {
      const review = await reviewWith(repo, { write: SCRATCH, stream: OVER_CONTEXT });
      expect(review.code, review.output).toBe(1);
      expect(review.output).toContain("CONTEXT_LIMIT_REACHED");
      expect(review.prompts).toHaveLength(1);
      expect(review.scratchLeft).toBe(false);
      expectNoReviewNorDefect(review.steps);
    }, NO_RESTART);
  });

  it("REQ-058/S-2/AC-1 a review the usage limit refuses removes .fx/proofs and pauses the story", async () => {
    await withStoryRepo(async (repo) => {
      const review = await reviewWith(repo, { write: SCRATCH, output: join(FIXTURES, "usage-limit-2.1.307.jsonl"), exit: 1 });
      expect(review.code, review.output).toBe(1);
      expect(review.output).toContain("USAGE_LIMIT");
      expect(review.prompts).toHaveLength(1);
      expect(review.scratchLeft).toBe(false);
      expect(review.steps.at(-1)).toMatchObject({ step: "paused", target: TARGET, until: "2026-12-07T23:50:00.000Z" });
      expectNoReviewNorDefect(review.steps);
    });
  });

  it("REQ-058/S-2/AC-2 a review file invalid in both attempts removes .fx/proofs and is a review_failed defect", async () => {
    await withStoryRepo(async (repo) => {
      const review = await reviewWith(repo, { write: { ...SCRATCH, ".fx/review.yaml": "format: 1\nfindings:\n  - title: No severity\n" } });
      expect(review.code, review.output).toBe(1);
      expect(review.prompts).toHaveLength(2);
      expect(review.scratchLeft).toBe(false);
      const last = review.steps.at(-1);
      expect(last).toMatchObject({ step: "defect", kind: "review_failed", target: TARGET });
      // the file was read and refused, not missing
      const problems = JSON.stringify(last?.["problems"]);
      expect(problems).toContain("REVIEW_INVALID");
      expect(problems).not.toContain("was not written");
    });
  });
});
