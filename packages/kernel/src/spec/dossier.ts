import { checkFormat, checkKeys, checkSections, findSection, keyLine, problem, type Section } from "./common.ts";
import { parseSpecText, type Problem, type SpecFile } from "./read.ts";

type DossierFile = "domain.md" | "decisions.md" | "questions.md" | "answers.md";

const FILES: readonly DossierFile[] = ["domain.md", "decisions.md", "questions.md", "answers.md"];
const REQUIRED_FILES: readonly DossierFile[] = ["domain.md", "decisions.md", "questions.md"];
const DOMAIN_SECTIONS = ["Actors", "Data", "Business rules", "Edge cases", "Permissions", "Volumes"];

const BUSINESS_RULE = /^- R-(\d+) — (\S.*)$/;
const DECISION_HEADING = /^D-(\d+) — (\S.*)$/;
const QUESTION_HEADING = /^Q-(\d+) — (\S.*)$/;
const ANSWER_HEADING = /^Q-(\d+)$/;
const QUESTION_ID = /^Q-(\d+)$/;

function canonicalQuestion(value: string): string {
  const match = QUESTION_ID.exec(value);
  return match === null ? value : `Q-${String(Number(match[1]))}`;
}
const FIELD = /^([^:]+):(.*)$/;

/** The name and the value of a `<Name>: <value>` line, both trimmed, as the dossier checker reads a field; undefined when the line has no colon. Pure. */
export function dossierField(line: string): { readonly name: string; readonly value: string } | undefined {
  const match = FIELD.exec(line);
  return match === null ? undefined : { name: (match[1] ?? "").trim(), value: (match[2] ?? "").trim() };
}

export interface BusinessRule {
  readonly id: string;
  readonly text: string;
  readonly line: number;
}

export interface Decision {
  readonly id: string;
  readonly title: string;
  readonly decidedBy: "user" | "factory";
  readonly cites: readonly string[];
  readonly question?: string;
  readonly line: number;
}

export interface DossierQuestion {
  readonly id: string;
  readonly title: string;
  readonly question: string;
  readonly blocking: boolean;
  readonly blocks: string;
  readonly recommended: string;
  readonly why: string;
  readonly rules: readonly string[];
  readonly line: number;
}

export interface Answer {
  readonly question: string;
  readonly answer: string;
  readonly source: "typed" | "recommended";
  readonly line: number;
}

export interface Dossier {
  readonly businessRules: readonly BusinessRule[];
  readonly decisions: readonly Decision[];
  readonly questions: readonly DossierQuestion[];
  readonly answers: readonly Answer[];
}

export interface DossierSource {
  /** Name of the request folder, for example `REQ-010`. */
  readonly request: string;
  /** Entries of the `dossier/` folder. */
  readonly names: readonly string[];
  readonly texts: Partial<Record<DossierFile, string>>;
  readonly ruleIds: ReadonlySet<string>;
}

interface Row {
  readonly line: number;
  readonly text: string;
}

interface Block {
  readonly heading: Row;
  readonly rows: readonly Row[];
}

interface Analysis<T> {
  readonly problems: Problem[];
  readonly entries: T[];
}

interface Context {
  readonly request: string;
  readonly ruleIds: ReadonlySet<string>;
  /** Questions named by the headings of `questions.md`; undefined when that file is absent. */
  readonly questionIds: ReadonlySet<string> | undefined;
  /** Questions that a well-formed answer answers. */
  readonly answered: ReadonlySet<string>;
}

interface FieldSpec {
  readonly required: boolean;
  readonly valid: (value: string) => boolean;
  readonly expected: string;
}

interface Fields {
  readonly problems: Problem[];
  readonly values: Map<string, Row>;
}

function isBlank(text: string): boolean {
  return text.trim() === "";
}

function sectionIsBlank(section: Section): boolean {
  return section.lines.every(isBlank);
}

/** The ID list of a `Cites` or `Rules` value; undefined when it mixes `none` with an ID or has an empty item. */
function readIds(value: string): string[] | undefined {
  if (value === "none") return [];
  const ids = value.split(",").map((id) => id.trim());
  return ids.every((id) => id !== "" && id !== "none" && !/\s/.test(id)) ? ids : undefined;
}

