import type { ProcessFact } from "./live-run.ts";

/** How long a lease lives without being touched. */
export const LEASE_TTL_MS = 120_000;
/** The period at which a running scheduler renews its lease. */
export const LEASE_RENEW_MS = 30_000;
/** A `takeover` file older than this is a crash, not a takeover in progress. */
export const TAKEOVER_STALE_MS = 10_000;
/** A `takeover` file moved aside and left by a crash is removed once it is this old. */
export const MOVED_TAKEOVER_STALE_MS = 86_400_000;

export interface Lease {
  readonly format: 1;
  readonly token: string;
  readonly pid: number;
  readonly host: string;
  readonly startedAt: string;
  /** The start time of the holder as the process table gives it; absent from an older `fx`. */
  readonly start?: string;
}

/** What a `takeover` file says of its writer. */
export interface Writer {
  readonly pid: number;
  readonly start?: string;
}

export type LeaseState = "live" | "stale" | "starting";

export type EntryKind = "file" | "directory" | "link" | "other";

export interface FolderEntry {
  readonly kind: EntryKind;
  readonly uid: number;
  readonly mode: number;
}

export interface FileEntry {
  readonly kind: EntryKind;
  readonly nlink: number;
  readonly uid: number;
  readonly dev: number;
  readonly ino: number;
}

export interface FileIdentity {
  readonly dev: number;
  readonly ino: number;
}

export type FolderVerdict = "ok" | "link" | "not-directory" | "foreign-owner" | "writable";

export type FileVerdict = "ok" | "not-regular" | "foreign-owner" | "linked" | "replaced";

const TOKEN = /^[0-9a-f]{32}$/;
const GROUP_OR_OTHER_WRITE = 0o022;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The lease file's text as a lease; `undefined` for anything that is not one. */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

export function parseLease(text: string): Lease | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(value) || value["format"] !== 1) return undefined;
  const { token, pid, host, startedAt, start } = value;
  if (typeof token !== "string" || !TOKEN.test(token)) return undefined;
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return undefined;
  if (typeof host !== "string" || host === "") return undefined;
  if (typeof startedAt !== "string" || !ISO_TIME.test(startedAt) || Number.isNaN(Date.parse(startedAt))) return undefined;
  if (start !== undefined && (typeof start !== "string" || start === "")) return undefined;
  return { format: 1, token, pid, host, startedAt, ...(start === undefined ? {} : { start }) };
}

/** The writer a `takeover` file names; `undefined` for the empty file of an older `fx` or of a write in progress. */
export function parseWriter(text: string): Writer | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(value)) return undefined;
  const { pid, start } = value;
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return undefined;
  return typeof start === "string" && start !== "" ? { pid, start } : { pid };
}

/** True when the holder that started at `start` is gone: no such pid, or the pid has another start time. Without a start time, unknown. */
export function holderGone(start: string | undefined, fact: ProcessFact): boolean {
  if (start === undefined) return false;
  return !fact.exists || (fact.start !== null && fact.start !== start);
}

/**
 * A holder with a start time is proved by it, whatever `known` says of its command line, which names the path `fx` was
 * reached by; without one, `known` alone decides.
 */
export function holderLives(start: string | undefined, fact: ProcessFact | undefined, known: boolean, answers: boolean): boolean {
  if (start === undefined || fact === undefined) return known;
  return (known || answers) && !holderGone(start, fact);
}

/** A writer that names a pid no process has is dead, with or without a start time. */
export function writerDead(writer: Writer, fact: ProcessFact): boolean {
  return !fact.exists || holderGone(writer.start, fact);
}

/** False when the owner is known dead; the pid of another machine cannot be probed, so its owner is judged alive. */
export function ownerAlive(input: {
  readonly lease: Lease;
  readonly host: string;
  readonly probe: (pid: number) => boolean;
}): boolean {
  if (input.lease.host !== input.host) return true;
  return input.probe(input.lease.pid);
}

/** A lease that does not parse is `starting` for the TTL (being written, or of a newer format), then `stale`. */
export function leaseVerdict(input: {
  readonly lease: Lease | undefined;
  readonly modifiedAt: number;
  readonly now: number;
  readonly alive: boolean;
  /** This host, and what the process table says of the lease's pid; read only for a lease with a start time. */
  readonly host?: string;
  readonly fact?: ProcessFact | undefined;
}): LeaseState {
  const age = Math.max(0, input.now - input.modifiedAt);
  const fresh = age <= LEASE_TTL_MS;
  if (input.lease === undefined) return fresh ? "starting" : "stale";
  const { start, host } = input.lease;
  if (start !== undefined && input.fact !== undefined) {
    if (input.fact.exists && !holderGone(start, input.fact)) return "live";
    // A Mac can change its host name, so only a lease of this host name is proved dead by this table.
    if (host === input.host) return "stale";
  }
  return input.alive && fresh ? "live" : "stale";
}

/** The verdict on the `lstat` of `.fx` or `.fx/scheduler`. */
export function folderVerdict(entry: FolderEntry, ownerUid: number): FolderVerdict {
  if (entry.kind === "link") return "link";
  if (entry.kind !== "directory") return "not-directory";
  if (entry.uid !== ownerUid) return "foreign-owner";
  if ((entry.mode & GROUP_OR_OTHER_WRITE) !== 0) return "writable";
  return "ok";
}

/** The verdict on the `lstat` or `fstat` of a file; the one place that says whether two paths are the same file. */
export function fileVerdict(entry: FileEntry, ownerUid: number, expected?: FileIdentity): FileVerdict {
  if (entry.kind !== "file") return "not-regular";
  if (entry.uid !== ownerUid) return "foreign-owner";
  if (entry.nlink !== 1) return "linked";
  if (expected !== undefined && (expected.dev !== entry.dev || expected.ino !== entry.ino)) return "replaced";
  return "ok";
}

/** True when a `takeover` file has lived longer than a takeover can take. */
export function takeoverStale(modifiedAt: number, now: number): boolean {
  return now - modifiedAt > TAKEOVER_STALE_MS;
}
