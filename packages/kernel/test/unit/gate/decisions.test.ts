import { describe, expect, it } from "vitest";
import { decisionWithoutUnit } from "../../../src/gate/decisions.ts";

const COMPONENT = "packages/kernel";
const BUSINESS_LOGIC = ["src/story/**"];
const PREDICTED = ["packages/kernel/src/story/x.ts", "packages/kernel/src/loop/x.ts"];

interface Problem {
  readonly code: string;
  readonly message: string;
}

/** Accepts a single problem, a list of problems or nothing, so the tests hold whichever shape the function returns. */
function problemsOf(result: unknown): Problem[] {
  if (result === undefined || result === null) return [];
  return (Array.isArray(result) ? result : [result]) as Problem[];
}

describe("decisionWithoutUnit", () => {
  it("REQ-008/S-7/AC-1 returns SPEC_DECISION_NO_UNIT naming the decision file when no AC is unit", () => {
    const result = decisionWithoutUnit({ predictedFiles: PREDICTED, componentPath: COMPONENT, businessLogic: BUSINESS_LOGIC, levels: ["integration", "integration"] });
    const problems = problemsOf(result);
    expect(problems.map((problem) => problem.code)).toEqual(["SPEC_DECISION_NO_UNIT"]);
    expect(problems[0]?.message).toContain("packages/kernel/src/story/x.ts");
    expect(problems[0]?.message).not.toContain("packages/kernel/src/loop/x.ts");
  });

  it("REQ-008/S-7/AC-1 names only the first of several decision files", () => {
    const predicted = ["packages/kernel/src/loop/x.ts", "packages/kernel/src/story/a.ts", "packages/kernel/src/story/b.ts"];
    const problems = problemsOf(decisionWithoutUnit({ predictedFiles: predicted, componentPath: COMPONENT, businessLogic: BUSINESS_LOGIC, levels: ["integration"] }));
    expect(problems).toHaveLength(1);
    expect(problems[0]?.code).toBe("SPEC_DECISION_NO_UNIT");
    expect(problems[0]?.message).toContain("packages/kernel/src/story/a.ts");
    expect(problems[0]?.message).not.toContain("packages/kernel/src/story/b.ts");
  });

  it("REQ-008/S-7/AC-1 gives nothing for a component without business_logic", () => {
    expect(problemsOf(decisionWithoutUnit({ predictedFiles: PREDICTED, componentPath: COMPONENT, businessLogic: [], levels: ["integration", "integration"] }))).toEqual([]);
  });

  it("REQ-008/S-7/AC-2 one unit AC is enough", () => {
    expect(problemsOf(decisionWithoutUnit({ predictedFiles: PREDICTED, componentPath: COMPONENT, businessLogic: BUSINESS_LOGIC, levels: ["integration", "unit"] }))).toEqual([]);
  });

  it("REQ-008/S-7/AC-2 integration ACs are enough when no predicted file is a decision file", () => {
    const predicted = ["packages/kernel/src/loop/x.ts", "packages/kernel-x/src/story/x.ts"];
    expect(problemsOf(decisionWithoutUnit({ predictedFiles: predicted, componentPath: COMPONENT, businessLogic: BUSINESS_LOGIC, levels: ["integration"] }))).toEqual([]);
  });
});