const IDS: Pick<FieldSpec, "valid" | "expected"> = {
  valid: (value) => readIds(value) !== undefined,
  expected: "a list of IDs or `none`",
};
const TEXT: Pick<FieldSpec, "valid" | "expected"> = { valid: () => true, expected: "text" };

function unknownRules(fields: Fields, name: string, ruleIds: ReadonlySet<string>): Problem[] {
  const row = fields.values.get(name);
  if (row === undefined) return [];
  return (readIds(row.text) ?? []).filter((id) => !ruleIds.has(id)).map((id) => problem("RULE_UNKNOWN", `unknown rule ${id}`, row.line));
}

/** The level-3 blocks of a section, and the non-blank lines before the first one. */
function splitBlocks(file: SpecFile, section: Section): { pre: Row[]; blocks: Block[] } {
  const headings = new Map(file.headings.filter((heading) => heading.level === 3).map((heading) => [heading.line, heading.text]));
  const pre: Row[] = [];
  const blocks: { heading: Row; rows: Row[] }[] = [];
  section.lines.forEach((text, index) => {
    const line = section.startLine + index;
    const title = headings.get(line);
    if (title !== undefined) blocks.push({ heading: { line, text: title }, rows: [] });
    else if (!isBlank(text)) (blocks[blocks.length - 1]?.rows ?? pre).push({ line, text });
  });
  return { pre, blocks };
}

/** One `<Name>: <value>` line per field: absent, repeated, blank, malformed and foreign lines are reported with `code`. */
function readFields(code: string, id: string, block: Block, specs: Readonly<Record<string, FieldSpec>>): Fields {
  const problems: Problem[] = [];
  const values = new Map<string, Row>();
  const seen = new Set<string>();
  for (const row of block.rows) {
    const field = dossierField(row.text);
    const name = field?.name ?? "";
    const spec = Object.hasOwn(specs, name) ? specs[name] : undefined;
    if (field === undefined || spec === undefined) {
      problems.push(problem(code, `${id}: this line is not a field`, row.line));
      continue;
    }
    if (seen.has(name)) {
      problems.push(problem(code, `${id}: \`${name}\` is given twice`, row.line));
      continue;
    }
    seen.add(name);
    const value = field.value;
    if (value === "" || !spec.valid(value)) {
      problems.push(problem(code, `${id}: \`${name}\` must be ${spec.expected}`, row.line));
      continue;
    }
    values.set(name, { line: row.line, text: value });
  }
  for (const [name, spec] of Object.entries(specs)) {
    if (spec.required && !seen.has(name)) problems.push(problem(code, `${id} has no \`${name}\` field`, block.heading.line));
  }
  return { problems, values };
}

function text(fields: Fields, name: string): string {
  return fields.values.get(name)?.text ?? "";
}

interface Shell {
  readonly file?: SpecFile;
  readonly problems: Problem[];
}

/** The front matter and the sections that the four files share. */
function readShell(source: string, request: string, sections: readonly string[]): Shell {
  const read = parseSpecText(source);
  if (!read.ok) return { problems: [...read.problems] };
  const file = read.file;
  const problems = [...checkKeys(file, { required: ["format", "request"], optional: [] }), ...checkFormat(file)];
  const declared = file.frontMatter["request"];
  if (declared !== undefined && declared !== request) {
    problems.push(problem("REQUEST_MISMATCH", `request is ${typeof declared === "string" ? declared : JSON.stringify(declared)} but the folder is ${request}`, keyLine(file, "request")));
  }
  problems.push(...checkSections(file, { required: sections, optional: [] }));
  for (const name of sections) {
    const headings = file.headings.filter((heading) => heading.level === 2 && heading.text === name);
    for (const again of headings.slice(1)) {
      problems.push(problem("SECTION_UNKNOWN", `section \`${name}\` is given twice`, again.line));
    }
    const section = findSection(file, name);
    if (section !== undefined && sectionIsBlank(section)) {
      problems.push(problem("SECTION_EMPTY", `section \`${name}\` is empty`, section.heading));
    }
  }
  return { file, problems };
}

