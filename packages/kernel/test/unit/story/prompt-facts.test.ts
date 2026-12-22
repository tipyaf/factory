import { describe, expect, it } from "vitest";
import { repoTemplates } from "../../support/prompt-templates.ts";
import { testBudget } from "../../../src/story/config.ts";
import { greenPrompt } from "../../../src/story/green.ts";
import { redPrompt } from "../../../src/story/prompts.ts";

const BASE = { target: "REQ-010/S-1", templates: repoTemplates(), storyPath: "s.md", storyText: "Story text.", rules: [{ id: "TST-001", text: "Name the AC." }] };
const RUNNERS = [
  { name: "unit", command: "pnpm vitest run {files}" },
  { name: "integration", command: "pnpm vitest run -c vitest.integration.config.ts {files}" },
];
const RED = { ...BASE, testDir: "packages/kernel/test", helpers: [], problems: [] };
const GREEN = { ...BASE, srcDir: "packages/kernel/src", testDir: "packages/kernel/test", predictedFiles: [], failingTests: "1 failed", failures: [] };

function sections(prompt: string): string[] {
  return prompt.split("\n").filter((line) => line.startsWith("## ")).map((line) => line.slice(3));
}

/** The sections of a red prompt but its `## Red check` (REQ-050/S-1), which has no place of its own among the facts. */
function factSections(prompt: string): string[] {
  return sections(prompt).filter((title) => title !== "Red check");
}

describe("REQ-007/S-3 prompts name the project facts", () => {
  it("REQ-007/S-3/AC-1 the red prompt has the layout, the test commands and the budget after the rules", () => {
    const prompt = redPrompt({ ...RED, component: "packages/kernel", runners: RUNNERS, budget: 2 });
    expect(factSections(prompt)).toEqual(["Story (s.md)", "Rules", "Project layout", "Test commands", "Test budget", "Existing test helpers"]);
    expect(prompt).toContain("packages/kernel/src/");
    expect(prompt).toContain("packages/kernel/test/unit/");
    expect(prompt).toContain("packages/kernel/test/integration/");
    expect(prompt).toContain("unit: pnpm vitest run <test files>");
    expect(prompt).toContain("integration: pnpm vitest run -c vitest.integration.config.ts <test files>");
    expect(prompt).not.toContain("{files}");
    expect(prompt).toContain("At most 2 tests per AC.");
    expect(factSections(redPrompt(RED))).toEqual(["Story (s.md)", "Rules", "Existing test helpers"]);
  });

  it("REQ-007/S-3/AC-2 the story's budget wins over the project's, which wins over 3", () => {
    expect(testBudget({ max_tests_per_ac: 2 }, { max_tests_per_ac: 3 })).toBe(2);
    expect(testBudget(undefined, { max_tests_per_ac: 3 })).toBe(3);
    expect(testBudget(undefined, undefined)).toBe(3);
    expect(testBudget(undefined, { max_tests_per_ac: 5 })).toBe(5);
  });

  it("REQ-007/S-3/AC-3 the green prompt has the layout and the test commands after the rules", () => {
    const prompt = greenPrompt({ ...GREEN, component: "packages/kernel", runners: RUNNERS });
    expect(sections(prompt)).toEqual(["Story (s.md)", "Rules", "Project layout", "Test commands", "Predicted files", "Failing story tests"]);
    expect(prompt).toContain("integration: pnpm vitest run -c vitest.integration.config.ts <test files>");
    expect(prompt).toContain("packages/kernel/test/unit/");
    expect(prompt).not.toContain("Test budget");
    expect(sections(greenPrompt(GREEN))).toEqual(["Story (s.md)", "Rules", "Predicted files", "Failing story tests"]);
  });
});
