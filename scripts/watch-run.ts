/**
 * Runs a command and watches it (ADR-0076, UN-49): one line per look says whether it moves, and only a proven cause stops
 * it (scripts/watch-rules.ts). Its duration never does.
 *
 *   node scripts/watch-run.ts (--owner <pid> | --no-owner) [--ref <ref>] [--record <file>] [settings] -- <command> [args]
 *
 * Settings, with their values when not given: --interval-s 60 (time between two looks), --still-looks 5 (looks without
 * any sign before "NO PROGRESS"), --busy-looks 30 (looks with CPU and nothing ending before "BUSY, NO TEST ENDS"),
 * --cpu-floor-s 1 (CPU time between two looks that counts as a sign), --disk-floor-mb 1024.
 * The facts of a run that does not move, and every stop, are added to the record file, one JSON value a line.
 * Ends with the command's exit code, or 3 when the watcher stopped it.
 */
import { execFile, spawn } from "node:child_process";
import { appendFile, readdir, readFile, readlink, rm, statfs } from "node:fs/promises";
import { constants, loadavg, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs, promisify } from "node:util";
import { endProcessGroup, readProcesses } from "../packages/kernel/src/engine/process.ts";
import { runTree, toEnd, type ProcessRow } from "../packages/kernel/src/story/process-tree.ts";
import { count, judge, parseStat, parseStates, stopCause, type Counts, type Look, type Sample } from "./watch-rules.ts";

const STOPPED = 3;
const USAGE = 2;
/** As for the process table of the kernel: a reading that fails is UNKNOWN, it stops nothing. */
const READING_MS = 2000;
const DRAIN_MS = 200;

const run = promisify(execFile);
const text = (program: string, args: readonly string[], timeout = 0): Promise<string> =>
  run(program, [...args], { maxBuffer: 64 * 1_048_576, timeout, env: { ...process.env, TZ: "UTC", LC_ALL: "C" } }).then(
    (done) => done.stdout,
    (error: unknown) => `not read: ${error instanceof Error ? error.message : String(error)}`,
  );

function usage(message: string): never {
  process.stderr.write(`watch-run: ${message}\n`);
  process.exit(USAGE);
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    owner: { type: "string" },
    "no-owner": { type: "boolean" },
    ref: { type: "string" },
    record: { type: "string" },
    "interval-s": { type: "string", default: "60" },
    "still-looks": { type: "string", default: "5" },
    "busy-looks": { type: "string", default: "30" },
    "cpu-floor-s": { type: "string", default: "1" },
    "disk-floor-mb": { type: "string", default: "1024" },
  },
});

function setting(name: "interval-s" | "still-looks" | "busy-looks" | "cpu-floor-s" | "disk-floor-mb"): number {
  const value = Number(values[name]);
  if (!(value > 0)) usage(`--${name} takes a number above 0`);
  return value;
}

const [command, ...args] = positionals;
if (command === undefined) usage("no command to run: put it after --");
if ((values.owner === undefined) === (values["no-owner"] !== true)) usage("say who reads the result: --owner <pid>, or --no-owner for a detached run");
const settings = {
  intervalMs: setting("interval-s") * 1000,
  stillLooks: setting("still-looks"),
  busyLooks: setting("busy-looks"),
  cpuFloorMs: setting("cpu-floor-s") * 1000,
  diskFloorMb: setting("disk-floor-mb"),
};

async function commitOf(ref: string): Promise<string | null> {
  return run("git", ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).then((done) => done.stdout.trim(), () => null);
}

async function ownerRow(pid: string): Promise<ProcessRow> {
  const row = (await readProcesses())?.find((item) => String(item.pid) === pid);
  return row ?? usage(`the owner ${pid} is not a process that runs`);
}

const owner = values.owner === undefined ? undefined : await ownerRow(values.owner);
const refName = values.ref;
const refAtStart = refName === undefined ? undefined : ((await commitOf(refName)) ?? usage(`--ref ${refName} names no commit`));
const commit = await commitOf("HEAD");
const record = values.record ?? join(tmpdir(), `fx-watch-${String(process.pid)}.jsonl`);
const progressFile = join(tmpdir(), `fx-watch-progress-${String(process.pid)}.json`);

interface Progress {
  readonly filesTotal: number;
  readonly filesDone: number;
  readonly testsEnded: number;
  readonly running: readonly string[];
}

