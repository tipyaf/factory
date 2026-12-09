import { describe, expect, it } from "vitest";
import type { OverrideRecord } from "../../../src/state/records.ts";
import { inboxItems } from "../../../src/story/question.ts";
import type { StepRecord } from "../../../src/story/steps.ts";

const SUMMARY = "The test expects half(3) to be 1.5 but the story says nothing of odd numbers.";

const STUCK: StepRecord = {
  at: "2026-12-07T10:00:00.000Z",
  level: "L0",
  target: "REQ-010/S-1",
  step: "defect",
  kind: "stuck",
  problems: [],
  diagnosis: { cause: "test", summary: SUMMARY, recommendation: "Fix the test." },
};

function question(at: string, id: string, target: string): Record<string, string> {
  return { record: "question", at, level: "L0", id, target, agent: "developer", question: `What about ${id}?`, blocks: `${target}/AC-1`, recommended: `Answer ${id}.`, why: "The story is silent." };
}

function answer(at: string, id: string): Record<string, string> {
  return { record: "answer", at, level: "L0", id, by: "Ada", text: "Yes." };
}

describe("REQ-012/S-7 the inbox", () => {
  it("REQ-012/S-7/AC-2 lists the open defect with its diagnosis summary, then the unanswered question, and nothing for an answered one", () => {
    const questions = [question("2026-12-07T08:00:00.000Z", "Q-1", "REQ-010/S-3"), answer("2026-12-07T08:30:00.000Z", "Q-1"), question("2026-12-07T09:00:00.000Z", "Q-2", "REQ-010/S-2")];
    const items = inboxItems({ steps: [STUCK], overrides: [], questions });
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ target: "REQ-010/S-1", kind: "stuck", at: STUCK.at });
    expect(JSON.stringify(items[0])).toContain(SUMMARY);
    expect(items[1]).toMatchObject({ id: "Q-2", target: "REQ-010/S-2", question: "What about Q-2?", recommended: "Answer Q-2." });
    expect(JSON.stringify(items)).not.toContain("Q-1");
  });

  it("REQ-012/S-7/AC-2 a defect cleared by a build override gives no item, and each group is in at order", () => {
    const override: OverrideRecord = { at: "2026-12-07T10:30:00.000Z", level: "L0", stage: "build", target: "REQ-010/S-1", by: "Ada", reason: "fixed", previous_result: "fail" };
    const later: StepRecord = { at: "2026-12-07T11:00:00.000Z", level: "L0", target: "REQ-010/S-3", step: "defect", kind: "conflict", problems: [] };
    const earlier: StepRecord = { at: "2026-12-07T09:30:00.000Z", level: "L0", target: "REQ-010/S-2", step: "defect", kind: "red_failed", problems: [] };
    const questions = [question("2026-12-07T12:00:00.000Z", "Q-4", "REQ-010/S-4"), question("2026-12-07T07:00:00.000Z", "Q-3", "REQ-010/S-5")];
    const items = inboxItems({ steps: [STUCK, later, earlier], overrides: [override], questions });
    expect(items).toHaveLength(4);
    expect(items).toMatchObject([{ target: "REQ-010/S-2", kind: "red_failed" }, { target: "REQ-010/S-3", kind: "conflict" }, { id: "Q-3" }, { id: "Q-4" }]);
    expect(inboxItems({ steps: [STUCK], overrides: [override], questions: [] })).toEqual([]);
  });
});
