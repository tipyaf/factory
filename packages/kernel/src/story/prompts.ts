import type { Problem } from "../spec/read.ts";

export interface RedPromptInput {
  readonly target: string;
  readonly storyPath: string;
  readonly storyText: string;
  readonly rules: readonly { readonly id: string; readonly text: string }[];
  readonly testDir: string;
  /** Existing files under the test folder that are not tests. */
  readonly helpers: readonly string[];
  /** Problems of the previous attempt's red gate. */
  readonly problems: readonly Problem[];
}

function problemLines(problems: readonly Problem[]): string[] {
  return problems.map((item) => `- ${item.code} ${item.message}`);
}

/** The prompt of a test author run (REQ-004/S-3). Pure. */
export function redPrompt(input: RedPromptInput): string {
  const lines = [
    `Write the failing tests of story ${input.target}. You may only change files under ${input.testDir}/.`,
    "",
    `## Story (${input.storyPath})`,
    "",
    input.storyText.trim(),
    "",
    "## Rules",
  ];
  for (const rule of input.rules) lines.push("", `### ${rule.id}`, "", rule.text.trim());
  lines.push("", "## Existing test helpers", "", ...(input.helpers.length === 0 ? ["(none)"] : input.helpers.map((path) => `- ${path}`)));
  if (input.problems.length > 0) {
    lines.push("", "## The previous attempt failed the red gate", "", ...problemLines(input.problems));
  }
  return lines.join("\n") + "\n";
}
