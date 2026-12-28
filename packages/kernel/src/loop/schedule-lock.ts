import { randomBytes } from "node:crypto";
import {
  close,
  constants,
  fstat,
  fsync,
  futimes,
  lstat,
  mkdir,
  open,
  link,
  readdir,
  readFile,
  readlink,
  realpath,
  rename,
  symlink,
  unlink,
  writeFile,
  type Stats,
} from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { processFacts } from "../engine/live-files.ts";
import type { ProcessFact } from "../story/live-run.ts";
import {
  MOVED_TAKEOVER_STALE_MS,
  fileVerdict,
  folderVerdict,
  leaseVerdict,
  ownerAlive,
  parseLease,
  parseWriter,
  takeoverStale,
  writerDead,
  type FileEntry,
  type FileIdentity,
  type FileVerdict,
  type FolderEntry,
  type FolderVerdict,
  type Lease,
  type LeaseState,
  type Writer,
} from "../story/schedule-lease.ts";
import { noFollowAnySupported } from "./spec-stage.ts";

/** macOS 11 and later; `node:fs` does not export it. Declared here as in `spec-stage.ts` (REQ-028/S-7); sharing it is a later cleanup. */
export const O_NOFOLLOW_ANY = 0x20000000;

const CREATE_FLAGS = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | O_NOFOLLOW_ANY;
/** `O_NONBLOCK`: a FIFO swapped in at the path must not hold the open; it has no effect on a regular file. */
const READ_FLAGS = constants.O_RDONLY | O_NOFOLLOW_ANY | constants.O_NONBLOCK;
const PRIVATE_FILE = 0o600;
const PRIVATE_FOLDER = 0o700;
const MAX_ATTEMPTS = 3;
/** An `fx` command that ends removes up to three empty folders one by one, and each removal can make one try fail. */
const FOLDER_TRIES = 5;

const FX = ".fx";
const SCHEDULER = ".fx/scheduler";
const LEASE_FILE = ".fx/scheduler/lease.json";
const TAKEOVER_FILE = ".fx/scheduler/takeover";
const STOP_FILE = ".fx/scheduler/stop";

export const SCHEDULE_PLATFORM = "SCHEDULE_PLATFORM";
export const SCHEDULE_LOCK_HELD = "SCHEDULE_LOCK_HELD";
export const SCHEDULE_LOCK_UNSAFE = "SCHEDULE_LOCK_UNSAFE";
export const SCHEDULE_LOCK_LOST = "SCHEDULE_LOCK_LOST";

const openFd = promisify(open);
const closeFd = promisify(close);
const fstatFd = promisify(fstat);
const fsyncFd = promisify(fsync);
const futimesFd = promisify(futimes);
const lstatPath = promisify(lstat);
const mkdirPath = promisify(mkdir);
const realpathOf = promisify(realpath);
const unlinkPath = promisify(unlink);
const linkPath = promisify(link);
const readFolder = promisify(readdir);
const renamePath = promisify(rename);
const symlinkPath = promisify(symlink);
const readLinkOf = promisify(readlink);
const writeToFd = promisify(writeFile);
const readFromFd = promisify(readFile);

export interface LockProblem {
  readonly code: string;
  /** Relative to the repository root. */
  readonly path: string;
  readonly message: string;
}

export interface LeaseHooks {
  readonly now?: () => number;
  readonly pid?: () => number;
  readonly uid?: () => number;
  readonly host?: () => string;
  readonly isAlive?: (pid: number) => boolean;
  readonly flagSupported?: () => boolean | Promise<boolean>;
  /** Reads the process table once and answers for each pid. */
  readonly facts?: () => Promise<(pid: number) => ProcessFact>;
  /** Called by `acquireLease` after it read a lease and judged it stale, before the takeover. */
  readonly afterLeaseRead?: () => void | Promise<void>;
  /** Called while the `takeover` file is held, before the lease is read again. */
  readonly afterTakeoverLock?: () => void | Promise<void>;
}

