import { execFile, spawn } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { StringDecoder } from "node:string_decoder";
import { promisify } from "node:util";
import type { Problem } from "../spec/read.ts";
import { graceMs, splitLines } from "../measure/context-live.ts";
import { parseProcStat, parsePs, runTree, type ProcessRow } from "../story/process-tree.ts";
import { awakeTime, type RunLimitCode } from "../story/run-limits.ts";
import { gated, keepGroup } from "./running.ts";

const POLL_MS = 50;
const TICK_MS = 1000;
const TABLE_MS = 10_000;
const SWEEP_MS = 5000;
/** How long after the grace a call resolves, even when the output is still held open. */
const AFTER_GRACE_MS = 10_000;
const FIRST_LINE_MS = 30_000;
const CHECK_MS = 10_000;

export interface ExecInput {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly stdin: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly detached: boolean;
  /** End the group of the process once it has ended. */
  readonly reap: boolean;
  readonly limits: { readonly timeMs: number; readonly outputBytes: number };
  /** Reads each line of stdout; true when the run must be ended. */
  readonly onLine?: (line: string) => boolean;
  /** Told the process ID as soon as the process is spawned. */
  readonly onSpawn?: (pid: number) => void;
  /** A monotonic clock in milliseconds. */
  readonly now?: () => number;
  /** Stdin is held until the first stdout line has passed it; that line is not in `stdout`. */
  readonly firstLine?: (line: string) => Promise<readonly Problem[]>;
  /** Asked every 10 seconds; a code stops the run as a limit does. */
  readonly check?: () => Promise<RunLimitCode | null>;
  /** Replaces every signal sent to end the run; true when nothing is left. */
  readonly stop?: () => Promise<boolean>;
}

export interface ExecEnd {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly left: boolean;
  readonly limit: RunLimitCode | null;
  /** Set when the first line did not pass and no stdin was sent; empty when no line came. */
  readonly refused?: readonly Problem[];
}

async function readProc(): Promise<ProcessRow[]> {
  const bootId = (await readFile("/proc/sys/kernel/random/boot_id", "utf8")).trim();
  const pids = (await readdir("/proc")).filter((name) => /^\d+$/.test(name));
  const rows = await Promise.all(pids.map((pid) => readFile(`/proc/${pid}/stat`, "utf8").then((text) => parseProcStat(text, bootId), () => undefined)));
  return rows.filter((row) => row !== undefined);
}

function childPidOf(running: { readonly child?: { readonly pid?: number | undefined } }): number | undefined {
  return running.child?.pid;
}

async function readPs(): Promise<ProcessRow[]> {
  const options = { env: { TZ: "UTC", LC_ALL: "C" }, maxBuffer: 16 * 1_048_576, timeout: 2000 };
  const reading = promisify(execFile)("/bin/ps", ["-axo", "pid=,ppid=,pgid=,lstart="], options);
  // the table lists `ps` itself; a replaced `execFile` gives no child
  const ps = childPidOf(reading);
  return parsePs((await reading).stdout).filter((row) => row.pid !== ps);
}

/** The process table of the machine; null when it cannot be read. */
export async function readProcesses(): Promise<ProcessRow[] | null> {
  try {
    const rows = await (process.platform === "linux" ? readProc() : readPs());
    return rows.length > 0 ? rows : null;
  } catch {
    return null;
  }
}

function signal(pid: number, name: NodeJS.Signals | 0): boolean {
  try {
    process.kill(pid, name);
    return true;
  } catch {
    return false;
  }
}

const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** Sends SIGKILL to the process group, then polls until no process is left; false when some remain after `waitMs` (REQ-028/S-7). */
export async function endProcessGroup(pgid: number, options: { readonly alive?: (pgid: number) => boolean; readonly waitMs?: number } = {}): Promise<boolean> {
  const alive = options.alive ?? ((group: number): boolean => signal(-group, 0));
  signal(-pgid, "SIGKILL");
  const deadline = Date.now() + (options.waitMs ?? SWEEP_MS);
  while (alive(pgid)) {
    if (Date.now() >= deadline) return false;
    await pause(POLL_MS);
  }
  return true;
}

/** Runs one process under a time and an output limit, and ends what it started when it passes one. */
export function execute(input: ExecInput): Promise<ExecEnd> {
  return gated(() => runLimited(input));
}

