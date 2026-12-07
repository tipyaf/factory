import { describe, expect, it } from "vitest";
import { readAgentSettings } from "../../../src/story/config.ts";

function project(agents: readonly string[]): string {
  return ["format: 1", "project:", "  id: demo", "agents:", ...agents, ""].join("\n");
}

describe("REQ-006/S-3 agent settings", () => {
  it("REQ-006/S-3/AC-1 reads the model and effort of each agent", () => {
    const text = project([
      "  test-author:",
      "    model: claude-opus-5-5",
      "    effort: medium",
      "  developer:",
      "    model: claude-sonnet-5-5",
    ]);
    const result = readAgentSettings(text);
    expect(result.problems).toEqual([]);
    expect(result.settings).toEqual({
      "test-author": { model: "claude-opus-5-5", effort: "medium" },
      developer: { model: "claude-sonnet-5-5" },
    });
    expect(readAgentSettings("format: 1\nproject:\n  id: demo\n")).toEqual({ settings: {}, problems: [] });
  });

  it("REQ-006/S-3/AC-2 refuses an unknown effort and a model that is not a text", () => {
    const text = project([
      "  developer:",
      "    model: claude-sonnet-5-5",
      "    effort: extreme",
      "  reviewer:",
      "    model: 42",
      "    effort: high",
    ]);
    const result = readAgentSettings(text);
    expect(result.problems.map((item) => item.code).sort()).toEqual(["AGENT_EFFORT_INVALID", "AGENT_MODEL_INVALID"]);
    expect(result.problems.find((item) => item.code === "AGENT_EFFORT_INVALID")?.message).toContain("developer");
    expect(result.problems.find((item) => item.code === "AGENT_MODEL_INVALID")?.message).toContain("reviewer");
    expect(result.settings["developer"]).toEqual({ model: "claude-sonnet-5-5" });
    expect(result.settings["reviewer"]).toEqual({ effort: "high" });
  });
});