async function progress(): Promise<Progress | null> {
  return readFile(progressFile, "utf8").then((body) => JSON.parse(body) as Progress, () => null);
}

const say = (message: string): void => void process.stderr.write(`[watch] ${new Date().toISOString()} ${message}\n`);

const note = (entry: Readonly<Record<string, unknown>>): Promise<void> =>
  appendFile(record, `${JSON.stringify({ time: new Date().toISOString(), commit, ...entry })}\n`, { mode: 0o600 });

async function states(pids: readonly number[]): Promise<Map<number, { state: string; cpuMs: number }> | null> {
  if (process.platform !== "linux") {
    const table = parseStates(await text("/bin/ps", ["-axo", "pid=,stat=,time="], READING_MS));
    return table.size > 0 ? table : null;
  }
  const rows = await Promise.all(pids.map(async (pid) => [pid, await readFile(`/proc/${String(pid)}/stat`, "utf8").then(parseStat, () => undefined)] as const));
  return new Map(rows.flatMap(([pid, found]) => (found === undefined ? [] : [[pid, found]])));
}

async function freeMb(path: string): Promise<{ path: string; freeMb: number | null }> {
  const free = await statfs(path).then((info) => Math.floor((info.bavail * info.bsize) / 1_048_576), () => null);
  return { path, freeMb: free };
}

const disks = (): Promise<{ path: string; freeMb: number | null }[]> => Promise.all([process.cwd(), tmpdir()].map(freeMb));

/** What each process does or waits for. A network wait shows here as an open socket. */
async function waits(rows: readonly ProcessRow[]): Promise<Record<string, unknown>> {
  const pids = rows.map((row) => String(row.pid));
  if (process.platform === "linux") {
    const each = await Promise.all(pids.map(async (pid) => {
      const fds = await readdir(`/proc/${pid}/fd`).catch(() => []);
      const open = await Promise.all(fds.map((fd) => readlink(`/proc/${pid}/fd/${fd}`).catch(() => "")));
      return [pid, { wchan: await readFile(`/proc/${pid}/wchan`, "utf8").catch(() => ""), open }] as const;
    }));
    return { processes: Object.fromEntries(each), locks: await readFile("/proc/locks", "utf8").catch(() => "") };
  }
  const open = pids.length === 0 ? "" : await text("/usr/sbin/lsof", ["-p", pids.join(",")]);
  // Three samples of each process without a child, one round after the other: the same place each time is worth a look.
  const parents = new Set(rows.map((row) => row.ppid));
  const leaves = rows.filter((row) => !parents.has(row.pid));
  const samples: Record<string, string[]> = {};
  for (let round = 0; round < 3; round += 1) {
    for (const leaf of leaves) (samples[String(leaf.pid)] ??= []).push(await text("/usr/bin/sample", [String(leaf.pid), "1"]));
  }
  return { open, samples };
}

async function facts(rows: readonly ProcessRow[], samples: readonly Sample[]): Promise<Record<string, unknown>> {
  const pids = rows.map((row) => String(row.pid));
  const commands = pids.length === 0 ? "" : await text("/bin/ps", ["-o", "pid=,command=", "-p", pids.join(",")]);
  const swap = process.platform === "linux"
    ? (await readFile("/proc/meminfo", "utf8").catch(() => "")).split("\n").filter((line) => line.startsWith("Swap")).join("; ")
    : (await text("/usr/sbin/sysctl", ["-n", "vm.swapusage"])).trim();
  return {
    load: loadavg(),
    swap,
    disks: await disks(),
    progress: await progress(),
    processes: rows.map((row) => ({ ...row, ...samples.find((sample) => sample.pid === row.pid) })),
    commands,
    waits: await waits(rows),
  };
}

// Whoever read the output may be gone: a closed pipe must not end the watcher while its run goes on.
for (const stream of [process.stdout, process.stderr]) stream.on("error", () => undefined);

const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], detached: true, env: { ...process.env, FX_WATCH_PROGRESS: progressFile } });
let outputBytes = 0;
const through = (stream: NodeJS.WriteStream) => (chunk: Buffer): void => {
  outputBytes += chunk.length;
  stream.write(chunk);
};
child.stdout.on("data", through(process.stdout));
child.stderr.on("data", through(process.stderr));

