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

/** The state files whose local text does not extend the target's: records keep the target's as a prefix, checklists are equal (REQ-006/S-7). Pure. */
export function planSync(input: SyncInput): Problem[] {
  const problems: Problem[] = [];
  for (const [path, text] of Object.entries(input.local)) {
    const remote = input.remote[path];
    if (remote === undefined) continue;
    const fine = path.endsWith(".jsonl") ? text.startsWith(remote) : text === remote;
    if (!fine) problems.push({ ...problem("STATE_DIVERGED", `${path} differs from the target in a way that is not "local has more"`, 1), path });
  }
  return problems;
}
