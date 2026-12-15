import { describe, expect, it } from "vitest";
import { bandOf, crossings, DEFAULT_CONTEXT, effectiveContextConfig, forceBounds, readContextConfig } from "../../../src/story/context-config.ts";
import type { StepRecord } from "../../../src/story/steps.ts";

interface Problem {
  readonly code: string;
  readonly message: string;
}

const DEFAULTS = { mode: "measure", working_window: 150000, watch: 35, handoff: 55, hard: 60, max_restarts: 2 };

function project(context: readonly string[] | null): string {
  return ["format: 1", "project:", "  id: demo", ...(context ?? []), ""].join("\n");
}

function contextOf(lines: readonly string[]): string {
  return project(["context:", ...lines.map((line) => `  ${line}`)]);
}

function codes(problems: readonly Problem[]): string[] {
  return problems.map((item: Problem) => item.code);
}

function messages(problems: readonly Problem[]): string {
  return problems.map((item: Problem) => item.message).join("\n");
}

/** Records as they are read from `steps.jsonl`. */
function steps(afters: readonly unknown[], trailing = true): StepRecord[] {
  const lines = afters.map((after) => ({ at: "2026-01-01T00:00:00Z", level: "W1", target: "factory", step: "context_tuned", agent: "tuner", before: DEFAULTS, after, reasons: ["fixture"] }));
  const other = trailing ? [{ at: "2026-01-02T00:00:00Z", level: "W1", target: "REQ-010/S-1", step: "started" }] : [];
  return JSON.parse(JSON.stringify([...lines, ...other])) as StepRecord[];
}

