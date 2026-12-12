import { describe, expect, it } from "vitest";
import { verdictPrompt, type VerdictPromptInput } from "../../../src/story/prompts.ts";

const NAMES = ["red", "red-tests", "dispute", "fix-red", "facts", "answers", "findings", "green", "review", "diagnosis", "verdict", "rule-fail-before-code", "rule-hold-on-current-code"];
const OWN: Readonly<Record<string, string>> = {
  verdict: "{{rule}}",
  "rule-fail-before-code": "Fail first.\n",
  "rule-hold-on-current-code": "Hold now.\n",
};
const TEMPLATES = Object.fromEntries(NAMES.map((name) => [name, OWN[name] ?? ""]));

const FRONT = ["---", "format: 1", "id: S-1", "request: REQ-010", "title: Double", "component: kernel", "rules: [TST-001]", "---", ""].join("\n");
const BODY = "## Behaviour\nDouble a number.\n\n## Acceptance criteria\n\n### AC-1 — Doubles\nGiven 2, then 4.\n";

function input(storyText: string, items: readonly string[]): VerdictPromptInput {
  return {
    target: "REQ-010/S-1",
    templates: TEMPLATES,
    storyPath: ".factory/requests/REQ-010/stories/S-1.md",
    storyText,
    rules: [{ id: "TST-001", text: "Name the AC." }],
    items,
    checklistText: "format: 1\nitems: []\n",
  };
}

describe("REQ-021/S-2 the verifier's rule section from its template", () => {
  it("REQ-021/S-2/AC-1 a code story gets fail-before-code, a kind tests story hold-on-current-code", () => {
    expect(verdictPrompt(input(FRONT + BODY, ["ac-verifiable"]))).toBe("Fail first.\n");
    const tests = FRONT.replace("component: kernel\n", "component: kernel\nkind: tests\n") + BODY;
    expect(verdictPrompt(input(tests, ["ac-verifiable"]))).toBe("Hold now.\n");
  });

  it("REQ-021/S-2/AC-1 no rule section without the item ac-verifiable", () => {
    expect(verdictPrompt(input(FRONT + BODY, ["behaviour-described"]))).toBe("");
  });
});
