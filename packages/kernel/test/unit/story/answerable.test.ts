import { describe, expect, it } from "vitest";
import { checkAnswerable } from "../../../src/story/question.ts";

const ASKED = { record: "question", at: "2026-12-07T10:00:00.000Z", level: "L0", id: "Q-1", target: "REQ-010/S-1", agent: "developer", question: "Warn?", blocks: "AC-2", recommended: "A warning.", why: "silent" };
const ANSWERED = { record: "answer", at: "2026-12-07T10:30:00.000Z", level: "L0", id: "Q-1", by: "Ada", text: "A warning." };

describe("REQ-012/S-7 answerable questions", () => {
  it("REQ-012/S-7/AC-4 an open question is answerable; an unknown ID is refused with QUESTION_UNKNOWN", () => {
    expect(checkAnswerable([ASKED], "Q-1")).toEqual({ ok: true });
    expect(checkAnswerable([], "Q-9")).toMatchObject({ ok: false, code: "QUESTION_UNKNOWN" });
    expect(checkAnswerable([ASKED, ANSWERED], "Q-9")).toMatchObject({ ok: false, code: "QUESTION_UNKNOWN" });
  });

  it("REQ-012/S-7/AC-4 an already answered question is refused with QUESTION_ANSWERED", () => {
    expect(checkAnswerable([ASKED, ANSWERED], "Q-1")).toMatchObject({ ok: false, code: "QUESTION_ANSWERED" });
  });
});
