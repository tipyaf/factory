import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { mergeRecords } from "./sync.ts";

/** A record file that both `main` and the integration branch changed, with its two texts. */
export interface BothChanged {
  readonly path: string;
  readonly branch: string;
  readonly main: string;
}

export interface RequestSyncPlan {
  /** Each record file of the merge → its union. */
  readonly writes: Readonly<Record<string, string>>;
  readonly problems: readonly Problem[];
}

/** What the merge of `main` into an integration branch writes, or a conflict for each file that stops it (REQ-074/S-8). Pure. */
export function requestSyncPlan(conflicts: readonly string[], records: readonly BothChanged[]): RequestSyncPlan {
  const writes: Record<string, string> = {};
  const refused = new Set(conflicts);
  for (const { path, branch, main } of records) {
    const union = mergeRecords(branch, main);
    if (union === undefined) refused.add(path);
    else {
      writes[path] = union;
      refused.delete(path);
    }
  }
  const problems = [...refused].sort().map((path) => ({ ...problem("REQUEST_SYNC_CONFLICT", `${path} conflicts between main and the integration branch`, 1), path }));
  return { writes: problems.length > 0 ? {} : writes, problems };
}
