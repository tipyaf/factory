import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { expect } from "vitest";
import { takeLockIn } from "../../src/state/held-lock.ts";

/** Long enough for a command to read the repository and then meet the lock; it waits there up to 60 seconds. */
const MEET_MS = 6000;

/**
 * Starts `command` while this process holds the lock of the list of worktrees of `root`, runs `meanwhile` once the
 * command has had time to reach the lock, then frees it and returns what the command ends with.
 */
export async function duringListLockWait<T>(root: string, command: () => Promise<T>, meanwhile: () => Promise<unknown>): Promise<T> {
  const held = await takeLockIn(join(root, ".git", "fx-locks"), "worktrees", 1000);
  expect(held).toBeDefined();
  const ended = command();
  try {
    await sleep(MEET_MS);
    await meanwhile();
  } finally {
    held?.release();
  }
  return ended;
}
