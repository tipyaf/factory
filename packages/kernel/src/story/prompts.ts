import { parseSpecText, type Problem } from "../spec/read.ts";
import { storyKind, type StoryKind } from "../spec/story.ts";
import { tail } from "./green.ts";
import { shownDiff, waysToRead, type ShownDiff } from "./shown-diff.ts";
import { renderTemplate } from "./template.ts";
import type { ClassifiedFinding } from "./review.ts";

export interface PromptRunner {
  readonly name: string;
  readonly command: string;
}

/** The loaded prompt templates by name. */
export type PromptTemplates = Readonly<Record<string, string>>;

/** Renders the template `name`; a missing template or a template problem is an internal error of the kernel. Pure. */
export function render(templates: PromptTemplates, name: string, values: Readonly<Record<string, string>>): string {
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

export interface PromptAnswer {
  readonly id: string;
  readonly question: string;
  readonly text: string;
}

/** The `## Answers to your questions` section; empty without answers. Pure. */
export function answerSection(answers: readonly PromptAnswer[] | undefined, templates: PromptTemplates): string {
  const items = (answers ?? []).map((item) => `\n\n### ${item.id}\n\n${quoteData(`question ${item.id}`, item.question)}\n\n${quoteData(`answer ${item.id}`, item.text)}`).join("");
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

/** One `- <CODE> <message>` line per problem. */
export function problemLines(problems: readonly Pick<Problem, "code" | "message">[]): string[] {
  return problems.map((item) => `- ${item.code} ${item.message}`);
}

/** The rules as sections, each after a blank line. */
export function ruleSections(rules: readonly { readonly id: string; readonly text: string }[]): string {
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
    helpers: quoteData("helpers", input.helpers.map((path) => `- ${path}`).join("\n")),
    problems: quoteData("problems", problemLines(input.problems).join("\n")),
    "question-problems": quoteData("question file", problemLines(input.questionProblems ?? []).join("\n")),
  });
}

export interface RedCheckPromptInput {
  readonly target: string;
  readonly testDir: string;
  /** The lint and type problems of the pre-check. */
  readonly problems: readonly Pick<Problem, "code" | "message">[];
  readonly writableFiles?: readonly string[];
  readonly templates: PromptTemplates;
}

