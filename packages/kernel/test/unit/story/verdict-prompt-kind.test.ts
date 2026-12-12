import { describe, expect, it } from "vitest";
import { repoTemplates } from "../../support/prompt-templates.ts";
import { verdictPrompt, type VerdictPromptInput } from "../../../src/story/prompts.ts";

const BODY = "## Behaviour\nDouble a number.\n\n## Acceptance criteria\n\n### AC-1 — Doubles\nGiven 2\nWhen it runs\nThen it gives 4\n";
const FRONT = ["---", "format: 1", "id: S-1", "request: REQ-010", "title: Double", "component: kernel", "rules: [TST-001]", "---", ""].join("\n");

function input(front: string): VerdictPromptInput {
  return {
    target: "REQ-010/S-1",
    templates: repoTemplates(),
    storyPath: ".factory/requests/REQ-010/stories/S-1.md",
    storyText: front + BODY,
    rules: [{ id: "TST-001", text: "Name the AC." }],
    items: ["behaviour-described", "ac-verifiable"],
    checklistText: "format: 1\nitems: []\n",
  };
}

describe("REQ-016/S-6 verifier of a test-only story", () => {
  it("REQ-016/S-6/AC-5 kind tests asks for hold-on-current-code instead of fail-before-code", () => {
    const prompt = verdictPrompt(input(FRONT.replace("component: kernel\n", "component: kernel\nkind: tests\n")));
    expect(prompt).toContain("hold-on-current-code");
    expect(prompt).not.toContain("fail-before-code");
    const code = verdictPrompt(input(FRONT));
    expect(code).toContain("fail-before-code");
    expect(code).not.toContain("hold-on-current-code");
  });
});
