import type { Problem } from "../spec/read.ts";

export interface PromptRunner {
  readonly name: string;
  readonly command: string;
}

/** The `## Project layout` and `## Test commands` sections; a section without its input is left out. Pure. */
export function factSections(component: string | undefined, runners: readonly PromptRunner[] | undefined): string[] {
  const lines: string[] = [];
  if (component !== undefined) {
    lines.push(
      "",
      "## Project layout",
      "",
      `- Component: ${component}`,
      `- Source folder: ${component}/src/`,
      `- Unit tests: ${component}/test/unit/`,
      `- Integration tests: ${component}/test/integration/`,
    );
  }
  if (runners !== undefined) {
    lines.push("", "## Test commands", "", ...runners.map((runner) => `${runner.name}: ${runner.command.replaceAll("{files}", "<test files>")}`));
  }
  return lines;
}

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
  readonly component?: string;
  readonly runners?: readonly PromptRunner[];
  readonly budget?: number;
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
  lines.push(...factSections(input.component, input.runners));
  if (input.budget !== undefined) lines.push("", "## Test budget", "", `At most ${String(input.budget)} tests per AC.`);
  lines.push("", "## Existing test helpers", "", ...(input.helpers.length === 0 ? ["(none)"] : input.helpers.map((path) => `- ${path}`)));
  if (input.problems.length > 0) {
    lines.push("", "## The previous attempt failed the red gate", "", ...problemLines(input.problems));
  }
  return lines.join("\n") + "\n";
}
