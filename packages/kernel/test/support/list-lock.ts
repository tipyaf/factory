import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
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

export interface ListLockWatch {
  /** Loads the watch into each node process of a command. */
  readonly env: { readonly NODE_OPTIONS: string };
  /** One entry each time the lock of the list was freed: whether the watched path was still there then. */
  freed(): Promise<string[]>;
}

/**
 * Tells what the next taker of the lock of the list of worktrees would find of `path` each time a command frees that lock.
 * A command that frees it between its check of a worktree and the removal leaves `there`. `dir` holds the watch.
 */
export async function watchListLock(dir: string, path: string): Promise<ListLockWatch> {
  await mkdir(dir, { recursive: true });
  const [script, log] = [join(dir, "watch.mjs"), join(dir, "freed")];
  const lines = [
    'import { appendFileSync, existsSync } from "node:fs";',
    'import { DatabaseSync } from "node:sqlite";',
    "const close = DatabaseSync.prototype.close;",
    "DatabaseSync.prototype.close = function () {",
    "  // a taker that found the lock busy closes its database too, with no transaction",
    '  const held = this.isTransaction && this.location()?.endsWith("/fx-locks/worktrees.sqlite");',
    "  close.call(this);",
    `  if (held) appendFileSync(${JSON.stringify(log)}, existsSync(${JSON.stringify(path)}) ? "there\\n" : "gone\\n");`,
    "};",
    "",
  ];
  await writeFile(script, lines.join("\n"));
  return {
    env: { NODE_OPTIONS: `${process.env["NODE_OPTIONS"] ?? ""} --import=${pathToFileURL(script).href}`.trim() },
    async freed() {
      const text = await readFile(log, "utf8").catch(() => "");
      return text.split("\n").filter((line) => line !== "");
    },
  };
}
