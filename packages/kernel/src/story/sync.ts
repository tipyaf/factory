import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";

const RECORDS = /^\.factory\/state\/[^/]+\.jsonl$/;
const CHECKLIST = /^\.factory\/requests\/[^/]+\/checklists\/build-S-[^/]+\.yaml$/;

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

/** The state files whose local text and the target's do not agree: records need one text to be a prefix of the other, checklists are equal (REQ-006/S-7, REQ-016/S-3). Pure. */
export function planSync(input: SyncInput): Problem[] {
  const problems: Problem[] = [];
  for (const [path, text] of Object.entries(input.local)) {
    const remote = input.remote[path];
    if (remote === undefined) continue;
    const fine = path.endsWith(".jsonl") ? text.startsWith(remote) || remote.startsWith(text) : text === remote;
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
}

/** `SYNC_DIRTY` for each changed file that is not a state file and whose text differs from the target's or is absent there (REQ-016/S-3). Pure. */
export function syncDirty(input: DirtyInput): Problem[] {
  return input.changed
    .filter((path) => !isStateFile(path))
    .filter((path) => input.local[path] === undefined || input.local[path] !== input.remote[path])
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
