/** How long a lease lives without being touched. */
export const LEASE_TTL_MS = 120_000;
/** The period at which a running scheduler renews its lease. */
export const LEASE_RENEW_MS = 30_000;
/** A `takeover` file older than this is a crash, not a takeover in progress. */
export const TAKEOVER_STALE_MS = 10_000;

export interface Lease {
  readonly format: 1;
  readonly token: string;
  readonly pid: number;
  readonly host: string;
  readonly startedAt: string;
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
  const { token, pid, host, startedAt } = value;
  if (typeof token !== "string" || !TOKEN.test(token)) return undefined;
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return undefined;
  if (typeof host !== "string" || host === "") return undefined;
  if (typeof startedAt !== "string" || !ISO_TIME.test(startedAt) || Number.isNaN(Date.parse(startedAt))) return undefined;
  return { format: 1, token, pid, host, startedAt };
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
}): LeaseState {
  const age = Math.max(0, input.now - input.modifiedAt);
  const fresh = age <= LEASE_TTL_MS;
  if (input.lease === undefined) return fresh ? "starting" : "stale";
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
