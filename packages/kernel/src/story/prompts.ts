import { parseSpecText, type Problem } from "../spec/read.ts";
import { storyKind, type StoryKind } from "../spec/story.ts";
import { tail } from "./green.ts";
import type { ClassifiedFinding } from "./review.ts";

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

export interface PromptAnswer {
  readonly id: string;
  readonly question: string;
  readonly text: string;
}

/** The `## Answers to your questions` section; empty without answers. Pure. */
export function answerSection(answers: readonly PromptAnswer[] | undefined): string[] {
  if (answers === undefined || answers.length === 0) return [];
  return ["", "## Answers to your questions", ...answers.flatMap((item) => ["", `### ${item.id}`, "", `Question: ${item.question.trim()}`, "", `Answer: ${item.text.trim()}`])];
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
  /** Problems of an invalid `.fx/question.yaml`, shown as a failed check named `question file`. */
  readonly questionProblems?: readonly Problem[];
  readonly answers?: readonly PromptAnswer[];
  /** `tests` for a test-only story. */
  readonly kind?: StoryKind;
  /** Predicted files the test author may write besides the tests. */
  readonly writableFiles?: readonly string[];
}

function problemLines(problems: readonly Pick<Problem, "code" | "message">[]): string[] {
  return problems.map((item) => `- ${item.code} ${item.message}`);
}

