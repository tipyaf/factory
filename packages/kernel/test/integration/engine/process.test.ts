import type * as ChildProcess from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { execute } from "../../../src/engine/process.ts";

const MINUTE_MS = 60_000;

/** The processes the fake `/bin/ps` knows: the last engine spawned, and the file where it writes the pid of its child. */
const machine = vi.hoisted(() => ({ engine: 0, childFile: "" }));

function alive(pid: number): boolean {
  if (pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function childPid(): Promise<number> {
  return Number(await readFile(machine.childFile, "utf8").catch(() => "0"));
}

/** The table `/bin/ps` would print, from the processes really alive; an orphan has 1 as its parent. */
async function psText(): Promise<string> {
  const child = await childPid();
  const up = alive(machine.engine);
  const row = (pid: number, ppid: number, pgid: number, second: number): string => `${String(pid)} ${String(ppid)} ${String(pgid)} Wed Dec 23 09:05:0${String(second)} 2026`;
  const rows = [row(1, 0, 1, 0), row(process.pid, 1, process.pid, 1)];
  if (up) rows.push(row(machine.engine, process.pid, process.pid, 2));
  if (alive(child)) rows.push(row(child, up ? machine.engine : 1, child, 3));
  return `${rows.join("\n")}\n`;
}

// The macOS sandbox refuses /bin/ps, the only program `execute` starts with execFile. On Linux the real /proc is read.
vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof ChildProcess>();
  return {
    ...actual,
    spawn: (command: string, args: readonly string[], options: ChildProcess.SpawnOptions) => {
      const child = actual.spawn(command, args, options);
      machine.engine = child.pid ?? 0;
      return child;
    },
    execFile: (_file: string, _args: readonly string[], _options: unknown, done: (error: Error | null, output: { stdout: string; stderr: string }) => void) => {
      setTimeout(() => void psText().then((stdout) => { done(null, { stdout, stderr: "" }); }), 20);
    },
  };
});

/** A monotonic clock that jumps once by an hour, half a second after its first reading, as after a sleep of the machine. */
function jumpingClock(): () => number {
  const first = performance.now();
  return () => {
    const time = performance.now();
    return time - first < 500 ? time : time + 60 * MINUTE_MS;
  };
}

function node(script: string): { command: string; args: string[]; cwd: string; stdin: string; env: Record<string, string>; detached: boolean; reap: boolean } {
  return { command: process.execPath, args: ["-e", script], cwd: tmpdir(), stdin: "", env: { PATH: process.env["PATH"] ?? "" }, detached: false, reap: false };
}

const TWO_SECONDS = "setTimeout(() => console.log('done'), 2000)";

/** An engine that obeys SIGTERM; half a second after its start, once the first table is read, it starts a child that leads its own group. */
function lateChild(file: string): string {
  return [
    'process.on("SIGTERM", () => process.exit(143));',
    "setTimeout(() => {",
    '  const child = require("node:child_process").spawn("sleep", ["60"], { detached: true, stdio: "ignore" });',
    `  require("node:fs").writeFileSync(${JSON.stringify(file)}, String(child.pid));`,
    "}, 500);",
    "setInterval(() => {}, 1000);",
  ].join("\n");
}

describe("REQ-061/S-1 the limits of a process", () => {
  it("REQ-061/S-1/AC-4 a clock that jumps by an hour does not end a process of two seconds", async () => {
    const end = await execute({ ...node(TWO_SECONDS), limits: { timeMs: MINUTE_MS, outputBytes: 1_048_576 }, now: jumpingClock() });
    expect(end).toMatchObject({ code: 0, stdout: "done\n", stderr: "", left: false, limit: null });

    // The same jump still counts five seconds.
    const stopped = await execute({ ...node(TWO_SECONDS), limits: { timeMs: 4000, outputBytes: 1_048_576 }, now: jumpingClock() });
    expect(stopped).toMatchObject({ stdout: "", left: false, limit: "RUN_TIME_LIMIT" });

    // At the limit the table is read before the engine is ended: a child in its own group, started since the last reading, ends too.
    const dir = await mkdtemp(join(tmpdir(), "fx-late-child-"));
    machine.childFile = join(dir, "pid");
    try {
      const late = await execute({ ...node(lateChild(machine.childFile)), limits: { timeMs: 2500, outputBytes: 1_048_576 } });
      expect(late).toMatchObject({ left: false, limit: "RUN_TIME_LIMIT" });
      const child = await childPid();
      expect(child).toBeGreaterThan(0);
      expect(alive(child), "the child outlives the stopped run").toBe(false);
    } finally {
      const child = await childPid();
      if (alive(child)) process.kill(child, "SIGKILL");
      machine.childFile = "";
      await rm(dir, { recursive: true, force: true });
    }
  });
});
