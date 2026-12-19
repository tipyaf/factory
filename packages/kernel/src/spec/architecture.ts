import { checkFormat, checkKeys, checkSections, checkValue, findSection, isNonEmptyString, problem, type Cited } from "./common.ts";
import { parseSpecText, type Problem, type SpecFile } from "./read.ts";
import { readBreakdown } from "./breakdown.ts";
import { findCycles } from "./references.ts";

export interface PlannedStory {
  readonly id: string;
  readonly title: string;
  readonly component: string | undefined;
  readonly dependsOn: readonly string[];
  readonly interfaces: readonly string[];
  readonly files: readonly string[];
  readonly line: number;
}

export interface PlannedDecision {
  readonly id: string;
  readonly cites: readonly string[];
  readonly line: number;
}

export interface Plan {
  readonly stories: readonly PlannedStory[];
  readonly decisions: readonly PlannedDecision[];
  readonly interfaces: readonly string[];
}

export interface ProposalText {
  /** File name in the request's `adr/` folder, for example `P-1.md`. */
  readonly fileName: string;
  readonly text: string;
}

export interface ArchitectureInput {
  /** Name of the request folder, for example `REQ-030`. */
  readonly folder: string;
  readonly planText: string | undefined;
  readonly proposals: readonly ProposalText[];
  readonly ruleIds: ReadonlySet<string>;
  /** Component ID to its `path` in `project.yaml`. */
  readonly componentPaths: ReadonlyMap<string, string>;
  readonly adrIds: ReadonlySet<string>;
}

const PLAN_SECTIONS = ["Modules", "Interfaces", "Data changes", "Stories", "Decisions", "Risks"];
const PROPOSAL_SECTIONS = ["Context", "Decision", "Consequences"];
const MAX_STORIES = 8;
const MAX_FILES = 7;

const STORY_HEADING = /^S-(\d+) — (\S.*)$/;
const INTERFACE_ITEM = /^- `([^`]+)` — (\S.*)$/;
const DECISION_ITEM = /^- D-(\d+) — (\S.*?)(?: \(cites:([^)]*)\))?$/;
const FIELD = /^(Component|Depends on|Interfaces):[ \t]*(.*?)[ \t]*$/;
const FILES_LABEL = /^Predicted files:[ \t]*$/;
const LIST_ITEM = /^-[ \t]+(\S.*?)[ \t]*$/;
const PROPOSAL_NAME = /^P-([1-9]\d*)\.md$/;

interface Field {
  readonly value: string;
  readonly line: number;
}

interface RawStory {
  readonly id: string;
  readonly title: string;
  readonly line: number;
  readonly component: Field | undefined;
  readonly dependsOn: readonly Cited[];
  readonly interfaces: readonly Cited[];
  readonly files: readonly Cited[];
}

interface RawDecision {
  readonly id: string;
  readonly number: number;
  readonly line: number;
  readonly cites: readonly string[];
  readonly hasCites: boolean;
}

interface Parsed {
  readonly file: SpecFile | undefined;
  /** Problems met while reading, before any comparison with the project. */
  readonly problems: Problem[];
  readonly stories: RawStory[];
  readonly decisions: RawDecision[];
  readonly interfaces: string[];
  /** Line of the `Decisions` section heading. */
  readonly decisionsLine: number;
}

function list(value: string): string[] {
  if (value === "none") return [];
  return value
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "");
}

function isBlank(line: string): boolean {
  return line.trim() === "";
}

function readInterfaces(file: SpecFile, problems: Problem[]): string[] {
  const section = findSection(file, "Interfaces");
  if (section === undefined) return [];
  const names: string[] = [];
  const items = section.lines.map((text, index) => ({ text, line: section.startLine + index })).filter((item) => !isBlank(item.text));
  if (items.length === 1 && items[0]?.text.trim() === "None.") return [];
  for (const item of items) {
    const match = INTERFACE_ITEM.exec(item.text.trim());
    const name = match?.[1];
    if (name === undefined) {
      problems.push(problem("PLAN_INTERFACE_ITEM", "an interface is a list item `- \\`name\\` — shape`", item.line));
    } else if (names.includes(name)) {
      problems.push(problem("PLAN_INTERFACE_DUPLICATE", `interface \`${name}\` is defined twice`, item.line));
    } else names.push(name);
  }
  return names;
}