/** The prompt of a test author run (REQ-004/S-3). Pure. */
export function redPrompt(input: RedPromptInput): string {
  const testsOnly = input.kind === "tests";
  const lines = [
    testsOnly
      ? `Write the tests of story ${input.target}. The tests prove behaviour the current code already has, so each must pass on the current code. You may only change files under ${input.testDir}/${(input.writableFiles ?? []).length > 0 ? ` and these predicted files: ${(input.writableFiles ?? []).join(", ")}` : ""}.`
      : `Write the failing tests of story ${input.target}. You may only change files under ${input.testDir}/.`,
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
  lines.push(...answerSection(input.answers));
  lines.push("", "## Existing test helpers", "", ...(input.helpers.length === 0 ? ["(none)"] : input.helpers.map((path) => `- ${path}`)));
  if (input.problems.length > 0) {
    lines.push("", "## The previous attempt failed the red gate", "", ...problemLines(input.problems));
  }
  if (input.questionProblems !== undefined && input.questionProblems.length > 0) {
    lines.push("", "## The previous attempt failed the check: question file", "", ...problemLines(input.questionProblems));
  }
  return lines.join("\n") + "\n";
}

export interface DisputePromptInput {
  readonly target: string;
  readonly storyPath: string;
  readonly storyText: string;
  readonly rules: readonly { readonly id: string; readonly text: string }[];
  readonly testDir: string;
  readonly n: number;
  readonly dispute: {
    readonly test: string;
    readonly title: string;
    readonly criterion: string;
    readonly claim: string;
    readonly evidence: string;
  };
  /** Problems of the previous attempt's ruling. */
  readonly problems: readonly Problem[];
  readonly component?: string;
  readonly runners?: readonly PromptRunner[];
}

/** The prompt of a test author arbitration run (REQ-009/S-5). Pure. */
export function disputePrompt(input: DisputePromptInput): string {
  const { dispute } = input;
  const lines = [
    `The developer disputed a test of story ${input.target}: rule on dispute ${String(input.n)}.`,
    `Write \`.fx/ruling.yaml\` with \`format: 1\`, \`verdict\` (\`accepted\` or \`rejected\`) and \`reason\`.`,
    `- \`accepted\`: the test is wrong; fix it. You may only change files under ${input.testDir}/ and the fixed test must still fail for the right reason.`,
    "- `rejected`: the test matches its criterion; change no file.",
    "",
    "## The dispute",
    "",
    `- Test: ${dispute.test}`,
    `- Title: ${dispute.title}`,
    `- Criterion: ${dispute.criterion}`,
    `- Claim: ${dispute.claim}`,
    `- Evidence: ${dispute.evidence}`,
    "",
    `## Story (${input.storyPath})`,
    "",
    input.storyText.trim(),
    "",
    "## Rules",
  ];
  for (const rule of input.rules) lines.push("", `### ${rule.id}`, "", rule.text.trim());
  lines.push(...factSections(input.component, input.runners));
  if (input.problems.length > 0) {
    lines.push("", "## The previous ruling was refused", "", ...problemLines(input.problems));
  }
  return lines.join("\n") + "\n";
}

export interface ReviewPromptInput {
  readonly target: string;
  readonly storyPath: string;
  readonly storyText: string;
  readonly rules: readonly { readonly id: string; readonly text: string }[];
  /** The diff of the story branch against the integration branch. */
  readonly diff: string;
  /** Problems of the previous attempt's review file. */
  readonly problems: readonly Problem[];
  readonly component?: string;
  readonly runners?: readonly PromptRunner[];
}

const DIFF_LIMIT = 12_000;

/** The prompt of a reviewer run (REQ-011/S-3). Pure. */
export function reviewPrompt(input: ReviewPromptInput): string {
  const lines = [
    `Review the work of story ${input.target}. Write at most 8 proven findings in \`.fx/review.yaml\`; change no other file.`,
    "",
    `## Story (${input.storyPath})`,
    "",
    input.storyText.trim(),
    "",
    "## Rules",
  ];
  for (const rule of input.rules) lines.push("", `### ${rule.id}`, "", rule.text.trim());
  lines.push(...factSections(input.component, input.runners));
  lines.push("", "## Diff of the story branch", "", "```diff", tail(input.diff, DIFF_LIMIT).trimEnd(), "```");
  if (input.problems.length > 0) {
    lines.push("", "## The previous review file was refused", "", ...problemLines(input.problems));
  }
  return lines.join("\n") + "\n";
}

/** One block per finding: title, criterion, proof command and output. Pure. */
export function findingLines(findings: readonly ClassifiedFinding[]): string[] {
  return findings.flatMap((item, index) => [
    "",
    `### Finding ${String(index + 1)}: ${item.title}`,
    "",
    `- Criterion: ${item.criterion ?? "(none)"}`,
    `- Proof command: ${item.proof.command}`,
    "",
    "```text",
    tail(item.proof.output).trimEnd(),
    "```",
  ]);
}

export interface FixRedPromptInput {
  readonly target: string;
  readonly storyPath: string;
  readonly storyText: string;
  readonly rules: readonly { readonly id: string; readonly text: string }[];
  readonly findings: readonly ClassifiedFinding[];
  readonly testDir?: string;
  /** Problems of the previous attempt's red gate. */
  readonly problems: readonly Problem[];
  readonly component?: string;
  readonly runners?: readonly PromptRunner[];
}

/** The prompt of a fix round test author run (REQ-011/S-4). Pure. */
export function fixRedPrompt(input: FixRedPromptInput): string {
  const folder = input.testDir ?? (input.component === undefined ? "the test folder" : `${input.component}/test`);
  const lines = [
    `Write failing tests that prove the review findings of story ${input.target}. You may only change files under ${folder}/.`,
    "Each test title must start with the full ID of the finding's criterion and must fail now.",
    "Only for a test gap, where the code is right but the tests miss it (a surviving mutant, a missing test), the tests pass now and the finding's proof command must succeed once they exist.",
    "",
    "## Findings to prove",
    ...findingLines(input.findings),
    "",
    `## Story (${input.storyPath})`,
    "",
    input.storyText.trim(),
    "",
    "## Rules",
  ];
  for (const rule of input.rules) lines.push("", `### ${rule.id}`, "", rule.text.trim());
  lines.push(...factSections(input.component, input.runners));
  if (input.problems.length > 0) {
    lines.push("", "## The previous attempt failed the red gate", "", ...problemLines(input.problems));
  }
  return lines.join("\n") + "\n";
}

export interface DiagnosisPromptInput {
  readonly target: string;
  readonly storyPath: string;
  readonly storyText: string;
  readonly kind: string;
  readonly problems: readonly Pick<Problem, "code" | "message">[];
  readonly checkOutput: string;
}

/** The prompt of a verifier run that diagnoses a defect (REQ-012/S-4). Pure. */
export function diagnosisPrompt(input: DiagnosisPromptInput): string {
  const lines = [
    `Story ${input.target} is about to stop on a \`${input.kind}\` defect. Diagnose why, independently of the producer, and write \`.fx/diagnosis.yaml\`; change no other file.`,
    "",
    "The file is a YAML mapping with exactly these keys:",
    "",
    "- `format`: 1",
    "- `cause`: one of `test`, `code`, `spec`, `environment`",
    "- `summary`: what went wrong, in a non-empty text",
    "- `recommendation`: what the human should do first, in a non-empty text",
    "",
    `## Story (${input.storyPath})`,
    "",
    input.storyText.trim(),
    "",
    `## Defect: ${input.kind}`,
    "",
    ...problemLines(input.problems),
  ];
  if (input.checkOutput.trim() !== "") lines.push("", "## Last check output", "", "```text", tail(input.checkOutput).trimEnd(), "```");
  return lines.join("\n") + "\n";
}

export interface VerdictPromptInput {
  readonly target: string;
  readonly storyPath: string;
  readonly storyText: string;
  readonly rules: readonly { readonly id: string; readonly text: string }[];
  readonly items: readonly string[];
  readonly checklistText: string;
}

const HOLD_ON_CURRENT_CODE_LINES: readonly string[] = [
  "## Rule `hold-on-current-code` for `ac-verifiable`",
  "",
  "This story has `kind: tests`: its tests prove behaviour the current code already has. Every AC must hold on the current code. Refuse `ac-verifiable`, naming the AC and why:",
  "",
  "- for an AC that does not hold on the current code;",
  "- for a story whose `Notes` do not say, for each AC, which code gives the behaviour today and why no test names the AC yet.",
  "",
];

const FAIL_BEFORE_CODE_LINES: readonly string[] = [
  "## Rule `fail-before-code` for `ac-verifiable`",
  "",
  "Every AC must fail once the stories in its `depends_on` (stories of the same request) have landed and before the story's own code exists. Refuse `ac-verifiable`, naming the AC and why:",
  "",
  "- for an AC that can hold before the story's code exists;",
  "- for a story whose `Notes` do not say, under \"How each AC fails today\", how each AC fails on the current code.",
  "",
];

function isTestsStory(text: string): boolean {
  const read = parseSpecText(text);
  return read.ok && storyKind(read.file.frontMatter["kind"]) === "tests";
}

/** The prompt of a verifier run that judges the semantic items of a gate (REQ-012/S-5). Pure. */
export function verdictPrompt(input: VerdictPromptInput): string {
  const lines = [
    `Judge the semantic items of the gate of story ${input.target}, independently of the producer, and write \`.fx/verdict.yaml\`; change no other file.`,
    "",
    "The file is a YAML mapping with `format: 1` and `items`, a list with one entry per item below, each with:",
    "",
    "- `id`: the item",
    "- `verdict`: `pass` or `refuse`",
    "- `reason`: a non-empty text, required when the verdict is `refuse`",
    "",
    "## Items to judge",
    "",
    ...input.items.map((item) => `- ${item}`),
    "",
    ...(input.items.includes("ac-verifiable") ? (isTestsStory(input.storyText) ? HOLD_ON_CURRENT_CODE_LINES : FAIL_BEFORE_CODE_LINES) : []),
    `## Story (${input.storyPath})`,
    "",
    input.storyText.trim(),
    "",
    "## Rules",
  ];
  for (const rule of input.rules) lines.push("", `### ${rule.id}`, "", rule.text.trim());
  lines.push("", "## Checklist", "", "```yaml", input.checklistText.trim(), "```");
  return lines.join("\n") + "\n";
}
