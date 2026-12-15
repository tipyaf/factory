import { describe, expect, it } from "vitest";
import { repoTemplates } from "../../support/prompt-templates.ts";
import { requestVerdictPrompt, type RequestVerdictPromptInput } from "../../../src/story/prompts.ts";

const REQ = ".factory/requests/REQ-010";
const REQUEST_TEXT = "---\nformat: 1\nid: REQ-010\nrules: [CODE-002]\n---\n## Need\nUsers lose numbers (see log/2026-01.txt).\n\n## Scope\n- Double.\n- Square.\n";
const FIRST = { path: `${REQ}/stories/S-1.md`, text: "## Behaviour\nDouble a number: unique-first-story-text.\n" };
const SECOND = { path: `${REQ}/stories/S-2.md`, text: "## Behaviour\nSquare a number: unique-second-story-text.\n" };
const RULE_TEXT = "Checks report problems as values: unique-rule-text.";
const CHECKLIST = "format: 1\nstage: specs\ntarget: REQ-010\nunique-checklist-text: true\n";

const INPUT: RequestVerdictPromptInput = {
  target: "REQ-010",
  templates: repoTemplates(),
  requestPath: `${REQ}/request.md`,
  requestText: REQUEST_TEXT,
  rules: [{ id: "CODE-002", text: RULE_TEXT }],
  stories: [FIRST, SECOND],
  items: ["need-described", "scope-covered"],
  checklistText: CHECKLIST,
};

describe("REQ-028/S-2 the request verifier prompt", () => {
  it("REQ-028/S-2/AC-1 names the target, the file and the items, each followed by its rule of judgement", () => {
    const prompt = requestVerdictPrompt(INPUT);
    expect(prompt).toContain("REQ-010");
    expect(prompt).toContain(".fx/verdict.yaml");
    expect(prompt).toContain("format: 1");
    const need = prompt.indexOf("need-described");
    const needRule = prompt.indexOf("for whom");
    const scope = prompt.indexOf("scope-covered");
    const scopeRule = prompt.indexOf("at least one story");
    expect(need).toBeGreaterThanOrEqual(0);
    expect(needRule).toBeGreaterThan(need);
    expect(scope).toBeGreaterThan(needRule);
    expect(scopeRule).toBeGreaterThan(scope);
  });

  it("REQ-028/S-2/AC-1 holds the request, the stories in the order given, the rule and the checklist", () => {
    const prompt = requestVerdictPrompt(INPUT);
    expect(prompt).toContain(REQUEST_TEXT.trim());
    expect(prompt).toContain(RULE_TEXT);
    expect(prompt).toContain("CODE-002");
    expect(prompt).toContain("unique-checklist-text: true");
    const first = prompt.indexOf(FIRST.path);
    const firstText = prompt.indexOf("unique-first-story-text");
    const second = prompt.indexOf(SECOND.path);
    const secondText = prompt.indexOf("unique-second-story-text");
    expect(first).toBeGreaterThanOrEqual(0);
    expect(firstText).toBeGreaterThan(first);
    expect(second).toBeGreaterThan(firstText);
    expect(secondText).toBeGreaterThan(second);
    const reversed = requestVerdictPrompt({ ...INPUT, stories: [SECOND, FIRST] });
    expect(reversed.indexOf(SECOND.path)).toBeLessThan(reversed.indexOf(FIRST.path));
  });

  it("REQ-028/S-2/AC-1 holds none of the story prompt's instructions", () => {
    const prompt = requestVerdictPrompt(INPUT);
    expect(prompt).not.toContain("fail-before-code");
    expect(prompt).not.toContain("hold-on-current-code");
    expect(prompt).not.toContain("Acceptance criteria");
    expect(prompt).not.toContain("How each AC fails today");
  });
});
