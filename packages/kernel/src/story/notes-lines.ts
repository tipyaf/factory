import { notesLines } from "../gate/security-items.ts";
import { problem } from "../spec/common.ts";
import { parseSpecText, type Problem, type SpecFile } from "../spec/read.ts";

/** The lines the spec writer may add to `Notes` of `request.md`; no I/O. */

export interface Demanded {
  readonly security: boolean;
  readonly probe: boolean;
}

type Family = keyof Demanded;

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

/** The families a gate reports as missing and `Notes` holds no line of. Pure. */
export function demandedLines(input: { readonly requestText: string; readonly codes: readonly string[]; readonly judged: boolean }): Demanded {
  const read = parseSpecText(input.requestText);
  const notes = read.ok ? notesLines(read.file) : [];
  const held = (family: Family): boolean => notes.some(({ text }) => FAMILY_STARTS[family].some((start) => text.startsWith(start)));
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

function refusal(line: number, text: string, reason: string): Problem {
  return problem(CODE, `the spec writer's Notes line ${JSON.stringify(text)} is refused: ${reason}`, line);
}

/** What the new `request.md` adds to `Notes`; any other change of `Notes` is a problem. Pure. */
export function notesAddition(input: { readonly before: string; readonly after: string; readonly demanded: Demanded; readonly judged: boolean }): NotesAddition {
  const refused = (problems: readonly Problem[]): NotesAddition => ({ added: [], problems });
  const was = parseSpecText(input.before);
  const now = parseSpecText(input.after);
  if (!was.ok || !now.ok) return refused([problem(CODE, "request.md cannot be read", 1)]);
  const old = notesSections(was.file, input.before);
  const next = notesSections(now.file, input.after);
  const [first] = old;
  const [section, ...others] = next;
  if (section === undefined) {
    return first === undefined ? { added: [], problems: [] } : refused([refusal(first.line, first.heading, "the Notes section was removed")]);
  }
  if (first === undefined) {
    if (others.length > 0 || !section.last) return refused([refusal(section.line, section.heading, "a new Notes section goes once, at the end of the file")]);
  } else {
    const kept = (sections: readonly NotesSection[]): string => JSON.stringify(sections.slice(1).map((item) => [item.heading, withoutTrailingBlanks(item.lines)]));
    if (section.heading !== first.heading || kept(old) !== kept(next)) return refused([refusal(section.line, section.heading, "the Notes headings and their other sections must stay as they are")]);
  }

  const prefix = withoutTrailingBlanks(first?.lines ?? []);
  // A last line with no newline gains a `\r` when a CRLF line is appended after it.
  const unterminated = first?.last === true && prefix.length === first.lines.length ? prefix.length - 1 : -1;
  const changed = prefix.findIndex((line, index) => section.lines[index] !== line && !(index === unterminated && section.lines[index] === `${line}\r`));
  if (changed !== -1) return refused([refusal(section.line + 1 + changed, prefix[changed] ?? "", "the old text of Notes must stay as it is")]);

  const added: string[] = [];
  const families = new Set<Family>();
  const problems: Problem[] = [];
  section.lines.slice(prefix.length).forEach((raw, index) => {
    const number = section.line + 1 + prefix.length + index;
    const line = raw.replace(/\r$/, "");
    if (line.trim() === "") return;
    const judgement = familyOf(line, input.judged);
    if ("reason" in judgement) {
      problems.push(refusal(number, line, judgement.reason));
      return;
    }
    const { family } = judgement;
    if (!input.demanded[family]) problems.push(refusal(number, line, `no ${family} line is asked for`));
    else if (families.has(family)) problems.push(refusal(number, line, `only one ${family} line may be added`));
    else {
      families.add(family);
      added.push(line);
    }
  });
  return problems.length > 0 ? refused(problems) : { added, problems: [] };
}
