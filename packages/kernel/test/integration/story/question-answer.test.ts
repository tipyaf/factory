import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appendLine, fx, jsonLines, REQ, STEPS, TARGET, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";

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

const REQUEST_FILE = `${REQ}/request.md`;
const NEED_ANSWER = "Ada halves 40 numbers a day & pays $1 for each (see `records`).";

/** Records the kernel's question Q-1 on the Need of REQ-010, as a refused `need-described` leaves it. */
async function askedAboutNeed(repo: StoryRepo): Promise<void> {
  await appendLine(repo.root, QUESTIONS, {
    record: "question",
    at: ASKED,
    level: "L0",
    id: "Q-1",
    target: "REQ-010",
    agent: "kernel",
    stage: "breakdown",
    topic: "need",
    question: "need-described: it does not say who waits",
    recommended: "Answer this question with what the Need lacks.",
  });
}

function answerNeed(repo: StoryRepo, answer: string, actor = "user"): Promise<{ code: number; stdout: string; stderr: string }> {
  return fx(["question", "answer", "Q-1", "--text", answer], repo.root, { FX_ACTOR: actor });
}

/** `request.md` is `before` with only `answer` added, as the last paragraph of the Need. */
async function expectInNeed(repo: StoryRepo, before: string, answer: string): Promise<void> {
  const [need = "", rest = ""] = before.split("\n## Scope\n");
  const after = await text(repo.root, REQUEST_FILE);
  expect(after.startsWith(`${need}\n\n${answer}\n`), after).toBe(true);
  expect(after.slice(`${need}\n\n${answer}\n`.length).trimStart()).toBe(`## Scope\n${rest}`);
}

describe("REQ-076/S-5 fx question answer on a question about the Need", () => {
  it("REQ-076/S-5/AC-3 no actor and the orchestrator are refused and change nothing, the user's answer goes into the Need", async () => {
    await withStoryRepo(async (repo) => {
      await askedAboutNeed(repo);
      const request = await text(repo.root, REQUEST_FILE);
      const questions = await text(repo.root, QUESTIONS);

      for (const actor of ["", "orchestrator"]) {
        const refused = await answerNeed(repo, NEED_ANSWER, actor);
        expect(refused.code, `actor "${actor}": ${refused.stdout}${refused.stderr}`).toBe(1);
        expect(await text(repo.root, REQUEST_FILE), actor).toBe(request);
        expect(await text(repo.root, QUESTIONS), actor).toBe(questions);
      }

      const answered = await answerNeed(repo, NEED_ANSWER);
      expect(answered.code, answered.stdout + answered.stderr).toBe(0);
      await expectInNeed(repo, request, NEED_ANSWER);
      const records = await jsonLines(repo.root, QUESTIONS);
      expect(records).toHaveLength(2);
      expect(records[1]).toMatchObject({ record: "answer", id: "Q-1", actor: "user", text: NEED_ANSWER });
    });
  });

  it("REQ-076/S-5/AC-3 the user's text that could add or hide a section is refused and changes nothing", async () => {
    await withStoryRepo(async (repo) => {
      await askedAboutNeed(repo);
      const request = await text(repo.root, REQUEST_FILE);
      const questions = await text(repo.root, QUESTIONS);
      for (const answer of ["Ada waits.\n## Scope\n- Mine.", "Ada waits. <!-- hidden", "Ada waits.\n```\ncode"]) {
        const refused = await answerNeed(repo, answer);
        expect(refused.code, answer).not.toBe(0);
        expect(await text(repo.root, REQUEST_FILE), answer).toBe(request);
        expect(await text(repo.root, QUESTIONS), answer).toBe(questions);
      }
    });
  });

  it("REQ-076/S-5/AC-3 of two answers at once only the recorded one is in the Need, and one already there is not added again", async () => {
    await withStoryRepo(async (repo) => {
      await askedAboutNeed(repo);
      const request = await text(repo.root, REQUEST_FILE);
      const results = await Promise.all([answerNeed(repo, "Ada waits."), answerNeed(repo, "Bob waits.")]);
      expect(results.map((result) => result.code).sort()).toEqual([0, 1]);
      const answers = (await jsonLines(repo.root, QUESTIONS)).filter((record) => record["record"] === "answer");
      expect(answers).toHaveLength(1);
      await expectInNeed(repo, request, String(answers[0]?.["text"]));
    });
    // The Need was written and the answer was not: the command was killed between the two.
    await withStoryRepo(async (repo) => {
      await askedAboutNeed(repo);
      const written = (await text(repo.root, REQUEST_FILE)).replace("\n## Scope\n", () => `\n\n${NEED_ANSWER}\n\n## Scope\n`);
      await writeFile(join(repo.root, REQUEST_FILE), written);
      const answered = await answerNeed(repo, NEED_ANSWER);
      expect(answered.code, answered.stdout + answered.stderr).toBe(0);
      expect(await text(repo.root, REQUEST_FILE)).toBe(written);
      expect((await jsonLines(repo.root, QUESTIONS)).at(-1)).toMatchObject({ record: "answer", id: "Q-1", actor: "user" });
    });
  });
});
