import { execFile } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import { gated } from "../engine/running.ts";

const PAUSE_MS = 20;
// Two takers of a free lock can each make SQLite refuse the other: a lock is held only when it stays busy this long.
const SETTLE_MS = 100;
const SQLITE_BUSY = 5;

export interface HeldLock {
  /** The folder of the lock files of the checkout. */
  readonly folder: string;
  release(): void;
}

/** In the git directory, which git does not see and a sandboxed agent cannot write. */
async function lockFolder(root: string): Promise<string> {
  // Not through git.ts, which takes a lock of this module; `rev-parse` runs no hook and no filter.
  const found = await gated(() => new Promise<string | undefined>((resolve) => {
    execFile("git", ["rev-parse", "--absolute-git-dir"], { cwd: root }, (error, stdout) => {
      resolve(error === null ? stdout.trim() : undefined);
    });
  }));
  return found === undefined ? join(root, ".fx", "locks") : join(found, "fx-locks");
}

/** The open database that holds the lock; undefined when another one holds it. */
function exclusive(file: string): DatabaseSync | undefined {
  // No timeout inside SQLite: its wait would block the event loop.
  const database = new DatabaseSync(file, { timeout: 0 });
  try {
    database.exec("BEGIN EXCLUSIVE");
    return database;
  } catch (error) {
    database.close();
    if ((error as { errcode?: number }).errcode !== SQLITE_BUSY) throw error;
    return undefined;
  }
}

/** Takes the lock `name` of `folder`, which the death of its holder frees; undefined when it is still held after `waitMs`. */
export async function takeLockIn(folder: string, name: string, waitMs: number): Promise<HeldLock | undefined> {
  await mkdir(folder, { recursive: true });
  const deadline = Date.now() + Math.max(waitMs, SETTLE_MS);
  for (;;) {
    const database = exclusive(join(folder, `${name}.sqlite`));
    if (database !== undefined) {
      return {
        folder,
        release: () => {
          database.close();
        },
      };
    }
    const left = deadline - Date.now();
    if (left <= 0) return undefined;
    // A random pause, so that two takers do not collide again.
    await sleep(Math.min(1 + Math.random() * PAUSE_MS, left));
  }
}

/** `takeLockIn` in the lock folder of the checkout. */
export async function takeLock(root: string, name: string, waitMs: number): Promise<HeldLock | undefined> {
  return takeLockIn(await lockFolder(root), name, waitMs);
}
