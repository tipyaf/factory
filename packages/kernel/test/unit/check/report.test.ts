import { describe, expect, it } from "vitest";
import { coverageLines, fullCriterionIds } from "../../../src/check/report.ts";

describe("coverage report", () => {
  it("REQ-018/S-3/AC-1 gives the full AC IDs and one line per problem then the totals", () => {
    expect(fullCriterionIds("REQ-010", "S-1", [1, 3])).toEqual(["REQ-010/S-1/AC-1", "REQ-010/S-1/AC-3"]);
    const lines = coverageLines({
      problems: [{ code: "AC_UNTESTED", message: "REQ-010/S-1/AC-1 is named by no test title" }],
      criteria: 2,
      tests: 5,
    });
    expect(lines).toEqual(["AC_UNTESTED REQ-010/S-1/AC-1 is named by no test title", "1 problems, 2 ACs, 5 tests"]);
  });

  it("REQ-018/S-3/AC-1 gives only the totals line for a summary with no problem", () => {
    expect(coverageLines({ problems: [], criteria: 0, tests: 0 })).toEqual(["0 problems, 0 ACs, 0 tests"]);
  });
});
