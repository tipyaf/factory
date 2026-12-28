import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";

const RECORDS = /^\.factory\/state\/[^/]+\.jsonl$/;
const CHECKLIST = /^\.factory\/requests\/[^/]+\/checklists\/(?:build-S-[^/]+|acceptance)\.yaml$/;

/** True for a records file of `.factory/state/`. Pure. */
export function isRecordFile(path: string): boolean {
  return RECORDS.test(path);
}

/** True for the state files `fx state sync` keeps: the records of `.factory/state/` and the `build` checklists (REQ-006/S-7). Pure. */
export function isStateFile(path: string): boolean {
  return RECORDS.test(path) || CHECKLIST.test(path);
}

export interface SyncInput {
  /** Each state file of the main checkout → its text. */
  readonly local: Readonly<Record<string, string>>;
  /** The same paths → the target's text, `undefined` when absent there. */
  readonly remote: Readonly<Record<string, string | undefined>>;
}

function lines(text: string): string[] {
  return text.split("\n").filter((line) => line.trim() !== "");
}

function timeOf(line: string): string | undefined {
  try {
    const value: unknown = JSON.parse(line);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
    const at = (value as { at?: unknown }).at;
    return typeof at === "string" ? at : undefined;
  } catch {
    return undefined;
  }
}

/** The local lines of a records text that the target's text lacks (REQ-020/S-4). Pure. */
export function localOnlyRecords(local: string, remote: string): string[] {
  const theirs = new Set(lines(remote));
  return [...new Set(lines(local))].filter((line) => !theirs.has(line));
}

/** `text` followed by the lines of `other` that it lacks and `ignored` does not hold, each once, in their order (REQ-074/S-6). Pure. */
export function withMissingLines(text: string, other: string, ignored = ""): string {
  const known = new Set([...lines(text), ...lines(ignored)]);
  const added = [...new Set(lines(other))].filter((line) => !known.has(line));
  if (added.length === 0) return text;
  const start = text === "" || text.endsWith("\n") ? text : `${text}\n`;
  return start + added.map((line) => `${line}\n`).join("");
}

/** The union of two records texts: the target's bytes, then the lines only the local one has. `undefined` when a line is not a JSON object with a string `at` (REQ-020/S-4, REQ-074/S-6). Pure. */
export function mergeRecords(local: string, remote: string): string | undefined {
  if ([...lines(remote), ...lines(local)].some((line) => timeOf(line) === undefined)) return undefined;
  return withMissingLines(remote, local);
}

export interface RecordsMerge {
  readonly path: string;
  readonly local: number;
  readonly text: string;
}

/** The records files to merge: neither text extends the other and the union exists; with the merged text and the count of local lines the target lacks (REQ-020/S-4). Pure. */
export function mergedRecords(local: Readonly<Record<string, string>>, remote: Readonly<Record<string, string | undefined>>): RecordsMerge[] {
  const merges: RecordsMerge[] = [];
  for (const [path, text] of Object.entries(local)) {
    const theirs = remote[path];
    if (theirs === undefined || !path.endsWith(".jsonl") || text.startsWith(theirs) || theirs.startsWith(text)) continue;
    const union = mergeRecords(text, theirs);
    if (union !== undefined) merges.push({ path, local: localOnlyRecords(text, theirs).length, text: union });
  }
  return merges;
}

/** The state files whose local text and the target's do not agree: records need one text to be a prefix of the other or a merge, checklists are equal (REQ-006/S-7, REQ-016/S-3, REQ-020/S-4). Pure. */
export function planSync(input: SyncInput): Problem[] {
  const problems: Problem[] = [];
  for (const [path, text] of Object.entries(input.local)) {
    const remote = input.remote[path];
    if (remote === undefined) continue;
    const fine = path.endsWith(".jsonl") ? text.startsWith(remote) || remote.startsWith(text) || mergeRecords(text, remote) !== undefined : text === remote;
    if (!fine) problems.push({ ...problem("STATE_DIVERGED", `${path} differs from the target in a way that is not "local has more"`, 1), path });
  }
  return problems;
}

export interface DirtyInput {
  /** The changed files of the main checkout, state files included. */
  readonly changed: readonly string[];
  /** Each changed path → its local text, `undefined` when deleted. */
  readonly local: Readonly<Record<string, string | undefined>>;
  /** The same paths → the target's text, `undefined` when absent there. */
  readonly remote: Readonly<Record<string, string | undefined>>;
  /** The same paths → the text of `HEAD`; without it no spec file is excused. */
  readonly head?: Readonly<Record<string, string | undefined>>;
}

/** A spec file that is not committed and that the move does not change: it stays as it is (REQ-074/S-6). Pure. */
export function specStays(path: string, local: string | undefined, head: string | undefined, remote: string | undefined): boolean {
  return path.startsWith(".factory/requests/") && local !== undefined && head === remote;
}

/**
 * `SYNC_DIRTY` for each changed file that is not a state file and whose text differs from the target's or is absent there (REQ-016/S-3).
 * The kernel's own runtime folder `.fx/` is no change of the person's: every guarded command registers itself there (REQ-033/S-6). Pure.
 */
export function syncDirty(input: DirtyInput): Problem[] {
  return input.changed
    .filter((path) => !isStateFile(path) && !path.startsWith(".fx/"))
    .filter((path) => input.local[path] === undefined || input.local[path] !== input.remote[path])
    .filter((path) => input.head === undefined || !specStays(path, input.local[path], input.head[path], input.remote[path]))
    .map((path) => ({ ...problem("SYNC_DIRTY", `${path} has uncommitted changes`, 1), path }));
}

/** Paths whose local text must be written back after the fast-forward: the target lacks the file or does not extend its text. */
export function syncRestored(local: Readonly<Record<string, string>>, remote: Readonly<Record<string, string | undefined>>): string[] {
  return Object.entries(local)
    .filter(([path, text]) => {
      const theirs = remote[path];
      return theirs === undefined || !theirs.startsWith(text);
    })
    .map(([path]) => path)
    .sort();
}

const LOCKFILES: ReadonlySet<string> = new Set(["pnpm-lock.yaml", "package-lock.json", "yarn.lock"]);

/** Whether `changed` holds a file of the kernel in `folder` (relative to the checkout), or a lockfile above it (REQ-074/S-6). Pure. */
export function changesKernel(changed: readonly string[], folder: string): boolean {
  const inside = folder === "" ? "" : `${folder}/`;
  return changed.some((path) => {
    if (path.startsWith(inside)) return true;
    const cut = path.lastIndexOf("/");
    return LOCKFILES.has(path.slice(cut + 1)) && inside.startsWith(path.slice(0, cut + 1));
  });
}
