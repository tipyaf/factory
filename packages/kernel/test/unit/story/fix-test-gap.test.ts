import { describe, expect, it } from "vitest";
import { gapProblems, isTestGap } from "../../../src/story/fix.ts";
import { fixRedPrompt } from "../../../src/story/prompts.ts";
import type { ClassifiedFinding } from "../../../src/story/review.ts";

const NOT_FAILING = { code: "RED_NOT_FAILING", message: 'a.test.ts: "REQ-010/S-1/AC-1 x" passes before any code is written', line: 1, path: "a.test.ts" };

function finding(title: string, command: string): ClassifiedFinding {
  return { title, severity: "medium", criterion: "REQ-010/S-1/AC-1", proof: { command, output: "" }, class: "fix" };
}

describe("fix round test gaps", () => {
  it("is a test gap when every problem is a passing test naming a criterion", () => {
    expect(isTestGap([NOT_FAILING, { ...NOT_FAILING, path: "b.test.ts" }])).toBe(true);
  });

  it("is no test gap without problems, with another problem, or with the red gate's summary", () => {
    expect(isTestGap([])).toBe(false);
    expect(isTestGap([NOT_FAILING, { code: "RED_LINT", message: "lint", line: 1, path: "a.test.ts" }])).toBe(false);
    expect(isTestGap([{ code: "RED_NOT_FAILING", message: "no story test fails", line: 1 }])).toBe(false);
  });

  it("lists every finding whose proof still fails, times out or was not replayed", () => {
    const findings = [finding("Passes", "true"), finding("Fails", "exit 3"), finding("Hangs", "sleep 9"), finding("Missing", "false")];
    const problems = gapProblems(findings, [
      { exitCode: 0, timedOut: false },
      { exitCode: 3, timedOut: false },
      { exitCode: 0, timedOut: true },
    ]);
    expect(problems.map((item) => item.code)).toEqual(["PROOF_STILL_FAILS", "PROOF_STILL_FAILS", "PROOF_STILL_FAILS"]);
    expect(problems[0]?.message).toBe('the proof of "Fails" exits with 3 with the new tests: exit 3');
    expect(problems[1]?.message).toBe('the proof of "Hangs" timed out with the new tests: sleep 9');
    expect(problems[2]?.message).toBe('the proof of "Missing" was not replayed with the new tests: false');
  });

  it("closes when every proof succeeds", () => {
    expect(gapProblems([finding("Passes", "true")], [{ exitCode: 0, timedOut: false }])).toEqual([]);
  });

  it("tells the test author how a test gap is closed", () => {
    const prompt = fixRedPrompt({ target: "REQ-010/S-1", storyPath: "S-1.md", storyText: "Story.", rules: [], findings: [finding("Gap", "true")], problems: [] });
    expect(prompt).toContain("Only for a test gap, where the code is right but the tests miss it (a surviving mutant, a missing test), the tests pass now and the finding's proof command must succeed once they exist.");
  });
});
