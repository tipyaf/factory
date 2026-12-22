import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { redPrompt } from "../../../src/story/prompts.ts";
import { RED_CODE_INPUT, RED_TESTS_INPUT } from "../../support/prompt-inputs.ts";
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

const PLAYBOOK = new URL("../../../playbooks/test-author.md", import.meta.url);

/** The body of the `## <title>` section, up to the next level-2 heading; undefined when there is no such heading. */
function section(text: string, title: string): string | undefined {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.trim() === `## ${title}`);
  if (start < 0) return undefined;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## "));
  return (end === -1 ? rest : rest.slice(0, end)).join("\n");
}

/** Text of a command line the author could type to run the check. */
const COMMAND_TEXTS = ["pnpm exec", "pnpm eslint", "pnpm tsc", "npx ", "--noEmit", "tsconfig.json", "fx red-check", "red-check ", "--root", "--stop-hook", "main.ts"];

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

describe("REQ-050/S-1 the red prompts and the playbook describe the check at the stop", () => {
  it("REQ-050/S-1/AC-4 the red, red-tests and red-check prompts hold a Red check section with no command line, the playbook keeps the rule for other runs", async () => {
    const templates = repoTemplates();
    const redCheckPrompt = await loadRedCheckPrompt();
    const prompts: Readonly<Record<string, string>> = {
      red: redPrompt({ ...RED_CODE_INPUT, templates }),
      "red-tests": redPrompt({ ...RED_TESTS_INPUT, templates }),
      "red-check": redCheckPrompt(INPUT),
    };
    for (const [name, prompt] of Object.entries(prompts)) {
      const body = section(prompt, "Red check");
      expect(body, `${name} has a "## Red check" heading`).toBeDefined();
      expect((body ?? "").trim(), `${name} explains the check`).not.toBe("");
      for (const text of COMMAND_TEXTS) expect(body, `${name}: ${text}`).not.toContain(text);
    }
    const steps = section(readFileSync(PLAYBOOK, "utf8"), "Steps") ?? "";
    expect(steps).toContain("In a red run the kernel checks your test files when you stop");
    expect(steps).toContain("run the linter and the type check on the test files you wrote");
  });
});