/** A lease held by this process; `fd` stays open for its life. */
export interface HeldLease {
  readonly token: string;
  readonly pid: number;
  readonly host: string;
  readonly startedAt: string;
  readonly start?: string;
  readonly path: string;
  readonly fd: number;
  readonly dev: number;
  readonly ino: number;
}

export type AcquireResult =
  | { readonly ok: true; readonly lease: HeldLease }
  | { readonly ok: false; readonly problems: readonly LockProblem[] };

export type LeaseView =
  | { readonly kind: "none" }
  | { readonly kind: "live"; readonly token: string; readonly pid: number; readonly startedAt: string }
  | { readonly kind: "stale" }
  | { readonly kind: "unsafe"; readonly problems: readonly LockProblem[] };

interface Resolved {
  readonly now: () => number;
  readonly pid: () => number;
  readonly uid: () => number;
  readonly host: () => string;
  readonly isAlive: (pid: number) => boolean;
  readonly flagSupported: () => boolean | Promise<boolean>;
  readonly facts: () => Promise<(pid: number) => ProcessFact>;
  readonly afterLeaseRead: () => void | Promise<void>;
  readonly afterTakeoverLock: () => void | Promise<void>;
}

interface Context {
  readonly real: string;
  readonly hooks: Resolved;
  readonly uid: number;
  /** This process as a holder; only `acquireLease` reads its start time. */
  readonly self?: Writer;
}

type Seen =
  | { readonly kind: "missing" }
  | { readonly kind: "refused"; readonly problems: readonly LockProblem[] }
  | { readonly kind: "read"; readonly fd: number; readonly text: string; readonly modifiedAt: number; readonly identity: FileIdentity };

/** The descriptors of the leases this process holds: a closed number may be reused by another file. */
const held = new Map<number, string>();

function resolve(hooks: LeaseHooks): Resolved {
  return {
    now: hooks.now ?? Date.now,
    pid: hooks.pid ?? (() => process.pid),
    uid: hooks.uid ?? (() => process.getuid?.() ?? 0),
    host: hooks.host ?? hostname,
    isAlive: hooks.isAlive ?? processAlive,
    flagSupported: hooks.flagSupported ?? noFollowAnySupported,
    facts: hooks.facts ?? processFacts,
    afterLeaseRead: hooks.afterLeaseRead ?? (() => undefined),
    afterTakeoverLock: hooks.afterTakeoverLock ?? (() => undefined),
  };
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return codeOf(error) !== "ESRCH";
  }
}

function codeOf(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException).code;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function problemAt(code: string, path: string, message: string): LockProblem {
  return { code, path, message };
}

function unsafe(path: string, message: string): LockProblem {
  return problemAt(SCHEDULE_LOCK_UNSAFE, path, message);
}

function platformProblem(): LockProblem {
  return problemAt(
    SCHEDULE_PLATFORM,
    SCHEDULER,
    "this platform cannot open a file without following a link in any component of its path (O_NOFOLLOW_ANY), so the scheduler does not start",
  );
}

function failed(...problems: LockProblem[]): AcquireResult {
  return { ok: false, problems };
}

function entryOf(info: Stats): FolderEntry & FileEntry {
  const kind = info.isFile() ? "file" : info.isDirectory() ? "directory" : info.isSymbolicLink() ? "link" : "other";
  return { kind, uid: info.uid, mode: info.mode & 0o7777, nlink: info.nlink, dev: info.dev, ino: info.ino };
}

function folderRefusal(verdict: Exclude<FolderVerdict, "ok">, rel: string, abs: string): LockProblem {
  const text: Record<Exclude<FolderVerdict, "ok">, string> = {
    link: `${rel} is a link; the scheduler does not follow links`,
    "not-directory": `${rel} is not a folder`,
    "foreign-owner": `${rel} belongs to another user`,
    writable: `${rel} is writable by its group or others; run chmod go-w ${abs}`,
  };
  return unsafe(rel, text[verdict]);
}

