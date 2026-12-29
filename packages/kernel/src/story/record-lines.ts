import { createHash } from "node:crypto";

/** The decisions on the lines of a record file (REQ-074/S-5); no I/O. */

const HASH_CHARS = 22;
/** Longer than a cut takes, and shorter than a writer waits. */
const HEAL_LOCK_STALE_MS = 3000;

/** Whether a text is a JSON object, the only thing a record can be. */
export function isRecordText(text: string): boolean {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value);
  } catch {
    return false;
  }
}

/** Whether the text after the last newline is what a cut write left. */
export function isTorn(tail: string): boolean {
  return tail.trim() !== "" && !isRecordText(tail);
}

/** Whether a file was not written between two looks. */
export function unchanged(before: { readonly size: number; readonly mtimeMs: number }, after: { readonly size: number; readonly mtimeMs: number }): boolean {
  return before.size === after.size && before.mtimeMs === after.mtimeMs;
}

export function staleHealLock(modifiedAt: number, now: number): boolean {
  return now - modifiedAt > HEAL_LOCK_STALE_MS;
}

/** The number of the torn line of a text, when it has one. */
export function tornLineNumber(text: string): number | undefined {
  const lines = text.split("\n");
  return isTorn(lines.at(-1) ?? "") ? lines.length : undefined;
}

/** A hash of each record line, blank and torn lines left out. */
export function lineHashes(text: string): string[] {
  const lines = text.split("\n");
  if (isTorn(lines.at(-1) ?? "")) lines.pop();
  return lines.filter((line) => line.trim() !== "").map((line) => createHash("sha256").update(line).digest("base64").slice(0, HASH_CHARS));
}

/** How many remembered lines are not in the file any more, in any order. */
export function missingLines(remembered: readonly string[], current: readonly string[]): number {
  const left = new Map<string, number>();
  for (const hash of current) left.set(hash, (left.get(hash) ?? 0) + 1);
  let missing = 0;
  for (const hash of remembered) {
    const count = left.get(hash) ?? 0;
    if (count === 0) missing += 1;
    else left.set(hash, count - 1);
  }
  return missing;
}

/** The remembered lines of each record file. */
export type SeenLines = Readonly<Record<string, readonly string[]>>;

export function seenText(files: SeenLines): string {
  return `${JSON.stringify({ format: 1, files })}\n`;
}

export function parseSeen(text: string): SeenLines | undefined {
  if (!isRecordText(text)) return undefined;
  const { format, files } = JSON.parse(text) as { readonly format?: unknown; readonly files?: unknown };
  if (format !== 1 || typeof files !== "object" || files === null || Array.isArray(files)) return undefined;
  const valid = Object.values(files).every((hashes) => Array.isArray(hashes) && hashes.every((hash) => typeof hash === "string"));
  return valid ? (files as SeenLines) : undefined;
}

/** The repository of a record file: the folder that holds its `.factory`, else its own folder. */
export function recordRoot(path: string, folder: string): string {
  const at = path.lastIndexOf("/.factory/");
  return at === -1 ? folder : path.slice(0, at);
}
