import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { takeLock } from "../../../src/state/held-lock.ts";
import { startHolder } from "../../support/holder-process.ts";
import { git } from "../../support/story-repo.ts";
import { run } from "../../support/temp-workspace.ts";

const HOLDER = "held-lock-holder.ts";
const PROGRAM = fileURLToPath(new URL(`../../support/${HOLDER}`, import.meta.url));

async function withFolder(fn: (root: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), "fx-held-"));
  try {
    await fn(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

/** What a process of its own says when it asks for the lock without waiting. */
async function ask(root: string, name: string): Promise<string> {
  const result = await run(process.execPath, [PROGRAM, root, name, "try"], root);
  return result.code === 0 ? result.stdout.trim() : result.stderr;
}

describe("REQ-083/S-1 a lock that its holder's death frees", () => {
  it("REQ-083/S-1/AC-1 a held lock refuses a second process, and is free once its holder is killed", async () => {
    await withFolder(async (root) => {
      await git(["init", "-q", "-b", "main"], root);
      const holder = await startHolder(HOLDER, [root, "probe", "hold"]);
      try {
        expect(await ask(root, "probe")).toBe("refused");
        expect(await ask(root, "other")).toBe("held");
        // The files of the lock are in the git directory: git does not see them.
        expect(await readdir(join(root, ".git", "fx-locks"))).not.toEqual([]);
        expect(await git(["status", "--porcelain", "--ignored", "--untracked-files=all"], root)).toBe("");
      } finally {
        await holder.kill();
      }
      expect(await ask(root, "probe")).toBe("held");
    });
  });

  it("REQ-083/S-1/AC-1 a taker waits up to the time it gives, and its timers go on meanwhile", async () => {
    await withFolder(async (root) => {
      await git(["init", "-q", "-b", "main"], root);
      const holder = await startHolder(HOLDER, [root, "probe", "hold"]);
      let ticks = 0;
      const timer = setInterval(() => {
        ticks += 1;
      }, 20);
      try {
        const start = Date.now();
        expect(await takeLock(root, "probe", 600)).toBeUndefined();
        expect(Date.now() - start).toBeGreaterThanOrEqual(590);
        expect(ticks).toBeGreaterThan(5);

        const waiting = takeLock(root, "probe", 30_000);
        await sleep(300);
        await holder.kill();
        const lock = await waiting;
        expect(lock).toBeDefined();
        expect(await ask(root, "probe")).toBe("refused");
        lock?.release();
        expect(await ask(root, "probe")).toBe("held");
      } finally {
        clearInterval(timer);
        await holder.kill();
      }
    });
  });

  it("REQ-083/S-1/AC-1 a root that is no git checkout keeps its locks in .fx/locks, and refuses as well", async () => {
    await withFolder(async (root) => {
      const holder = await startHolder(HOLDER, [root, "probe", "hold"]);
      try {
        expect(await ask(root, "probe")).toBe("refused");
        expect(await readdir(join(root, ".fx", "locks"))).not.toEqual([]);
      } finally {
        await holder.kill();
      }
    });
  });
});
