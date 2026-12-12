import { describe, expect, it } from "vitest";
import { repoTemplates } from "../../support/prompt-templates.ts";

type ReviewPrompt = (input: Readonly<Record<string, unknown>>) => string;

async function loadReviewPrompt(): Promise<ReviewPrompt> {
  const module = (await import("../../../src/story/prompts.ts")) as unknown as { readonly reviewPrompt: ReviewPrompt };
  return module.reviewPrompt;
}

const STORY_TEXT = "## Behaviour\nDouble and half a number.";
const FIRST_LINE = "diff --git a/FIRST-LINE-MARKER b/FIRST-LINE-MARKER";
const DIFF = `${FIRST_LINE}\n${"+".repeat(20_000 - FIRST_LINE.length - 1)}`.replace(/\+{12}$/, "+END-OF-DIFF");
const INPUT = {
  target: "REQ-010/S-1",
  templates: repoTemplates(),
  storyPath: "s.md",
  storyText: STORY_TEXT,
  rules: [{ id: "TST-001", text: "Name the AC." }],
  diff: DIFF,
  problems: [],
};

describe("REQ-011/S-3 the review prompt", () => {
  it("REQ-011/S-3/AC-1 holds the review file, the cap, the story, its rule and the tail of the diff", async () => {
    expect(DIFF).toHaveLength(20_000);
    const reviewPrompt = await loadReviewPrompt();
    const prompt = reviewPrompt(INPUT);
    expect(prompt).toContain(".fx/review.yaml");
    expect(prompt).toContain("8");
    expect(prompt).toContain(STORY_TEXT);
    expect(prompt).toContain("TST-001");
    expect(prompt).toContain(DIFF.slice(-12_000));
    expect(prompt).toContain("END-OF-DIFF");
    expect(prompt).not.toContain("FIRST-LINE-MARKER");
  });

  it("REQ-011/S-3/AC-1 a short diff is kept whole", async () => {
    const reviewPrompt = await loadReviewPrompt();
    const diff = `${FIRST_LINE}\n+short change\n`;
    const prompt = reviewPrompt({ ...INPUT, diff });
    expect(prompt).toContain("FIRST-LINE-MARKER");
    expect(prompt).toContain("+short change");
  });
});
