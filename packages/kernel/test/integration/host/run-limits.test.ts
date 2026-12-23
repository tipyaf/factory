import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { execute } from "../../../src/engine/process.ts";

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Parent and process group of a live process, from the machine's own process table. */
function row(pid: number): { ppid: number; pgid: number } {
  const [ppid, pgid] = execFileSync("/bin/ps", ["-o", "ppid=,pgid=", "-p", String(pid)], { encoding: "utf8" }).trim().split(/\s+/).map(Number);
  return { ppid: ppid ?? 0, pgid: pgid ?? 0 };
}

/**
 * An engine that leaves two processes behind: `child` leads a group of its own, and `orphan` stays in the group of `fx` and loses
 * its parent after 12 seconds, once the kernel's reading of the process table at 10 seconds has seen it.
 */
function engine(dir: string): string {
  const parent = `echo $$ > "${dir}/parent"; /bin/sleep 120 & echo $! > "${dir}/orphan"; exec /bin/sleep 12`;
  return [
    'const { spawn } = require("node:child_process");',
    'const child = spawn("/bin/sleep", ["120"], { detached: true, stdio: "ignore" });',
    `require("node:fs").writeFileSync(${JSON.stringify(join(dir, "child"))}, String(child.pid));`,
    `spawn("/bin/sh", ["-c", ${JSON.stringify(parent)}], { stdio: "ignore" });`,
    "setInterval(() => {}, 1000);",
  ].join("\n");
}

describe("REQ-061/S-1 the end of a process tree on the machine", () => {
  it("REQ-061/S-1/AC-4 a direct run at its time limit leaves no child in another group and no orphan, and spares the group of fx", async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), "fx-run-limits-")));
    const bystander = spawn("/bin/sleep", ["120"], { stdio: "ignore" });
    const pidOf = async (name: string): Promise<number> => Number((await readFile(join(dir, name), "utf8")).trim());
    const started: number[] = [];
    try {
      // as `directStart` calls it, outside the enforced context: the engine stays in the group of fx
      const run = execute({ command: process.execPath, args: ["-e", engine(dir)], cwd: dir, stdin: "", env: { PATH: process.env["PATH"] ?? "" }, detached: false, reap: false, limits: { timeMs: 18_000, outputBytes: 1_048_576 } });
      await sleep(15_000);
      const [child, orphan, parent] = [await pidOf("child"), await pidOf("orphan"), await pidOf("parent")];
      started.push(child, orphan);

      // the control: before the limit both live, one leads its own group, the other has lost its parent in the group of fx
      expect([alive(child), alive(orphan), alive(bystander.pid ?? 0)]).toEqual([true, true, true]);
      expect(row(child).pgid).toBe(child);
      expect(row(orphan).ppid).not.toBe(parent);
      expect(row(orphan).pgid).toBe(row(process.pid).pgid);
      expect(row(bystander.pid ?? 0).pgid).toBe(row(process.pid).pgid);

      expect(await run).toMatchObject({ limit: "RUN_TIME_LIMIT", left: false });
      expect([alive(child), alive(orphan)]).toEqual([false, false]);
      expect(alive(bystander.pid ?? 0)).toBe(true);
    } finally {
      bystander.kill("SIGKILL");
      for (const pid of started.filter(alive)) process.kill(pid, "SIGKILL");
      await rm(dir, { recursive: true, force: true });
    }
  });
});