function fileRefusal(verdict: Exclude<FileVerdict, "ok">, rel: string): LockProblem {
  const text: Record<Exclude<FileVerdict, "ok">, string> = {
    "not-regular": `${rel} is not a regular file`,
    "foreign-owner": `${rel} belongs to another user`,
    linked: `${rel} has more than one link`,
    replaced: `${rel} was replaced by another file`,
  };
  return unsafe(rel, text[verdict]);
}

function linkRefusal(rel: string): LockProblem {
  return unsafe(rel, `${rel} is a link; the scheduler does not follow links`);
}

async function lstatIfAny(path: string): Promise<Stats | undefined> {
  try {
    return await lstatPath(path);
  } catch (error) {
    if (codeOf(error) === "ENOENT" || codeOf(error) === "ENOTDIR") return undefined;
    throw error;
  }
}

/** Judges `.fx` then `.fx/scheduler`, creating them private when `create`; `missing` when one is absent and not created. */
async function checkFolders(real: string, uid: number, create: boolean): Promise<{ missing: boolean; problems: LockProblem[] }> {
  for (const rel of [FX, SCHEDULER]) {
    const abs = join(real, rel);
    let info = await lstatIfAny(abs);
    if (info === undefined) {
      if (!create) return { missing: true, problems: [] };
      try {
        await mkdirPath(abs, { mode: PRIVATE_FOLDER });
      } catch (error) {
        if (codeOf(error) !== "EEXIST") throw error;
      }
      info = await lstatPath(abs);
    }
    const verdict = folderVerdict(entryOf(info), uid);
    if (verdict !== "ok") return { missing: false, problems: [folderRefusal(verdict, rel, abs)] };
  }
  return { missing: false, problems: [] };
}

/**
 * Runs `work`, which prepares the folders and creates a file in them, again from its start when a folder went away in
 * between: an `fx` command that ends removes the empty folders it created. Any other error, and the last one, is thrown.
 */
export async function retryOnMissingFolder<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await work();
    } catch (error) {
      if (codeOf(error) !== "ENOENT" || attempt === FOLDER_TRIES) throw error;
    }
  }
}

type Prepared =
  | { readonly kind: "ready"; readonly ctx: Context }
  | { readonly kind: "missing" }
  | { readonly kind: "refused"; readonly problems: readonly LockProblem[] };

async function prepare(root: string, hooks: Resolved, create: boolean): Promise<Prepared> {
  const real = await realpathOf(root);
  const uid = hooks.uid();
  const folders = await checkFolders(real, uid, create);
  if (folders.problems.length > 0) return { kind: "refused", problems: folders.problems };
  if (folders.missing) return { kind: "missing" };
  return { kind: "ready", ctx: { real, hooks, uid } };
}

async function closeQuietly(fd: number): Promise<void> {
  try {
    await closeFd(fd);
  } catch {
    // the descriptor is gone either way
  }
}

/** Creates a private file that must not exist; the descriptor, or `undefined` when something is at the path (a link included). */
async function createNew(path: string): Promise<number | undefined> {
  try {
    return await openFd(path, CREATE_FLAGS, PRIVATE_FILE);
  } catch (error) {
    if (codeOf(error) === "EEXIST") return undefined;
    throw error;
  }
}

/** Opens a file read-only without following a link in any component of its path, and judges the descriptor. */
async function readExisting(ctx: Context, rel: string): Promise<Seen> {
  let fd: number;
  try {
    fd = await openFd(join(ctx.real, rel), READ_FLAGS);
  } catch (error) {
    if (codeOf(error) === "ENOENT") return { kind: "missing" };
    if (codeOf(error) === "ELOOP") return { kind: "refused", problems: [linkRefusal(rel)] };
    return { kind: "refused", problems: [unsafe(rel, `${rel} cannot be opened: ${describe(error)}`)] };
  }
  try {
    const info = await fstatFd(fd);
    const verdict = fileVerdict(entryOf(info), ctx.uid);
    if (verdict !== "ok") {
      await closeQuietly(fd);
      return { kind: "refused", problems: [fileRefusal(verdict, rel)] };
    }
    const text = await readFromFd(fd, "utf8");
    return { kind: "read", fd, text, modifiedAt: info.mtimeMs, identity: { dev: info.dev, ino: info.ino } };
  } catch (error) {
    await closeQuietly(fd);
    throw error;
  }
}

