import { createHash } from "node:crypto";

/** The lock files are of the git checkout, what a mark tells of is of one factory root: the mark carries its root. */
export function markName(realRoot: string, name: string): string {
  return `${name}-${createHash("sha256").update(realRoot).digest("hex").slice(0, 12)}.mark`;
}

/** The process ID an engine mark holds; undefined for any other text. */
export function markedPid(text: string): number | undefined {
  const pid = Number(text);
  // signal 0 to a pid of 0 or less would ask about a process group
  return Number.isSafeInteger(pid) && pid > 0 ? pid : undefined;
}
