import { problem } from "../spec/common.ts";
import { parseSpecText, type Problem } from "../spec/read.ts";
import { isTorn } from "./record-lines.ts";
import { currentReview } from "./review.ts";
import type { StepRecord } from "./steps.ts";

export interface AmendStory {
  /** Story number ID, for example `S-2`. */
  readonly id: string;
  readonly dependsOn: readonly string[];
}

const BUILD_CHECKLIST = /\/checklists\/(?:build-S-[^/]+|acceptance)\.yaml$/;
const MIN_REASON = 10;
/** Blank lines around a section text; the indentation of its first line is kept. */
const EDGE_NEWLINES = /^\n+|\n+$/g;

function number(id: string): number {
  return Number(id.replace(/^S-/, ""));
}

/** The target, then every story whose `depends_on` reaches it directly or through other stories, in story number order (REQ-016/S-3). Pure. */
export function amendTargets(stories: readonly AmendStory[], target: string): string[] {
  const reached = new Set<string>([target]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const story of stories) {
      if (!reached.has(story.id) && story.dependsOn.some((id) => reached.has(id))) {
        reached.add(story.id);
        grew = true;
      }
    }
  }
  return [...reached].sort((a, b) => number(a) - number(b));
}

export interface StaleSpecsInput {
  readonly request: string;
  /** Story IDs of the request, in number order. */
  readonly stories: readonly string[];
  /** Whether each story holds a valid passing `specs` gate. */
  readonly status: Readonly<Record<string, boolean>>;
}

/** The stories whose specs gate is not valid, in number order, then the request itself (REQ-028/S-4). Pure. */
export function staleSpecsTargets(input: StaleSpecsInput): string[] {
  const stale = input.stories.filter((id) => input.status[id] !== true).map((id) => `${input.request}/${id}`);
  return [...stale, input.request];
}

export interface AmendStepsInput extends StaleSpecsInput {
  /** `absent`: no `dossier/` folder; `valid`: a valid passing `design` record; `stale`: the folder without one. Defaults to `absent`. */
  readonly design?: "absent" | "valid" | "stale";
  /** `absent`: no `breakdown.md`; `valid`: a valid passing `breakdown` record; `stale`: the file without one. Defaults to `absent`. */
  readonly breakdown?: "absent" | "valid" | "stale";
  /** `absent`: no `architecture.md`; `valid`: a valid passing `architecture` record; `stale`: the file without one. */
  readonly plan: "absent" | "valid" | "stale";
}

export interface AmendStep {
  readonly stage: "design" | "breakdown" | "architecture" | "specs";
  readonly target: string;
}

/** The gates of a request amendment, in order: a stale dossier, a stale breakdown, a stale plan, the stale stories, then the request when it has stories (REQ-030/S-6). Pure. */
export function amendSteps(input: AmendStepsInput): AmendStep[] {
  const plan: AmendStep[] = [
    ...(input.design === "stale" ? [{ stage: "design" as const, target: input.request }] : []),
    ...(input.breakdown === "stale" ? [{ stage: "breakdown" as const, target: input.request }] : []),
    ...(input.plan === "stale" ? [{ stage: "architecture" as const, target: input.request }] : []),
  ];
  if (input.stories.length === 0) return plan;
  return [...plan, ...staleSpecsTargets(input).map((target): AmendStep => ({ stage: "specs", target }))];
}

/** The amended files: the changed files under the request folder, `build` and `acceptance` checklists and the `committed` paths left out. Pure. */
export function amendedFiles(changed: readonly string[], request: string, committed: readonly string[] = []): string[] {
  const prefix = `.factory/requests/${request}/`;
  const done = new Set(committed);
  return changed.filter((path) => path.startsWith(prefix) && !BUILD_CHECKLIST.test(path) && !done.has(path)).sort();
}

/** True when `--on` holds one request ID. Pure. */
export function isRequestId(value: string): boolean {
  return /^REQ-\d+$/.test(value);
}

export interface BranchState {
  readonly exists: boolean;
  readonly merged: boolean;
  /** True when a story of the branch's request has a `landed` step record. */
  readonly landed: boolean;
}

/** True when the destination branch is merged for good: it exists, is an ancestor of the main branch, and its request landed a story. Pure. */
export function amendBranchMerged(state: BranchState): boolean {
  return state.exists && state.merged && state.landed;
}

/** The problems of the amendment input: a reason of at least 10 characters once trimmed, and at least one amended file. Pure. */
export function checkAmendInput(reason: string, files: readonly string[]): Problem[] {
  const problems: Problem[] = [];
  if (files.length === 0) problems.push(problem("AMEND_NOTHING", "no file under the request folder differs from HEAD", 1));
  if (reason.trim().length < MIN_REASON) problems.push(problem("AMEND_REASON", `the reason needs at least ${String(MIN_REASON)} characters`, 1));
  return problems;
}

export interface AmendDecision {
  readonly problems: readonly Problem[];
  /** The targets, or the steps, to gate. */
  readonly targets: readonly unknown[];
  readonly gates: readonly { readonly result: string }[];
}

/** True when no problem was found and every target's gate passed. */
export function amendAccepted(input: AmendDecision): boolean {
  return input.problems.length === 0 && input.gates.length >= input.targets.length && input.gates.every((gate) => gate.result === "pass");
}

