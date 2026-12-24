import type { Problem } from "@factory/kernel/src/spec/read.ts";

export interface EntryFacts {
  readonly path: string;
  readonly kind: "socket" | "file" | "link" | "other";
  readonly mode: number;
  /** The number of names. */
  readonly links: number;
}

/** The longest path of a Unix socket that macOS takes. */
const MAXIMUM_PATH_BYTES = 103;

function problem(code: string, message: string, path: string): Problem {
  return { code, message, line: 1, path };
}

export function socketPathProblems(path: string): Problem[] {
  if (Buffer.byteLength(path) <= MAXIMUM_PATH_BYTES) return [];
  return [problem("SOCKET_PATH_LONG", `${path} is over ${String(MAXIMUM_PATH_BYTES)} bytes`, path)];
}

export function socketEntryProblems(entry: EntryFacts | null): Problem[] {
  if (entry === null || entry.kind === "socket") return [];
  return [problem("SOCKET_PATH_OCCUPIED", `${entry.path} exists and is not a socket`, entry.path)];
}

export function lockProblems(entry: EntryFacts | null): Problem[] {
  if (entry === null || (entry.kind === "file" && entry.links === 1 && (entry.mode & 0o077) === 0)) return [];
  return [problem("LOCK_UNSAFE", `${entry.path} is not a private regular file with one name`, entry.path)];
}

export function listenProblem(errorCode: string, path: string): Problem {
  return problem("SOCKET_LISTEN_FAILED", `listening on ${path} failed with ${errorCode}`, path);
}