describe("REQ-035/S-2 context configuration", () => {
  it("REQ-035/S-2/AC-1 no context key, an empty mapping or a null context give the defaults", () => {
    expect(DEFAULT_CONTEXT).toEqual(DEFAULTS);
    for (const text of [project(null), project(["context: {}"]), project(["context:"])]) {
      const result = readContextConfig(text);
      expect(result.config).toEqual(DEFAULTS);
      expect(result.problems).toEqual([]);
    }
  });

  it("REQ-035/S-2/AC-2 a valid configuration is read as it is", () => {
    const result = readContextConfig(contextOf(["mode: enforce", "working_window: 200000", "watch: 40", "handoff: 52", "hard: 60", "max_restarts: 1"]));
    expect(result.config).toEqual({ mode: "enforce", working_window: 200000, watch: 40, handoff: 52, hard: 60, max_restarts: 1 });
    expect(result.problems).toEqual([]);
  });

  it("REQ-035/S-2/AC-3 a number outside its bounds is forced to the nearest bound with a problem naming it", () => {
    const cases: readonly [string, number, number][] = [
      ["watch", 20, 30],
      ["watch", 70, 50],
      ["handoff", 40, 50],
      ["handoff", 58, 55],
      ["hard", 65, 60],
      ["hard", 55, 60],
      ["working_window", 50000, 100000],
      ["working_window", 500000, 400000],
      ["max_restarts", 5, 3],
      ["max_restarts", -1, 0],
    ];
    for (const [key, given, used] of cases) {
      const result = readContextConfig(contextOf([`${key}: ${String(given)}`]));
      expect(result.config).toEqual({ ...DEFAULTS, [key]: used });
      expect(codes(result.problems)).toEqual(["CONTEXT_CONFIG_CLAMPED"]);
      const text = messages(result.problems);
      expect(text).toContain(key);
      expect(text).toContain(String(given));
      expect(text).toContain(String(used));
    }
  });

  it("REQ-035/S-2/AC-3 a working window off the step of 25000 rounds to the nearest one, a tie going up", () => {
    const cases: readonly [number, number][] = [
      [160000, 150000],
      [162500, 175000],
    ];
    for (const [given, used] of cases) {
      const result = readContextConfig(contextOf([`working_window: ${String(given)}`]));
      expect(result.config).toEqual({ ...DEFAULTS, working_window: used });
      expect(codes(result.problems)).toEqual(["CONTEXT_CONFIG_CLAMPED"]);
      const text = messages(result.problems);
      expect(text).toContain("working_window");
      expect(text).toContain(String(given));
      expect(text).toContain(String(used));
    }
  });

  it("REQ-035/S-2/AC-4 a value of the wrong type keeps the default of its key, the valid keys beside it being read", () => {
    const cases: readonly [string, string][] = [
      ["mode: auto", "mode"],
      ["working_window: big", "working_window"],
      ['watch: "35"', "watch"],
      ["max_restarts: 1.5", "max_restarts"],
    ];
    for (const [line, key] of cases) {
      const result = readContextConfig(contextOf([line, "handoff: 52"]));
      expect(result.config).toEqual({ ...DEFAULTS, handoff: 52 });
      expect(codes(result.problems)).toEqual(["CONTEXT_CONFIG_INVALID"]);
      expect(messages(result.problems)).toContain(key);
    }
  });

  it("REQ-035/S-2/AC-4 a .inf or .nan value keeps the default and the message names the value given", () => {
    for (const [line, given] of [["watch: .inf", /inf/i], ["watch: .nan", /nan/i]] as const) {
      const result = readContextConfig(contextOf([line]));
      expect(result.config).toEqual(DEFAULTS);
      expect(codes(result.problems)).toEqual(["CONTEXT_CONFIG_INVALID"]);
      expect(messages(result.problems)).toMatch(given);
      expect(messages(result.problems)).not.toContain("null");
    }
  });

  it("REQ-035/S-2/AC-4 an unknown key is reported and a context that is not a mapping gives the defaults", () => {
    const unknown = readContextConfig(contextOf(["compact: 3", "watch: 40"]));
    expect(unknown.config).toEqual({ ...DEFAULTS, watch: 40 });
    expect(codes(unknown.problems)).toEqual(["CONTEXT_CONFIG_UNKNOWN"]);
    expect(messages(unknown.problems)).toContain("compact");
    const scalar = readContextConfig(project(["context: 3"]));
    expect(scalar.config).toEqual(DEFAULTS);
    expect(codes(scalar.problems)).toEqual(["CONTEXT_CONFIG_INVALID"]);
  });

  it("REQ-035/S-2/AC-5 a size is in the highest band whose limit it reaches", () => {
    const sizes = [0, 52499, 52500, 82499, 82500, 89999, 90000, 1000000];
    expect(sizes.map((size) => bandOf(size, DEFAULT_CONTEXT))).toEqual(["ok", "ok", "watch", "watch", "handoff", "handoff", "hard", "hard"]);
  });

  it("REQ-035/S-2/AC-5 with watch and handoff at the same limit there is no watch band", () => {
    expect(bandOf(75000, { ...DEFAULTS, watch: 50, handoff: 50 })).toBe("handoff");
  });

  it("REQ-035/S-2/AC-6 crossings are the first turn of each band", () => {
    expect(crossings([10000, 60000, 70000, 85000, 95000], 1, DEFAULT_CONTEXT)).toEqual({ watch: 2, handoff: 4, hard: 5 });
    expect(crossings([1000, 2000], 1, DEFAULT_CONTEXT)).toEqual({ watch: null, handoff: null, hard: null });
  });

  it("REQ-035/S-2/AC-6 on a sampled series entry i is turn step times i plus 1", () => {
    expect(crossings([10000, 60000, 95000], 5, DEFAULT_CONTEXT)).toEqual({ watch: 6, handoff: 11, hard: 11 });
  });

  it("REQ-035/S-2/AC-7 the last tuning record changes only the tunable keys", () => {
    const text = contextOf(["mode: enforce", "working_window: 150000"]);
    const records = steps([
      { ...DEFAULTS, mode: "measure" },
      { mode: "measure", working_window: 175000, watch: 40, handoff: 50, hard: 60, max_restarts: 2 },
    ]);
    const result = effectiveContextConfig(text, records);
    expect(result.config).toEqual({ ...DEFAULTS, mode: "measure", watch: 40 });
    expect(codes(result.problems)).toEqual(["CONTEXT_CONFIG_INVALID", "CONTEXT_CONFIG_INVALID"]);
    const all = messages(result.problems);
    expect(all).toContain("working_window");
    expect(all).toContain("handoff");
    expect(all).toContain("not tunable");
    expect(all).not.toContain("max_restarts");
  });

  it("REQ-035/S-2/AC-7 a partial record is forced inside the bounds, and no record gives the project's configuration", () => {
    const text = contextOf(["mode: enforce", "working_window: 150000"]);
    const partial = effectiveContextConfig(text, steps([{ watch: 90 }]));
    expect(partial.config).toEqual({ ...DEFAULTS, mode: "enforce", watch: 50 });
    expect(codes(partial.problems)).toEqual(["CONTEXT_CONFIG_CLAMPED"]);
    const none = effectiveContextConfig(text, steps([]));
    expect(none).toEqual(readContextConfig(text));
    expect(none.config).toEqual({ ...DEFAULTS, mode: "enforce" });
  });

  it("REQ-035/S-2/AC-7 a record with an unknown mode keeps the project's mode", () => {
    const text = contextOf(["mode: enforce", "working_window: 150000"]);
    const result = effectiveContextConfig(text, steps([{ watch: 40 }, { mode: "auto" }]));
    expect(result.config).toEqual({ ...DEFAULTS, mode: "enforce" });
    expect(codes(result.problems)).toEqual(["CONTEXT_CONFIG_INVALID"]);
    expect(messages(result.problems)).toContain("mode");
  });

  it("REQ-035/S-2/AC-8 a configuration given directly is forced inside the bounds, one problem per forced key", () => {
    const result = forceBounds({ mode: "enforce", working_window: 900000, watch: 5, handoff: 40, hard: 95, max_restarts: 9 });
    expect(result.config).toEqual({ mode: "enforce", working_window: 400000, watch: 30, handoff: 50, hard: 60, max_restarts: 3 });
    expect(codes(result.problems)).toEqual(Array.from({ length: 5 }, () => "CONTEXT_CONFIG_CLAMPED"));
    const all = messages(result.problems);
    for (const key of ["working_window", "watch", "handoff", "hard", "max_restarts"]) expect(all).toContain(key);
  });

  it("REQ-035/S-2/AC-8 the defaults are left as they are", () => {
    const result = forceBounds(DEFAULT_CONTEXT);
    expect(result.config).toEqual(DEFAULTS);
    expect(result.problems).toEqual([]);
  });

  it("REQ-035/S-2/AC-9 a tuning record never raises measure to enforce", () => {
    const text = contextOf(["mode: measure"]);
    for (const after of [{ ...DEFAULTS, mode: "enforce" }, { mode: "enforce", watch: 40 }]) {
      const result = effectiveContextConfig(text, steps([after]));
      expect(result.config.mode).toBe("measure");
      expect(codes(result.problems)).toEqual(["CONTEXT_CONFIG_INVALID"]);
      const all = messages(result.problems);
      expect(all).toContain("not tunable");
      expect(all).toContain("mode");
      expect(all).toContain("enforce");
      expect(all).toContain("measure");
    }
    expect(effectiveContextConfig(text, steps([{ mode: "enforce", watch: 40 }])).config.watch).toBe(40);
  });

  it("REQ-035/S-2/AC-9 a record repeating the project's enforce gives no problem", () => {
    const result = effectiveContextConfig(contextOf(["mode: enforce"]), steps([{ ...DEFAULTS, mode: "enforce" }]));
    expect(result.config).toEqual({ ...DEFAULTS, mode: "enforce" });
    expect(result.problems).toEqual([]);
  });
});
