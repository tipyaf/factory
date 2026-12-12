import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { promptTemplates } from "../../../src/loop/prompt-templates.ts";
import { greenPrompt } from "../../../src/story/green.ts";
import { diagnosisPrompt, reviewPrompt, verdictPrompt } from "../../../src/story/prompts.ts";
import { DIAGNOSIS_INPUT, GREEN_FIRST_INPUT, GREEN_FIX_INPUT, REVIEW_INPUT, VERDICT_CODE_INPUT, VERDICT_TESTS_INPUT } from "../../support/prompt-inputs.ts";

/** The prompt of `main` at `f26fb27` for the same input. */
async function fixture(name: string): Promise<string> {
  return readFile(new URL(`../../fixtures/prompts/${name}.txt`, import.meta.url), "utf8");
}

/** The repository's templates, checked to hold the developer's, reviewer's and verifier's prompts. */
async function agentTemplates(): Promise<Readonly<Record<string, string>>> {
  const templates = await promptTemplates();
  for (const name of ["green", "review", "diagnosis", "verdict", "rule-fail-before-code", "rule-hold-on-current-code"]) {
    expect(Object.keys(templates), name).toContain(name);
  }
  return templates;
}

describe("REQ-021/S-2 the repository's templates keep the developer's, reviewer's and verifier's wording", () => {
  it("REQ-021/S-2/AC-2 the templates hold the developer's, reviewer's and verifier's prompts, and the green prompts are unchanged", async () => {
    const templates = await agentTemplates();
    expect(greenPrompt({ ...GREEN_FIRST_INPUT, templates })).toBe(await fixture("green-first"));
    expect(greenPrompt({ ...GREEN_FIX_INPUT, templates })).toBe(await fixture("green-fix"));
  });

  it("REQ-021/S-2/AC-2 the review prompt, and the diagnosis prompts with and without problem lines and check output, are unchanged", async () => {
    const templates = await agentTemplates();
    expect(reviewPrompt({ ...REVIEW_INPUT, templates })).toBe(await fixture("review"));
    expect(diagnosisPrompt({ ...DIAGNOSIS_INPUT, templates })).toBe(await fixture("diagnosis"));
    expect(diagnosisPrompt({ ...DIAGNOSIS_INPUT, problems: [], checkOutput: "", templates })).toBe(await fixture("diagnosis-no-problems"));
  });

  it("REQ-021/S-2/AC-2 the verdict prompts of a code story, a tests story and a story with no items are unchanged", async () => {
    const templates = await agentTemplates();
    expect(verdictPrompt({ ...VERDICT_CODE_INPUT, templates })).toBe(await fixture("verdict-code"));
    expect(verdictPrompt({ ...VERDICT_TESTS_INPUT, templates })).toBe(await fixture("verdict-tests"));
    expect(verdictPrompt({ ...VERDICT_CODE_INPUT, items: [], templates })).toBe(await fixture("verdict-no-items"));
  });
});