/** The prompt of the test author run that fixes the lint and type problems of its own tests (REQ-043/S-5). Pure. */
export function redCheckPrompt(input: RedCheckPromptInput): string {
  return render(input.templates, "red-check", {
    target: input.target,
    "test-dir": input.testDir,
    "writable-files": (input.writableFiles ?? []).join(", "),
    problems: quoteData("problems", problemLines(input.problems).join("\n")),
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
    criterion: dispute.criterion,
    dispute: quoteData(`dispute ${String(input.n)}`, `Test: ${dispute.test}\nTitle: ${dispute.title}\nClaim: ${dispute.claim}\nEvidence: ${dispute.evidence}`),
    "story-path": input.storyPath,
    "story-text": input.storyText.trim(),
    rules: ruleSections(input.rules),
    facts: factSections(input.component, input.runners, input.templates),
    problems: quoteData("problems", problemLines(input.problems).join("\n")),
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
  readonly templates: PromptTemplates;
}

// 298 of the 325 story diffs of this repository (91.7 %) are whole under it, measured on 2026-12-31 on the `green` commits.
const DIFF_LIMIT = 80_000;

/** What the reviewer's prompt shows of the story diff, and what it leaves out. Pure. */
export function reviewDiff(diff: string, component: string | undefined): ShownDiff {
  return shownDiff(diff, DIFF_LIMIT, component);
}

/** A code fence that no line of `text` can close: one backtick more than its longest run of them, three at least. Pure. */
function fenceFor(text: string): string {
  return "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map(([run]) => run.length + 1)));
}

/** The prompt of a reviewer run (REQ-011/S-3). Pure. */
export function reviewPrompt(input: ReviewPromptInput): string {
  const shown = reviewDiff(input.diff, input.component);
  return render(input.templates, "review", {
    target: input.target,
    "story-path": input.storyPath,
    "story-text": input.storyText.trim(),
    rules: ruleSections(input.rules),
    facts: factSections(input.component, input.runners, input.templates),
    files: quoteData("changed files", shown.files),
    fence: fenceFor(shown.diff),
    diff: shown.diff,
    missing: waysToRead(shown.missing).map(({ way, paths }) => `For these, ${way}:\n\n${quoteData("files to read", paths.map((path) => `- ${path}`).join("\n"))}\n`).join("\n"),
    problems: quoteData("problems", problemLines(input.problems).join("\n")),
  });
}

/** One block per finding: its criterion, then its title, detail, proof command and output as one quotation. No limit here: an old record still renders. Pure. */
export function findingLines(findings: readonly ClassifiedFinding[], templates: PromptTemplates): string {
  return findings
    .map((item, index) =>
      render(templates, "findings", {
        n: String(index + 1),
        title: neutralise(item.title),
        detail: neutralise((item.detail ?? "").trimEnd()),
        criterion: item.criterion ?? "(none)",
        command: neutralise(item.proof.command),
        output: neutralise(tail(item.proof.output).trimEnd()),
      }),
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
  /** The story's `max_tests_per_ac`; without it the prompt has no test budget section. */
  readonly budget?: number;
  /** The number of test titles that name each AC ID. */
  readonly titleCounts?: Readonly<Record<string, number>>;
  /** Problems of the previous attempt's red gate. */
  readonly problems: readonly Problem[];
  readonly component?: string;
  readonly runners?: readonly PromptRunner[];
  readonly templates: PromptTemplates;
}

/** The body of the `## Test budget` section: the budget, one line per criterion of the findings, the rule. Pure. */
export function budgetLines(budget: number, findings: readonly ClassifiedFinding[], titleCounts: Readonly<Record<string, number>> | undefined, templates: PromptTemplates): string {
  const criteria = [...new Set(findings.flatMap((item) => (item.criterion === undefined ? [] : [item.criterion])))].sort();
  const lines = criteria.map((criterion) => {
    const count = titleCounts?.[criterion] ?? 0;
    return `\n${render(templates, "fix-budget-line", { criterion, count: String(count), budget: String(budget), full: count >= budget ? "yes" : "" })}`;
  });
  return render(templates, "fix-budget", { budget: String(budget), lines: lines.join("") });
}

/** The prompt of a fix round test author run (REQ-011/S-4). Pure. */
export function fixRedPrompt(input: FixRedPromptInput): string {
  return render(input.templates, "fix-red", {
    target: input.target,
    folder: input.testDir ?? (input.component === undefined ? "the test folder" : `${input.component}/test`),
    findings: findingLines(input.findings, input.templates),
    budget: input.budget === undefined ? "" : budgetLines(input.budget, input.findings, input.titleCounts, input.templates),
    "story-path": input.storyPath,
    "story-text": input.storyText.trim(),
    rules: ruleSections(input.rules),
    facts: factSections(input.component, input.runners, input.templates),
    problems: quoteData("problems", problemLines(input.problems).join("\n")),
  });
}

export interface DiagnosisPromptInput {
  readonly target: string;
  readonly storyPath: string;
  readonly storyText: string;
  readonly kind: string;
  readonly problems: readonly Pick<Problem, "code" | "message">[];
  readonly checkOutput: string;
  readonly templates: PromptTemplates;
}

/** The prompt of a verifier run that diagnoses a defect (REQ-012/S-4). Pure. */
export function diagnosisPrompt(input: DiagnosisPromptInput): string {
  return render(input.templates, "diagnosis", {
    target: input.target,
    kind: input.kind,
    "story-path": input.storyPath,
    "story-text": input.storyText.trim(),
    problems: quoteData("problems", problemLines(input.problems).join("\n")),
    output: quoteData("check output", tail(input.checkOutput)),
  });
}

export interface VerdictPromptInput {
  readonly target: string;
  readonly storyPath: string;
  readonly storyText: string;
  readonly rules: readonly { readonly id: string; readonly text: string }[];
  readonly items: readonly string[];
  readonly checklistText: string;
  readonly templates: PromptTemplates;
  /** The request sections the story cites, in the order cited; `text` is undefined for a heading not in `request.md`. */
  readonly requestSections?: readonly { readonly heading: string; readonly text: string | undefined }[];
}

function citedSections(sections: NonNullable<VerdictPromptInput["requestSections"]>, templates: PromptTemplates): string {
  if (sections.length === 0) return "";
  const blocks = sections.map((section) => `### ${section.heading}\n\n${section.text ?? render(templates, "cited-missing", {})}\n\n`);
  return `## Cited request sections\n\n${quoteData("cited sections", blocks.join(""))}\n\n`;
}

function isTestsStory(text: string): boolean {
  const read = parseSpecText(text);
  return read.ok && storyKind(read.file.frontMatter["kind"]) === "tests";
}

/** The prompt of a verifier run that judges the semantic items of a gate (REQ-012/S-5). Pure. */
export function verdictPrompt(input: VerdictPromptInput): string {
  const words = isTestsStory(input.storyText) ? ["hold", "on", "current", "code"] : ["fail", "before", "code"];
  const name = ["rule", ...words].join("-");
  return render(input.templates, "verdict", {
    target: input.target,
    items: input.items.map((item) => `- ${item}\n`).join(""),
    rule: input.items.includes("ac-verifiable") ? render(input.templates, name, {}) : "",
    "sections-rule": (input.requestSections ?? []).length > 0 ? render(input.templates, "rule-request-sections", {}) : "",
    "story-path": input.storyPath,
    "story-text": quoteData(input.storyPath, input.storyText),
    cited: citedSections(input.requestSections ?? [], input.templates),
    rules: ruleSections(input.rules),
    checklist: quoteData("checklist", input.checklistText),
  });
}

export interface RequestVerdictPromptInput {
  readonly target: string;
  readonly requestPath: string;
  readonly requestText: string;
  readonly rules: readonly { readonly id: string; readonly text: string }[];
  readonly stories: readonly { readonly path: string; readonly text: string }[];
  readonly items: readonly string[];
  readonly checklistText: string;
  readonly templates: PromptTemplates;
  /** The project's security checklist, when `security-line-true` is judged. */
  readonly securityChecklist?: { readonly path: string; readonly text: string };
}

/** The prompt of a verifier run that judges the semantic items of a request's specs gate (REQ-028/S-2). Pure. */
export function requestVerdictPrompt(input: RequestVerdictPromptInput): string {
  return render(input.templates, "request-verdict", {
    target: input.target,
    items: input.items
      .map((item) => {
        const rule = input.templates[["rule", item].join("-")];
        return rule === undefined ? `- ${item}\n` : `- ${item}: ${rule.trimEnd()}\n`;
      })
      .join(""),
    "request-path": input.requestPath,
    "request-text": neutralise(input.requestText.trim()),
    rules: ruleSections(input.rules),
    stories: input.stories.map((story) => `\n### ${story.path}\n\n${quote(story.path, story.text)}\n`).join(""),
    "security-checklist": input.securityChecklist === undefined ? "" : `## Security checklist\n\n${quote(input.securityChecklist.path, input.securityChecklist.text)}\n\n`,
    "checklist-path": `${input.requestPath.replace(/[^/]*$/, "")}checklists/specs.yaml`,
    checklist: neutralise(input.checklistText.trim()),
  });
}

export interface NeedVerdictPromptInput {
  readonly target: string;
  readonly requestPath: string;
  readonly requestText: string;
  readonly item: string;
  readonly templates: PromptTemplates;
}

/** The prompt of the verifier run that judges the Need before the planner (REQ-076/S-5). Pure. */
export function needVerdictPrompt(input: NeedVerdictPromptInput): string {
  const rule = input.templates[`rule-${input.item}`];
  return render(input.templates, "need-verdict", {
    target: input.target,
    items: rule === undefined ? `- ${input.item}\n` : `- ${input.item}: ${rule.trimEnd()}\n`,
    "request-path": input.requestPath,
    "request-text": neutralise(input.requestText.trim()),
  });
}

export interface ArchitectureVerdictPromptInput {
  readonly target: string;
  readonly requestPath: string;
  readonly requestText: string;
  readonly planPath: string;
  readonly planText: string;
  readonly proposals: readonly { readonly path: string; readonly text: string }[];
  readonly rules: readonly { readonly id: string; readonly text: string }[];
  readonly items: readonly string[];
  readonly checklistText: string;
  readonly templates: PromptTemplates;
}

const ARCHITECTURE_RULE_ITEMS: readonly string[] = ["stories-mapped", "interfaces-defined"];

// Characters that show as nothing; white space controls stay, the shape below reads them.
const INVISIBLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}]|(?!\s)\p{Cc}/gu;

/** Every line break that an agent may see as one. */
export const LINE_BREAK = /\r\n|[\r\n\v\f\u0085\u2028\u2029]/;

// What a terminal code leaves once its invisible first character is gone, such as `[31m`. Where a code ends and the text
// goes on cannot be told for sure, so the shape below allows one anywhere: a line that may be read as a mark is one.
const CODE = String.raw`\[[\d;:?]*[A-Za-z]?`;
const GAP = String.raw`(?:\s|${CODE})`;
const spelled = (word: string): string => Array.from(word).join(`(?:${CODE})*`);
const MARK = new RegExp(`^${GAP}*${spelled("---")}${GAP}+(?:${spelled("BEGIN")}|${spelled("END")})${GAP}.*${spelled("---")}${GAP}*$`);
/** The target of a link in a terminal, which shows as nothing. */
const LINK = /\p{Cc}\][^\p{Cc}]*\p{Cc}\\?/gu;

