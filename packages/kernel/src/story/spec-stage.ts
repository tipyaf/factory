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
  /** The agent's file names; the spec writer's when absent. */
  readonly policy?: StagePolicy;
}

export interface Classified {
  readonly accepted: readonly WalkEntry[];
  readonly problems: readonly Problem[];
}

/** The paths that match none of the writable paths, sorted; decided from names alone. */
export function pathsOutsideWritable(paths: readonly string[], writable: readonly string[]): string[] {
  return paths.filter((path) => !writable.some((glob) => matchesWritable(path, glob))).sort();
}

/** What an agent may leave in the request folder, and how its refusals are named. */
export interface StagePolicy {
  /** The agent's name in messages. */
  readonly label: string;
  /** The prefix of the problem codes. */
  readonly code: string;
  /** True for a file the agent may leave; `path` is relative to the request folder. */
  readonly accepts: (path: string) => boolean;
}

export const SPEC_WRITER_POLICY: StagePolicy = {
  label: "spec writer",
  code: "SPEC_WRITE",
  accepts: (path) => path === "request.md" || path === "checklists/specs.yaml" || /^stories\/[^/]*\.md$/.test(path) || /^checklists\/specs-S-[^/]*\.yaml$/.test(path),
};

export const ARCHITECT_POLICY: StagePolicy = {
  label: "architect",
  code: "ARCH_WRITE",
  accepts: (path) => path === "request.md" || path === "architecture.md" || path === "checklists/architecture.yaml" || /^adr\/P-[^/]*\.md$/.test(path),
};

/** Which entries of the request folder are accepted, and which are refused by name or by nature. */
export function classifyEntries(input: ClassifyInput): Classified {
  const policy = input.policy ?? SPEC_WRITER_POLICY;
  const base = `.factory/requests/${input.request}/`;
  const tracked = new Set(input.tracked);
  const accepted: WalkEntry[] = [];
  const problems: Problem[] = [];
  for (const entry of input.entries) {
    const regular = entry.kind === "directory" || (entry.kind === "file" && entry.nlink === 1);
    if (!regular) {
      problems.push(problem(`${policy.code}_COPY_UNSAFE`, `${entry.path} is not a regular file of the request folder (link, hard link or other)`, 1));
    } else if (entry.kind === "directory") accepted.push(entry);
    else if (entry.path.startsWith(base) && policy.accepts(entry.path.slice(base.length))) accepted.push(entry);
    else if (!tracked.has(entry.path)) problems.push(problem(`${policy.code}_SCOPE`, `${entry.path} is not one of the ${policy.label}'s writable paths`, 1));
  }
  return { accepted, problems };
}

/** Whether the file opened is the file the walk saw, still a regular file with one link. */
export function sameFile(seen: WalkEntry, opened: WalkEntry): boolean {
  return opened.kind === "file" && opened.nlink === 1 && seen.dev === opened.dev && seen.ino === opened.ino && seen.size === opened.size && seen.mtimeMs === opened.mtimeMs;
}
