import { spawn, spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { readProcesses } from "../../src/engine/process.ts";
import { parsePs, type ProcessRow } from "../../src/story/process-tree.ts";
import { realGit } from "./failing-git.ts";
import { MAIN } from "./story-repo.ts";
import { childEnv } from "./temp-workspace.ts";

/** REQ-074/S-2: a real `fx` that receives a signal, and the processes it started. */

export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The processes of `pids` still alive `ms` after `since` (`performance.now()`); it answers as soon as all are gone. */
export async function leftAfter(pids: readonly number[], since: number, ms: number): Promise<number[]> {
  while (pids.some(alive) && performance.now() - since < ms) await sleep(20);
  return pids.filter(alive);
}

/** Waits until `read` answers something, for a minute at most. */
export async function until<T>(what: string, read: () => Promise<T | undefined>): Promise<T> {
  const start = performance.now();
  while (performance.now() - start < 60_000) {
    const value = await read();
    if (value !== undefined) return value;
    await sleep(50);
  }
  throw new Error(`timed out: ${what}`);
}

export interface FxEnd {
  readonly code: number | null;
  readonly signal: string | null;
}

export interface RunningFx {
  readonly pid: number;
  readonly ended: Promise<FxEnd>;
  /** Both outputs so far. */
  output(): string;
  stdout(): string;
  /** Sends the signal to the pid of the command only; when it was sent. */
  signal(name: NodeJS.Signals): number;
}

/** What makes `fx` read the process table where the sandbox of the test refuses `/bin/ps`; nothing elsewhere. */
export function tableEnv(): Readonly<Record<string, string>> {
  if (process.platform !== "darwin" || spawnSync("/bin/ps", ["-p", "1"]).error === undefined) return {};
  return { NODE_OPTIONS: `--import=${new URL("process-table.ts", import.meta.url).href}` };
}

type ReadTable = () => Promise<readonly Pick<ProcessRow, "pid" | "start">[]>;

/** The process table; process-table.pl reads it where the sandbox of the test refuses `/bin/ps`, in UTC as `fx` does. */
export async function processTable(): Promise<ProcessRow[]> {
  const script = fileURLToPath(new URL("process-table.pl", import.meta.url));
  const options = { encoding: "utf8", env: { TZ: "UTC", LC_ALL: "C" }, maxBuffer: 16 * 1_048_576 } as const;
  return (await readProcesses()) ?? parsePs(spawnSync("/usr/bin/perl", [script], options).stdout);
}

/**
 * The processes a test must not leave behind, whether it passes or not. A pid is signalled only while its start time is
 * the one it had when it was added: another process under the same pid is left alone.
 */
export class Processes {
  readonly #read: ReadTable;
  /** Each added pid, and each group leader as a negative number → its start time when it was added. */
  readonly #starts = new Map<number, Promise<string | undefined>>();

  constructor(read: ReadTable = processTable) {
    this.#read = read;
  }

  add(...pids: readonly number[]): void {
    this.#keep(pids, 1);
  }

  #keep(pids: readonly number[], sign: 1 | -1): void {
    const table = this.#read();
    for (const pid of pids) if (!this.#starts.has(sign * pid)) this.#starts.set(sign * pid, table.then((rows) => rows.find((row) => row.pid === pid)?.start));
  }

  /** Starts `fx`, or another script, in a group of its own as the scheduler does. */
  start(args: readonly string[], cwd: string, env: Readonly<Record<string, string>> = {}, script = MAIN): RunningFx {
    const child = spawn(process.execPath, [script, ...args], { cwd, env: childEnv({ ...tableEnv(), ...env }), detached: true, stdio: ["ignore", "pipe", "pipe"] });
    const pid = child.pid;
    if (pid === undefined) throw new Error("fx did not start");
    this.#keep([pid], -1);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    const ended = new Promise<FxEnd>((resolve) => {
      child.once("exit", (code, signal) => {
        const end = { code, signal };
        // Its last output is read too, unless a process it left behind keeps the pipes open.
        const late = setTimeout(resolve, 200, end);
        child.once("close", () => {
          clearTimeout(late);
          resolve(end);
        });
      });
    });
    return {
      pid,
      ended,
      output: () => stdout + stderr,
      stdout: () => stdout,
      signal: (name) => {
        const at = performance.now();
        child.kill(name);
        return at;
      },
    };
  }

  /** Ends what is left. */
  async end(): Promise<void> {
    const now = new Map((await this.#read()).map((row) => [row.pid, row.start]));
    const left: number[] = [];
    for (const [target, added] of this.#starts) {
      const [first, current] = [await added, now.get(Math.abs(target))];
      // a group outlives its leader: only another start under the leader's pid makes it another group
      const same = target < 0 ? current === undefined || current === first : first !== undefined && current === first;
      if (same && alive(target)) left.push(target);
    }
    for (const pid of left) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // gone meanwhile
      }
    }
    await leftAfter(left, performance.now(), 5000);
  }
}

/** Runs `fn` and ends every process it started or added. */
export async function withProcesses(fn: (processes: Processes) => Promise<void>): Promise<void> {
  const processes = new Processes();
  try {
    await fn(processes);
  } finally {
    await processes.end();
  }
}

/** The end of `fx`, or an error with its output when it still runs `ms` after `since`. */
export async function endWithin(fx: RunningFx, since: number, ms: number): Promise<FxEnd> {
  const late = new AbortController();
  const wait = sleep(Math.max(0, since + ms - performance.now()), undefined, { signal: late.signal }).catch(() => undefined);
  const end = await Promise.race([fx.ended, wait]);
  late.abort();
  if (end === undefined) throw new Error(`fx still runs after ${String(ms)} ms: ${fx.output()}`);
  return end;
}

export interface HeldGit {
  readonly env: Readonly<Record<string, string>>;
  /** The pids of every `git` held so far and of its sleep; undefined before the first one. */
  readonly pids: () => Promise<number[] | undefined>;
}

/** A `git` that never answers the calls that have the argument `argument` (every call without it): it waits for a sleep. Any other call is the real one. */
export async function heldGit(dir: string, argument?: string): Promise<HeldGit> {
  await mkdir(dir, { recursive: true });
  const log = join(dir, "held");
  const hold = [`  sleep 120 &`, `  echo "$$ $!" >> "${log}"`, "  wait", "  exit 1"];
  const script = [
    "#!/bin/sh",
    "hold() {",
    ...hold,
    "}",
    argument === undefined ? "hold" : `for item in "$@"; do [ "$item" = "${argument}" ] && hold; done`,
    `exec "${realGit()}" "$@"`,
    "",
  ].join("\n");
  await writeFile(join(dir, "git"), script, { mode: 0o755 });
  return {
    env: { PATH: `${dir}${delimiter}${process.env["PATH"] ?? ""}` },
    pids: async () => {
      const text = await readFile(log, "utf8").catch(() => "");
      return text.endsWith("\n") ? text.trim().split(/\s+/).map(Number) : undefined;
    },
  };
}