function readDecisions(file: SpecFile, problems: Problem[]): RawDecision[] {
  const section = findSection(file, "Decisions");
  if (section === undefined) return [];
  const decisions: RawDecision[] = [];
  section.lines.forEach((text, index) => {
    if (isBlank(text)) return;
    const line = section.startLine + index;
    const match = DECISION_ITEM.exec(text.trim());
    if (match?.[1] === undefined) {
      problems.push(problem("PLAN_DECISION_ITEM", "a decision is a list item `- D-<n> — <choice> (cites: <ref>, <ref>)`", line));
      return;
    }
    const number = Number(match[1]);
    const cites = list(match[3]?.trim() ?? "");
    decisions.push({ id: `D-${match[1]}`, number, line, cites, hasCites: cites.length > 0 });
  });
  return decisions;
}

function readStory(file: SpecFile, heading: { text: string; line: number }, end: number, problems: Problem[]): RawStory | undefined {
  const match = STORY_HEADING.exec(heading.text);
  if (match?.[1] === undefined || match[2] === undefined) {
    problems.push(problem("PLAN_STORY_HEADING", "a planned story heading is `### S-<n> — <title>`", heading.line));
    return undefined;
  }
  const fields = new Map<string, Field[]>();
  const files: Cited[] = [];
  let hasFilesLabel = false;
  let inFiles = false;
  for (let number = heading.line + 1; number <= end; number++) {
    const text = file.lines[number - 1] ?? "";
    const field = FIELD.exec(text);
    if (field?.[1] !== undefined && field[2] !== undefined) {
      inFiles = false;
      fields.set(field[1], [...(fields.get(field[1]) ?? []), { value: field[2], line: number }]);
    } else if (FILES_LABEL.test(text)) {
      if (hasFilesLabel) problems.push(problem("PLAN_STORY_FIELD", `${match[1]}: field \`Predicted files\` appears twice`, number));
      hasFilesLabel = true;
      inFiles = true;
    } else if (inFiles) {
      const item = LIST_ITEM.exec(text);
      if (item?.[1] !== undefined) files.push({ id: item[1], line: number });
      else if (!isBlank(text)) inFiles = false;
    }
  }
  const id = `S-${match[1]}`;
  const single = (name: string): Field | undefined => {
    const found = fields.get(name) ?? [];
    for (const extra of found.slice(1)) problems.push(problem("PLAN_STORY_FIELD", `${id}: field \`${name}\` appears twice`, extra.line));
    const first = found[0];
    if (first === undefined) problems.push(problem("PLAN_STORY_FIELD", `${id}: missing field \`${name}\``, heading.line));
    else if (first.value === "") problems.push(problem("PLAN_STORY_FIELD", `${id}: field \`${name}\` is empty`, first.line));
    return first === undefined || first.value === "" ? undefined : first;
  };
  const component = single("Component");
  const depends = single("Depends on");
  const interfaces = single("Interfaces");
  if (!hasFilesLabel) problems.push(problem("PLAN_STORY_FIELD", `${id}: missing field \`Predicted files\``, heading.line));
  const cited = (found: Field | undefined): Cited[] =>
    found === undefined ? [] : list(found.value).map((item) => ({ id: item, line: found.line }));
  return { id, title: match[2], line: heading.line, component, dependsOn: cited(depends), interfaces: cited(interfaces), files };
}

function readStories(file: SpecFile, problems: Problem[]): RawStory[] {
  const section = findSection(file, "Stories");
  if (section === undefined) return [];
  const end = section.startLine + section.lines.length - 1;
  const headings = file.headings.filter((heading) => heading.level === 3 && heading.line >= section.startLine && heading.line <= end);
  if (headings.length < 1 || headings.length > MAX_STORIES) {
    problems.push(problem("PLAN_STORY_COUNT", `a plan has 1 to ${String(MAX_STORIES)} planned stories, found ${String(headings.length)}`, section.heading));
  }
  const stories: RawStory[] = [];
  headings.forEach((heading, index) => {
    const next = headings[index + 1];
    const story = readStory(file, heading, next === undefined ? end : next.line - 1, problems);
    if (story === undefined) return;
    if (story.id !== `S-${String(index + 1)}`) {
      problems.push(problem("PLAN_STORY_NUMBERING", `${story.id} is out of order; expected S-${String(index + 1)}`, heading.line));
    }
    stories.push(story);
  });
  return stories;
}

