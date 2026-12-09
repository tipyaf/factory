import { describe, expect, it } from "vitest";
import { answeredQuestions } from "../../../src/story/question.ts";

const TARGET = "REQ-010/S-1";
const OTHER = "REQ-010/S-2";

function question(id: string, target: string, text: string, at: string): Record<string, unknown> {
  return { record: "question", id, target, question: text, recommended: "Round down.", at };
}

function answer(id: string, text: unknown, at: string): Record<string, unknown> {
  return { record: "answer", id, text, at };
}

describe("REQ-012/S-8 answered questions of a target", () => {
  it("REQ-012/S-8/AC-2 joins each question of the target with its answer, oldest first", () => {
    const records = [
      question("Q-2", TARGET, "Round up or down?", "2026-01-02T00:00:00Z"),
      answer("Q-2", "Down.", "2026-01-04T00:00:00Z"),
      question("Q-3", TARGET, "Which file?", "2026-01-03T00:00:00Z"),
      answer("Q-1", "A warning.", "2026-01-05T00:00:00Z"),
      question("Q-1", TARGET, "Warning or error?", "2026-01-01T00:00:00Z"),
      answer("Q-3", "src/half.ts.", "2026-01-06T00:00:00Z"),
    ];

    expect(answeredQuestions(records, TARGET)).toEqual([
      { id: "Q-1", question: "Warning or error?", text: "A warning." },
      { id: "Q-2", question: "Round up or down?", text: "Down." },
      { id: "Q-3", question: "Which file?", text: "src/half.ts." },
    ]);
  });

  it("REQ-012/S-8/AC-2 leaves out the questions of another target and the unanswered ones", () => {
    const records = [
      question("Q-1", OTHER, "Warning or error?", "2026-01-01T00:00:00Z"),
      answer("Q-1", "A warning.", "2026-01-02T00:00:00Z"),
      question("Q-2", TARGET, "Round up or down?", "2026-01-03T00:00:00Z"),
      question("Q-3", TARGET, "Which file?", "2026-01-04T00:00:00Z"),
      answer("Q-3", 42, "2026-01-05T00:00:00Z"),
      { ...answer("Q-1", "A warning.", "2026-01-06T00:00:00Z"), target: TARGET, question: "Not a question record" },
    ];

    expect(answeredQuestions(records, TARGET)).toEqual([{ id: "Q-3", question: "Which file?", text: "" }]);
  });
});