function analyzeDomain(source: string, context: Context): Analysis<BusinessRule> {
  const { file, problems } = readShell(source, context.request, DOMAIN_SECTIONS);
  const entries: BusinessRule[] = [];
  const section = file === undefined ? undefined : findSection(file, "Business rules");
  if (section === undefined || sectionIsBlank(section)) return { problems, entries };
  let formed = 0;
  section.lines.forEach((row, index) => {
    if (!row.startsWith("- ")) return;
    const line = section.startLine + index;
    const match = BUSINESS_RULE.exec(row.trimEnd());
    const number = Number(match?.[1]);
    if (match !== null) formed++;
    if (match === null || number !== entries.length + 1) {
      problems.push(
        problem("DOSSIER_BUSINESS_RULE", `a business rule must read \`- R-<n> — <text>\` with the next number (R-${String(entries.length + 1)})`, line),
      );
      return;
    }
    entries.push({ id: `R-${String(number)}`, text: (match[2] ?? "").trim(), line });
  });
  if (formed === 0) {
    problems.push(problem("DOSSIER_NO_BUSINESS_RULE", "Business rules has no `- R-<n> — <text>` item", section.heading));
  }
  return { problems, entries };
}

function analyzeDecisions(source: string, context: Context): Analysis<Decision> {
  const { file, problems } = readShell(source, context.request, ["Decisions"]);
  const entries: Decision[] = [];
  const section = file === undefined ? undefined : findSection(file, "Decisions");
  if (file === undefined || section === undefined || sectionIsBlank(section)) return { problems, entries };
  const { pre, blocks } = splitBlocks(file, section);
  for (const row of pre) problems.push(problem("DOSSIER_DECISION_HEADING", "a decision starts with a `### D-<n> — <title>` heading", row.line));
  let formed = 0;
  for (const block of blocks) {
    const match = DECISION_HEADING.exec(block.heading.text);
    if (match === null) {
      problems.push(problem("DOSSIER_DECISION_HEADING", "a decision heading must read `### D-<n> — <title>`", block.heading.line));
      continue;
    }
    formed++;
    const id = `D-${String(Number(match[1]))}`;
    if (Number(match[1]) !== formed) {
      problems.push(problem("DOSSIER_DECISION_NUMBERING", `expected D-${String(formed)}`, block.heading.line));
    }
    const fields = readFields("DOSSIER_DECISION_FIELD", id, block, {
      "Decided by": { required: true, valid: (value) => value === "user" || value === "factory", expected: "`user` or `factory`" },
      Cites: { required: true, ...IDS },
      Why: { required: true, ...TEXT },
      Question: { required: false, valid: (value) => QUESTION_ID.test(value), expected: "`Q-<n>`" },
    });
    problems.push(...fields.problems, ...unknownRules(fields, "Cites", context.ruleIds));
    const raw = fields.values.get("Question");
    const question = raw === undefined ? undefined : { line: raw.line, text: canonicalQuestion(raw.text) };
    if (question !== undefined && context.questionIds !== undefined && !context.questionIds.has(question.text)) {
      problems.push(problem("DOSSIER_QUESTION_UNKNOWN", `${question.text} is not a question of questions.md`, question.line));
    }
    const decidedBy = fields.values.get("Decided by");
    if (decidedBy?.text === "user" && context.questionIds !== undefined && !context.answered.has(question?.text ?? "")) {
      problems.push(problem("DOSSIER_USER_DECISION_UNANSWERED", `${id} says the user decided it but no answer backs it`, decidedBy.line));
    }
    if (fields.problems.length > 0) continue;
    entries.push({
      id,
      title: (match[2] ?? "").trim(),
      decidedBy: text(fields, "Decided by") === "user" ? "user" : "factory",
      cites: readIds(text(fields, "Cites")) ?? [],
      ...(question === undefined ? {} : { question: question.text }),
      line: block.heading.line,
    });
  }
  if (formed === 0) problems.push(problem("DOSSIER_NO_DECISIONS", "Decisions has no `### D-<n> — <title>` heading", section.heading));
  return { problems, entries };
}

interface QuestionAnalysis extends Analysis<DossierQuestion> {
  readonly headingIds: Set<string>;
  readonly readable: boolean;
}

