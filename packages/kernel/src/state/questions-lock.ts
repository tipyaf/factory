import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";

const LOCK_WAIT_MS = 10_000;

/** Runs `action` while holding the lock of `questions.jsonl`, a directory (mkdir is atomic). */
export async function withQuestionsLock<T>(root: string, action: () => Promise<T>): Promise<T> {
  const lock = join(root, ".factory", "state", "questions.lock");
  await mkdir(join(lock, ".."), { recursive: true });
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      await mkdir(lock);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
  try {
    return await action();
  } finally {
    await rm(lock, { recursive: true, force: true });
  }
}
