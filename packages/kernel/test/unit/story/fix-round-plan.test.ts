import { describe, expect, it } from "vitest";
import { repoTemplates } from "../../support/prompt-templates.ts";
import { blockingRedProblems, fixRoundPlan, openProofs, roundResults } from "../../../src/story/fix.ts";
import { fixRedPrompt } from "../../../src/story/prompts.ts";
import type { ClassifiedFinding } from "../../../src/story/review.ts";

const PASS = { exitCode: 0, timedOut: false };
const FAIL = { exitCode: 1, timedOut: false };

function finding(title: string, criterion: string | undefined, command = "check"): ClassifiedFinding {
  return { title, severity: "medium", ...(criterion === undefined ? {} : { criterion }), proof: { command, output: "" }, class: "fix" };
}

describe("fix round: the tests a round added", () => {
  it("REQ-024/S-4/AC-6 keeps only the tests whose title the file did not hold at the last commit", () => {
    const results = [
      { file: "a.test.ts", tests: [{ title: "REQ-010/S-1/AC-1 old", status: "passed" }, { title: "REQ-010/S-1/AC-1 new", status: "failed" }] },
      { file: "b.test.ts", tests: [{ title: "REQ-010/S-1/AC-2 fresh file", status: "passed" }] },
      { file: "c.test.ts", loadError: "boom", tests: [] },
    ];
    const head = { "a.test.ts": 'it("REQ-010/S-1/AC-1 old", () => {});\n', "c.test.ts": "" };
    const sources = { "a.test.ts": 'it("REQ-010/S-1/AC-1 old", () => {});\nit("REQ-010/S-1/AC-1 new", () => {});\n' };
    expect(roundResults(results, head, sources)).toEqual([
      { file: "a.test.ts", tests: [{ title: "REQ-010/S-1/AC-1 new", status: "failed" }] },
      { file: "b.test.ts", tests: [{ title: "REQ-010/S-1/AC-2 fresh file", status: "passed" }] },
      { file: "c.test.ts", loadError: "boom", tests: [] },
    ]);
  });

  it("REQ-024/S-4/AC-7 lets passing new tests through and stops on any other red-gate problem", () => {
    const passing = { code: "RED_NOT_FAILING", message: "passes", line: 1, path: "a.test.ts" };
    const lint = { code: "RED_LINT", message: "lint", line: 1 };
    expect(blockingRedProblems([passing, { code: "RED_NOT_FAILING", message: "no story test fails", line: 1 }])).toEqual([]);
    expect(blockingRedProblems([passing, lint])).toEqual([lint]);
  });
});

describe("fix round: proofs and plan", () => {
  it("REQ-024/S-4/AC-8 lists every proof that still fails, times out or was not replayed", () => {
    const findings = [finding("Passes", "A", "true"), finding("Fails", "A", "exit 3"), finding("Hangs", "A", "sleep 9"), finding("Missing", "A", "false")];
    const problems = openProofs(findings, [PASS, { exitCode: 3, timedOut: false }, { exitCode: 0, timedOut: true }]);
    expect(problems.map((item) => item.message)).toEqual([
      'the proof of "Fails" exits with 3: exit 3',
      'the proof of "Hangs" timed out: sleep 9',
      'the proof of "Missing" was not replayed: false',
    ]);
    expect(problems.every((item) => item.code === "PROOF_STILL_FAILS")).toBe(true);
  });

  it("REQ-024/S-4/AC-9 closes a test gap whose proof now passes", () => {
    const gap = finding("Gap", "REQ-010/S-1/AC-1");
    expect(fixRoundPlan({ findings: [gap], replays: [PASS], tests: [{ title: "REQ-010/S-1/AC-1 x", status: "passed" }] })).toEqual({ closed: [gap], developer: [], problems: [] });
  });

  it("REQ-024/S-4/AC-9 sends a mixed round's bug to the developer when a new failing test names its criterion", () => {
    const gap = finding("Gap", "REQ-010/S-1/AC-1");
    const bug = finding("Bug", "REQ-010/S-1/AC-2");
    const tests = [
      { title: "REQ-010/S-1/AC-1 gap", status: "passed" },
      { title: "REQ-010/S-1/AC-2 bug", status: "failed" },
    ];
    expect(fixRoundPlan({ findings: [gap, bug], replays: [PASS, FAIL], tests })).toEqual({ closed: [gap], developer: [bug], problems: [] });
  });

  it("REQ-024/S-4/AC-9 fails the round when a still-failing proof has no new failing test naming its criterion", () => {
    const bug = finding("Bug", "REQ-010/S-1/AC-2", "exit 1");
    const other = finding("Other", "REQ-010/S-1/AC-1");
    const noCriterion = finding("Rule only", undefined, "false");
    const tests = [
      { title: "REQ-010/S-1/AC-2 passes", status: "passed" },
      { title: "REQ-010/S-1/AC-1 fails", status: "failed" },
      { title: "REQ-010/S-1/AC-20 fails", status: "failed" },
    ];
    const plan = fixRoundPlan({ findings: [bug, other, noCriterion], replays: [FAIL, FAIL, FAIL], tests });
    expect(plan.developer).toEqual([]);
    expect(plan.closed).toEqual([]);
    expect(plan.problems.map((item) => item.code)).toEqual(["PROOF_STILL_FAILS", "PROOF_STILL_FAILS"]);
    expect(plan.problems.map((item) => item.message)).toEqual([
      'the proof of "Bug" exits with 1 with the new tests, and no new failing test names REQ-010/S-1/AC-2: exit 1',
      'the proof of "Rule only" exits with 1 with the new tests, and no new failing test names its criterion: false',
    ]);
  });

  it("REQ-024/S-4/AC-10 tells the test author how a test gap is closed", () => {
    const prompt = fixRedPrompt({ target: "REQ-010/S-1", templates: repoTemplates(), storyPath: "S-1.md", storyText: "Story.", rules: [], findings: [finding("Gap", "A", "true")], problems: [] });
    expect(prompt).toContain("Only for a test gap, where the code is right but the tests miss it (a surviving mutant, a missing test), the tests pass now and the finding's proof command must succeed once they exist.");
  });
});