const ended = new AbortController();
let code: number | undefined;
const over = new Promise<void>((resolve) => {
  const finish = (result: number): void => {
    code = result;
    ended.abort();
    resolve();
  };
  child.on("error", (error) => {
    say(error.message);
    finish(127);
  });
  // The command is over when its process exits: what it left behind may hold the pipes for ever.
  child.on("exit", (exit, signal) => {
    const result = exit ?? (signal === null ? 1 : 128 + constants.signals[signal]);
    setTimeout(() => {
      setImmediate(() => {
        finish(result);
      });
    }, DRAIN_MS);
  });
});

let known: ProcessRow[] = [];
let gathering: Promise<void> | undefined;
let stopping: Promise<never> | undefined;

async function quit(result: number): Promise<never> {
  await rm(progressFile, { force: true });
  process.exit(result);
}

/** Ends the whole tree of the run, leaves a record of why, then ends the watcher. */
function stop(cause: string, fact: string, result: number): Promise<never> {
  stopping ??= (async () => {
    say(`STOPPED (${cause}): ${fact}`);
    await note({ kind: "stop", cause, fact, test: (await progress())?.running ?? null, record });
    const table = await readProcesses();
    if (table !== null) {
      const pgid = table.find((row) => row.pid === process.pid)?.pgid ?? process.pid;
      for (const row of toEnd({ table, known, self: { pid: process.pid, pgid } })) {
        try {
          process.kill(row.pid, "SIGKILL");
        } catch {
          // Gone already.
        }
      }
    }
    if (child.pid !== undefined && !(await endProcessGroup(child.pid))) say(`processes of group ${String(child.pid)} are still there`);
    return quit(result);
  })();
  return stopping;
}

for (const name of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(name, () => void stop("signal", `the watcher received ${name}`, 128 + constants.signals[name]));
}

say(`watching ${[command, ...args].join(" ")} (pid ${String(child.pid)}), record ${record}`);
let before: Look = { tree: [], outputBytes: 0, testsEnded: null };
let counts: Counts = { still: 0, busy: 0 };

/** Read through a call: the run may end during any wait. */
const isOver = (): boolean => ended.signal.aborted;

for (;;) {
  await sleep(settings.intervalMs, undefined, { signal: ended.signal }).catch(() => undefined);
  if (isOver()) break;
  const table = await readProcesses();
  if (table !== null) {
    const pgid = table.find((row) => row.pid === process.pid)?.pgid ?? process.pid;
    known = runTree({ table, known, engine: child.pid ?? null, self: { pid: process.pid, pgid } });
  }
  const read = table === null ? null : await states(known.map((row) => row.pid));
  const tree = read === null ? null : known.flatMap((row) => {
    const found = read.get(row.pid);
    return found === undefined ? [] : [{ pid: row.pid, start: row.start, ...found }];
  });
  const done = await progress();
  const now: Look = { tree, outputBytes, testsEnded: done?.testsEnded ?? null };
  const judged = judge(before, now, settings.cpuFloorMs);
  before = { ...now, tree: tree ?? before.tree };
  counts = count(counts, judged, done !== null);
  const files = done === null ? "" : `, ${String(done.filesDone)}/${String(done.filesTotal)} files`;
  say(`${judged.verdict}${judged.signs.length > 0 ? ` (${judged.signs.join(", ")})` : ""}${files}`);

  const alert = counts.still === settings.stillLooks ? "NO PROGRESS" : counts.busy === settings.busyLooks ? "BUSY, NO TEST ENDS" : undefined;
  if (alert !== undefined && gathering === undefined) {
    say(`${alert}: the run goes on, its facts are added to ${record}`);
    const rows = known;
    gathering = facts(rows, tree ?? []).then((found) => note({ kind: alert, ...found })).finally(() => {
      gathering = undefined;
    });
  }

  const cause = stopCause({
    owner,
    table,
    ref: refName === undefined || refAtStart === undefined ? undefined : { name: refName, atStart: refAtStart, now: await commitOf(refName) },
    disks: await disks(),
    diskFloorMb: settings.diskFloorMb,
  });
  // A run that ended during this look is not stopped: its result is there.
  if (cause !== undefined && !isOver()) await stop(cause.cause, cause.fact, STOPPED);
}

await over;
await stopping;
await gathering;
await quit(code ?? 1);