interface Judged {
  readonly state: LeaseState;
  readonly lease: Lease | undefined;
}

async function judge(ctx: Context, seen: Extract<Seen, { kind: "read" }>): Promise<Judged> {
  const { hooks } = ctx;
  const lease = parseLease(seen.text);
  const host = hooks.host();
  const alive = lease === undefined || ownerAlive({ lease, host, probe: hooks.isAlive });
  const fact = lease?.start === undefined ? undefined : (await hooks.facts())(lease.pid);
  return { state: leaseVerdict({ lease, modifiedAt: seen.modifiedAt, now: hooks.now(), alive, host, fact }), lease };
}

function heldProblem(judged: Judged): LockProblem {
  if (judged.state === "live" && judged.lease !== undefined) {
    return problemAt(
      SCHEDULE_LOCK_HELD,
      LEASE_FILE,
      `a scheduler is running (pid ${String(judged.lease.pid)}, since ${judged.lease.startedAt})`,
    );
  }
  return problemAt(
    SCHEDULE_LOCK_HELD,
    LEASE_FILE,
    "a scheduler is starting here; its lease expires two minutes after its last change",
  );
}

/** Removes `path` only when it is still the file with this identity; `other` when something else is there. */
async function removeIfSame(path: string, uid: number, expected: FileIdentity): Promise<"removed" | "gone" | "other"> {
  const info = await lstatIfAny(path);
  if (info === undefined) return "gone";
  if (fileVerdict(entryOf(info), uid, expected) !== "ok") return "other";
  try {
    await unlinkPath(path);
  } catch (error) {
    if (codeOf(error) !== "ENOENT") throw error;
    return "gone";
  }
  return "removed";
}

async function touch(fd: number, at: number): Promise<void> {
  await futimesFd(fd, at / 1000, at / 1000);
}

/** Creates the lease; `undefined` when a lease file (or anything) is already at the path. */
async function createLease(ctx: Context): Promise<AcquireResult | undefined> {
  const { hooks, real } = ctx;
  const path = join(real, LEASE_FILE);
  const fd = await createNew(path);
  if (fd === undefined) return undefined;
  let identity: FileIdentity | undefined;
  try {
    const info = await fstatFd(fd);
    identity = { dev: info.dev, ino: info.ino };
    const verdict = fileVerdict(entryOf(info), ctx.uid);
    if (verdict !== "ok") {
      await closeQuietly(fd);
      return failed(fileRefusal(verdict, LEASE_FILE));
    }
    const fields: Lease = {
      format: 1,
      token: randomBytes(16).toString("hex"),
      pid: hooks.pid(),
      host: hooks.host(),
      startedAt: new Date(hooks.now()).toISOString(),
      ...(ctx.self?.start === undefined ? {} : { start: ctx.self.start }),
    };
    await writeToFd(fd, JSON.stringify(fields));
    await fsyncFd(fd);
    await touch(fd, hooks.now());
    await unlinkQuietly(join(real, STOP_FILE));
    held.set(fd, fields.token);
    return { ok: true, lease: { ...fields, path, fd, ...identity } };
  } catch (error) {
    await closeQuietly(fd);
    if (identity !== undefined) await removeIfSame(path, ctx.uid, identity).catch(() => undefined);
    throw error;
  }
}

async function unlinkQuietly(path: string): Promise<void> {
  try {
    await unlinkPath(path);
  } catch (error) {
    if (codeOf(error) !== "ENOENT") throw error;
  }
}

type Lock = { readonly kind: "held"; readonly fd: number; readonly identity: FileIdentity } | { readonly kind: "refused"; readonly problems: readonly LockProblem[] };

function takeoverHeld(): Lock {
  return { kind: "refused", problems: [problemAt(SCHEDULE_LOCK_HELD, TAKEOVER_FILE, "another scheduler is taking over the lease")] };
}

