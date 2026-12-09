import { describe, expect, it } from "vitest";
import { nextQuestionId, readQuestion } from "../../../src/story/question.ts";

interface Problem {
  readonly code: string;
  readonly message: string;
}

function lines(...rows: readonly string[]): string {
  return [...rows, ""].join("\n");
}

/** The question value and the problems of a `readQuestion` result, whichever shape it takes. */
function parts(result: unknown): { question: unknown; problems: readonly Problem[] } {
  if (Array.isArray(result)) return { question: undefined, problems: result as Problem[] };
  const value = result as Record<string, unknown>;
  const problems = Array.isArray(value["problems"]) ? (value["problems"] as Problem[]) : [];
  const nested = value["question"];
  const question = typeof nested === "object" && nested !== null ? nested : "blocks" in value ? value : undefined;
  return { question, problems };
}

const QUESTION = "Should half round down odd numbers?";
const BLOCKS = "REQ-010/S-1/AC-2 cannot be met without knowing the rounding.";
const RECOMMENDED = "Round down, as integer division does.";
const WHY = "The story only speaks of even numbers.";

describe("REQ-012/S-6 blocking questions", () => {
  it("REQ-012/S-6/AC-1 reads the four values of a question", () => {
    const result = parts(readQuestion(lines("format: 1", `question: ${QUESTION}`, `blocks: ${BLOCKS}`, `recommended: ${RECOMMENDED}`, `why: ${WHY}`)));
    expect(result.problems).toEqual([]);
    expect(result.question).toMatchObject({ question: QUESTION, blocks: BLOCKS, recommended: RECOMMENDED, why: WHY });
  });

  it("REQ-012/S-6/AC-1 refuses a question without recommended, naming recommended", () => {
    const result = parts(readQuestion(lines("format: 1", `question: ${QUESTION}`, `blocks: ${BLOCKS}`, `why: ${WHY}`)));
    expect(result.question).toBeUndefined();
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]?.code).toBe("QUESTION_INVALID");
    expect(result.problems[0]?.message).toContain("recommended");
  });

  it("REQ-012/S-6/AC-2 counts question records only for the next ID", () => {
    const records = [
      { record: "question", id: "Q-1", target: "REQ-010/S-1" },
      { record: "answer", id: "Q-1", answer: "Round down." },
      { record: "question", id: "Q-2", target: "REQ-010/S-2" },
    ];
    expect(nextQuestionId(records)).toBe("Q-3");
  });

  it("REQ-012/S-6/AC-2 starts at Q-1 when there is no question record", () => {
    expect(nextQuestionId([])).toBe("Q-1");
    expect(nextQuestionId([{ record: "answer", id: "Q-9", answer: "Yes." }])).toBe("Q-1");
  });
});