function runLimited(input: ExecInput): Promise<ExecEnd> {
  return new Promise((resolve) => {
    const now = input.now ?? ((): number => performance.now());
    const leads = input.detached || input.reap;
    const child = spawn(input.command, [...input.args], { cwd: input.cwd, env: input.env, stdio: ["pipe", "pipe", "pipe"], detached: leads });
    if (leads) keepGroup(child);
    if (child.pid !== undefined) input.onSpawn?.(child.pid);
    const grace = graceMs(process.env["FX_CONTEXT_KILL_GRACE_MS"]);
    const decoders = { stdout: new StringDecoder(), stderr: new StringDecoder() };
    const text = { stdout: "", stderr: "" };
    let bytes = 0;
    let full = false;
    let rest = "";
    let silent = false;
    let stopped = false;
    let expired = false;
    let exited = false;
    let done = false;
    let limit: RunLimitCode | null = null;
    let known: ProcessRow[] = [];
    let reaped: Promise<boolean> = Promise.resolve(true);
    let sweep: Promise<boolean> | undefined;
    let tickTimer: NodeJS.Timeout | undefined;
    let tableTimer: NodeJS.Timeout | undefined;
    let killTimer: NodeJS.Timeout | undefined;
    let sweepTimer: NodeJS.Timeout | undefined;
    let lastTimer: NodeJS.Timeout | undefined;
    let firstTimer: NodeJS.Timeout | undefined;
    let checkTimer: NodeJS.Timeout | undefined;
    let awaited = input.firstLine !== undefined;
    let first = "";
    let accepted = input.firstLine === undefined;
    let refused: readonly Problem[] = [];
    let judged: Promise<void> = Promise.resolve();
    let stopping: Promise<boolean> | undefined;

    const running = (): boolean => !exited && child.pid !== undefined;

    const readTable = async (): Promise<ProcessRow[] | null> => {
      // taken before the reading: an engine that ends during it is still the parent in that table
      const engine = running() ? (child.pid ?? null) : null;
      const table = await readProcesses();
      if (table === null) return null;
      const pgid = table.find((row) => row.pid === process.pid)?.pgid ?? process.pid;
      const rows = runTree({ table, known, engine, self: { pid: process.pid, pgid } });
      const seen = new Map([...known, ...rows].map((row) => [`${String(row.pid)} ${row.start}`, row]));
      known = [...seen.values()];
      return rows;
    };

    /** SIGKILL to every process of the run until none is left; true when one remains. */
    const killAll = async (): Promise<boolean> => {
      const deadline = performance.now() + SWEEP_MS;
      for (;;) {
        const rows = await readTable();
        if (running()) child.kill("SIGKILL");
        let left: boolean;
        if (rows === null) {
          const group = leads && child.pid !== undefined && signal(-child.pid, "SIGKILL");
          left = running() || group;
        } else {
          for (const row of rows) signal(row.pid, "SIGKILL");
          left = rows.length > 0 || running();
        }
        if (!left) return false;
        // with no table, only the engine can be said to be left
        if (performance.now() >= deadline) return rows === null ? running() : true;
        await pause(POLL_MS);
      }
    };

    const startSweep = (): void => {
      clearTimeout(sweepTimer);
      sweep ??= killAll();
    };

    const finish = (code: number): void => {
      if (done) return;
      done = true;
      clearTimeout(tickTimer);
      clearInterval(tableTimer);
      clearTimeout(killTimer);
      clearTimeout(sweepTimer);
      clearTimeout(lastTimer);
      clearTimeout(firstTimer);
      clearTimeout(checkTimer);
      void Promise.all([reaped, sweep ?? false, stopping ?? true, judged]).then(([gone, left, stopped]) => {
        resolve({ code, stdout: text.stdout, stderr: text.stderr, left: !gone || left || !stopped, limit, ...(accepted ? {} : { refused }) });
      });
    };

    const read = (line: string): void => {
      if (silent || input.onLine?.(line) !== true || stopped || expired) return;
      stopped = true;
      if (input.stop !== undefined) {
        void stopRun(input.stop);
        return;
      }
      if (child.pid !== undefined) signal(-child.pid, "SIGTERM");
      killTimer = setTimeout(() => {
        if (child.pid !== undefined) signal(-child.pid, "SIGKILL");
      }, grace);
    };

    const flush = (): void => {
      splitLines(rest, "\n").lines.forEach(read);
      rest = "";
    };

    const forceFinish = (): void => {
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
      child.unref();
      if (input.stop === undefined) startSweep();
      else child.kill("SIGKILL");
      finish(child.exitCode ?? 1);
    };

    const stopRun = (stop: () => Promise<boolean>): Promise<boolean> =>
      (stopping ??= stop()
        .catch(() => false)
        .then((gone) => {
          if (running()) child.kill("SIGKILL");
          return gone;
        }));

    const endRun = (): void => {
      expired = true;
      clearTimeout(tickTimer);
      clearTimeout(firstTimer);
      clearTimeout(checkTimer);
      if (input.stop !== undefined) {
        void stopRun(input.stop).then(() => {
          if (!done) lastTimer = setTimeout(forceFinish, AFTER_GRACE_MS);
        });
        return;
      }
      lastTimer = setTimeout(forceFinish, grace + AFTER_GRACE_MS);
      if (!running()) {
        startSweep();
        return;
      }
      // read before the engine is signalled: once it has ended, a child in a group of its own cannot be linked to it
      void readTable().then(() => {
        if (!running()) return;
        child.kill("SIGTERM");
        sweepTimer = setTimeout(startSweep, grace);
      });
    };

    const reach = (code: RunLimitCode): void => {
      if (expired || done) return;
      // a run the context watch has stopped keeps that reason
      if (!stopped) {
        flush();
        limit = code;
        silent = true;
      }
      endRun();
    };

    const refuse = (problems: readonly Problem[]): void => {
      refused = problems;
      if (expired || done) return;
      silent = true;
      endRun();
    };

    const judge = (line: string, firstLine: (line: string) => Promise<readonly Problem[]>): void => {
      clearTimeout(firstTimer);
      judged = firstLine(line).then(
        (problems) => {
          if (problems.length > 0 || expired || !running()) {
            refuse(problems);
            return;
          }
          accepted = true;
          child.stdin.end(input.stdin);
        },
        () => {
          refuse([]);
        },
      );
    };

    const askCheck = (check: () => Promise<RunLimitCode | null>): void => {
      checkTimer = setTimeout(() => {
        void check()
          .catch((): RunLimitCode => "RUN_WORKTREE_LIMIT")
          .then((code) => {
            if (done || expired) return;
            if (code === null) askCheck(check);
            else reach(code);
          });
      }, CHECK_MS);
    };

    let time = 0;
    let last = now();
    const schedule = (): void => {
      tickTimer = setTimeout(() => {
        const at = now();
        time = awakeTime(time, at - last);
        last = at;
        if (time >= input.limits.timeMs) reach("RUN_TIME_LIMIT");
        else schedule();
      }, Math.min(TICK_MS, Math.max(0, input.limits.timeMs - time)));
    };

    const keep = (stream: "stdout" | "stderr", chunk: Buffer): void => {
      if (full) return;
      const room = input.limits.outputBytes - bytes;
      const kept = chunk.length > room ? chunk.subarray(0, room) : chunk;
      bytes += kept.length;
      let added = decoders[stream].write(kept);
      if (stream === "stdout" && awaited && input.firstLine !== undefined) {
        first += added;
        const at = first.indexOf("\n");
        added = at < 0 ? "" : first.slice(at + 1);
        if (at >= 0) {
          awaited = false;
          if (!expired) judge(first.slice(0, at), input.firstLine);
        }
      }
      text[stream] += added;
      if (stream === "stdout") {
        const cut = splitLines(rest, added);
        rest = cut.rest;
        cut.lines.forEach(read);
      }
      if (chunk.length > room) {
        full = true;
        reach("RUN_OUTPUT_LIMIT");
      }
    };

    child.stdout.on("data", (chunk: Buffer) => {
      keep("stdout", chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      keep("stderr", chunk);
    });
    child.on("spawn", () => {
      void readTable();
      tableTimer = setInterval(() => void readTable(), TABLE_MS);
    });
    child.on("error", (error) => {
      // only a failed start ends the call here: a failed signal leaves the process to its close
      if (child.pid !== undefined) return;
      text.stderr += error.message;
      finish(127);
    });
    child.on("exit", () => {
      exited = true;
      if (input.stop !== undefined) {
        if (input.reap) reaped = stopRun(input.stop);
        return;
      }
      if (stopped && child.pid !== undefined) signal(-child.pid, "SIGKILL");
      if (input.reap) reaped = endProcessGroup(child.pid ?? 0);
      if (expired) startSweep();
    });
    child.on("close", (code) => {
      if (!full) {
        text.stdout += decoders.stdout.end();
        text.stderr += decoders.stderr.end();
      }
      flush();
      finish(code ?? 1);
    });
    schedule();
    // an agent that exits before reading its prompt closes the pipe: the exit code tells the story
    child.stdin.on("error", () => undefined);
    if (input.firstLine === undefined) child.stdin.end(input.stdin);
    else firstTimer = setTimeout(() => {
      refuse([]);
    }, FIRST_LINE_MS);
    if (input.check !== undefined) askCheck(input.check);
  });
}
