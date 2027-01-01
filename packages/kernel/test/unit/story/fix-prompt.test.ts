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

describe("REQ-041/S-5 the fix round prompt keeps the existing tests", () => {
  const KEEP = "Existing tests stay as they are: do not rename, merge, move, reformat or delete any `it(` or `test(` call already committed under packages/kernel/test/";
  const NEW_CALL = "Write each new test in a new `it(` call, after the existing ones or in a new file.";
  const KERNEL_INPUT = { ...INPUT, testDir: "packages/kernel/test", findings: [FINDINGS[0]] };

  it("REQ-041/S-5/AC-1 says existing tests stay as they are and new tests go in new calls", async () => {
    const fixRedPrompt = await loadFixRedPrompt();
    const prompt = fixRedPrompt(KERNEL_INPUT);
    expect(prompt).toContain(KEEP);
    expect(prompt).toContain(NEW_CALL);
  });

  it("REQ-041/S-5/AC-1 puts that paragraph before the findings to prove", async () => {
    const fixRedPrompt = await loadFixRedPrompt();
    const prompt = fixRedPrompt(KERNEL_INPUT);
    const heading = prompt.split("\n").indexOf("## Findings to prove");
    const before = prompt.split("\n").slice(0, heading).join("\n");
    expect(heading).toBeGreaterThan(0);
    expect(before).toContain(KEEP);
    expect(before).toContain(NEW_CALL);
  });
});

describe("REQ-046/S-1 the fix round prompt gives the test budget and the titles already used", () => {
  const FULL =
    " (full: add no title; add the finding's assertion to one of its existing tests so it fails now, or repair its failing test that the finding's proof names)";
  const SENTENCE =
    "When a criterion is full, do not add a test that names it: add the finding's assertion to one of its existing tests so that test fails now, or repair its failing test that the finding's proof names; when neither proves the finding, leave it without a new test and the factory stops the round for a spec amend.";
  const BUDGET_INPUT = { ...INPUT, budget: 3, titleCounts: { "REQ-010/S-1/AC-2": 3 } };

  it("REQ-046/S-1/AC-1 puts the budget section between the findings and the story, and none without a budget", async () => {
    const fixRedPrompt = await loadFixRedPrompt();
    const lines = fixRedPrompt(BUDGET_INPUT).split("\n");
    const findings = lines.indexOf("## Findings to prove");
    const budget = lines.indexOf("## Test budget");
    const story = lines.indexOf("## Story (s.md)");
    expect(findings).toBeGreaterThanOrEqual(0);
    expect(budget).toBeGreaterThan(findings);
    expect(story).toBeGreaterThan(budget);
    const without = fixRedPrompt({ ...INPUT, titleCounts: { "REQ-010/S-1/AC-2": 3 } }).split("\n");
    expect(without).not.toContain("## Test budget");
  });

  it("REQ-046/S-1/AC-1 lists each criterion sorted, with its count, the full mark and the sentence", async () => {
    const fixRedPrompt = await loadFixRedPrompt();
    const lines = fixRedPrompt(BUDGET_INPUT).split("\n");
    const header = lines.indexOf("At most 3 tests per AC. Titles already committed for the criteria of the findings:");
    expect(header).toBeGreaterThan(lines.indexOf("## Test budget"));
    expect(lines.slice(header + 1, header + 4)).toEqual([
      "- REQ-010/S-1/AC-1: 0 of 3 titles used",
      `- REQ-010/S-1/AC-2: 3 of 3 titles used${FULL}`,
      SENTENCE,
    ]);
  });
});
