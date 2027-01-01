import { posix } from "node:path";
import { specFingerprint } from "../gate/fingerprint.ts";
import { parseJsonLines, type GateRecord } from "../state/records.ts";
import type { Attempt, Left } from "./review-session.ts";
import type { Answers, Review, ReviewRecord, SessionState } from "./review-shape.ts";

const LIST_MOST = 40;
const VALUE_MOST = 80_000;
const ABSENT_MOST = 500;
const PATH_MOST = 4096;
const GIVING: ReadonlySet<SessionState> = new Set(["finished", "unfinished", "ceiling"]);
const EMPTY_OBJECTS: ReadonlySet<string> = new Set(["e69de29bb2d1d6434b8b29ae775ad8c2e48c5391", "4b825dc642cb6eb9a060e54bf8d69288fbee4904"]);
const VALUE_IMPORT = /^(?:import|export)\b(?!\s+type\b)[^;"']*?\bfrom\s*["'](\.[^"']+)["']/gm;

/** The list of guarantees that a session wrote, when it holds 1 to 40 texts. */
export function guaranteeList(text: string): readonly string[] | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!Array.isArray(value) || value.length < 1 || value.length > LIST_MOST) return undefined;
  return value.every((item) => typeof item === "string" && item.trim() !== "") ? (value as string[]) : undefined;
}

/** What the first session of a run is given. */
export function firstLeft(files: readonly string[], targets: readonly string[], previous: ReviewRecord | undefined, answers: Answers | null): Left {
  const asked = new Set((answers?.answers ?? []).filter((item) => item.answer !== "left").map((item) => item.id));
  const rechecks = (previous?.open ?? []).map((item) => item.finding.id).filter((id) => asked.has(id));
  return { files, rest: ["guarantees", "end", ...targets, ...rechecks] };
}

/** How many of the files given to the session are not reviewed in its file; all of them when there is no file. */
export function unreadCount(given: Left, review: Review | null): number {
  const read = new Set((review?.files ?? []).filter((file) => file.read === "reviewed").map((file) => file.path));
  return given.files.filter((path) => !read.has(path)).length;
}

/** Whether an attempt with a file that `examine` accepts gave it: it answers something that it was given. */
export function gives(state: SessionState, given: Left, review: Review): boolean {
  if (!GIVING.has(state)) return false;
  const answered = new Set([...review.test_proofs.map((proof) => proof.target), ...(review.rechecks ?? []).map((recheck) => recheck.id)]);
  const answers = (item: string): boolean => {
    if (item === "end") return state === "finished";
    return item === "guarantees" ? review.guarantees.length > 0 : answered.has(item);
  };
  return unreadCount(given, review) < given.files.length || given.rest.some(answers);
}

/** `start.json` of a session that continues: a file read before says so, and guarantees that are not left are there. */
export function continuedStart(start: Review, joined: Review | null, left: Left): Review {
  const read = new Set((joined?.files ?? []).filter((file) => file.read === "reviewed").map((file) => file.path));
  const guarantees = left.rest.includes("guarantees") ? start.guarantees : (joined?.guarantees ?? start.guarantees);
  return { ...start, guarantees, files: start.files.map((file) => (read.has(file.path) ? { ...file, why: "read by an earlier session" } : file)) };
}

/** What a run that stopped does: a record only when a limit stopped it, a file was given and a file is left. */
export function recordsAfterStop(attempts: readonly Attempt[]): boolean {
  const last = attempts.at(-1);
  if (last === undefined || last.state === "declined" || last.state === "failed") return false;
  if (last.state === "finished" && !last.gave) return false;
  return attempts.some((attempt) => attempt.gave) && last.left.files.length > 0;
}

/** The objects of the fixed set, from `git rev-list --objects`, without the empty file and the empty tree. */
export function setObjects(listed: string): ReadonlySet<string> {
  const ids = listed.split("\n").map((line) => line.split(" ")[0] ?? "");
  return new Set(ids.filter((id) => id !== "" && !EMPTY_OBJECTS.has(id)));
}

export interface CloneFacts {
  readonly refs: number;
  readonly remotes: number;
  readonly alternates: boolean;
  readonly objects: readonly string[];
}