/** Creates the `takeover` file and writes its writer in it; `undefined` when something is already at the path. */
async function createLock(ctx: Context): Promise<Lock | undefined> {
  const fd = await createNew(join(ctx.real, TAKEOVER_FILE));
  if (fd === undefined) return undefined;
  try {
    const info = await fstatFd(fd);
    const verdict = fileVerdict(entryOf(info), ctx.uid);
    if (verdict !== "ok") throw new Error(fileRefusal(verdict, TAKEOVER_FILE).message);
    await writeToFd(fd, JSON.stringify(ctx.self));
    await touch(fd, ctx.hooks.now());
    return { kind: "held", fd, identity: { dev: info.dev, ino: info.ino } };
  } catch (error) {
    await closeQuietly(fd);
    throw error;
  }
}

/**
 * Moves the `takeover` file of a dead writer to a name of its own and deletes it only if it is the file that was judged;
 * another one is put back by a hard link (a link by a new link), which never replaces a file. True when the judged file is gone.
 */
async function clearLock(ctx: Context, judged: Extract<Seen, { kind: "read" }>): Promise<boolean> {
  const path = join(ctx.real, TAKEOVER_FILE);
  const rel = `${TAKEOVER_FILE}.${randomBytes(8).toString("hex")}`;
  const moved = join(ctx.real, rel);
  try {
    await renamePath(path, moved);
  } catch (error) {
    if (codeOf(error) === "ENOENT") return false;
    throw error;
  }
  const again = await readExisting(ctx, rel);
  if (again.kind === "read") {
    await closeQuietly(again.fd);
    if (again.identity.dev === judged.identity.dev && again.identity.ino === judged.identity.ino && again.text === judged.text) {
      await unlinkQuietly(moved);
      return true;
    }
  }
  try {
    // `link` follows a link on macOS: a link is put back by making it again, which replaces nothing either.
    if ((await lstatPath(moved)).isSymbolicLink()) await symlinkPath(await readLinkOf(moved), path);
    else await linkPath(moved, path);
  } catch (error) {
    if (codeOf(error) === "EEXIST") return false;
    throw error;
  }
  await unlinkQuietly(moved);
  return false;
}

/** Removes the moved `takeover` files that a crash left long ago. */
async function sweepMovedLocks(ctx: Context): Promise<void> {
  const folder = join(ctx.real, SCHEDULER);
  for (const name of await readFolder(folder)) {
    if (!name.startsWith("takeover.")) continue;
    const info = await lstatIfAny(join(folder, name));
    if (info !== undefined && ctx.hooks.now() - info.mtimeMs > MOVED_TAKEOVER_STALE_MS) await unlinkQuietly(join(folder, name));
  }
}

/** Creates the `takeover` file; one left by a dead writer is cleared, any other says why this scheduler must wait or stop. */
async function takeLock(ctx: Context): Promise<Lock> {
  const { hooks, real } = ctx;
  const first = await createLock(ctx);
  if (first !== undefined) return first;
  const seen = await readExisting(ctx, TAKEOVER_FILE);
  if (seen.kind === "refused") return seen;
  if (seen.kind === "missing") return takeoverHeld();
  // The descriptor stays open until the file was moved and compared, so that its inode is not given to another file.
  try {
    const writer = parseWriter(seen.text);
    if (writer !== undefined && writerDead(writer, (await hooks.facts())(writer.pid))) {
      return (await clearLock(ctx, seen)) ? ((await createLock(ctx)) ?? takeoverHeld()) : takeoverHeld();
    }
  } finally {
    await closeQuietly(seen.fd);
  }
  if (takeoverStale(seen.modifiedAt, hooks.now())) {
    return { kind: "refused", problems: [unsafe(TAKEOVER_FILE, `delete ${join(real, TAKEOVER_FILE)} once no scheduler runs`)] };
  }
  return takeoverHeld();
}

async function releaseLock(ctx: Context, lock: Extract<Lock, { kind: "held" }>): Promise<void> {
  await closeQuietly(lock.fd);
  await removeIfSame(join(ctx.real, TAKEOVER_FILE), ctx.uid, lock.identity).catch(() => undefined);
}

