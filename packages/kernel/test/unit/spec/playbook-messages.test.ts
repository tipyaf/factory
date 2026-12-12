import { describe, expect, it } from "vitest";
import { checkPlaybook } from "../../../src/spec/playbook.ts";

const BODY: readonly string[] = [
  "## Mission",
  "Do.",
  "## Inputs",
  "In.",
  "## Steps",
  "  ",
  "## Outputs",
  "Out.",
  "## Never",
  "No.",
];

function playbook(header: readonly string[]): string {
  return ["---", ...header, "---", ...BODY].join("\n") + "\n";
}

const STEPS_EMPTY = { code: "SECTION_EMPTY", message: "section `Steps` is empty", line: 16 };

describe("REQ-019/S-4 checkPlaybook messages", () => {
  it("REQ-019/S-4/AC-4 each header problem has its exact message and line", () => {
    const text = playbook([
      "format: 1",
      "agent: tester",
      "stage: run",
      "tier: huge",
      "effort: max2",
      "capabilities: 3",
      "tools: x",
      "fallback: y",
      "data_ceiling: secret",
    ]);
    expect(checkPlaybook({ fileName: "developer.md", text })).toEqual([
      { code: "AGENT_MISMATCH", message: "`agent` is tester but the file is developer.md", line: 3 },
      {
        code: "VALUE_INVALID",
        message: "`stage` must be design, breakdown, architecture, specs, build, acceptance",
        line: 4,
      },
      { code: "VALUE_INVALID", message: "`tier` must be frontier, standard, small", line: 5 },
      { code: "VALUE_INVALID", message: "`effort` must be low, medium, high, xhigh, max", line: 6 },
      { code: "VALUE_INVALID", message: "`capabilities` must be a list of texts", line: 7 },
      { code: "VALUE_INVALID", message: "`tools` must be a list of texts", line: 8 },
      { code: "VALUE_INVALID", message: "`fallback` must be a list of texts", line: 9 },
      { code: "VALUE_INVALID", message: "`data_ceiling` must be public, internal, confidential, restricted", line: 10 },
      STEPS_EMPTY,
    ]);
  });

  it("REQ-019/S-4/AC-5 an empty agent is invalid and is not compared with the file name", () => {
    const text = playbook([
      "format: 1",
      'agent: ""',
      "stage: build",
      "tier: frontier",
      "effort: high",
      "capabilities: [tool_calls]",
      "tools: [Read]",
      "fallback: []",
      "data_ceiling: internal",
    ]);
    expect(checkPlaybook({ fileName: "developer.md", text })).toEqual([
      { code: "VALUE_INVALID", message: "`agent` must be a non-empty text", line: 3 },
      STEPS_EMPTY,
    ]);
  });

  it("REQ-019/S-4/AC-5 a file without front matter gives only the parser's problem", () => {
    const text = BODY.join("\n") + "\n";
    expect(checkPlaybook({ fileName: "developer.md", text })).toEqual([
      { code: "FRONT_MATTER_MISSING", message: "the file must start with a `---` line", line: 1 },
    ]);
  });
});
