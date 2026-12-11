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
    .filter((path) => !writable.some((glob) => path === glob || matchesWritable(path, glob)))
    .sort();
}

/** Whether `path` is `glob` or matches it: `**` crosses folders, `*` and `?` stay in one segment; dot segments match like any other. */
export function matchesWritable(path: string, glob: string): boolean {
  if (path === glob) return true;
  let source = "";
  for (let index = 0; index < glob.length; index += 1) {
    const char = glob.charAt(index);
    if (char === "*" && glob.charAt(index + 1) === "*") {
      const slash = glob.charAt(index + 2) === "/";
      source += slash ? "(?:.*/)?" : ".*";
      index += slash ? 2 : 1;
    } else if (char === "*") source += "[^/]*";
    else if (char === "?") source += "[^/]";
    else source += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${source}$`).test(path);
}
