import { describe, expect, it } from "vitest";
import { parsePlan } from "../../../src/spec/plan.ts";
import type { Problem } from "../../../src/spec/read.ts";

interface LotId {
  readonly id: string;
}

const VALID = [
  "format: 1", // 1
  "lots:", // 2
  '  - id: "0.1"', // 3
  "    wave: W0", // 4
  "    requests: [REQ-001]", // 5
  '    summary: "First lot"', // 6
  '  - id: "2.19"', // 7
  "    wave: W2", // 8
  "    requests: [REQ-044]", // 9
  '    depends_on: ["0.1"]', // 10
  "    estimate: { build_usd: 14.4, gates_usd: 1.7 }", // 11
  "    limit: { by: 2026-12-22, build_usd: 30 }", // 12
  '    summary: "Computed status"', // 13
  "  - id: hotfix-REQ-026", // 14
  "    wave: W2", // 15
  "    lane: hotfix", // 16
  "    table: W2-hotfix", // 17
  "    requests: [REQ-026]", // 18
  '    summary: "Sandbox hotfix"', // 19
];

/** A plan with one lot at line 3, whose body lines are given. */
function oneLot(body: readonly string[]): string {
  return ["format: 1", "lots:", ...body].join("\n");
}

function codes(text: string): string[] {
  return parsePlan(text).problems.map((problem: Problem) => problem.code);
}

describe("REQ-044/S-1 parsePlan", () => {
  it("REQ-044/S-1/AC-1 reads a valid plan as lots in file order with defaults", () => {
    const result = parsePlan(VALID.join("\n"));
    expect(result.problems).toEqual([]);
    const lots = result.plan?.lots ?? [];
    expect(lots.map((lot: LotId) => lot.id)).toEqual(["0.1", "2.19", "hotfix-REQ-026"]);
    const [first, second, hotfix] = lots;
    expect(first?.wave).toBe("W0");
    expect(first?.lane).toBe("lot");
    expect(first?.table).toBe("W0");
    expect(first?.requests).toEqual(["REQ-001"]);
    expect(first?.dependsOn).toEqual([]);
    expect(first?.summary).toBe("First lot");
    expect(second?.lane).toBe("lot");
    expect(second?.table).toBe("W2");
    expect(second?.dependsOn).toEqual(["0.1"]);
    expect(second?.estimate).toEqual({ buildUsd: 14.4, gatesUsd: 1.7 });
    expect(second?.limit).toEqual({ by: "2026-12-22", buildUsd: 30 });
    expect(hotfix?.lane).toBe("hotfix");
    expect(hotfix?.table).toBe("W2-hotfix");
    expect(hotfix?.requests).toEqual(["REQ-026"]);
  });

  it("REQ-044/S-1/AC-2 refuses a text that is not a format 1 plan with PLAN_FORMAT", () => {
    expect(codes("format: 1\nlots: [\n  - id: {")).toContain("PLAN_FORMAT");
    expect(codes(VALID.join("\n").replace("format: 1", "format: 2"))).toContain("PLAN_FORMAT");
    expect(parsePlan("format: 2\nlots: []").plan ?? undefined).toBeUndefined();
  });

  it("REQ-044/S-1/AC-2 refuses an invalid lot with PLAN_FIELD_INVALID at the line of the lot", () => {
    const cases: readonly (readonly string[])[] = [
      ['  - id: "2.1"', "    wave: W2", "    requests: [REQ-020]"],
      ['  - id: "2.1"', "    wave: W2", "    status: done", '    summary: "x"'],
      ['  - id: "2.x"', "    wave: W2", '    summary: "x"'],
      ['  - id: "2.1"', "    wave: W2", "    limit: { by: 2026-02-30, build_usd: 30 }", '    summary: "x"'],
      ["  - id: hotfix-REQ-026", "    wave: W2", "    lane: hotfix", "    requests: [REQ-027]", '    summary: "x"'],
    ];
    for (const body of cases) {
      const result = parsePlan(oneLot(body));
      const invalid = result.problems.filter((problem: Problem) => problem.code === "PLAN_FIELD_INVALID");
      expect(invalid.length, body.join(" | ")).toBeGreaterThan(0);
      expect(invalid.map((problem: Problem) => problem.line), body.join(" | ")).toContain(3);
      expect(result.plan ?? undefined).toBeUndefined();
    }
  });

  it("REQ-044/S-1/AC-3 refuses duplicate lots and a request in two lots", () => {
    const duplicate = oneLot([
      '  - id: "2.1"', "    wave: W2", '    summary: "a"',
      '  - id: "2.1"', "    wave: W2", '    summary: "b"',
    ]);
    const twice = oneLot([
      '  - id: "2.1"', "    wave: W2", "    requests: [REQ-020]", '    summary: "a"',
      '  - id: "2.2"', "    wave: W2", "    requests: [REQ-020]", '    summary: "b"',
    ]);
    expect(codes(duplicate)).toContain("PLAN_DUPLICATE_LOT");
    expect(codes(twice)).toContain("PLAN_REQUEST_TWICE");
    expect(parsePlan(duplicate).plan ?? undefined).toBeUndefined();
    expect(parsePlan(twice).plan ?? undefined).toBeUndefined();
  });

  it("REQ-044/S-1/AC-3 refuses an unknown dependency and a dependency cycle naming its lots", () => {
    const unknown = oneLot(['  - id: "2.1"', "    wave: W2", '    depends_on: ["9.9"]', '    summary: "a"']);
    const cycle = oneLot([
      '  - id: "2.1"', "    wave: W2", '    depends_on: ["2.2"]', '    summary: "a"',
      '  - id: "2.2"', "    wave: W2", '    depends_on: ["2.1"]', '    summary: "b"',
    ]);
    expect(codes(unknown)).toContain("PLAN_UNKNOWN_DEPENDENCY");
    expect(parsePlan(unknown).plan ?? undefined).toBeUndefined();
    const result = parsePlan(cycle);
    const problem = result.problems.find((item: Problem) => item.code === "PLAN_CYCLE");
    expect(problem?.message).toContain("2.1");
    expect(problem?.message).toContain("2.2");
    expect(result.plan ?? undefined).toBeUndefined();
  });

  it("REQ-044/S-1/AC-1 reads a YAML alias to a list as the list it names", () => {
    const result = parsePlan(oneLot([
      '  - id: "2.1"', "    wave: W2", "    depends_on: &none []", '    summary: "a"',
      '  - id: "2.2"', "    wave: W2", "    depends_on: *none", '    summary: "b"',
    ]));
    expect(result.problems).toEqual([]);
    expect(result.plan?.lots[1]?.dependsOn).toEqual([]);
  });

  it("REQ-044/S-1/AC-2 refuses a plan without the format key with PLAN_FORMAT", () => {
    const text = ["lots:", '  - id: "0.1"', "    wave: W0", '    summary: "x"'].join("\n");
    expect(codes(text)).toContain("PLAN_FORMAT");
    expect(parsePlan(text).plan ?? undefined).toBeUndefined();
  });

  it("REQ-044/S-1/AC-3 does not call a dependency on an invalid lot unknown", () => {
    const text = oneLot([
      '  - id: "0.1"', "    wave: W0",
      '  - id: "0.2"', "    wave: W0", '    depends_on: ["0.1"]', '    summary: "y"',
    ]);
    expect(codes(text)).toContain("PLAN_FIELD_INVALID");
    expect(codes(text)).not.toContain("PLAN_UNKNOWN_DEPENDENCY");
  });
});
