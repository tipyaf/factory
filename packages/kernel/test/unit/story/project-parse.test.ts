import { describe, expect, it } from "vitest";
import { readAgentSettings, readCostCaps, readSchedulerConfig } from "../../../src/story/config.ts";

const PREFIX = ".factory/project.yaml does not parse: ";

describe("REQ-053/S-1 a project.yaml that does not parse", () => {
  it("REQ-053/S-1/AC-1 the agent settings give no setting and one problem at the parser's line", () => {
    const cases = [
      { text: "agents:\n  developer:\n    model: @latest\n", line: 3, holds: "at line 3" },
      { text: "agents:\n  developer: { model: opus@latest[1m] }\n", line: 2, holds: "at line 2" },
      { text: "agents: *x\n", line: 1, holds: PREFIX },
    ];
    for (const { text, line, holds } of cases) {
      const { settings, problems } = readAgentSettings(text);
      expect(settings, text).toEqual({});
      expect(problems.map((item) => [item.code, item.line]), text).toEqual([["PROJECT_INVALID", line]]);
      const message = problems[0]?.message ?? "";
      expect(message.startsWith(PREFIX), message).toBe(true);
      expect(message.length, message).toBeGreaterThan(PREFIX.length);
      expect(message).toContain(holds);
      expect(message.endsWith(":"), message).toBe(false);
      expect(message, "the first line only").not.toContain("\n");
    }
    for (const text of ["", "format: 1\nproject:\n  id: demo\n"]) {
      expect(readAgentSettings(text), text).toEqual({ settings: {}, problems: [] });
    }
  });

  it("REQ-053/S-1/AC-1 a duplicate key and a second document give one problem", () => {
    const cases: readonly (readonly [text: string, line: number])[] = [
      ["agents: {}\nagents: {}\n", 2],
      ["agents: {}\n---\nagents: {}\n", 2],
    ];
    for (const [text, line] of cases) {
      const { settings, problems } = readAgentSettings(text);
      expect(settings, text).toEqual({});
      expect(problems.map((item) => [item.code, item.line]), text).toEqual([["PROJECT_INVALID", line]]);
    }
  });

  it("REQ-053/S-1/AC-2 the cost caps and the scheduler give their empty values and one problem at the parser's line", () => {
    const text = "cost_caps:\n  story: 5\nagents:\n  developer:\n    model: @latest\n";
    const caps = readCostCaps(text);
    const scheduler = readSchedulerConfig(text);
    expect({ story: caps.story, request: caps.request }).toEqual({ story: null, request: null });
    expect(scheduler.maxParallel).toBe(1);
    for (const problems of [caps.problems, scheduler.problems]) {
      expect(problems.map((item) => [item.code, item.line])).toEqual([["PROJECT_INVALID", 5]]);
      const message = problems[0]?.message ?? "";
      expect(message.startsWith(PREFIX), message).toBe(true);
    }
    expect(readCostCaps("").problems).toEqual([]);
    expect(readSchedulerConfig("").problems).toEqual([]);
  });
});
