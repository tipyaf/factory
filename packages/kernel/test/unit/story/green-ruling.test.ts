import { describe, expect, it } from "vitest";
import { repoTemplates } from "../../support/prompt-templates.ts";
import { greenPrompt, type GreenPromptInput } from "../../../src/story/green.ts";

const INPUT: GreenPromptInput = {
  target: "REQ-010/S-1",
  templates: repoTemplates(),
  storyPath: "s.md",
  storyText: "\nStory text.\n",
  rules: [],
  srcDir: "p/src",
  testDir: "p/test",
  predictedFiles: ["p/src/math.ts"],
  failingTests: "Cannot find module\n",
  failures: [],
};

const REASON = "The AC asks for a sorted list.";

function section(prompt: string, title: string): string | undefined {
  const start = prompt.indexOf(`## ${title}\n`);
  if (start < 0) return undefined;
  const next = prompt.indexOf("\n## ", start + 1);
  return prompt.slice(start, next < 0 ? undefined : next);
}

describe("REQ-009/S-6 the ruling reaches the developer", () => {
  it("REQ-009/S-6/AC-1 a ruling adds a section with its verdict and reason", () => {
    const prompt = greenPrompt({ ...INPUT, ruling: { n: 1, verdict: "rejected", reason: REASON } });
    const ruling = section(prompt, "Ruling on your dispute");
    expect(ruling).toBeDefined();
    expect(ruling).toContain("rejected");
    expect(ruling).toContain(REASON);
  });
});