export interface SupersededInput {
  readonly steps: readonly StepRecord[];
  readonly targets: readonly string[];
  readonly reason: string;
  readonly at: string;
  readonly level: string;
}

/** One `review_superseded` record per target, in order, that has a current review and has not landed (REQ-036/S-2). Pure. */
export function supersededReviews(input: SupersededInput): StepRecord[] {
  const records: StepRecord[] = [];
  for (const target of input.targets) {
    if (input.steps.some((record) => record.target === target && record.step === "landed")) continue;
    const review = currentReview(input.steps, target);
    if (review === undefined) continue;
    records.push({ at: input.at, level: input.level, target, step: "review_superseded", source: "amend", reason: input.reason.trim(), reviewAt: review.at });
  }
  return records;
}

/** A record file as appending `records` to `before` leaves it: a torn last line is set aside. Pure. */
export function withRecords(before: Buffer | undefined, records: readonly unknown[]): Buffer {
  const content = before ?? Buffer.alloc(0);
  if (records.length === 0) return content;
  const start = content.lastIndexOf("\n") + 1;
  const tail = content.subarray(start).toString("utf8");
  const kept = isTorn(tail) ? content.subarray(0, start) : content;
  const newline = tail === "" || isTorn(tail) ? "" : "\n";
  return Buffer.concat([kept, Buffer.from(newline + records.map((record) => `${JSON.stringify(record)}\n`).join(""))]);
}

interface Section {
  readonly title: string;
  readonly text: string;
}

/** The front matter and the `##` sections other than `Notes` of a story text, with `\n` line endings; undefined when it does not parse. */
function storyParts(text: string): { readonly front: string; readonly sections: readonly Section[] } | undefined {
  const parsed = parseSpecText(text);
  if (!parsed.ok) return undefined;
  const { lines, headings, frontMatter, bodyLine } = parsed.file;
  const starts = headings.filter((heading) => heading.level === 2).map((heading) => ({ title: heading.text, index: heading.line - 1 }));
  const first = starts[0]?.index ?? lines.length;
  const sections: Section[] = [{ title: "", text: lines.slice(bodyLine - 1, first).join("\n").replace(EDGE_NEWLINES, "") }];
  starts.forEach((start, position) => {
    if (start.title === "Notes") return;
    sections.push({ title: start.title, text: lines.slice(start.index + 1, starts[position + 1]?.index ?? lines.length).join("\n").replace(EDGE_NEWLINES, "") });
  });
  const front = JSON.stringify(Object.keys(frontMatter).sort().map((key) => [key, frontMatter[key]]));
  return { front, sections };
}

/** True when a story file differs from its earlier text only in its `## Notes` section, or not at all; `before` is undefined for a file the tip does not hold (REQ-028/S-3). Pure. */
export function notesOnly(before: string | undefined, after: string): boolean {
  if (before === undefined) return false;
  const was = storyParts(before);
  const now = storyParts(after);
  if (was === undefined || now === undefined || was.front !== now.front || was.sections.length !== now.sections.length) return false;
  return was.sections.every((section, index) => {
    const other = now.sections[index];
    return other !== undefined && section.title === other.title && section.text === other.text;
  });
}

export interface VerifierInput {
  readonly targets: readonly string[];
  readonly landed: readonly string[];
  readonly notesOnlyChange: Readonly<Record<string, boolean>>;
}

/** The targets that get the verifier: those not landed, and the landed ones with a change beyond Notes. Pure. */
export function verifierTargets(input: VerifierInput): string[] {
  return input.targets.filter((target) => !input.landed.includes(target) || input.notesOnlyChange[target] !== true);
}

export interface AmendLinesInput {
  readonly ok: boolean;
  readonly gates: readonly { readonly stage: string; readonly target: string; readonly result: string }[];
  readonly files: readonly string[];
  /** The stages and targets re-gated, in the order to show. */
  readonly regated: readonly string[];
  readonly superseded?: readonly string[];
  readonly verifierSkipped?: readonly string[];
}

/** The lines an amendment prints after its problems: a gate line per record and, when accepted, the amended line (REQ-032/S-6). Pure. */
export function amendLines(target: string, input: AmendLinesInput): string[] {
  const lines = input.gates.map((record) => `gate ${record.stage} ${record.target}: ${record.result}`);
  if (!input.ok) return lines;
  const superseded = input.superseded === undefined || input.superseded.length === 0 ? "" : `, review superseded ${input.superseded.join(", ")}`;
  lines.push(`amended ${target}: ${String(input.files.length)} files, re-gated ${input.regated.join(", ")}${superseded}`);
  if (input.verifierSkipped !== undefined && input.verifierSkipped.length > 0) lines.push(`verifier skipped: ${input.verifierSkipped.join(", ")}`);
  return lines;
}

/** The re-gated list an amendment shows: the dossier, the breakdown and the plan when re-gated, then the specs targets. Pure. */
export function regatedList(input: { readonly design: boolean; readonly breakdown: boolean; readonly architecture: boolean; readonly regated: readonly string[] }): string[] {
  return [...(input.design ? ["design"] : []), ...(input.breakdown ? ["breakdown"] : []), ...(input.architecture ? ["architecture"] : []), ...input.regated];
}
