import { spawn as spawnChild, spawnSync } from "node:child_process";
import { fstatSync, readSync } from "node:fs";
import { parsePsLine } from "../story/schedule-ps.ts";
import type { Child, ChildExit, Ports } from "../story/schedule-stop.ts";
import { readMachineFacts } from "./machine-facts.ts";

const KEPT_CHARACTERS = 4096;
const TAIL_BYTES = 65_536;
const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

export type PsRun = { readonly ok: true; readonly text: string } | { readonly ok: false };

function codeOf(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException).code;
}

/** `ps` for one pid, without a shell: its text when it ran and exited 0 (or 1 with no output: no such process), else `ok: false`. */
function runPsCommand(pid: number): PsRun {
  const ran = spawnSync("/bin/ps", ["-o", "pgid=,command=", "-p", String(pid)], { encoding: "utf8", shell: false });
  if (ran.error !== undefined || ran.signal !== null) return { ok: false };
  if (ran.status === 0) return { ok: true, text: ran.stdout };
  return ran.status === 1 && ran.stdout.trim() === "" ? { ok: true, text: "" } : { ok: false };
}

/** Whether a child of this scheduler is still there: the pid answers, and (when `ps` can say) it leads a group running `script`. Fails closed. */
export function realChildAlive(script: string, runPs: (pid: number) => PsRun = runPsCommand): (pid: number) => boolean {
  return (pid) => {
    try {
      process.kill(pid, 0);
    } catch (error) {
      if (codeOf(error) === "ESRCH") return false;
    }
    const ran = runPs(pid);
    return !ran.ok || parsePsLine(ran.text, pid, script) === "alive";
  };
}

export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return codeOf(error) !== "ESRCH";
  }
}

function printable(character: string): boolean {
  const code = character.charCodeAt(0);
  return character === "\n" || (code >= 0x20 && (code < 0x7f || code > 0x9f));
}

/** The last 4 096 characters of what was kept and the chunk, without the control characters other than newline. */
function lastCharacters(kept: string, chunk: string): string {
  return `${kept}${chunk.split("").filter(printable).join("")}`.slice(-KEPT_CHARACTERS);
}

/** The last characters of the file behind a descriptor, whose own position does not move. */
export function tailOf(fd: number): string {
  const { size } = fstatSync(fd);
  const buffer = Buffer.alloc(Math.min(size, TAIL_BYTES));
  const read = readSync(fd, buffer, 0, buffer.length, size - buffer.length);
  return lastCharacters("", buffer.toString("utf8", 0, read));
}

function spawnReal(entry: Ports["entry"], input: Parameters<Ports["spawn"]>[0]): Child {
  const child = spawnChild(entry.execPath, [entry.script, ...input.argv], {
    cwd: input.cwd,
    env: input.env,
    shell: false,
    detached: true,
    stdio: ["ignore", input.output?.stdout ?? "pipe", input.output?.stderr ?? "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout?.setEncoding("utf8");
  child.stderr?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => {
    stdout = lastCharacters(stdout, chunk);
  });
  child.stderr?.on("data", (chunk: string) => {
    stderr = lastCharacters(stderr, chunk);
  });
  const kept = (): { stdout: string; stderr: string } =>
    input.output === undefined ? { stdout, stderr } : { stdout: tailOf(input.output.stdout), stderr: tailOf(input.output.stderr) };
  const done = new Promise<ChildExit>((settle) => {
    child.once("error", (error) => {
      settle({ exit: null, signal: null, ...kept(), error: error.message });
    });
    child.once("close", (exit, signal) => {
      settle({ exit, signal, ...kept() });
    });
  });
  return { pid: child.pid, wait: () => done };
}

/** The ports of a real run: the clock, the processes and the signals of this machine; `entry` is the `fx` that runs the scheduler. */
export function realPorts(entry: Ports["entry"]): Ports {
  return {
    now: () => Date.now(),
    machine: readMachineFacts,
    sleep: (ms) =>
      new Promise<void>((settle) => {
        setTimeout(settle, ms);
      }),
    entry,
    spawn: (input) => spawnReal(entry, input),
    killGroup(pid, signal) {
      try {
        process.kill(-pid, signal);
      } catch (error) {
        if (codeOf(error) !== "ESRCH") throw error;
      }
    },
    childAlive: realChildAlive(entry.script),
    hooks: { isAlive: processAlive },
    signals(handler) {
      const listener = (signal: string): void => {
        handler(signal);
      };
      for (const name of STOP_SIGNALS) process.on(name, listener);
      return () => {
        for (const name of STOP_SIGNALS) process.off(name, listener);
      };
    },
  };
}
