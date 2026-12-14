import { describe, expect, it } from "vitest";
import { fixRoundPlan, roundResults } from "../../../src/story/fix.ts";
import type { ClassifiedFinding } from "../../../src/story/review.ts";

const FAIL = { exitCode: 1, timedOut: false };

const T1 = 'it("REQ-010/S-1/AC-1 one", () => {\n  expect(one()).toBe(1);\n});\n';
const T2 = 'it("REQ-010/S-1/AC-2 two", () => {\n  expect(two()).toBe(2);\n});\n';
const T2_MORE = 'it("REQ-010/S-1/AC-2 two", () => {\n  expect(two()).toBe(2);\n  expect(two(3)).toBe(3);\n});\n';
const T3 = 'it("REQ-010/S-1/AC-3 three", () => {\n  expect(three()).toBe(3);\n});\n';
const T4 = 'it("REQ-010/S-1/AC-4 four", () => {\n  expect(four()).toBe(4);\n});\n';

describe("fix round: a test whose body changed", () => {
  it("REQ-029/S-1/AC-1 keeps a changed and a new test and drops the unchanged ones, other files as they are", () => {
    const results = [
      {
        file: "a.test.ts",
        tests: [
          { title: "REQ-010/S-1/AC-1 one", status: "failed" },
          { title: "REQ-010/S-1/AC-2 two", status: "failed" },
          { title: "REQ-010/S-1/AC-3 three", status: "passed" },
          { title: "REQ-010/S-1/AC-4 four", status: "passed" },
        ],
      },
      { file: "b.test.ts", tests: [{ title: "REQ-010/S-1/AC-1 fresh", status: "failed" }] },
      { file: "c.test.ts", loadError: "boom", tests: [] },
    ];
    const head = { "a.test.ts": T1 + T2 + T3, "c.test.ts": "" };
    const sources = { "a.test.ts": T1 + T2_MORE + T3 + T4, "b.test.ts": 'it("REQ-010/S-1/AC-1 fresh", () => {});\n' };
    expect(roundResults(results, head, sources)).toEqual([
      {
        file: "a.test.ts",
        tests: [
          { title: "REQ-010/S-1/AC-2 two", status: "failed" },
          { title: "REQ-010/S-1/AC-4 four", status: "passed" },
        ],
      },
      { file: "b.test.ts", tests: [{ title: "REQ-010/S-1/AC-1 fresh", status: "failed" }] },
      { file: "c.test.ts", loadError: "boom", tests: [] },
    ]);
  });

  it("REQ-029/S-1/AC-1 keeps a title that appears more often than it did, even when each copy has the text of head", () => {
    const results = [{ file: "a.test.ts", tests: [{ title: "REQ-010/S-1/AC-1 one", status: "failed" }, { title: "REQ-010/S-1/AC-1 one", status: "failed" }] }];
    expect(roundResults(results, { "a.test.ts": T1 }, { "a.test.ts": T1 + T1 })).toEqual(results);
  });

  it("REQ-029/S-1/AC-1 keeps a test whose title head holds but the current text has no segment of", () => {
    const results = [{ file: "a.test.ts", tests: [{ title: "REQ-010/S-1/AC-1 one", status: "failed" }] }];
    const generated = 'const name = "REQ-010/S-1/AC-1 one";\nit(name, () => {\n  expect(one()).toBe(1);\n});\n';
    expect(roundResults(results, { "a.test.ts": T1 }, { "a.test.ts": generated })).toEqual(results);
  });
});

describe("fix round: a finding proved by an added assertion", () => {
  const bug: ClassifiedFinding = { title: "Half is not a whole number", severity: "medium", criterion: "REQ-010/S-1/AC-2", proof: { command: "exit 1", output: "" }, class: "fix" };
  const HALVES = 'it("REQ-010/S-1/AC-2 halves", () => {\n  expect(half(4)).toBe(2);\n});\n';
  const HALVES_MORE = 'it("REQ-010/S-1/AC-2 halves", () => {\n  expect(half(4)).toBe(2);\n  expect(half(5)).toBe(2);\n});\n';
  const results = [{ file: "math.test.ts", tests: [{ title: "REQ-010/S-1/AC-2 halves", status: "failed" }] }];
  const head = { "math.test.ts": HALVES };

  function plan(current: string): ReturnType<typeof fixRoundPlan> {
    const tests = roundResults(results, head, { "math.test.ts": current }).flatMap((result) => result.tests);
    return fixRoundPlan({ findings: [bug], replays: [FAIL], tests });
  }

  it("REQ-029/S-1/AC-3 sends the finding to the developer when the failing test got one more assertion, not when it is unchanged", () => {
    const changed = plan(HALVES_MORE);
    expect(changed.developer).toEqual([bug]);
    expect(changed.problems).toEqual([]);
    const unchanged = plan(HALVES);
    expect(unchanged.developer).toEqual([]);
    expect(unchanged.problems.map((item) => item.code)).toEqual(["PROOF_STILL_FAILS"]);
    expect(unchanged.problems[0]?.message).toContain("Half is not a whole number");
  });
});
