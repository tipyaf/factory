import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appendLine, fakeClaude, fx, MATH_FILE, MATH_GOOD, redDone, STEPS, TARGET, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";

const QUESTIONS = ".factory/state/questions.jsonl";
const ASKED = "2026-12-07T10:00:00.000Z";
const DEVELOPER = "Make the failing tests of story";

/** Records a question of the developer, as the green step leaves it. */
async function asked(repo: StoryRepo, id: string, target: string, question: string): Promise<void> {
  await appendLine(repo.root, QUESTIONS, {
    record: "question",
    at: ASKED,
    level: "L0",
    id,
    target,
    agent: "developer",
    question,
    blocks: `${target}/AC-2 cannot be met without knowing.`,
    recommended: "Whatever the story implies.",
    why: "The story is silent.",
  });
}

async function stopped(repo: StoryRepo, id: string): Promise<void> {
  await appendLine(repo.root, STEPS, {
    at: ASKED,
    level: "L0",
    target: TARGET,
    step: "defect",
    kind: "question",
    problems: [{ path: QUESTIONS, line: 1, code: "QUESTION_OPEN", message: `question ${id} is open` }],
  });
}

async function answer(repo: StoryRepo, id: string, text: string): Promise<void> {
  const result = await fx(["question", "answer", id, "--text", text], repo.root);
  if (result.code !== 0) throw new Error(`answer ${id} failed: ${result.stdout}${result.stderr}`);
}

describe("REQ-012/S-8 the answer reaches the developer", () => {
  it("REQ-012/S-8/AC-2 a story stopped by Q-1, once answered, lands and the developer's prompt holds the answer", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      await asked(repo, "Q-1", TARGET, "Should half warn on odd numbers?");
      await stopped(repo, "Q-1");
      await answer(repo, "Q-1", "A warning.");

      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect((await fx(["story", "status", TARGET], repo.root)).stdout).toContain("landed");
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(1);
      expect(prompts[0]?.startsWith(DEVELOPER)).toBe(true);
      expect(prompts[0]).toContain("Answers to your questions");
      expect(prompts[0]).toContain("Q-1");
      expect(prompts[0]).toContain("Should half warn on odd numbers?");
      expect(prompts[0]).toContain("A warning.");
    });
  });

  it("REQ-012/S-8/AC-2 the developer gets every answer of its story, oldest first, and none of another story or unanswered", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      await asked(repo, "Q-1", TARGET, "Should half warn on odd numbers?");
      await asked(repo, "Q-2", "REQ-010/S-2", "Should square accept negatives?");
      await asked(repo, "Q-3", TARGET, "Should double accept fractions?");
      await asked(repo, "Q-4", TARGET, "Should half round?");
      await stopped(repo, "Q-1");
      await answer(repo, "Q-1", "A warning.");
      await answer(repo, "Q-2", "Negatives are refused.");
      await answer(repo, "Q-3", "Fractions are fine.");

      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      const prompts = await fake.prompts();
      expect(prompts.length, result.stdout + result.stderr).toBeGreaterThan(0);
      const prompt = prompts[0] ?? "";
      expect(prompt).toContain("A warning.");
      expect(prompt).toContain("Fractions are fine.");
      expect(prompt.indexOf("A warning.")).toBeLessThan(prompt.indexOf("Fractions are fine."));
      expect(prompt).not.toContain("Negatives are refused.");
      expect(prompt).not.toContain("Should square accept negatives?");
      expect(prompt).not.toContain("Should half round?");
    });
  });
});
