import { describe, expect, it } from "vitest";
import { repoTemplates } from "../../support/prompt-templates.ts";
import { verdictPrompt, type VerdictPromptInput } from "../../../src/story/prompts.ts";

const INPUT: VerdictPromptInput = {
  target: "REQ-010/S-1",
  templates: repoTemplates(),
  storyPath: ".factory/requests/REQ-010/stories/S-1.md",
  storyText: "## Behaviour\nDouble a number.\n\n## Acceptance criteria\n\n### AC-1 — Doubles\nGiven 2\nWhen it runs\nThen it gives 4\n",
  rules: [{ id: "TST-001", text: "Name the AC." }],
  items: ["behaviour-described", "ac-verifiable"],
  checklistText: "format: 1\nitems: []\n",
};

describe("REQ-016/S-2 the verifier is asked to check fail-before-code", () => {
  it("REQ-016/S-2/AC-1 states the rule when ac-verifiable is judged", () => {
    const prompt = verdictPrompt(INPUT);
    expect(prompt).toContain("fail-before-code");
    expect(prompt).toContain("can hold before the story's code exists");
    expect(prompt).toContain("depends_on");
    expect(prompt).toContain("How each AC fails today");
  });

  it("REQ-016/S-2/AC-1 states the rule only when ac-verifiable is judged", () => {
    const withRule = verdictPrompt(INPUT);
    const withoutRule = verdictPrompt({ ...INPUT, items: ["behaviour-described"] });
    expect(withRule).toContain("fail-before-code");
    expect(withoutRule).not.toContain("fail-before-code");
  });
});
