import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { VERDICT_CODE_INPUT } from "../../support/prompt-inputs.ts";
import { repoTemplates } from "../../support/prompt-templates.ts";
import { verdictPrompt, type VerdictPromptInput } from "../../../src/story/prompts.ts";

const TEMPLATES = repoTemplates();
const INPUT: VerdictPromptInput = { ...VERDICT_CODE_INPUT, items: ["behaviour-described", "ac-verifiable"], templates: TEMPLATES };
const NEED = "Numbers are doubled.\n\n### Sub\nOnly integers.";
const SCOPE = "- Double and half.";
const MISSING = "(no such section in request.md)";

/** The prompt of VERDICT_CODE_INPUT before this story (REQ-021/S-1). */
const FIXTURE = readFileSync(new URL("../../fixtures/prompts/verdict-code.txt", import.meta.url), "utf8");

/** The first non-empty line of the refusal rule's template. */
function ruleLine(): string {
  const template = TEMPLATES["rule-request-sections"] ?? "";
  return template.split("\n").find((line) => line.trim() !== "") ?? "";
}

function after(prompt: string, text: string): number {
  const index = prompt.indexOf(text);
  expect(index, text).toBeGreaterThanOrEqual(0);
  return index;
}

describe("REQ-050/S-4 the verifier sees the request sections a story cites", () => {
  it("REQ-050/S-4/AC-3 the cited sections come after the story and before the rules, with the refusal rule", () => {
    const prompt = verdictPrompt({ ...INPUT, requestSections: [{ heading: "Need", text: NEED }, { heading: "Scope", text: SCOPE }] });
    const storyEnd = after(prompt, INPUT.storyText.trim()) + INPUT.storyText.trim().length;
    const cited = after(prompt, "## Cited request sections");
    const need = after(prompt, `### Need\n`);
    const needText = after(prompt, NEED);
    const scope = after(prompt, `### Scope\n`);
    const scopeText = after(prompt, SCOPE);
    const rules = after(prompt, "## Rules");
    expect(storyEnd).toBeLessThanOrEqual(cited);
    expect(cited).toBeLessThan(need);
    expect(need).toBeLessThan(needText);
    expect(needText).toBeLessThan(scope);
    expect(scope).toBeLessThan(scopeText);
    expect(scopeText).toBeLessThan(rules);
    expect(prompt).not.toMatch(/^## Need$/m);
    expect(prompt).not.toMatch(/^## Scope$/m);
    const template = TEMPLATES["rule-request-sections"] ?? "";
    expect(template).toContain("behaviour-described");
    expect(template).toContain("ac-verifiable");
    expect(template).toContain("request.md");
    expect(ruleLine()).not.toBe("");
    expect(prompt).toContain(ruleLine());
  });

  it("REQ-050/S-4/AC-3 a heading that was not found says so under its own heading", () => {
    const prompt = verdictPrompt({ ...INPUT, requestSections: [{ heading: "Need", text: NEED }, { heading: "Gone", text: undefined }] });
    const need = after(prompt, "### Need\n");
    const gone = after(prompt, "### Gone\n");
    const rules = after(prompt, "## Rules");
    expect(prompt.slice(need, gone)).not.toContain(MISSING);
    expect(prompt.slice(gone, rules)).toContain(MISSING);
  });

  it("REQ-050/S-4/AC-3 without cited sections the prompt is the one of the earlier template", () => {
    const code: VerdictPromptInput = { ...VERDICT_CODE_INPUT, templates: TEMPLATES };
    expect(ruleLine()).not.toBe("");
    for (const prompt of [verdictPrompt(code), verdictPrompt({ ...code, requestSections: [] })]) {
      expect(prompt).toBe(FIXTURE);
      expect(prompt).not.toContain("Cited request sections");
      expect(prompt).not.toContain(ruleLine());
    }
  });
});