function analyzeQuestions(source: string, context: Context): QuestionAnalysis {
  const { file, problems } = readShell(source, context.request, ["Questions"]);
  const entries: DossierQuestion[] = [];
  const headingIds = new Set<string>();
  const section = file === undefined ? undefined : findSection(file, "Questions");
  const readable = file !== undefined;
  if (file === undefined || section === undefined || sectionIsBlank(section)) return { problems, entries, headingIds, readable };
  const { pre, blocks } = splitBlocks(file, section);
  const forms = blocks.map((block) => QUESTION_HEADING.exec(block.heading.text));
  if (!forms.some((form) => form !== null)) {
    const first = pre[0] ?? blocks[0]?.heading;
    const none = pre.length === 1 && blocks.length === 0 && first?.text.trim() === "None.";
    if (!none && first !== undefined) {
      problems.push(problem("DOSSIER_QUESTION_HEADING", "a question starts with a `### Q-<n> — <title>` heading, or the section reads `None.`", first.line));
    }
    return { problems, entries, headingIds, readable };
  }
  for (const row of pre) problems.push(problem("DOSSIER_QUESTION_HEADING", "a question starts with a `### Q-<n> — <title>` heading", row.line));
  let formed = 0;
  blocks.forEach((block, index) => {
    const match = forms[index];
    if (match === null || match === undefined) {
      problems.push(problem("DOSSIER_QUESTION_HEADING", "a question heading must read `### Q-<n> — <title>`", block.heading.line));
      return;
    }
    formed++;
    const id = `Q-${String(Number(match[1]))}`;
    headingIds.add(id);
    if (Number(match[1]) !== formed) {
      problems.push(problem("DOSSIER_QUESTION_NUMBERING", `expected Q-${String(formed)}`, block.heading.line));
    }
    const fields = readFields("DOSSIER_QUESTION_FIELD", id, block, {
      Question: { required: true, ...TEXT },
      Blocking: { required: true, valid: (value) => value === "yes" || value === "no", expected: "`yes` or `no`" },
      Blocks: { required: true, ...TEXT },
      Recommended: { required: true, ...TEXT },
      Why: { required: true, ...TEXT },
      Rules: { required: true, ...IDS },
    });
    problems.push(...fields.problems, ...unknownRules(fields, "Rules", context.ruleIds));
    if (fields.problems.length > 0) return;
    entries.push({
      id,
      title: (match[2] ?? "").trim(),
      question: text(fields, "Question"),
      blocking: text(fields, "Blocking") === "yes",
      blocks: text(fields, "Blocks"),
      recommended: text(fields, "Recommended"),
      why: text(fields, "Why"),
      rules: readIds(text(fields, "Rules")) ?? [],
      line: block.heading.line,
    });
  });
  return { problems, entries, headingIds, readable };
}

function analyzeAnswers(source: string, context: Context): Analysis<Answer> {
  const { file, problems } = readShell(source, context.request, ["Answers"]);
  const entries: Answer[] = [];
  const section = file === undefined ? undefined : findSection(file, "Answers");
  if (file === undefined || section === undefined || sectionIsBlank(section)) return { problems, entries };
  const { pre, blocks } = splitBlocks(file, section);
  for (const row of pre) problems.push(problem("DOSSIER_ANSWER_HEADING", "an answer starts with a `### Q-<n>` heading", row.line));
  const answered = new Set<string>();
  for (const block of blocks) {
    const heading = ANSWER_HEADING.exec(block.heading.text);
    const id = `Q-${String(Number(heading?.[1]))}`;
    if (heading === null) {
      problems.push(problem("DOSSIER_ANSWER_HEADING", "an answer heading must read `### Q-<n>`", block.heading.line));
      continue;
    }
    if (context.questionIds !== undefined && !context.questionIds.has(id)) {
      problems.push(problem("DOSSIER_ANSWER_UNKNOWN", `${id} is not a question of questions.md`, block.heading.line));
    }
    if (answered.has(id)) problems.push(problem("DOSSIER_ANSWER_DUPLICATE", `${id} is already answered`, block.heading.line));
    answered.add(id);
    const fields = readFields("DOSSIER_ANSWER_FIELD", id, block, {
      Answer: { required: true, ...TEXT },
      Source: { required: true, valid: (value) => value === "typed" || value === "recommended", expected: "`typed` or `recommended`" },
    });
    problems.push(...fields.problems);
    if (fields.problems.length > 0) continue;
    entries.push({
      question: id,
      answer: text(fields, "Answer"),
      source: text(fields, "Source") === "typed" ? "typed" : "recommended",
      line: block.heading.line,
    });
  }
  return { problems, entries };
}

