import { lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "vitest";
import { acquireLease, releaseLease } from "../../src/loop/schedule-lock.ts";
import type { ProcessFact } from "../../src/story/live-run.ts";

export const DARWIN = process.platform === "darwin";
/** A multiple of 1 000, so that `futimes` in seconds lands on it within 1 ms. */
export const T = 1_700_000_000_000;
export const LEASE = ".fx/scheduler/lease.json";
export const TAKEOVER = ".fx/scheduler/takeover";
export const STOP = ".fx/scheduler/stop";
export const PLATFORM = "SCHEDULE_PLATFORM";
export const HELD = "SCHEDULE_LOCK_HELD";
export const UNSAFE = "SCHEDULE_LOCK_UNSAFE";
export const LOST = "SCHEDULE_LOCK_LOST";
export const PLATFORM_MESSAGE =
  "this platform cannot open a file without following a link in any component of its path (O_NOFOLLOW_ANY), so the scheduler does not start";

/** Reads the process table once and answers for each pid, as `processFacts` of `engine/live-files.ts` does. */
export type ReadFacts = () => Promise<(pid: number) => ProcessFact>;

/** The hooks of a lease; `facts` stands for `processFacts` (REQ-074/S-4). */
export type Hooks = NonNullable<Parameters<typeof acquireLease>[1]> & { readonly facts?: ReadFacts };
export type Acquired = Awaited<ReturnType<typeof acquireLease>>;
export type Lease = Extract<Acquired, { ok: true }>["lease"];

export interface Problem {
  readonly code: string;
  readonly message: string;
  readonly path?: string;
}

export interface LeaseRepo {
  /** The repository root as `os.tmpdir()` gives it (on macOS a path through the link `/var`). */
  readonly root: string;
  /** The same root with every link resolved. */
  readonly real: string;
  /** A temporary folder outside the repository. */
  readonly outside: string;
  /** Leases acquired by the test, released (best effort) before the folders are removed. */
  readonly leases: Lease[];
}

/** Runs `fn` with a fresh repository root and an outside folder, and removes both afterwards. */
export async function withLeaseRepo(fn: (repo: LeaseRepo) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "fx-lease-"));
  const outside = await mkdtemp(join(tmpdir(), "fx-outside-"));
  const leases: Lease[] = [];
  try {
    await fn({ root, real: await realpath(root), outside, leases });
  } finally {
    for (const lease of leases) {
      try {
        await releaseLease(root, lease);
      } catch {
        // best effort: the descriptor is closed by the release under test
      }
    }
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
}

export interface Clock {
  now: number;
}

/** A process table that was read: each pid with its start time, and no other process. */
export function tableOf(starts: Readonly<Record<number, string>>): ReadFacts {
  return () => Promise.resolve((pid) => ({ exists: starts[pid] !== undefined, start: starts[pid] ?? null }));
}

/** A process table that cannot be read: a pid only answers, or not. */
export function unreadTable(isAlive: (pid: number) => boolean): ReadFacts {
  return () => Promise.resolve((pid) => ({ exists: isAlive(pid), start: null }));
}

/**
 * Hooks of a scheduler: its clock, pid and host, and its probe of other pids. The process table cannot be read unless `extra`
 * gives one, so the lease it takes has no start time, as one of an older `fx`.
 */
export function hooksOf(clock: Clock, pid: number, extra: Partial<Hooks> = {}): Hooks {
  const isAlive = extra.isAlive ?? (() => true);
  return { now: () => clock.now, pid: () => pid, host: () => "h1", isAlive, facts: unreadTable(isAlive), ...extra };
}

export function notSupported(): Promise<boolean> {
  return Promise.resolve(false);
}

/** Acquires a lease that the test expects to get, and records it for the cleanup. */
export async function mustAcquire(repo: LeaseRepo, hooks?: Hooks): Promise<Lease> {
  const result = await acquireLease(repo.root, hooks);
  if (!result.ok) throw new Error(`expected a lease, got ${JSON.stringify(result.problems)}`);
  repo.leases.push(result.lease);
  return result.lease;
}

export function problemsOf(result: Acquired): readonly Problem[] {
  return result.ok ? [] : result.problems;
}

export function codesOf(problems: readonly Problem[]): string[] {
  return problems.map((problem) => problem.code);
}

export function leaseText(fields: { token?: string; pid: number; host: string; startedAt?: string }): string {
  return JSON.stringify({
    format: 1,
    token: fields.token ?? "fedcba9876543210fedcba9876543210",
    pid: fields.pid,
    host: fields.host,
    startedAt: fields.startedAt ?? new Date(T).toISOString(),
  });
}

/** Creates `.fx/scheduler` with mode 0700, as a scheduler would. */
export async function makeSchedulerFolder(root: string): Promise<void> {
  await mkdir(join(root, ".fx"), { mode: 0o700 });
  await mkdir(join(root, ".fx/scheduler"), { mode: 0o700 });
}

/** Writes a file under the root by hand, mode 0600, dated `modifiedAt` (milliseconds) with `utimes`. */
export async function writeDated(root: string, path: string, text: string, modifiedAt: number): Promise<void> {
  await writeFile(join(root, path), text, { mode: 0o600 });
  await utimes(join(root, path), modifiedAt / 1000, modifiedAt / 1000);
}

/** Every entry under `dir`: kind, mode, identity, modification time and text, so that any change shows. */
export async function snapshot(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  async function walk(rel: string): Promise<void> {
    const full = rel === "" ? dir : join(dir, rel);
    const info = await lstat(full);
    if (info.isSymbolicLink()) {
      out[rel] = `link ${await readlink(full)}`;
    } else if (info.isDirectory()) {
      out[rel] = `dir ${(info.mode & 0o777).toString(8)}`;
      for (const name of (await readdir(full)).sort()) await walk(rel === "" ? name : join(rel, name));
    } else {
      out[rel] = `file ${(info.mode & 0o777).toString(8)} ${String(info.ino)} ${String(info.nlink)} ${String(info.mtimeMs)} ${await readFile(full, "utf8")}`;
    }
  }
  await walk("");
  return out;
}

export async function exists(path: string): Promise<boolean> {
  return lstat(path).then(
    () => true,
    () => false,
  );
}

export async function modeOf(path: string): Promise<number> {
  return (await stat(path)).mode & 0o777;
}

export async function expectModifiedAt(path: string, at: number): Promise<void> {
  expect(Math.abs((await stat(path)).mtimeMs - at)).toBeLessThanOrEqual(1);
}

export async function tokenAt(root: string): Promise<string> {
  const parsed = JSON.parse(await readFile(join(root, LEASE), "utf8")) as { token: string };
  return parsed.token;
}
