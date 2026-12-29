import { notesLines } from "../gate/security-items.ts";
import { problem } from "../spec/common.ts";
import { parseSpecText, type Problem, type SpecFile } from "../spec/read.ts";

/** The lines the spec writer may add to `Notes` of `request.md`; no I/O. */

export interface Demanded {
  readonly security: boolean;
  readonly probe: boolean;
}

export type Family = keyof Demanded;

const CODE = "SPEC_WRITE_NOTES";
const FAMILY_STARTS: Readonly<Record<Family, readonly string[]>> = {
  security: ["Items this request cites:", "No security item:"],
  probe: ["Probe:", "No probe:"],
};
// The gates split on the newline only, so any other line break would hide a line from them.
const OTHER_BREAK = /[\r\v\f\u0085\u2028\u2029]/;
const CITED = /^\*\*Items this request cites\*\*: SEC-\d{3}(?:, SEC-\d{3})*$/;
const PROBE = "**Probe**: probe.md";
const REASONED: readonly { readonly family: Family; readonly start: string }[] = [
  { family: "security", start: "No security item: " },
  { family: "probe", start: "No probe: " },
];
const MIN_REASON = 10;
const MAX_REASON = 400;
const FORBIDDEN = /<!--|```|\p{Cc}/u;

/** The family of a line of `Notes`, its bold marks and list dash aside. Pure. */
export function lineFamily(line: string): Family | undefined {
  const text = line.replaceAll("*", "").replace(/^- /, "");
  return (["security", "probe"] as const).find((family) => FAMILY_STARTS[family].some((start) => text.startsWith(start)));
}

/** The families a gate reports as missing and `Notes` holds no line of. Pure. */
export function demandedLines(input: { readonly requestText: string; readonly codes: readonly string[]; readonly judged: boolean }): Demanded {
  const read = parseSpecText(input.requestText);
  const notes = read.ok ? notesLines(read.file) : [];
  const held = (family: Family): boolean => notes.some(({ text }) => lineFamily(text) === family);
  return {
    security: input.judged && input.codes.includes("SECURITY_ITEM_MISSING") && !held("security"),
    probe: input.codes.includes("PROBE_LINE_MISSING") && !held("probe"),
  };
}

export interface NotesAddition {
  /** The accepted lines; empty when there is a problem. */
  readonly added: readonly string[];
  readonly problems: readonly Problem[];
}

interface NotesSection {
  /** The number of the heading line. */
  readonly line: number;
  readonly heading: string;
  /** The lines as written, a `\r` kept. */
  readonly lines: readonly string[];
  /** No section of level 1 or 2 follows. */
  readonly last: boolean;
}

function notesSections(file: SpecFile, text: string): NotesSection[] {
  const raw = text.split("\n");
  const headings = file.headings.filter((heading) => heading.level <= 2);
  return headings.flatMap((heading, index) => {
    if (heading.level !== 2 || heading.text !== "Notes") return [];
    const next = headings[index + 1];
    const end = next === undefined ? raw.length : next.line - 1;
    return [{ line: heading.line, heading: raw[heading.line - 1] ?? "", lines: raw.slice(heading.line, end), last: next === undefined }];
  });
}

function withoutTrailingBlanks(lines: readonly string[]): readonly string[] {
  return lines.slice(0, lines.findLastIndex((line) => line.trim() !== "") + 1);
}

function familyOf(line: string, judged: boolean): { readonly family: Family } | { readonly reason: string } {
  if (OTHER_BREAK.test(line)) return { reason: "it holds a line break other than a newline" };
  if (line === PROBE) return { family: "probe" };
  if (!judged) return { reason: `only \`${PROBE}\` is accepted when no verifier judges the specs gate` };
  if (CITED.test(line)) return { family: "security" };
  const form = REASONED.find(({ start }) => line.startsWith(start));
  if (form === undefined) return { reason: "it is not one of the accepted forms" };
  const reason = line.slice(form.start.length);
  // The gates strip the asterisks before they count.
  if (reason.replaceAll("*", "").trim().length < MIN_REASON || reason.length > MAX_REASON) return { reason: `its reason must have ${String(MIN_REASON)} to ${String(MAX_REASON)} characters` };
  if (FORBIDDEN.test(reason)) return { reason: "its reason holds a comment opening, three backticks or a control character" };
  return { family: form.family };
}

function heldFamily(line: string): Family | undefined {
  const judgement = familyOf(line, true);
  return "family" in judgement ? judgement.family : undefined;
}

function refusal(line: number, text: string, reason: string): Problem {
  return problem(CODE, `the spec writer's Notes line ${JSON.stringify(text)} is refused: ${reason}`, line);
}

interface NumberedLine {
  readonly raw: string;
  /** The index in the section. */
  readonly index: number;
}

const bare = (raw: string): string => raw.replace(/\r$/, "");

/** The lines less one occurrence, the last, of each of `taken`, and those taken out. */
function takeLines(lines: readonly string[], taken: readonly string[]): { readonly rest: NumberedLine[]; readonly found: string[] } {
  const pending = new Set(taken);
  const rest: NumberedLine[] = [];
  const found: string[] = [];
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const raw = lines[index] ?? "";
    if (pending.delete(bare(raw))) found.unshift(bare(raw));
    else rest.unshift({ raw, index });
  }
  return { rest, found };
}