function looksLikeMark(line: string): boolean {
  return [line, line.replace(LINK, "")].some((text) => MARK.test(text.replaceAll("\u009b", "[").replace(INVISIBLE, "")));
}

/** Prefixes every line that may be read as a BEGIN or END line, in colour too, so a quoted text cannot close its own quotation (SEC-065). */
export function neutralise(text: string): string {
  return text
    .split(LINE_BREAK)
    .map((line) => (looksLikeMark(line) ? `(quoted) ${line.trim()}` : line))
    .join("\n");
}

function quote(path: string, text: string): string {
  return `--- BEGIN ${path} ---\n${neutralise(text.trim())}\n--- END ${path} ---`;
}

/** A text that an agent wrote or a tool printed, between its own BEGIN and END lines; an empty one stays empty. Pure. */
export function quoteData(name: string, text: string): string {
  return text.trim() === "" ? "" : quote(name, text);
}

/** The prompt of a verifier run that judges the semantic items of a request's architecture gate (REQ-030/S-3). Pure. */
export function architectureVerdictPrompt(input: ArchitectureVerdictPromptInput): string {
  return render(input.templates, "architecture-verdict", {
    target: input.target,
    items: input.items
      .map((item) => {
        return ARCHITECTURE_RULE_ITEMS.includes(item) ? `- ${item}: ${render(input.templates, `architecture-rule-${item}`, {}).trimEnd()}\n` : `- ${item}\n`;
      })
      .join(""),
    "request-path": input.requestPath,
    "request-text": input.requestText.trim(),
    "plan-path": input.planPath,
    "plan-text": neutralise(input.planText.trim()),
    proposals: input.proposals.length === 0 ? "\nno proposal\n" : input.proposals.map((proposal) => `\n${quote(proposal.path, proposal.text)}\n`).join(""),
    rules: ruleSections(input.rules),
    checklist: quoteData("checklist", input.checklistText),
  });
}

