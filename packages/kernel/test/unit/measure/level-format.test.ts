import { describe, expect, it } from "vitest";
import { formatLevelCheck } from "../../../src/measure/level-format.ts";

describe("formatLevelCheck", () => {
  it("REQ-018/S-3/AC-2 reports a result that is not computable", () => {
    expect(formatLevelCheck({ from: "L1", computable: false, bypasses: [] })).toBe("L1: no promotion criterion computable yet\n");
  });

  it("REQ-018/S-3/AC-2 reports a counter not met and one line per bypass", () => {
    const text = formatLevelCheck({
      from: "L1",
      to: "L2",
      count: 4,
      threshold: 10,
      met: false,
      bypasses: [{ target: "REQ-010/S-1", at: "2026-12-07T10:00:00.000Z" }],
    });
    expect(text).toBe(
      "L1 → L2: 4/10 consecutive stories without human correction — not met\n" +
        "bypass: REQ-010/S-1 landed at 2026-12-07T10:00:00.000Z without a passing build gate\n",
    );
  });

  it("REQ-018/S-3/AC-2 reports a counter met with no bypass", () => {
    const text = formatLevelCheck({ from: "L1", to: "L2", count: 10, threshold: 10, met: true, bypasses: [] });
    expect(text).toBe("L1 → L2: 10/10 consecutive stories without human correction — met\n");
  });
});

describe("REQ-020/S-6 formatLevelCheck with test-only stories", () => {
  it("REQ-020/S-6/AC-2 appends the number of test-only stories left out", () => {
    const text = formatLevelCheck({ from: "L1", to: "L2", count: 2, threshold: 10, met: false, testsOnly: 1, bypasses: [] });
    expect(text).toBe("L1 → L2: 2/10 consecutive stories without human correction — not met (1 test-only stories not counted)\n");
  });
});