/** The lines of `recorded` that `Notes` of `requestText` holds. Pure. */
export function writerLines(requestText: string, recorded: readonly string[]): string[] {
  const read = parseSpecText(requestText);
  const notes = read.ok ? notesSections(read.file, requestText)[0] : undefined;
  return takeLines(notes?.lines ?? [], recorded).found;
}

/** The lines of `Notes` the writer did not add: those of `requestText` less `own`. Pure. */
export function personLines(requestText: string, own: readonly string[]): string[] {
  const read = parseSpecText(requestText);
  const notes = read.ok ? notesSections(read.file, requestText)[0] : undefined;
  return takeLines(notes?.lines ?? [], own).rest.map((line) => bare(line.raw));
}

export interface NotesInput {
  readonly before: string;
  readonly after: string;
  readonly demanded: Demanded;
  readonly judged: boolean;
  /** The lines the writer added before, which it may keep, replace or remove. */
  readonly own?: readonly string[];
  /** The families whose reason the verifier refused: no other reason is accepted. */
  readonly refused?: readonly Family[];
}

/** A new `Notes` section anywhere but once at the end, or a changed heading or later section. */
function headingProblem(old: readonly NotesSection[], next: readonly NotesSection[]): Problem | undefined {
  const [first] = old;
  const [section, ...others] = next;
  if (section === undefined) return undefined;
  if (first === undefined) {
    return others.length > 0 || !section.last ? refusal(section.line, section.heading, "a new Notes section goes once, at the end of the file") : undefined;
  }
  const kept = (sections: readonly NotesSection[]): string => JSON.stringify(sections.slice(1).map((item) => [item.heading, withoutTrailingBlanks(item.lines)]));
  return section.heading !== first.heading || kept(old) !== kept(next) ? refusal(section.line, section.heading, "the Notes headings and their other sections must stay as they are") : undefined;
}

/** Judges the lines after the old text; the writer's lines it kept are accepted as they are, but for a refused reason. */
function judgeLines(input: NotesInput, own: readonly string[], kept: readonly string[], lines: readonly NumberedLine[], heading: number): NotesAddition {
  const added: string[] = [...kept];
  const families = new Set(kept.map(heldFamily));
  const ownFamilies = new Set(own.map(heldFamily));
  const isRefused = (line: string): boolean => REASONED.some((form) => line.startsWith(form.start) && input.refused?.includes(form.family) === true);
  const refusedReason = (number: number, line: string): Problem => refusal(number, line, "the verifier refused this reason; no reason is accepted for this line");
  const problems: Problem[] = kept.filter(isRefused).map((line) => refusedReason(heading, line));
  lines.forEach(({ raw, index }) => {
    const number = heading + 1 + index;
    const line = bare(raw);
    if (line.trim() === "") return;
    const judgement = familyOf(line, input.judged);
    if ("reason" in judgement) {
      problems.push(refusal(number, line, judgement.reason));
      return;
    }
    const { family } = judgement;
    if (!input.demanded[family] && !ownFamilies.has(family)) problems.push(refusal(number, line, `no ${family} line is asked for`));
    else if (isRefused(line)) problems.push(refusedReason(number, line));
    else if (families.has(family)) problems.push(refusal(number, line, `only one ${family} line may be added`));
    else {
      families.add(family);
      added.push(line);
    }
  });
  return { added, problems };
}

/** What the new `request.md` adds to `Notes`; any other change of `Notes` is a problem. Pure. */
export function notesAddition(input: NotesInput): NotesAddition {
  const refused = (problems: readonly Problem[]): NotesAddition => ({ added: [], problems });
  const own = writerLines(input.before, input.own ?? []);
  const was = parseSpecText(input.before);
  const now = parseSpecText(input.after);
  if (!was.ok || !now.ok) return refused([problem(CODE, "request.md cannot be read", 1)]);
  const old = notesSections(was.file, input.before);
  const next = notesSections(now.file, input.after);
  const [first] = old;
  const [section] = next;
  if (section === undefined) {
    const onlyOwn = own.length > 0 && old.length === 1 && takeLines(first?.lines ?? [], own).rest.every((line) => line.raw.trim() === "");
    return first === undefined || onlyOwn ? { added: [], problems: [] } : refused([refusal(first.line, first.heading, "the Notes section was removed")]);
  }
  const misplaced = headingProblem(old, next);
  if (misplaced !== undefined) return refused([misplaced]);

  const original = first?.lines ?? [];
  const oldRest = takeLines(original, own).rest;
  const prefix = oldRest.slice(0, oldRest.findLastIndex((line) => line.raw.trim() !== "") + 1);
  const { rest, found: kept } = takeLines(section.lines, own);
  // A last line with no newline gains a `\r` when a CRLF line is appended after it.
  const unterminated = first?.last === true && prefix.at(-1)?.index === original.length - 1 ? prefix.length - 1 : -1;
  const changed = prefix.findIndex(({ raw }, index) => rest[index]?.raw !== raw && !(index === unterminated && rest[index]?.raw === `${raw}\r`));
  if (changed !== -1) return refused([refusal(section.line + 1 + changed, prefix[changed]?.raw ?? "", "the old text of Notes must stay as it is")]);

  const addedRest = judgeLines(input, own, kept, rest.slice(prefix.length), section.line);
  return addedRest.problems.length > 0 ? refused(addedRest.problems) : addedRest;
}
