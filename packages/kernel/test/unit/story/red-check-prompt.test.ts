import { describe, expect, it } from "vitest";
import { repoTemplates } from "../../support/prompt-templates.ts";

type RedCheckPrompt = (input: Readonly<Record<string, unknown>>) => string;

async function loadRedCheckPrompt(): Promise<RedCheckPrompt> {
  const module = (await import("../../../src/story/prompts.ts")) as unknown as { readonly redCheckPrompt: RedCheckPrompt };
  return module.redCheckPrompt;
}

const KEPT = "Your tests are kept. Fix only these lint and type problems in the files you wrote; change no test's title or what it asserts.";
const MESSAGE = "test/a.test.ts:3 'x' is assigned a value but never used";

const INPUT = {
  templates: repoTemplates(),
  target: "REQ-010/S-1",
  storyPath: ".factory/requests/REQ-010/stories/S-1.md",
  storyText: "## Behaviour\nDouble a number.",
  rules: [{ id: "TST-001", text: "Name the AC." }],
  testDir: "packages/kernel/test",
  helpers: [],
  problems: [{ code: "RED_LINT", message: MESSAGE }],
  component: "packages/kernel",
  runners: [],
};

describe("REQ-043/S-5 the red pre-check prompt", () => {
  it("REQ-043/S-5/AC-3 holds the target, the test folder, the problem and the keep instruction", async () => {
    const redCheckPrompt = await loadRedCheckPrompt();
    const prompt = redCheckPrompt(INPUT);
    expect(prompt).toContain("REQ-010/S-1");
    expect(prompt).toContain("packages/kernel/test");
    expect(prompt).toContain("RED_LINT");
    expect(prompt).toContain(MESSAGE);
    expect(prompt).toContain(KEPT);
  });
});
