import { describe, expect, it } from "vitest";
import { repoTemplates } from "../../support/prompt-templates.ts";
import { greenPrompt, greenWritablePaths, type GreenPromptInput } from "../../../src/story/green.ts";

const INPUT: GreenPromptInput = {
  target: "REQ-010/S-1",
  templates: repoTemplates(),
  storyPath: "s.md",
  storyText: "Story text.",
  rules: [],
  srcDir: "packages/kernel/src",
  testDir: "packages/kernel/test",
  predictedFiles: ["packages/kernel/src/story/x.ts", "packages/kernel/playbooks/developer.md"],
  failingTests: "Cannot find module",
  failures: [],
};

describe("REQ-006/S-5 green writable paths", () => {
  it("REQ-006/S-5/AC-1 the source folder, then predicted files outside src and test, once each", () => {
    const predicted = [
      "packages/kernel/src/story/x.ts",
      "packages/kernel/playbooks/developer.md",
      "scripts/mutation.ts",
      "packages/kernel/test/unit/x.test.ts",
      "scripts/mutation.ts",
    ];
    expect(greenWritablePaths("packages/kernel", predicted)).toEqual(["packages/kernel/src/**", "packages/kernel/playbooks/developer.md", "scripts/mutation.ts"]);
  });

  it("REQ-006/S-5/AC-1 only the source folder when every predicted file is under src or test", () => {
    expect(greenWritablePaths("packages/kernel", ["packages/kernel/src/a.ts", "packages/kernel/test/unit/a.test.ts"])).toEqual(["packages/kernel/src/**"]);
    expect(greenWritablePaths("packages/kernel", [])).toEqual(["packages/kernel/src/**"]);
  });

  it("REQ-006/S-5/AC-2 the first line names the source folder and allows the predicted files outside it", () => {
    const first = greenPrompt(INPUT).split("\n")[0] ?? "";
    expect(first).toContain("packages/kernel/src/");
    expect(first).toMatch(/predicted files outside it may (also )?be changed/i);
    expect(first).toContain("packages/kernel/test/");
    const prompt = greenPrompt(INPUT);
    expect(prompt).toContain("## Predicted files\n\n- packages/kernel/src/story/x.ts\n- packages/kernel/playbooks/developer.md\n");
  });
});
