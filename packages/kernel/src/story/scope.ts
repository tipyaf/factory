import { matchesGlob } from "node:path";

export interface ScopeInput {
  /** Fingerprint of each changed file of the worktree before the run. */
  readonly before: Readonly<Record<string, string>>;
  /** The same after the run. */
  readonly after: Readonly<Record<string, string>>;
  /** Writable paths of the run, each a path or a glob, relative to the worktree. */
  readonly writable: readonly string[];
}

/** The paths the run added, changed or removed that match no writable path, sorted (REQ-015/S-4). */
export function outOfScope(input: ScopeInput): string[] {
  const { before, after, writable } = input;
  const paths = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...paths]
    .filter((path) => before[path] !== after[path])
    .filter((path) => !writable.some((glob) => path === glob || matchesGlob(path, glob)))
    .sort();
}
