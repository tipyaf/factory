import { findSection, type Section } from "../spec/common.ts";
import { findHeadings, parseSpecText } from "../spec/read.ts";
import type { StepRecord } from "../story/steps.ts";
import { notesLines } from "./security-items.ts";

export type NoteItem = "security-line-true" | "probe-line-true";

const SECURITY_FORMS = ["Items this request cites:", "No security item:"];
const PROBE_FORM = "No probe:";
const NO_STORIES = "None yet.";

/** What the kernel accepted from the spec writer of one request. */
export interface Accepted {
  /** A `spec_written` step of the request passed. */
  readonly written: boolean;
  /** The `Notes` lines recorded in `spec_written.notes`. */
  readonly lines: readonly string[];
}

/** The items the lines of `Notes` add to those the verifier judges at a request's specs gate. Pure. */
export function noteItems(requestText: string, checklist: boolean): NoteItem[] {
  const read = parseSpecText(requestText);
  const notes = read.ok ? notesLines(read.file) : [];
  const security = checklist && notes.some(({ text }) => SECURITY_FORMS.some((form) => text.startsWith(form)));
  const probe = notes.some(({ text }) => text.startsWith(PROBE_FORM));
  return [...(security ? (["security-line-true"] as const) : []), ...(probe ? (["probe-line-true"] as const) : [])];
}

export function acceptedFromWriter(steps: readonly StepRecord[], request: string): Accepted {
  const own = steps.filter((record) => record.target === request && record.step === "spec_written");
  return { written: own.some((record) => record.result === "pass"), lines: own.flatMap((record) => record.notes ?? []) };
}

/** The lines without one occurrence, the last, of each recorded line. */
function withoutRecorded(lines: readonly string[], recorded: readonly string[]): string[] {
  const pending = new Set(recorded.map((line) => line.trim()));
  return lines.reduceRight<string[]>((kept, line) => (pending.delete(line.trim()) ? kept : [line, ...kept]), []);
}

function isEmpty(lines: readonly string[]): boolean {
  return lines.every((line) => line.trim() === "");
}

/** One blank line before each section heading, so that a section added or removed leaves no trace in the spacing. */
function spacedSections(lines: readonly string[], bodyStart: number): string[] {
  const headings = new Set(findHeadings(lines, bodyStart).filter((heading) => heading.level <= 2).map((heading) => heading.line - 1));
  const spaced: string[] = [];
  lines.forEach((line, index) => {
    if (headings.has(index)) {
      while (spaced.at(-1)?.trim() === "") spaced.pop();
      spaced.push("");
    }
    spaced.push(line);
  });
  return spaced;
}

/** `request.md` as the need, design, breakdown and plan verdicts and the agents before the spec writer read it: without what the kernel accepted from the writer. Pure. */
export function requestAsJudged(requestText: string, accepted: Accepted): string {
  const read = parseSpecText(requestText);
  if (!read.ok) return requestText;
  const edits: { readonly section: Section; readonly replacement: readonly string[] }[] = [];
  const stories = findSection(read.file, "Stories");
  if (stories !== undefined && (accepted.written || isEmpty(stories.lines) || stories.lines.join("\n").trim() === NO_STORIES)) {
    edits.push({ section: stories, replacement: [] });
  }
  const notes = findSection(read.file, "Notes");
  if (notes !== undefined) {
    const kept = withoutRecorded(notes.lines, accepted.lines);
    const heading = read.file.lines[notes.heading - 1] ?? "";
    edits.push({ section: notes, replacement: isEmpty(kept) ? [] : [heading, ...kept] });
  }
  const lines = [...read.file.lines];
  // From the bottom up, so that the line numbers above stay true.
  for (const { section, replacement } of edits.sort((a, b) => b.section.heading - a.section.heading)) {
    lines.splice(section.heading - 1, section.lines.length + 1, ...replacement);
  }
  return `${spacedSections(lines, read.file.bodyLine - 1).join("\n").trimEnd()}\n`;
}

/** The text with an empty `Stories` section when it has none: `fx spec check`, which the agents run, asks for the section. Pure. */
export function withStoriesSection(requestText: string): string {
  const read = parseSpecText(requestText);
  if (!read.ok || findSection(read.file, "Stories") !== undefined) return requestText;
  return `${requestText.trimEnd()}\n\n## Stories\n`;
}