/** The text with its front matter replaced by an empty one, when the front matter is closed but unreadable. */
function readableBody(text: string): SpecFile | undefined {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines[0] !== "---") return undefined;
  const closing = lines.indexOf("---", 1);
  if (closing === -1) return undefined;
  const blanked = ["---", "{}", ...lines.slice(2, closing).map(() => ""), ...lines.slice(closing)];
  const result = parseSpecText(blanked.join("\n"));
  return result.ok ? result.file : undefined;
}

function parsePlan(text: string): Parsed {
  const result = parseSpecText(text);
  if (!result.ok) {
    const body = readableBody(text);
    const scratch: Problem[] = [];
    const stories = body === undefined ? [] : readStories(body, scratch);
    const decisions = body === undefined ? [] : readDecisions(body, scratch);
    const interfaces = body === undefined ? [] : readInterfaces(body, scratch);
    return { file: undefined, problems: [...result.problems], stories, decisions, interfaces, decisionsLine: 1 };
  }
  const file = result.file;
  const problems: Problem[] = [];
  const interfaces = readInterfaces(file, problems);
  const decisions = readDecisions(file, problems);
  const stories = readStories(file, problems);
  return { file, problems, stories, decisions, interfaces, decisionsLine: findSection(file, "Decisions")?.heading ?? file.bodyLine };
}

/** The planned stories, decisions and interfaces of a plan, as far as the text can be read. Pure. */
export function readPlan(text: string): Plan {
  const parsed = parsePlan(text);
  return {
    stories: parsed.stories.map((story) => ({
      id: story.id,
      title: story.title,
      component: story.component?.value,
      dependsOn: story.dependsOn.map((item) => item.id),
      interfaces: story.interfaces.map((item) => item.id),
      files: story.files.map((item) => item.id),
      line: story.line,
    })),
    decisions: parsed.decisions.map((decision) => ({ id: decision.id, cites: decision.cites, line: decision.line })),
    interfaces: parsed.interfaces,
  };
}

function emptySections(file: SpecFile, names: readonly string[]): Problem[] {
  const problems: Problem[] = [];
  for (const name of names) {
    const section = findSection(file, name);
    if (section !== undefined && section.lines.every(isBlank)) {
      problems.push(problem("SECTION_EMPTY", `section \`${name}\` has no content`, section.heading));
    }
  }
  return problems;
}

function validPath(path: string): boolean {
  if (path.startsWith("/") || path.startsWith("./") || path.includes("\\")) return false;
  return !path.split("/").some((part) => part === ".." || part === "");
}

function checkStories(stories: readonly RawStory[], input: ArchitectureInput, interfaces: readonly string[]): Problem[] {
  const problems: Problem[] = [];
  const ids = new Set(stories.map((story) => story.id));
  for (const story of stories) {
    const component = story.component;
    const root = component === undefined ? undefined : input.componentPaths.get(component.value);
    if (component !== undefined && root === undefined) {
      problems.push(problem("COMPONENT_UNKNOWN", `unknown component ${component.value}`, component.line));
    }
    for (const dependency of story.dependsOn.filter((item) => !ids.has(item.id))) {
      problems.push(problem("DEPENDENCY_UNKNOWN", `${story.id} depends on unknown story ${dependency.id}`, dependency.line));
    }
    for (const name of story.interfaces.filter((item) => !interfaces.includes(item.id))) {
      problems.push(problem("INTERFACE_UNKNOWN", `${story.id} uses interface ${name.id}, which \`Interfaces\` does not define`, name.line));
    }
    if (story.files.length < 1 || story.files.length > MAX_FILES) {
      problems.push(problem("PLAN_FILES_COUNT", `${story.id} predicts 1 to ${String(MAX_FILES)} files, found ${String(story.files.length)}`, story.line));
    }
    for (const item of story.files) {
      if (!validPath(item.id)) {
        problems.push(problem("PLAN_FILE_PATH", `\`${item.id}\` is not a repository-relative path with \`/\` separators`, item.line));
      } else if (root !== undefined && item.id !== root && !item.id.startsWith(`${root}/`)) {
        problems.push(problem("PLAN_FILE_OUTSIDE_COMPONENT", `\`${item.id}\` is not under ${root}`, item.line));
      }
    }
  }
  for (const cycle of findCycles(stories)) {
    problems.push(problem("DEPENDENCY_CYCLE", `dependency cycle: ${cycle.path.join(" → ")}`, cycle.line));
  }
  return problems;
}