function analyze(texts: Partial<Record<DossierFile, string>>, request: string, ruleIds: ReadonlySet<string>) {
  const empty: Context = { request, ruleIds, questionIds: undefined, answered: new Set() };
  const questions = texts["questions.md"] === undefined ? undefined : analyzeQuestions(texts["questions.md"], empty);
  const withQuestions: Context = { ...empty, questionIds: questions?.readable === true ? questions.headingIds : undefined };
  const answers = texts["answers.md"] === undefined ? undefined : analyzeAnswers(texts["answers.md"], withQuestions);
  const context: Context = { ...withQuestions, answered: new Set(answers?.entries.map((entry) => entry.question)) };
  return {
    domain: texts["domain.md"] === undefined ? undefined : analyzeDomain(texts["domain.md"], context),
    decisions: texts["decisions.md"] === undefined ? undefined : analyzeDecisions(texts["decisions.md"], context),
    questions,
    answers,
  };
}

/** Checks the files of a request's `dossier/` folder against format 1. Pure: the caller supplies names and texts. */
export function checkDossier(source: DossierSource): Problem[] {
  const problems: Problem[] = [];
  const at = (name: string, found: readonly Problem[]): void => {
    problems.push(...found.map((item) => ({ ...item, path: `dossier/${name}` })));
  };
  for (const name of REQUIRED_FILES) {
    if (!source.names.includes(name)) at(name, [problem("DOSSIER_FILE_MISSING", `dossier/${name} not found`, 1)]);
  }
  for (const name of source.names) {
    if (name.startsWith(".") || (FILES as readonly string[]).includes(name)) continue;
    at(name, [problem("DOSSIER_FILE_UNKNOWN", `dossier/${name} is not a dossier file`, 1)]);
  }
  const found = analyze(source.texts, source.request, source.ruleIds);
  at("domain.md", found.domain?.problems ?? []);
  at("decisions.md", found.decisions?.problems ?? []);
  at("questions.md", found.questions?.problems ?? []);
  at("answers.md", found.answers?.problems ?? []);
  return problems;
}

/** The well-formed entries of the dossier's files, each with its line. Never throws and reports no problem. */
export function readDossier(files: {
  readonly domain: string | undefined;
  readonly decisions: string | undefined;
  readonly questions: string | undefined;
  readonly answers: string | undefined;
}): Dossier {
  const texts: Partial<Record<DossierFile, string>> = {};
  if (files.domain !== undefined) texts["domain.md"] = files.domain;
  if (files.decisions !== undefined) texts["decisions.md"] = files.decisions;
  if (files.questions !== undefined) texts["questions.md"] = files.questions;
  if (files.answers !== undefined) texts["answers.md"] = files.answers;
  const found = analyze(texts, "", new Set());
  return {
    businessRules: found.domain?.entries ?? [],
    decisions: found.decisions?.entries ?? [],
    questions: found.questions?.entries ?? [],
    answers: found.answers?.entries ?? [],
  };
}

/** The blocking questions no answer answers, and the other unanswered questions no decision names. */
export function openQuestions(dossier: Dossier): { blocking: DossierQuestion[]; untraced: DossierQuestion[] } {
  const answered = new Set(dossier.answers.map((answer) => answer.question));
  const traced = new Set(dossier.decisions.flatMap((decision) => (decision.question === undefined ? [] : [decision.question])));
  const open = dossier.questions.filter((question) => !answered.has(question.id));
  return {
    blocking: open.filter((question) => question.blocking),
    untraced: open.filter((question) => !question.blocking && !traced.has(question.id)),
  };
}
