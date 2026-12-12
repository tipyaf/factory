import { describe, expect, it } from "vitest";
import { redPrompt } from "../../../src/story/prompts.ts";

const NAMES = ["red", "red-tests", "dispute", "fix-red", "facts", "answers", "findings"];

function templates(red: string): Readonly<Record<string, string>> {
  return Object.fromEntries(NAMES.map((name) => [name, name === "red" ? red : ""]));
}

const RED = {
  target: "REQ-010/S-1",
  storyPath: "s.md",
  storyText: "## Behaviour\nDouble a number.",
  rules: [{ id: "TST-001", text: "Name the AC." }],
  testDir: "t",
  helpers: [],
  problems: [],
};

describe("REQ-021/S-1 the test author's prompt from its template", () => {
  it("REQ-021/S-1/AC-3 is the red template rendered, with no text of its own", () => {
    const input = { ...RED, templates: templates("Red {{target}} now.\n") };
    expect(redPrompt(input)).toBe("Red REQ-010/S-1 now.\n");
  });

  it("REQ-021/S-1/AC-3 throws an error naming the template and the problem", () => {
    const input = { ...RED, templates: templates("Red {{nope}} now.\n") };
    expect(() => redPrompt(input)).toThrow(/red[\s\S]*TEMPLATE_UNKNOWN|TEMPLATE_UNKNOWN[\s\S]*red/);
  });
});