function checkDecisions(decisions: readonly RawDecision[], decisionsLine: number, input: ArchitectureInput, proposalIds: ReadonlySet<string>, used: Set<string>): Problem[] {
  const problems: Problem[] = [];
  if (decisions.length === 0) problems.push(problem("PLAN_NO_DECISIONS", "a plan has at least one decision", decisionsLine));
  decisions.forEach((decision, index) => {
    if (decision.number !== index + 1) {
      problems.push(problem("PLAN_DECISION_NUMBERING", `${decision.id} is out of order; expected D-${String(index + 1)}`, decision.line));
    }
    if (!decision.hasCites) problems.push(problem("DECISION_UNCITED", `${decision.id} cites nothing`, decision.line));
    for (const ref of decision.cites) {
      if (/^P-\d+$/.test(ref)) {
        used.add(ref);
        if (!proposalIds.has(ref)) problems.push(problem("PROPOSAL_UNKNOWN", `${decision.id} cites unknown proposal ${ref}`, decision.line));
      } else if (/^ADR-\d{4}$/.test(ref)) {
        if (!input.adrIds.has(ref)) problems.push(problem("ADR_UNKNOWN", `${decision.id} cites unknown ${ref}`, decision.line));
      } else if (!input.ruleIds.has(ref)) {
        problems.push(problem("RULE_UNKNOWN", `${decision.id} cites unknown rule ${ref}`, decision.line));
      }
    }
  });
  return problems;
}

function checkPlan(text: string, input: ArchitectureInput, proposalIds: ReadonlySet<string>, used: Set<string>): Problem[] {
  const parsed = parsePlan(text);
  const file = parsed.file;
  if (file === undefined) return parsed.problems;
  const problems = [
    ...checkKeys(file, { required: ["format", "request"], optional: [] }),
    ...checkFormat(file),
    ...checkValue(file, "request", isNonEmptyString, "a request ID"),
    ...checkSections(file, { required: PLAN_SECTIONS, optional: [] }),
    ...emptySections(file, PLAN_SECTIONS),
    ...parsed.problems,
  ];
  const request = file.frontMatter["request"];
  if (isNonEmptyString(request) && request !== input.folder) {
    problems.push(problem("REQUEST_MISMATCH", `request is ${request} but the folder is ${input.folder}`, file.keyLines["request"] ?? 1));
  }
  problems.push(...checkStories(parsed.stories, input, parsed.interfaces));
  problems.push(...checkDecisions(parsed.decisions, parsed.decisionsLine, input, proposalIds, used));
  return problems;
}

function checkProposal(proposal: ProposalText, number: number | undefined): Problem[] {
  const result = parseSpecText(proposal.text);
  if (!result.ok) return [...result.problems];
  const file = result.file;
  const problems = [
    ...checkKeys(file, { required: ["format", "id", "title"], optional: [] }),
    ...checkFormat(file),
    ...checkValue(file, "title", isNonEmptyString, "a non-empty text"),
    ...checkSections(file, { required: PROPOSAL_SECTIONS, optional: [] }),
    ...emptySections(file, PROPOSAL_SECTIONS),
  ];
  const id = file.frontMatter["id"];
  if (number !== undefined && Object.hasOwn(file.frontMatter, "id") && id !== `P-${String(number)}`) {
    problems.push(problem("PROPOSAL_ID_MISMATCH", `id is ${JSON.stringify(id)} but the file is ${proposal.fileName}`, file.keyLines["id"] ?? 1));
  }
  return problems;
}

