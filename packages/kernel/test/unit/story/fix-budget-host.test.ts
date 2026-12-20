import { describe, expect, it } from "vitest";
import { fullBudgetProblems } from "../../../src/story/fix.ts";

const TARGET = "REQ-010/S-1";
const AC1 = `${TARGET}/AC-1`;
const AC2 = `${TARGET}/AC-2`;
const PROBLEMS = [
  { code: "RED_OVER_BUDGET", message: `${AC1} has 3 test titles, over the budget of 2; ${AC2} has 3 test titles, over the budget of 2`, line: 1 },
];
const INPUT = {
  problems: PROBLEMS,
  criteria: [AC2, AC1],
  titleCounts: { [AC1]: 2, [AC2]: 2 },
  hostTitleCounts: { [AC1]: 1, [AC2]: 0 },
  budget: 2,
  target: TARGET,
};
const ROUTE_WORDS = ["title(s) in host tests", `feat(${TARGET}): review fix`, `fx story retry ${TARGET}`, "--cause test", "--new-review"];

describe("REQ-049/S-3 a full budget on a criterion held by host tests names the person route", () => {
  it("REQ-049/S-3/AC-2 only the criterion with a host title gets the person route after today's text", () => {
    const problems = fullBudgetProblems(INPUT);
    expect(problems.map((item) => item.code)).toEqual(["FIX_BUDGET_FULL", "FIX_BUDGET_FULL"]);
    const held = problems[0]?.message ?? "";
    expect(held.startsWith(`${AC1} holds 2 of 2 test titles`)).toBe(true);
    expect(held).toContain(`fx spec amend ${TARGET}`);
    expect(held).toContain("1 title(s) in host tests");
    expect(held).toContain(`feat(${TARGET}): review fix`);
    expect(held).toContain(`fx story retry ${TARGET}`);
    expect(held).toContain("--cause test");
    expect(held).toContain("--new-review");
    const free = problems[1]?.message ?? "";
    expect(free).toBe(
      `${AC2} holds 2 of 2 test titles at the story branch tip and the finding needs a test of it: add the finding's assertion to one of its existing tests so it fails now, repair its failing test that the finding's proof names, or run fx spec amend ${TARGET} to raise test_budget.max_tests_per_ac`,
    );
    for (const word of ROUTE_WORDS) expect(free).not.toContain(word);
  });
});
