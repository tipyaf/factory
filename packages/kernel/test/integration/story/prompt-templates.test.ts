import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { promptTemplates } from "../../../src/loop/prompt-templates.ts";
import { disputePrompt, fixRedPrompt, redPrompt } from "../../../src/story/prompts.ts";
import { DISPUTE_INPUT, FIX_RED_INPUT, RED_CODE_INPUT, RED_TESTS_INPUT } from "../../support/prompt-inputs.ts";

/** The prompt of `main` at `f26fb27` for the same input. */
async function fixture(name: string): Promise<string> {
  return readFile(new URL(`../../fixtures/prompts/${name}.txt`, import.meta.url), "utf8");
}

/** A red prompt without its `## Red check` section (REQ-050/S-1), which the prompts of `f26fb27` did not have. */
function withoutRedCheck(prompt: string): string {
  return prompt.replace(/\n\n## Red check\n[\s\S]*?(?=\n\n## |\n?$)/, "");
}

describe("REQ-021/S-1 the repository's templates keep the wording", () => {
  it("REQ-021/S-1/AC-4 the red prompts of a code and a tests story are unchanged", async () => {
    const templates = await promptTemplates();
    const code = { ...RED_CODE_INPUT, templates };
    const tests = { ...RED_TESTS_INPUT, templates };
    expect(withoutRedCheck(redPrompt(code))).toBe(await fixture("red-code"));
    expect(withoutRedCheck(redPrompt(tests))).toBe(await fixture("red-tests"));
  });

  it("REQ-021/S-1/AC-4 the dispute and fix round prompts are unchanged", async () => {
    const templates = await promptTemplates();
    const dispute = { ...DISPUTE_INPUT, templates };
    const fix = { ...FIX_RED_INPUT, templates };
    expect(disputePrompt(dispute)).toBe(await fixture("dispute"));
    expect(fixRedPrompt(fix)).toBe(await fixture("fix-red"));
  });

  it("REQ-021/S-1/AC-4 the prompts keep the test commands heading with an empty runner list", async () => {
    const templates = await promptTemplates();
    expect(withoutRedCheck(redPrompt({ ...RED_CODE_INPUT, runners: [], templates }))).toBe(await fixture("red-code-no-runners"));
    expect(disputePrompt({ ...DISPUTE_INPUT, runners: [], templates })).toBe(await fixture("dispute-no-runners"));
    expect(fixRedPrompt({ ...FIX_RED_INPUT, runners: [], templates })).toBe(await fixture("fix-red-no-runners"));
  });
});

describe("REQ-043/S-6 the fix round prompt forbids table tests", () => {
  it("REQ-043/S-6/AC-1 the fix round prompt renders the it.each line after the existing-tests paragraph", async () => {
    const templates = await promptTemplates();
    const prompt = fixRedPrompt({ ...FIX_RED_INPUT, templates });
    expect(prompt).toContain(
      "a broken test is repaired, not doubled by a new one.\nDo not write a new test with `it.each` or `test.each`: write one `it(` call per case.\n",
    );
    expect(prompt).toBe(await fixture("fix-red"));
  });
});