/** With the `takeover` file held: reads the lease again, removes it only if it is still stale, and creates ours. */
async function takeOver(ctx: Context): Promise<AcquireResult> {
  const lock = await takeLock(ctx);
  if (lock.kind === "refused") return failed(...lock.problems);
  try {
    await sweepMovedLocks(ctx);
    await ctx.hooks.afterTakeoverLock();
    const again = await readExisting(ctx, LEASE_FILE);
    if (again.kind === "refused") return failed(...again.problems);
    if (again.kind === "read") {
      try {
        const judged = await judge(ctx, again);
        if (judged.state !== "stale") return failed(heldProblem(judged));
        const removed = await removeIfSame(join(ctx.real, LEASE_FILE), ctx.uid, again.identity);
        if (removed === "other") return failed(fileRefusal("replaced", LEASE_FILE));
      } finally {
        await closeQuietly(again.fd);
      }
    }
    const created = await createLease(ctx);
    return created ?? failed(problemAt(SCHEDULE_LOCK_HELD, LEASE_FILE, "another scheduler started in between"));
  } finally {
    await releaseLock(ctx, lock);
  }
}

/** Takes the lease of this repository: one scheduler per repository. */
export async function acquireLease(root: string, hooks: LeaseHooks = {}): Promise<AcquireResult> {
  const resolved = resolve(hooks);
  if (!(await resolved.flagSupported())) return failed(platformProblem());
  try {
    const pid = resolved.pid();
    const { start } = (await resolved.facts())(pid);
    const self: Writer = start === null ? { pid } : { pid, start };
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const { prepared, created } = await retryOnMissingFolder(async () => {
        const folders = await prepare(root, resolved, true);
        return { prepared: folders, created: folders.kind === "ready" ? await createLease({ ...folders.ctx, self }) : undefined };
      });
      if (prepared.kind === "refused") return failed(...prepared.problems);
      if (prepared.kind === "missing") return failed(unsafe(SCHEDULER, `${SCHEDULER} is missing`));
      if (created !== undefined) return created;
      const ctx: Context = { ...prepared.ctx, self };
      const seen = await readExisting(ctx, LEASE_FILE);
      if (seen.kind === "missing") continue;
      if (seen.kind === "refused") return failed(...seen.problems);
      await closeQuietly(seen.fd);
      const judged = await judge(ctx, seen);
      if (judged.state !== "stale") return failed(heldProblem(judged));
      await resolved.afterLeaseRead();
      return await takeOver(ctx);
    }
    return failed(problemAt(SCHEDULE_LOCK_HELD, LEASE_FILE, "the lease keeps changing; try again"));
  } catch (error) {
    return failed(unsafe(LEASE_FILE, `the lease cannot be taken: ${describe(error)}`));
  }
}

/** Touches the lease through its descriptor, then checks that the path still holds it. Empty when the lease is kept. */
export async function renewLease(root: string, lease: HeldLease, hooks: LeaseHooks = {}): Promise<LockProblem[]> {
  const resolved = resolve(hooks);
  const lost = [problemAt(SCHEDULE_LOCK_LOST, LEASE_FILE, "the scheduler's lease was replaced or removed; it stops")];
  if (held.get(lease.fd) !== lease.token) return lost;
  try {
    await touch(lease.fd, resolved.now());
    const own = await fstatFd(lease.fd);
    if (own.nlink !== 1) return lost;
    const real = await realpathOf(root);
    const folders = await checkFolders(real, resolved.uid(), false);
    if (folders.missing || folders.problems.length > 0) return lost;
    const info = await lstatIfAny(join(real, LEASE_FILE));
    if (info === undefined) return lost;
    return fileVerdict(entryOf(info), resolved.uid(), lease) === "ok" ? [] : lost;
  } catch {
    return lost;
  }
}

