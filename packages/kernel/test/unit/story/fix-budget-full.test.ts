import { describe, expect, it } from "vitest";
import { fullBudgetProblems } from "../../../src/story/fix.ts";

const AC1 = "REQ-010/S-1/AC-1";
const AC2 = "REQ-010/S-1/AC-2";
const BASE = { criteria: [AC2, AC1], titleCounts: { [AC1]: 3, [AC2]: 1 }, budget: 3, target: "REQ-010/S-1" };
const FULL_AC1 = {
  code: "FIX_BUDGET_FULL",
  message: `${AC1} holds 3 of 3 test titles at the story branch tip and the finding needs a test of it: add the finding's assertion to one of its existing tests so it fails now, repair its failing test that the finding's proof names, or run fx spec amend REQ-010/S-1 to raise test_budget.max_tests_per_ac`,
  line: 1,
};

describe("REQ-046/S-2 a full criterion named by a refusal says to amend the spec", () => {
  it("REQ-046/S-2/AC-1 a RED_AC_UNCOVERED problem on a full criterion gives one FIX_BUDGET_FULL", () => {
    const problems = [{ code: "RED_AC_UNCOVERED", message: `${AC1} is named by no test title`, line: 1 }];
    expect(fullBudgetProblems({ ...BASE, problems })).toEqual([FULL_AC1]);
  });

  it("REQ-046/S-2/AC-1 a ROUND_TEST_CHANGED problem naming a full criterion's test gives one FIX_BUDGET_FULL", () => {
    const message = `packages/kernel/test/unit/math.test.ts: the existing test "${AC1} doubles" was changed; restore it as it was and add a new test instead`;
    const problems = [{ code: "ROUND_TEST_CHANGED", message, line: 1 }];
    expect(fullBudgetProblems({ ...BASE, problems })).toEqual([FULL_AC1]);
  });

  it("REQ-046/S-2/AC-1 a criterion under budget or a problem of another code gives nothing", () => {
    const problems = [
      { code: "RED_AC_UNCOVERED", message: `${AC2} is named by no test title`, line: 1 },
      { code: "RED_LINT", message: `test.ts: unused variable in "${AC1} doubles"`, line: 1 },
    ];
    expect(fullBudgetProblems({ ...BASE, problems })).toEqual([]);
  });

  it("REQ-046/S-2/AC-1 a message about AC-10 does not name the full AC-1", () => {
    const problems = [{ code: "RED_AC_UNCOVERED", message: "REQ-010/S-1/AC-10 is named by no test title", line: 1 }];
    expect(fullBudgetProblems({ ...BASE, problems })).toEqual([]);
  });
});
