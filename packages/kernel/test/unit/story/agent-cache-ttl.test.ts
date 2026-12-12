import { describe, expect, it } from "vitest";
import { readAgentSettings } from "../../../src/story/config.ts";

function project(agents: readonly string[]): string {
  return ["format: 1", "project:", "  id: demo", "agents:", ...agents, ""].join("\n");
}

describe("REQ-021/S-3 prompt cache TTL per agent", () => {
  it("REQ-021/S-3/AC-1 reads a valid cache TTL", () => {
    const result = readAgentSettings(project(["  test-author:", "    cache_ttl: 5m"]));
    expect(result.problems).toEqual([]);
    expect(result.settings["test-author"]?.cacheTtl).toBe("5m");
  });

  it("REQ-021/S-3/AC-1 refuses a cache TTL that is neither 5m nor 1h", () => {
    const result = readAgentSettings(project(["  test-author:", "    cache_ttl: 5m", "  developer:", "    cache_ttl: 10m"]));
    expect(result.settings["test-author"]?.cacheTtl).toBe("5m");
    expect(result.settings["developer"]?.cacheTtl).toBeUndefined();
    expect(result.problems.map((item) => item.code)).toEqual(["AGENT_CACHE_TTL_INVALID"]);
    const message = result.problems[0]?.message ?? "";
    expect(message).toContain("developer");
    expect(message).toContain("10m");
    expect(message).toContain("5m");
    expect(message).toContain("1h");
  });
});