/**
 * Checks the technical plan and the ADR proposals of one request folder. Pure. Each problem's `path` is
 * relative to the request folder.
 */
export function checkArchitecture(input: ArchitectureInput): Problem[] {
  const problems: Problem[] = [];
  const numbers = new Map<string, number>();
  for (const proposal of input.proposals) {
    const match = PROPOSAL_NAME.exec(proposal.fileName);
    if (match?.[1] !== undefined) numbers.set(proposal.fileName, Number(match[1]));
  }
  const ordered = [...numbers.entries()].sort((a, b) => a[1] - b[1]);
  const proposalIds = new Set(ordered.map(([, number]) => `P-${String(number)}`));
  const at = (path: string, found: readonly Problem[]): void => {
    problems.push(...found.map((item) => ({ ...item, path })));
  };
  const used = new Set<string>();
  if (input.planText !== undefined) at("architecture.md", checkPlan(input.planText, input, proposalIds, used));
  else if (input.proposals.length > 0) {
    at("architecture.md", [problem("PLAN_MISSING", "the request has proposals but no architecture.md", 1)]);
  }
  ordered.forEach(([fileName, number], index) => {
    if (number !== index + 1) {
      at(`adr/${fileName}`, [problem("PROPOSAL_NUMBERING", `P-${String(number)} is out of order; expected P-${String(index + 1)}`, 1)]);
    }
    if (input.planText !== undefined && !used.has(`P-${String(number)}`)) {
      at(`adr/${fileName}`, [problem("PROPOSAL_UNUSED", `no decision cites P-${String(number)}`, 1)]);
    }
  });
  for (const proposal of input.proposals) {
    const path = `adr/${proposal.fileName}`;
    if (!numbers.has(proposal.fileName)) at(path, [problem("PROPOSAL_NAME", "a proposal file is named `P-<n>.md`", 1)]);
    at(path, checkProposal(proposal, numbers.get(proposal.fileName)));
  }
  return problems;
}

function squeezed(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((item) => right.has(item));
}

/** The plan's stories against the breakdown's: same IDs, titles, components and dependencies; each problem is on `architecture.md`. Pure. */
export function checkPlanAgainstBreakdown(planText: string | undefined, breakdownText: string | undefined): Problem[] {
  if (planText === undefined || breakdownText === undefined) return [];
  const plan = readPlan(planText);
  const breakdown = readBreakdown(breakdownText);
  const read = parseSpecText(planText);
  const storiesLine = (read.ok ? findSection(read.file, "Stories")?.heading : undefined) ?? 1;
  const at = (code: string, message: string, line: number): Problem => ({ ...problem(code, message, line), path: "architecture.md" });
  const planned = new Map(plan.stories.map((story) => [story.id, story]));
  const broken = new Map(breakdown.stories.map((story) => [story.id, story]));
  const problems: Problem[] = [];
  for (const story of breakdown.stories) {
    if (!planned.has(story.id)) problems.push(at("PLAN_BREAKDOWN_MISSING", `${story.id} is in breakdown.md but is not planned`, storiesLine));
  }
  for (const story of plan.stories) {
    const wanted = broken.get(story.id);
    if (wanted === undefined) {
      problems.push(at("PLAN_BREAKDOWN_UNLISTED", `${story.id} is planned but is not in breakdown.md`, story.line));
      continue;
    }
    if (squeezed(story.title) !== squeezed(wanted.title)) problems.push(at("PLAN_BREAKDOWN_TITLE", `${story.id} is titled "${story.title}"; breakdown.md titles it "${wanted.title}"`, story.line));
    if (story.component !== wanted.component) problems.push(at("PLAN_BREAKDOWN_COMPONENT", `${story.id} is of component ${story.component ?? "none"}; breakdown.md has ${wanted.component ?? "none"}`, story.line));
    if (!sameSet(story.dependsOn, wanted.dependsOn)) {
      problems.push(at("PLAN_BREAKDOWN_DEPENDS", `${story.id} depends on ${story.dependsOn.join(", ") || "none"}; breakdown.md has ${wanted.dependsOn.join(", ") || "none"}`, story.line));
    }
  }
  return problems;
}
