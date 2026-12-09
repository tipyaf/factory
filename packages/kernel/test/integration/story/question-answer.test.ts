import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appendLine, fx, jsonLines, STEPS, TARGET, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";

const QUESTIONS = ".factory/state/questions.jsonl";
const OVERRIDES = ".factory/state/overrides.jsonl";
const ASKED = "2026-12-07T10:00:00.000Z";

/** Records a story stopped by question Q-1, as the green step leaves it. */
async function stoppedByQuestion(repo: StoryRepo): Promise<void> {
  await appendLine(repo.root, QUESTIONS, {
    record: "question",
    at: ASKED,
    level: "L0",
    id: "Q-1",
    target: TARGET,
    agent: "developer",
    question: "Should half warn on odd numbers?",
    blocks: "REQ-010/S-1/AC-2 cannot be met without knowing.",
    recommended: "A warning.",
    why: "The story is silent.",
  });
  await appendLine(repo.root, STEPS, {
    at: ASKED,
    level: "L0",
    target: TARGET,
    step: "defect",
    kind: "question",
    problems: [{ path: QUESTIONS, line: 1, code: "QUESTION_OPEN", message: "question Q-1 is open: Should half warn on odd numbers?" }],
  });
}

async function text(root: string, file: string): Promise<string> {
  return readFile(join(root, file), "utf8").catch(() => "");
}

describe("REQ-012/S-7 fx question answer", () => {
  it("REQ-012/S-7/AC-3 answering Q-1 records the answer, writes no override and unblocks the story", async () => {
    await withStoryRepo(async (repo) => {
      await stoppedByQuestion(repo);
      expect((await fx(["story", "status", TARGET], repo.root)).stdout).toContain("open defect");
      const inbox = await fx(["inbox", "--json"], repo.root);
      expect(inbox.code, inbox.stdout + inbox.stderr).toBe(0);
      expect(JSON.stringify(JSON.parse(inbox.stdout))).toContain("Q-1");
      const overridesBefore = await text(repo.root, OVERRIDES);

      const result = await fx(["question", "answer", "Q-1", "--text", "A warning."], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const records = await jsonLines(repo.root, QUESTIONS);
      expect(records).toHaveLength(2);
      expect(records[1]).toMatchObject({ record: "answer", id: "Q-1", by: "Ada", text: "A warning." });
      expect(typeof records[1]?.["at"]).toBe("string");
      expect(typeof records[1]?.["level"]).toBe("string");
      expect(await text(repo.root, OVERRIDES)).toBe(overridesBefore);

      const status = await fx(["story", "status", TARGET], repo.root);
      expect(status.stdout).not.toContain("open defect");
      const after = await fx(["inbox"], repo.root);
      expect(after.code).toBe(0);
      expect(after.stdout + after.stderr).toContain("nothing waits for you");
    });
  });

  it("REQ-012/S-7/AC-3 an already answered question is refused with QUESTION_ANSWERED", async () => {
    await withStoryRepo(async (repo) => {
      await stoppedByQuestion(repo);
      expect((await fx(["question", "answer", "Q-1", "--text", "A warning."], repo.root)).code).toBe(0);
      const again = await fx(["question", "answer", "Q-1", "--text", "An error."], repo.root);
      expect(again.code).toBe(1);
      expect(again.stdout + again.stderr).toContain("QUESTION_ANSWERED");
      expect(await jsonLines(repo.root, QUESTIONS)).toHaveLength(2);
    });
  });

  it("REQ-012/S-7/AC-4 an unknown question is refused with QUESTION_UNKNOWN and exit code 1", async () => {
    await withStoryRepo(async (repo) => {
      const result = await fx(["question", "answer", "Q-9", "--text", "yes"], repo.root);
      expect(result.code).toBe(1);
      expect(result.stdout + result.stderr).toContain("QUESTION_UNKNOWN");
      expect(await jsonLines(repo.root, QUESTIONS)).toEqual([]);
    });
  });

  it("REQ-012/S-7/AC-3 two concurrent answers to Q-1 record exactly one answer and refuse the other with QUESTION_ANSWERED", async () => {
    await withStoryRepo(async (repo) => {
      await stoppedByQuestion(repo);
      const results = await Promise.all([fx(["question", "answer", "Q-1", "--text", "A warning."], repo.root), fx(["question", "answer", "Q-1", "--text", "An error."], repo.root)]);
      expect(results.map((r) => r.code).sort()).toEqual([0, 1]);
      expect(results.map((r) => r.stdout + r.stderr).join("\n")).toContain("QUESTION_ANSWERED");
      expect((await jsonLines(repo.root, QUESTIONS)).filter((r) => r["record"] === "answer")).toHaveLength(1);
    });
  });
});

describe("REQ-012/S-7 fx inbox", () => {
  it("REQ-012/S-7/AC-2 fx inbox prints a question holding a newline on one line", async () => {
    await withStoryRepo(async (repo) => {
      await appendLine(repo.root, QUESTIONS, { record: "question", at: ASKED, level: "L0", id: "Q-1", target: TARGET, agent: "developer", question: "Warn or error?\nSee half(3).", blocks: "AC-2", recommended: "A warning.", why: "silent" });
      const result = await fx(["inbox"], repo.root);
      expect(result.code).toBe(0);
      const lines = result.stdout.split("\n").filter((line) => line.trim() !== "");
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain("Q-1");
      expect(lines[0]).toContain("See half(3).");
    });
  });
});