/** Why a clone may not be given to a session, else `undefined`. */
export function cloneFault(clone: CloneFacts, forbidden: ReadonlySet<string>): { readonly code: string; readonly message: string } | undefined {
  if (clone.objects.some((id) => forbidden.has(id))) return { code: "REVIEW_SET_PRESENT", message: "the clone of the session has an object of the branch `review-set`" };
  if (clone.refs > 0 || clone.remotes > 0 || clone.alternates) return { code: "REVIEW_CLONE", message: "the clone of the session has a ref, a remote or an alternate store" };
  return undefined;
}

/** The files that a TypeScript file of the kernel imports when it runs, as paths from the source folder. */
export function valueImports(file: string, text: string): readonly string[] {
  return [...text.matchAll(VALUE_IMPORT)].map((match) => posix.join(posix.dirname(file), match[1] ?? ""));
}

/** The requests of which the change touches a file. */
export function changedRequests(paths: readonly string[]): readonly string[] {
  return [...new Set(paths.flatMap((path) => /^\.factory\/requests\/(REQ-\d+)\//.exec(path)?.[1] ?? []))];
}

/** What git can be asked for: no NUL, and not longer than a path can be. */
const isPath = (text: string): boolean => text.length <= PATH_MOST && !text.includes("\0");

function isGateRecord(value: unknown): value is GateRecord {
  if (typeof value !== "object" || value === null) return false;
  const { at, stage, target, fingerprints } = value as Partial<Record<keyof GateRecord, unknown>>;
  if ([at, stage, target].some((item) => typeof item !== "string")) return false;
  if (typeof fingerprints !== "object" || fingerprints === null || Array.isArray(fingerprints)) return false;
  return Object.entries(fingerprints).every(([path, print]) => isPath(path) && typeof print === "string");
}

/** The gate records of a text that comes from the change; `undefined` when one line is not a gate record. */
export function gateRecords(text: string): readonly GateRecord[] | undefined {
  try {
    const records = parseJsonLines<unknown>(text, { strict: true });
    return records.every(isGateRecord) ? records : undefined;
  } catch {
    return undefined;
  }
}

/** The last gate record of each stage and target of the changed requests. */
export function lastGates(records: readonly GateRecord[], requests: readonly string[]): readonly GateRecord[] {
  const last = new Map<string, GateRecord>();
  for (const record of records) {
    if (requests.includes(record.target.split("/")[0] ?? "")) last.set(`${record.stage} ${record.target}`, record);
  }
  return [...last.values()];
}

/** The gate records that are for an older text than `texts`, the files of the head. */
export function gateState(gates: readonly GateRecord[], texts: ReadonlyMap<string, string>): string {
  const older = gates.flatMap((record) => {
    const changed = Object.entries(record.fingerprints).filter(([path, print]) => {
      const text = texts.get(path);
      return text === undefined || specFingerprint(text) !== print;
    });
    if (changed.length === 0) return [];
    return [`The gate ${record.stage} of ${record.target} (${record.at}) is for an older text of ${changed.map(([path]) => path).join(", ")}.`];
  });
  const found = older.length === 0 ? ["No gate record of a changed request is for an older text."] : older;
  return [...found, "A gate to run again after a push is a normal state of the records, not a defect."].join("\n");
}

export type Fact =
  | { readonly name: string; readonly command: string; readonly at: string; readonly value: string }
  | { readonly name: string; readonly command: string; readonly at: string; readonly value: null; readonly absent: string };

export interface Collected {
  readonly name: string;
  readonly command: string;
  readonly at: string;
  readonly result: { readonly value: string } | { readonly absent: string };
}

/** The facts file, with every text through `mask`. */
export function factsText(collected: readonly Collected[], mask: (text: string) => string): string {
  const cut = (text: string, most: number): string => Array.from(mask(text)).slice(0, most).join("");
  const facts = collected.map(({ name, command, at, result }): Fact => {
    const head = { name, command: mask(command), at };
    return "value" in result ? { ...head, value: cut(result.value, VALUE_MOST) } : { ...head, value: null, absent: cut(result.absent, ABSENT_MOST) };
  });
  return `${JSON.stringify({ format: 1, facts }, null, 2)}\n`;
}
