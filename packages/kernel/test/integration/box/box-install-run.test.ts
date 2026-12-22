import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { installSpawn } from "../../../src/loop/box-install.ts";

const ENV = { PATH: "/usr/bin:/bin", MARK: "m1" };

/** Runs `fn` with AC-7's folder `F` and always removes it afterwards. */
async function withFolder<T>(fn: (folder: string) => Promise<T>): Promise<T> {
  const folder = await mkdtemp(join(await realpath(tmpdir()), "fx-box-install-run-"));
  try {
    return await fn(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** True while `pid` names a process. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") return false;
    throw error;
  }
}

async function pause(ms: number): Promise<void> {
  await new Promise<void>((resolve) => { setTimeout(resolve, ms); });
}

describe("installSpawn", () => {
  it("REQ-048/S-4/AC-7 passes exactly the given env, drops the output and returns the exit code", async () => {
    await withFolder(async (folder) => {
      const result = await installSpawn(
        "/bin/sh",
        ["-c", 'test "$MARK" = m1 && test -z "$HOME" && echo noise && exit 3'],
        folder,
        ENV,
        10_000,
      );
      expect(result).toEqual({ code: 3, output: "", timedOut: false });
    });
  });

  it("REQ-048/S-4/AC-7 kills the whole process group at the timeout", async () => {
    await withFolder(async (folder) => {
      const pidFile = join(folder, "pid");
      const started = Date.now();
      const result = await installSpawn("/bin/sh", ["-c", `/bin/sleep 30 & echo $! > ${pidFile}; wait`], folder, ENV, 300);
      expect(result.timedOut).toBe(true);
      expect(Date.now() - started).toBeLessThan(5_000);
      const pid = Number((await readFile(pidFile, "utf8")).trim());
      expect(pid).toBeGreaterThan(0);
      try {
        const deadline = Date.now() + 2_000;
        while (alive(pid) && Date.now() < deadline) await pause(50);
        expect(alive(pid)).toBe(false);
      } finally {
        if (alive(pid)) process.kill(pid, "SIGKILL");
      }
    });
  });

  it("REQ-048/S-4/AC-7 resolves code 127 when the program cannot start", async () => {
    await withFolder(async (folder) => {
      const result = await installSpawn(join(folder, "missing"), [], folder, ENV, 1_000);
      expect(result).toEqual({ code: 127, output: "", timedOut: false });
    });
  });

  it("REQ-048/S-4/AC-7 resolves code 127 when spawn cannot start the program at all (cwd a file, name too long)", async () => {
    await withFolder(async (folder) => {
      const file = join(folder, "not-a-folder");
      await writeFile(file, "x");
      await expect(installSpawn("/bin/sh", [], file, ENV, 1_000)).resolves.toEqual({ code: 127, output: "", timedOut: false });
      await expect(installSpawn(`/${"a".repeat(3000)}`, [], folder, ENV, 1_000)).resolves.toEqual({
        code: 127,
        output: "",
        timedOut: false,
      });
    });
  });
});
