import { describe, expect, it } from "vitest";
import { resolveAgentSettings, splitPlaybook } from "../../../src/story/config.ts";

const PLAYBOOK = [
  "---",
  "format: 1",
  "agent: developer",
  "stage: build",
  "tier: standard",
  "effort: medium",
  "capabilities: [tool_calls]",
  "tools: [Read, Write]",
  "fallback: []",
  "data_ceiling: internal",
  "---",
  "",
  "",
  "## Mission",
  "You write the code.",
  "",
].join("\n");

describe("REQ-007/S-2 playbook body and agent settings", () => {
  it("REQ-007/S-2/AC-1 returns the body without the header, and the header's effort", () => {
    const split = splitPlaybook(PLAYBOOK);
    expect(split.body.startsWith("## Mission")).toBe(true);
    expect(split.body).not.toContain("data_ceiling");
    expect(split.header["effort"]).toBe("medium");
  });

  it("REQ-007/S-2/AC-1 a text without front matter is all body", () => {
    const text = "## Mission\nYou write the code.\n";
    expect(splitPlaybook(text).body).toBe(text);
  });

  it("REQ-007/S-2/AC-2 the project setting wins over the header's effort", () => {
    const header = splitPlaybook(PLAYBOOK).header;
    const own = resolveAgentSettings(header, { effort: "high" });
    const modelOnly = resolveAgentSettings(header, { model: "claude-sonnet-5-5" });
    const none = resolveAgentSettings(header, undefined);
    expect([own.effort, modelOnly.effort, none.effort]).toEqual(["high", "medium", "medium"]);
    expect([own.model, modelOnly.model, none.model]).toEqual([undefined, "claude-sonnet-5-5", undefined]);
  });

  it("REQ-007/S-2/AC-2 no effort anywhere gives none", () => {
    expect(resolveAgentSettings({}, undefined).effort).toBeUndefined();
  });
});
