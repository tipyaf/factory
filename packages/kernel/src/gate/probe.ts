import { findSection } from "../spec/common.ts";
import { parseSpecText, type SpecFile } from "../spec/read.ts";
import type { RecordedProblem } from "../state/records.ts";
import { notesLines } from "./security-items.ts";

export interface ProbeInput {
  /** Request ID, for example `REQ-010`. */
  readonly request: string;
  readonly requestText: string;
  /** Text of the file `probeFileName` gives; `undefined` when it is absent or cannot be read. */
  readonly probeText: string | undefined;
  /** A link can lead outside the request folder, so it is never a probe. */
  readonly probeIsLink: boolean;
}

const CHECKED_WAVE = /^W[3-6]$/;
const OUTSIDE_FOLDER = /[/\\]|\.\./;
const MIN_REASON = 10;
const PROBE_FORM = "Probe:";
const REASON_FORM = "No probe:";

function checkedRequest(requestText: string): SpecFile | undefined {
  const read = parseSpecText(requestText);
  if (!read.ok) return undefined;
  const wave = read.file.frontMatter["wave"];
  return typeof wave === "string" && CHECKED_WAVE.test(wave) ? read.file : undefined;
}

function probeLine(file: SpecFile): { readonly name: string; readonly line: number } | undefined {
  const found = notesLines(file).find(({ text }) => text.startsWith(PROBE_FORM));
  return found === undefined ? undefined : { name: found.text.slice(PROBE_FORM.length).trim(), line: found.line };
}

function inFolder(name: string): boolean {
  return name !== "" && !OUTSIDE_FOLDER.test(name);
}

/** The file of the request folder the probe line names, when the rule has to read it. Pure. */
export function probeFileName(requestText: string): string | undefined {
  const file = checkedRequest(requestText);
  const name = file === undefined ? undefined : probeLine(file)?.name;
  return name !== undefined && inFolder(name) ? name : undefined;
}

/** A request of a W3 to W6 lot names its probe, or the reason it has none. Pure. */
export function probeProblems(input: ProbeInput): RecordedProblem[] {
  const file = checkedRequest(input.requestText);
  if (file === undefined) return [];
  const path = `.factory/requests/${input.request}/request.md`;
  const named = probeLine(file);
  if (named !== undefined) {
    if (inFolder(named.name) && !input.probeIsLink && (input.probeText ?? "").trim() !== "") return [];
    const message = `\`${PROBE_FORM} ${named.name}\` must name a file of the request folder that is not blank and not a symbolic link`;
    return [{ path, line: named.line, code: "PROBE_FILE_MISSING", message }];
  }
  const reasoned = notesLines(file).some(({ text }) => text.startsWith(REASON_FORM) && text.slice(REASON_FORM.length).trim().length >= MIN_REASON);
  if (reasoned) return [];
  const message = `write \`${PROBE_FORM} <file>\` or \`${REASON_FORM} <reason of at least ${String(MIN_REASON)} characters>\` in Notes; a probe is due when the request touches the operating system, a terminal or an outside tool`;
  return [{ path, line: findSection(file, "Notes")?.heading ?? 1, code: "PROBE_LINE_MISSING", message }];
}