export interface BreakdownVerdictPromptInput {
  readonly target: string;
  readonly requestPath: string;
  readonly requestText: string;
  readonly breakdownPath: string;
  readonly breakdownText: string;
  readonly items: readonly string[];
  readonly checklistText: string;
  readonly checklistPath?: string;
  readonly templates: PromptTemplates;
}

const BREAKDOWN_RULE_ITEMS: readonly string[] = ["stories-sized", "mapping-faithful"];

/** The prompt of a verifier run that judges the semantic items of a request's breakdown gate (REQ-031/S-3). Pure. */
export function breakdownVerdictPrompt(input: BreakdownVerdictPromptInput): string {
  return render(input.templates, "breakdown-verdict", {
    target: input.target,
    items: input.items
      .map((item) => {
        return BREAKDOWN_RULE_ITEMS.includes(item) ? `- ${item}: ${render(input.templates, `breakdown-rule-${item}`, {}).trimEnd()}\n` : `- ${item}\n`;
      })
      .join(""),
    "request-path": input.requestPath,
    "request-text": input.requestText.trim(),
    "breakdown-path": input.breakdownPath,
    "breakdown-text": neutralise(input.breakdownText.trim()),
    "checklist-path": input.checklistPath ?? `${input.requestPath.replace(/[^/]*$/, "")}checklists/breakdown.yaml`,
    checklist: neutralise(input.checklistText.trim()),
  });
}

export interface DesignVerdictPromptInput {
  readonly target: string;
  readonly request: { readonly path: string; readonly text: string };
  readonly dossier: readonly { readonly path: string; readonly text: string }[];
  readonly rules: readonly { readonly id: string; readonly path: string; readonly text: string }[];
  readonly items: readonly string[];
  readonly checklistText: string;
  readonly templates: PromptTemplates;
}

const DESIGN_RULE_ITEMS: readonly string[] = ["request-faithful", "rules-respected", "english"];

/** The prompt of a verifier run that judges the semantic items of a request's design gate (REQ-032/S-3). Pure. */
export function designVerdictPrompt(input: DesignVerdictPromptInput): string {
  return render(input.templates, "design-verdict", {
    target: input.target,
    items: input.items
      .map((item) => {
        return DESIGN_RULE_ITEMS.includes(item) ? `- ${item}: ${render(input.templates, `design-rule-${item}`, {}).trimEnd()}\n` : `- ${item}\n`;
      })
      .join(""),
    "request-path": input.request.path,
    "request-text": input.request.text.trim(),
    dossier: input.dossier.map((file) => `\n${quote(file.path, file.text)}\n`).join(""),
    rules: ruleSections(input.rules),
    checklist: quoteData("checklist", input.checklistText),
  });
}
