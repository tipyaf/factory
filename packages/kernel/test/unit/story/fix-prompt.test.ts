import { describe, expect, it } from "vitest";
import { repoTemplates } from "../../support/prompt-templates.ts";

type FixRedPrompt = (input: Readonly<Record<string, unknown>>) => string;

async function loadFixRedPrompt(): Promise<FixRedPrompt> {
  const module = (await import("../../../src/story/prompts.ts")) as unknown as { readonly fixRedPrompt: FixRedPrompt };
  return module.fixRedPrompt;
}

const STORY_TEXT = "## Behaviour\nDouble and half a number.";
const FINDINGS = [
  {
    title: "Half of an odd number is wrong",
    severity: "high",
    criterion: "REQ-010/S-1/AC-2",
    proof: { command: "node half-odd-proof.js", output: "expected 1, got 1.5" },
    class: "fix",
  },
  {
    title: "Double of a negative is wrong",
    severity: "medium",
    criterion: "REQ-010/S-1/AC-1",
    proof: { command: "node double-negative-proof.js", output: "expected -4, got 4" },
    class: "fix",
  },
];
const INPUT = {
  target: "REQ-010/S-1",
  templates: repoTemplates(),
  storyPath: "s.md",
  storyText: STORY_TEXT,
  rules: [{ id: "TST-001", text: "Name the AC." }],
  findings: FINDINGS,
  problems: [],
};

describe("REQ-011/S-4 the fix round prompt", () => {
  it("REQ-011/S-4/AC-1 holds both titles, criteria and proof commands", async () => {
    const fixRedPrompt = await loadFixRedPrompt();
    const prompt = fixRedPrompt(INPUT);
    for (const finding of FINDINGS) {
      expect(prompt).toContain(finding.title);
      expect(prompt).toContain(finding.criterion);
      expect(prompt).toContain(finding.proof.command);
    }
  });

  it("REQ-011/S-4/AC-1 holds the story, its rule and each proof output", async () => {
    const fixRedPrompt = await loadFixRedPrompt();
    const prompt = fixRedPrompt(INPUT);
    expect(prompt).toContain(STORY_TEXT);
    expect(prompt).toContain("TST-001");
    expect(prompt).toContain("expected 1, got 1.5");
    expect(prompt).toContain("expected -4, got 4");
  });
});
