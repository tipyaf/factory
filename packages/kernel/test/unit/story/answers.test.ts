import { describe, expect, it } from "vitest";
import { repoTemplates } from "../../support/prompt-templates.ts";
import { greenPrompt, type GreenPromptInput } from "../../../src/story/green.ts";
import { redPrompt } from "../../../src/story/prompts.ts";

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
const RED = { target: "REQ-010/S-1", templates: repoTemplates(), storyPath: "s.md", storyText: "Story text.", rules: [], testDir: "p/test", helpers: [], problems: [] };

const ANSWER = { id: "Q-1", question: "Warning or error?", text: "A warning." };
const TITLE = "Answers to your questions";

function section(prompt: string, title: string): string | undefined {
  const start = prompt.indexOf(`## ${title}\n`);
  if (start < 0) return undefined;
  const next = prompt.indexOf("\n## ", start + 1);
  return prompt.slice(start, next < 0 ? undefined : next);
}

describe("REQ-012/S-8 answers reach the agents", () => {
  it("REQ-012/S-8/AC-1 an answer adds a section with its ID, question and answer, to the green and red prompts; with no answers it is absent", () => {
    for (const prompt of [greenPrompt({ ...INPUT, answers: [ANSWER] }), redPrompt({ ...RED, answers: [ANSWER] })]) {
      const answers = section(prompt, TITLE);
      expect(answers).toBeDefined();
      expect(answers).toContain("Q-1");
      expect(answers).toContain("Warning or error?");
      expect(answers).toContain("A warning.");
    }
    for (const prompt of [greenPrompt(INPUT), greenPrompt({ ...INPUT, answers: [] }), redPrompt({ ...RED, answers: [] })]) {
      expect(prompt).not.toContain(TITLE);
      expect(prompt).not.toContain("A warning.");
    }
  });
});
