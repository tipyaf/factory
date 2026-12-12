import { parseSpecText, type Problem } from "../spec/read.ts";
import { storyKind, type StoryKind } from "../spec/story.ts";
import { tail } from "./green.ts";
import { renderTemplate } from "./template.ts";
import type { ClassifiedFinding } from "./review.ts";

export interface PromptRunner {
  readonly name: string;
  readonly command: string;
}

/** The loaded prompt templates by name. */
export type PromptTemplates = Readonly<Record<string, string>>;

/** Renders the template `name`; a missing template or a template problem is an internal error of the kernel. Pure. */
function render(templates: PromptTemplates, name: string, values: Readonly<Record<string, string>>): string {
  const template = templates[name];
  if (template === undefined) throw new Error(`prompt template ${name} is missing`);
  const rendered = renderTemplate(template, values);
  const first = rendered.problems[0];
  if (first !== undefined) throw new Error(`prompt template ${name}: ${first.code} ${first.message}`);
  return rendered.text;
}

/** The `## Project layout` and `## Test commands` sections; a section without its input is left out. Pure. */
export function factSections(component: string | undefined, runners: readonly PromptRunner[] | undefined, templates: PromptTemplates): string {
  return render(templates, "facts", {
    component: component ?? "",
    "has-runners": runners === undefined ? "" : "yes",
    runners: (runners ?? []).map((runner) => `${runner.name}: ${runner.command.replaceAll("{files}", "<test files>")}`).join("\n"),
  });
}

/** The fact sections as lines, for the reviewer's prompt, which moves to a template in S-2. */
function reviewFactLines(component: string | undefined, runners: readonly PromptRunner[] | undefined): string[] {
  const lines: string[] = [];
  if (component !== undefined) {
    lines.push("", "## Project layout", "", `- Component: ${component}`, `- Source folder: ${component}/src/`, `- Unit tests: ${component}/test/unit/`, `- Integration tests: ${component}/test/integration/`);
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
export function answerSection(answers: readonly PromptAnswer[] | undefined, templates: PromptTemplates): string {
  const items = (answers ?? []).map((item) => `\n\n### ${item.id}\n\nQuestion: ${item.question.trim()}\n\nAnswer: ${item.text.trim()}`).join("");
  return render(templates, "answers", { answers: items });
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
  readonly templates: PromptTemplates;
}

function problemLines(problems: readonly Pick<Problem, "code" | "message">[]): string[] {
  return problems.map((item) => `- ${item.code} ${item.message}`);
}

/** The rules as sections, each after a blank line. */
function ruleSections(rules: readonly { readonly id: string; readonly text: string }[]): string {
  return rules.map((rule) => `\n\n### ${rule.id}\n\n${rule.text.trim()}`).join("");
}

/** The prompt of a test author run (REQ-004/S-3). Pure. */
export function redPrompt(input: RedPromptInput): string {
  const writable = input.writableFiles ?? [];
  return render(input.templates, input.kind === "tests" ? "red-tests" : "red", {
    target: input.target,
    "test-dir": input.testDir,
    "writable-files": writable.join(", "),
    "story-path": input.storyPath,
    "story-text": input.storyText.trim(),
    rules: ruleSections(input.rules),
    facts: factSections(input.component, input.runners, input.templates),
    budget: input.budget === undefined ? "" : String(input.budget),
    answers: answerSection(input.answers, input.templates),
    helpers: input.helpers.map((path) => `- ${path}`).join("\n"),
    problems: problemLines(input.problems).join("\n"),
    "question-problems": problemLines(input.questionProblems ?? []).join("\n"),
  });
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
  readonly templates: PromptTemplates;
}

/** The prompt of a test author arbitration run (REQ-009/S-5). Pure. */
export function disputePrompt(input: DisputePromptInput): string {
  const { dispute } = input;
  return render(input.templates, "dispute", {
    target: input.target,
    n: String(input.n),
    "test-dir": input.testDir,
    test: dispute.test,
    title: dispute.title,
    criterion: dispute.criterion,
    claim: dispute.claim,
    evidence: dispute.evidence,
    "story-path": input.storyPath,
    "story-text": input.storyText.trim(),
    rules: ruleSections(input.rules),
    facts: factSections(input.component, input.runners, input.templates),
    problems: problemLines(input.problems).join("\n"),
  });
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
  lines.push(...reviewFactLines(input.component, input.runners));
  lines.push("", "## Diff of the story branch", "", "```diff", tail(input.diff, DIFF_LIMIT).trimEnd(), "```");
  if (input.problems.length > 0) {
    lines.push("", "## The previous review file was refused", "", ...problemLines(input.problems));
  }
  return lines.join("\n") + "\n";
}

/** One block per finding: title, criterion, proof command and output. Pure. */
export function findingLines(findings: readonly ClassifiedFinding[], templates: PromptTemplates): string {
  return findings
    .map((item, index) =>
      render(templates, "findings", { n: String(index + 1), title: item.title, criterion: item.criterion ?? "(none)", command: item.proof.command, output: tail(item.proof.output).trimEnd() }),
    )
    .join("");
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
  readonly templates: PromptTemplates;
}

/** The prompt of a fix round test author run (REQ-011/S-4). Pure. */
export function fixRedPrompt(input: FixRedPromptInput): string {
  return render(input.templates, "fix-red", {
    target: input.target,
    folder: input.testDir ?? (input.component === undefined ? "the test folder" : `${input.component}/test`),
    findings: findingLines(input.findings, input.templates),
    "story-path": input.storyPath,
    "story-text": input.storyText.trim(),
    rules: ruleSections(input.rules),
    facts: factSections(input.component, input.runners, input.templates),
    problems: problemLines(input.problems).join("\n"),
  });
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
