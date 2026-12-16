import { describe, expect, it } from "vitest";
import { checkRed, type RedCheck } from "../../../src/story/red.ts";

const FILE = "packages/kernel/test/unit/math.test.ts";
const AC1 = "REQ-010/S-1/AC-1";
const AC2 = "REQ-010/S-1/AC-2";

function titles(ac: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => `${ac} case ${String(index + 1)}`);
}

function input(names: readonly string[], budget: number): RedCheck & { budget: number } {
  return {
    changed: [FILE],
    testDir: "packages/kernel/test",
    criteria: [AC1, AC2],
    sources: { [FILE]: names.map((title) => `it("${title}", () => {});`).join("\n") + "\n" },
    results: [{ file: FILE, tests: names.map((title) => ({ title, status: "failed" })) }],
    predictedFiles: ["packages/kernel/src/math.ts"],
    budget,
  };
}

function overBudget(check: RedCheck): string[] {
  return checkRed(check)
    .filter((item) => item.code === "RED_OVER_BUDGET")
    .map((item) => item.message);
}

describe("REQ-008/S-3 test budget in the red gate", () => {
  it("REQ-008/S-3/AC-1 an AC named by more titles than the budget is RED_OVER_BUDGET", () => {
    const messages = overBudget(input([...titles(AC1, 3), ...titles(AC2, 1)], 2));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain(AC1);
    expect(messages[0]).toMatch(/\b3\b/);
    expect(messages[0]).toMatch(/\b2\b/);
  });

  it("REQ-008/S-3/AC-2 an AC at the budget passes, an AC over it is reported", () => {
    const messages = overBudget(input([...titles(AC1, 2), ...titles(AC2, 3)], 2));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain(AC2);
    expect(messages[0]).not.toContain(AC1);
  });
});

describe("REQ-041/S-4 test budget and it.each titles", () => {
  it("REQ-041/S-4/AC-2 two it.each titles of one criterion over a budget of 1 are RED_OVER_BUDGET", () => {
    const source = [`it("${AC1} plain", () => {});`, `it.each([[1, 2]])("${AC2} halves %i", (a, b) => {});`, `it.each([[5, 6]])("${AC2} again %i", (a, b) => {});`, ""].join("\n");
    const tests = [`${AC1} plain`, `${AC2} halves 1`, `${AC2} again 5`].map((title) => ({ title, status: "failed" }));
    const check = { ...input([], 1), sources: { [FILE]: source }, results: [{ file: FILE, tests }] };
    const messages = overBudget(check);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain(AC2);
    expect(messages[0]).not.toContain(AC1);
  });
});