/** Closes the lease and removes its file when the path still holds it; releasing a lease that is gone is not an error. */
export async function releaseLease(root: string, lease: HeldLease, hooks: LeaseHooks = {}): Promise<LockProblem[]> {
  if (held.get(lease.fd) !== lease.token) return [];
  held.delete(lease.fd);
  const resolved = resolve(hooks);
  try {
    const real = await realpathOf(root);
    await removeIfSame(join(real, LEASE_FILE), resolved.uid(), lease);
    return [];
  } catch (error) {
    return [unsafe(LEASE_FILE, `the lease cannot be removed: ${describe(error)}`)];
  } finally {
    await closeQuietly(lease.fd);
  }
}

function unreadable(): LeaseView {
  return {
    kind: "unsafe",
    problems: [unsafe(LEASE_FILE, "the lease cannot be read safely on this platform (O_NOFOLLOW_ANY)")],
  };
}

/** The read-only view of the lease for the other commands; writes nothing. */
export async function readLease(root: string, hooks: LeaseHooks = {}): Promise<LeaseView> {
  const resolved = resolve(hooks);
  try {
    if (!(await resolved.flagSupported())) {
      const real = await realpathOf(root);
      return (await lstatIfAny(join(real, LEASE_FILE))) === undefined ? { kind: "none" } : unreadable();
    }
    const prepared = await prepare(root, resolved, false);
    if (prepared.kind === "refused") return { kind: "unsafe", problems: prepared.problems };
    if (prepared.kind === "missing") return { kind: "none" };
    const seen = await readExisting(prepared.ctx, LEASE_FILE);
    if (seen.kind === "missing") return { kind: "none" };
    if (seen.kind === "refused") return { kind: "unsafe", problems: seen.problems };
    await closeQuietly(seen.fd);
    const judged = await judge(prepared.ctx, seen);
    if (judged.state === "stale") return { kind: "stale" };
    if (judged.state === "live" && judged.lease !== undefined) {
      return { kind: "live", token: judged.lease.token, pid: judged.lease.pid, startedAt: judged.lease.startedAt };
    }
    return { kind: "unsafe", problems: [heldProblem(judged)] };
  } catch (error) {
    if (codeOf(error) === "ENOENT" || codeOf(error) === "ENOTDIR") return { kind: "none" };
    return { kind: "unsafe", problems: [unsafe(LEASE_FILE, `the lease cannot be read: ${describe(error)}`)] };
  }
}

/** Asks the scheduler to stop by creating the marker; one that exists (a link included) is already a stop. */
export async function requestStop(root: string, hooks: LeaseHooks = {}): Promise<LockProblem[]> {
  const resolved = resolve(hooks);
  if (!(await resolved.flagSupported())) return [platformProblem()];
  try {
    const prepared = await prepare(root, resolved, true);
    if (prepared.kind === "refused") return [...prepared.problems];
    if (prepared.kind === "missing") return [unsafe(SCHEDULER, `${SCHEDULER} is missing`)];
    const fd = await createNew(join(prepared.ctx.real, STOP_FILE));
    if (fd !== undefined) await closeQuietly(fd);
    return [];
  } catch (error) {
    return [unsafe(STOP_FILE, `the stop cannot be requested: ${describe(error)}`)];
  }
}

/** True when anything is at the marker's path: a stop is the safe answer to a path that is not what it should be. */
export async function stopRequested(root: string): Promise<boolean> {
  try {
    const real = await realpathOf(root);
    await lstatPath(join(real, STOP_FILE));
    return true;
  } catch (error) {
    return codeOf(error) !== "ENOENT";
  }
}

/** Removes the marker with `unlink`, which never follows a link at its last component. */
export async function clearStop(root: string, hooks: LeaseHooks = {}): Promise<LockProblem[]> {
  const resolved = resolve(hooks);
  try {
    const prepared = await prepare(root, resolved, false);
    if (prepared.kind === "refused") return [...prepared.problems];
    if (prepared.kind === "missing") return [];
    await unlinkQuietly(join(prepared.ctx.real, STOP_FILE));
    return [];
  } catch (error) {
    if (codeOf(error) === "ENOENT") return [];
    return [unsafe(STOP_FILE, `the stop cannot be cleared: ${describe(error)}`)];
  }
}
