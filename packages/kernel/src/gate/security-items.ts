import { findSection } from "../spec/common.ts";
import { parsePlan } from "../spec/plan.ts";
import { parseSpecText, type SpecFile } from "../spec/read.ts";
import type { RecordedProblem } from "../state/records.ts";

export interface SecurityItemsInput {
  /** Request ID, for example `REQ-010`. */
  readonly request: string;
  readonly requestText: string;
  /** Number of story files of the request. */
  readonly stories: number;
  /** Text of `.factory/plan.yaml`; `undefined` when absent or unreadable. */
  readonly planText: string | undefined;
  /** `paths.security_checklist` of the project. */
  readonly checklistPath: string | undefined;
  readonly checklistText: string | undefined;
}

export interface SecurityItemsResult {
  readonly problems: readonly RecordedProblem[];
  readonly warnings: readonly RecordedProblem[];
}

interface Citation {
  readonly id: string;
  readonly line: number;
}

const PLAN_PATH = ".factory/plan.yaml";
const PROJECT_PATH = ".factory/project.yaml";
const WAVE = /^W[0-6]$/;
const CHECKED_WAVE = /^W[3-5]$/;
const ITEM_ID = /\bSEC-\d{3}\b/g;
const FIRST_PROCESS_ITEM = 150;
const MIN_REASON = 10;
const MAX_STORIES = 5;
const CITE_FORM = "Items this request cites:";
const REASON_FORM = "No security item:";

function only(path: string, code: string, message: string, line = 1): SecurityItemsResult {
  return { problems: [{ path, line, code, message }], warnings: [] };
}

/** The lines of `Notes` without their bold marks and list dash. */
export function notesLines(file: SpecFile): { readonly text: string; readonly line: number }[] {
  const section = findSection(file, "Notes");
  if (section === undefined) return [];
  return section.lines.map((text, index) => ({ text: text.replaceAll("*", "").replace(/^- /, ""), line: section.startLine + index }));
}

/** The ids in the first cell of the table rows. */
function knownItems(checklistText: string): Set<string> {
  const cells = checklistText.split("\n").flatMap((line) => (line.trimStart().startsWith("|") ? [line.split("|")[1] ?? ""] : []));
  return new Set(cells.flatMap((cell) => cell.match(ITEM_ID) ?? []));
}

/** The security items a request of a W3 to W5 lot names, checked against the security checklist (SEC-150). Pure. */
export function securityItems(input: SecurityItemsInput): SecurityItemsResult {
  const path = `.factory/requests/${input.request}/request.md`;
  const read = parseSpecText(input.requestText);
  const wave = read.ok ? read.file.frontMatter["wave"] : undefined;
  if (!read.ok || typeof wave !== "string" || !WAVE.test(wave)) {
    return only(path, "SECURITY_WAVE_UNKNOWN", "`wave` must be W0 to W6", read.ok ? (read.file.keyLines["wave"] ?? 1) : 1);
  }
  const ownWaveChecked = CHECKED_WAVE.test(wave);
  if (input.planText === undefined) {
    if (input.checklistPath === undefined && !ownWaveChecked) return { problems: [], warnings: [] };
    return only(PLAN_PATH, "SECURITY_PLAN_MISSING", "the plan is absent or cannot be read");
  }
  const parsed = parsePlan(input.planText);
  if (parsed.plan === undefined || parsed.problems.length > 0) {
    const first = parsed.problems[0];
    return only(PLAN_PATH, "SECURITY_PLAN_INVALID", first?.message ?? "the plan cannot be parsed", first?.line);
  }
  const inCheckedLot = parsed.plan.lots.some((lot) => CHECKED_WAVE.test(lot.wave) && lot.requests.includes(input.request));
  if (!ownWaveChecked && !inCheckedLot) return { problems: [], warnings: [] };
  const known = input.checklistText === undefined ? new Set<string>() : knownItems(input.checklistText);
  if (input.checklistPath === undefined || known.size === 0) {
    return only(PROJECT_PATH, "SECURITY_CHECKLIST_MISSING", "`paths.security_checklist` must name a readable security checklist with at least one item");
  }

  const notes = notesLines(read.file);
  const cited: Citation[] = notes
    .filter(({ text }) => text.startsWith(CITE_FORM))
    .flatMap(({ text, line }) => (text.match(ITEM_ID) ?? []).map((id) => ({ id, line })));
  const reasoned = notes.some(({ text }) => text.startsWith(REASON_FORM) && text.slice(REASON_FORM.length).trim().length >= MIN_REASON);
  const problems: RecordedProblem[] = [];
  if (!reasoned && !cited.some(({ id }) => known.has(id) && Number(id.slice(4)) < FIRST_PROCESS_ITEM)) {
    const message = `cite a security item below SEC-150 in Notes with \`${CITE_FORM} SEC-nnn\`, or write \`${REASON_FORM} <reason>\``;
    problems.push({ path, line: findSection(read.file, "Notes")?.heading ?? 1, code: "SECURITY_ITEM_MISSING", message });
  }
  const unknown = new Map<string, number>();
  for (const { id, line } of cited) if (!known.has(id) && !unknown.has(id)) unknown.set(id, line);
  for (const [id, line] of unknown) {
    problems.push({ path, line, code: "SECURITY_ITEM_UNKNOWN", message: `${id} is not an item of the security checklist` });
  }
  const warnings: RecordedProblem[] =
    input.stories > MAX_STORIES
      ? [{ path, line: findSection(read.file, "Stories")?.heading ?? 1, code: "REQUEST_STORIES_MANY", message: `the request has ${String(input.stories)} stories, more than ${String(MAX_STORIES)}` }]
      : [];
  return { problems, warnings };
}
