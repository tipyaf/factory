import { describe, expect, it } from "vitest";
import { readRunnerSettings } from "../../../src/story/runner-settings.ts";

interface Problem {
  readonly code: string;
  readonly message: string;
}

function project(...lines: readonly string[]): string {
  return ["format: 1", "project:", "  id: demo", ...lines, ""].join("\n");
}

/** The settings by name (a later story adds fields) and the problem codes of a project text. */
function read(text: string): { readonly timeMs: number; readonly outputBytes: number; readonly codes: readonly string[] } {
  const { settings, problems } = readRunnerSettings(text);
  return { timeMs: settings.timeMs, outputBytes: settings.outputBytes, codes: problems.map((item: Problem) => item.code) };
}

describe("REQ-061/S-1 the runner block", () => {
  it("REQ-061/S-1/AC-1 gives the defaults without a runner block and the values of a valid one", () => {
    const defaults = { timeMs: 2_700_000, outputBytes: 20_971_520, codes: [] };
    for (const text of [project(), project("runner:"), ""]) expect(read(text), text).toEqual(defaults);
    expect(read(project("runner:", "  time_minutes: 0.5", "  output_mb: 1"))).toEqual({ timeMs: 30_000, outputBytes: 1_048_576, codes: [] });
  });

  it("REQ-061/S-1/AC-1 refuses a wrong block, key or value by name, and a text that is not a project", () => {
    const wrong: readonly (readonly [readonly string[], string])[] = [
      [["runner: 3"], "runner"],
      [["runner:", "  time_minute: 1"], "time_minute"],
      [["runner:", "  time_minutes: 0"], "time_minutes"],
      [["runner:", "  time_minutes: 1441"], "time_minutes"],
      [["runner:", "  time_minutes: .nan"], "time_minutes"],
      [["runner:", '  output_mb: "20"'], "output_mb"],
      [["runner:", "  output_mb: 101"], "output_mb"],
    ];
    for (const [lines, name] of wrong) {
      const { problems } = readRunnerSettings(project(...lines));
      expect(problems.map((item: Problem) => item.code), lines.join("\n")).toEqual(["RUNNER_CONFIG_INVALID"]);
      expect(problems[0]?.message).toContain(name);
    }
    for (const text of ["runner: [1, 2\nproject: }", "- runner\n- 3\n"]) {
      const codes = new Set(read(text).codes);
      expect([...codes], text).toEqual(["PROJECT_INVALID"]);
    }
  });

  it("REQ-061/S-1/AC-1 accepts the highest values and rounds down to a whole number, 1 at least", () => {
    expect(read(project("runner:", "  time_minutes: 1440", "  output_mb: 100"))).toEqual({ timeMs: 86_400_000, outputBytes: 104_857_600, codes: [] });
    expect(read(project("runner:", "  time_minutes: 0.00004", "  output_mb: 0.001"))).toEqual({ timeMs: 2, outputBytes: 1048, codes: [] });
    expect(read(project("runner:", "  time_minutes: 0.00001", "  output_mb: 0.0000001"))).toEqual({ timeMs: 1, outputBytes: 1, codes: [] });
  });
});
