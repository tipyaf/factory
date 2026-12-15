import type { Problem } from "../spec/read.ts";
import { problem } from "../spec/common.ts";
import { matchesWritable } from "./scope.ts";

/** What the walk saw of one entry of the request folder; `path` is relative to the repository root. */
export interface WalkEntry {
  readonly path: string;
  readonly kind: "file" | "directory" | "link" | "other";
  readonly nlink: number;
  readonly dev: number;
  readonly ino: number;
  readonly size: number;
  readonly mtimeMs: number;
}

export interface ClassifyInput {
  readonly request: string;
  readonly entries: readonly WalkEntry[];
  /** The paths of the request folder at the branch's tip. */
  readonly tracked: readonly string[];
}

export interface Classified {
  readonly accepted: readonly WalkEntry[];
  readonly problems: readonly Problem[];
}

/** The paths that match none of the writable paths, sorted; decided from names alone. */
export function pathsOutsideWritable(paths: readonly string[], writable: readonly string[]): string[] {
  return paths.filter((path) => !writable.some((glob) => matchesWritable(path, glob))).sort();
}

function writableOf(request: string): string[] {
  const base = `.factory/requests/${request}`;
  return [`${base}/request.md`, `${base}/stories/*.md`, `${base}/checklists/specs-S-*.yaml`, `${base}/checklists/specs.yaml`];
}

/** Which entries of the request folder are accepted, and which are refused by name or by nature. */
export function classifyEntries(input: ClassifyInput): Classified {
  const writable = writableOf(input.request);
  const tracked = new Set(input.tracked);
  const accepted: WalkEntry[] = [];
  const problems: Problem[] = [];
  for (const entry of input.entries) {
    const regular = entry.kind === "directory" || (entry.kind === "file" && entry.nlink === 1);
    if (!regular) {
      problems.push(problem("SPEC_WRITE_COPY_UNSAFE", `${entry.path} is not a regular file of the request folder (link, hard link or other)`, 1));
    } else if (entry.kind === "directory") accepted.push(entry);
    else if (pathsOutsideWritable([entry.path], writable).length === 0) accepted.push(entry);
    else if (!tracked.has(entry.path)) problems.push(problem("SPEC_WRITE_SCOPE", `${entry.path} is not one of the spec writer's writable paths`, 1));
  }
  return { accepted, problems };
}

/** Whether the file opened is the file the walk saw, still a regular file with one link. */
export function sameFile(seen: WalkEntry, opened: WalkEntry): boolean {
  return opened.kind === "file" && opened.nlink === 1 && seen.dev === opened.dev && seen.ino === opened.ino && seen.size === opened.size && seen.mtimeMs === opened.mtimeMs;
}
