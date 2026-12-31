import { mkdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { markName } from "../story/lock-mark.ts";
import { takeLock } from "./held-lock.ts";

const LOCK_WAIT_MS = 10_000;

/**
 * Runs `action` while holding the lock of `questions.jsonl`: the directory `questions.lock`, made under a held lock with a
 * mark beside the lock files. A mark found under that lock is of a killed process, and so is its directory.
 */
export async function withQuestionsLock<T>(root: string, action: () => Promise<T>): Promise<T> {
  const lock = join(root, ".factory", "state", "questions.lock");
  await mkdir(dirname(lock), { recursive: true });
  const name = markName(await realpath(root), "questions");
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    const held = await takeLock(root, "questions", deadline - Date.now());
    if (held === undefined) throw Object.assign(new Error(`EEXIST: file already exists, mkdir '${lock}'`), { code: "EEXIST" });
    try {
      const mark = join(held.folder, name);
      if (await stat(mark).then(() => true, () => false)) await rm(lock, { recursive: true, force: true });
      await writeFile(mark, "");
      let made = false;
      try {
        await mkdir(lock);
        made = true;
      } catch (error) {
        await rm(mark, { force: true });
        if ((error as NodeJS.ErrnoException).code !== "EEXIST" || Date.now() > deadline) throw error;
      }
      if (made) {
        try {
          return await action();
        } finally {
          await rm(lock, { recursive: true, force: true });
          await rm(mark, { force: true });
        }
      }
    } finally {
      held.release();
    }
    await sleep(20);
  }
}
