/**
 * Runs a command and watches it (ADR-0076, UN-49): one line per look says whether it moves, and only a proven cause stops
 * it (scripts/watch-rules.ts). Its duration never does.
 *
 *   node scripts/watch-run.ts (--owner <pid> | --no-owner) [--ref <ref>] [--record <file>] [settings] -- <command> [args]
 *
 * Settings, with their values when not given: --interval-s 60 (time between two looks), --still-looks 5 (looks without
 * any sign before "NO PROGRESS"), --busy-looks 30 (looks in which no test and no test file ends before "NO TEST
 * ENDS", whatever else the run does; without a progress file none can be seen to end), --cpu-floor-s 1 (CPU time
 * between two looks that counts as a sign), --disk-floor-mb 1024.
 * The facts of a run that does not move, and every stop, are added to the record file, one JSON value a line. A stop that
 * comes while facts are still gathered names their report: it is not added.
 * A record that cannot be written is said on stderr and changes nothing else.
 * Ends with the command's exit code, 3 when the watcher stopped it for a cause, or 2 for a wrong usage or a reading that
 * failed at the start; with 128 and the signal, in place of the first two, when the watcher received one (the first, if
 * there are more). It ends only once its reader has every byte, or on a signal that comes once the command has ended or
 * when only the reader is waited for: the processes of the run that it has seen are then ended, and the reader is no
 * longer waited for.
 */
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { constants as fsConstants } from "node:fs";
import { access, appendFile, readdir, readFile, readlink, rm, stat, statfs } from "node:fs/promises";
import { constants, loadavg, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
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
/** A tool of the facts that does not answer is ended: after this long, or this soon after the command has ended. */
const FACTS_MS = 60_000;
const FACTS_AFTER_END_MS = 5000;
/** As in engine/process.ts: how often the process table is read at least, and how long a stop insists. */
const TABLE_MS = 10_000;
const SWEEP_MS = 5000;
const POLL_MS = 50;

const run = promisify(execFile);
const text = (program: string, args: readonly string[], limit: { readonly timeout: number; readonly signal?: AbortSignal }): Promise<string> =>
  run(program, [...args], { maxBuffer: 64 * 1_048_576, killSignal: "SIGKILL", ...limit, env: { ...process.env, TZ: "UTC", LC_ALL: "C" } }).then(
    (done) => done.stdout,
    (error: unknown) => `not read: ${error instanceof Error ? error.message : String(error)}`,
  );

function usage(message: string): never {
  process.stderr.write(`watch-run: ${message}\n`);
  process.exit(USAGE);
}

function options() {
  try {
    return parseArgs({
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
  } catch (error) {
    return usage((error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "");
  }
}

const { values, positionals } = options();

/** The upper bounds: a timer holds no more than 24 days, and a count of looks past a million is never reached. */
const BOUNDS = { "interval-s": 86_400, "still-looks": 1_000_000, "busy-looks": 1_000_000, "cpu-floor-s": 86_400, "disk-floor-mb": Number.MAX_SAFE_INTEGER };

function setting(name: keyof typeof BOUNDS): number {
  const value = Number(values[name]);
  const whole = name.endsWith("-looks");
  if (!(value > 0 && value <= BOUNDS[name]) || (whole && !Number.isInteger(value))) {
    usage(`--${name} takes a ${whole ? "whole number" : "number"} above 0 and at most ${String(BOUNDS[name])}`);
  }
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

/** The commit that `ref` names, `null` when it names none; throws when git could not tell. */
async function commitOf(ref: string, timeout = 0): Promise<string | null> {
  return run("git", ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { timeout }).then(
    (done) => done.stdout.trim(),
    (error: unknown) => {
      // With --quiet, 1 says that there is no such commit.
      if ((error as { code?: unknown }).code === 1) return null;
      throw error;
    },
  );
}

async function ownerRow(pid: string): Promise<ProcessRow> {
  const table = await readProcesses();
  if (table === null) return usage(`the owner ${pid} cannot be checked: the process table could not be read`);
  return table.find((item) => String(item.pid) === pid) ?? usage(`the owner ${pid} is not a process that runs`);
}

/** At the start git is waited for: a slow one does not make a good ref a wrong one. */
async function refCommit(ref: string): Promise<string> {
  const found = await commitOf(ref).catch((error: unknown) =>
    usage(`--ref ${ref} could not be read: ${(error instanceof Error ? error.message : String(error)).trim().replaceAll("\n", " ")}`),
  );
  return found ?? usage(`--ref ${ref} names no commit`);
}

const owner = values.owner === undefined ? undefined : await ownerRow(values.owner);
const refName = values.ref;
const refAtStart = refName === undefined ? undefined : await refCommit(refName);
const commit = await commitOf("HEAD").catch(() => null);
const record = resolve(values.record ?? join(tmpdir(), `fx-watch-${String(process.pid)}.jsonl`));

/** Refuses, before the command starts, a record that can be seen not to take an entry. */
async function checkRecord(): Promise<void> {
  const there = await stat(record).catch(() => undefined);
  const folder = await stat(dirname(record)).then((found) => found.isDirectory(), () => false);
  const writable = await access(there === undefined ? dirname(record) : record, fsConstants.W_OK).then(() => true, () => false);
  if (!writable || (there === undefined ? !folder : there.isDirectory())) usage(`--record ${record} cannot be written`);
}

await checkRecord();
/** Never the name of an earlier run: a watcher that was killed leaves its file behind. */
const progressFile = join(tmpdir(), `fx-watch-progress-${String(process.pid)}-${randomUUID()}.json`);
/** Kept from the start: the folder of the command may be removed while it runs. */
const here = process.cwd();

interface Progress {
  readonly filesTotal: number;
  readonly filesDone: number;
  readonly testsEnded: number;
  readonly running: readonly string[];
}

async function progress(): Promise<Progress | null> {
  return readFile(progressFile, "utf8").then((body) => JSON.parse(body) as Progress).catch(() => null);
}

/** What the last look that could read the progress file said: a reading that fails keeps it. */
let done: Progress | null = null;

const say = (message: string): void => void process.stderr.write(`[watch] ${new Date().toISOString()} ${message}\n`);

/** Never fails: a record that cannot be written is said, and nothing else depends on it. */
async function note(entry: Readonly<Record<string, unknown>> & { readonly kind: string }): Promise<void> {
  try {
    await appendFile(record, `${JSON.stringify({ time: new Date().toISOString(), commit, ...entry })}\n`, { mode: 0o600 });
  } catch (error) {
    say(`${entry.kind} not recorded in ${record}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function states(pids: readonly number[]): Promise<Map<number, { state: string; cpuMs: number }> | null> {
  if (process.platform !== "linux") {
    const table = parseStates(await text("/bin/ps", ["-axo", "pid=,stat=,time="], { timeout: READING_MS }));
    return table.size > 0 ? table : null;
  }
  const rows = await Promise.all(pids.map(async (pid) => [pid, await readFile(`/proc/${String(pid)}/stat`, "utf8").then(parseStat, () => undefined)] as const));
  return new Map(rows.flatMap(([pid, found]) => (found === undefined ? [] : [[pid, found]])));
}

async function freeMb(path: string): Promise<{ path: string; freeMb: number | null }> {
  const free = await statfs(path).then((info) => Math.floor((info.bavail * info.bsize) / 1_048_576), () => null);
  return { path, freeMb: free };
}

const disks = (): Promise<{ path: string; freeMb: number | null }[]> => Promise.all([here, tmpdir()].map(freeMb));

/** Aborted to end the tools of the facts that still run. */
const factsCut = new AbortController();
const factsLimit = { timeout: FACTS_MS, signal: factsCut.signal };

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
  const open = pids.length === 0 ? "" : await text("/usr/sbin/lsof", ["-p", pids.join(",")], factsLimit);
  // Three samples of each process without a child, one round after the other: the same place each time is worth a look.
  const parents = new Set(rows.map((row) => row.ppid));
  const leaves = rows.filter((row) => !parents.has(row.pid));
  const samples: Record<string, string[]> = {};
  for (let round = 0; round < 3; round += 1) {
    for (const leaf of leaves) (samples[String(leaf.pid)] ??= []).push(await text("/usr/bin/sample", [String(leaf.pid), "1"], factsLimit));
  }
  return { open, samples };
}

async function facts(rows: readonly ProcessRow[], samples: readonly Sample[]): Promise<Record<string, unknown>> {
  const pids = rows.map((row) => String(row.pid));
  const commands = pids.length === 0 ? "" : await text("/bin/ps", ["-o", "pid=,command=", "-p", pids.join(",")], factsLimit);
  const swap = process.platform === "linux"
    ? (await readFile("/proc/meminfo", "utf8").catch(() => "")).split("\n").filter((line) => line.startsWith("Swap")).join("; ")
    : (await text("/usr/sbin/sysctl", ["-n", "vm.swapusage"], factsLimit)).trim();
  return {
    load: loadavg(),
    swap,
    disks: await disks(),
    progress: (await progress()) ?? done,
    processes: rows.map((row) => ({ ...row, ...samples.find((sample) => sample.pid === row.pid && sample.start === row.start) })),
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
let exited = false;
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
    exited = true;
    const result = exit ?? (signal === null ? 1 : 128 + constants.signals[signal]);
    setTimeout(() => {
      setImmediate(() => {
        finish(result);
      });
    }, DRAIN_MS);
  });
});

/** Every process seen, by pid and start: a group whose leader has ended is still of the run. */
let known: ProcessRow[] = [];
/** The processes of the latest reading that worked, at a look or not: a report needs them, and its look may not get them. */
let last: { readonly rows: readonly ProcessRow[]; readonly at: string } | undefined;
let gathering: Promise<unknown> | undefined;
/** The reports whose facts are not yet in the record: a stop names them. */
const pending = new Set<{ readonly alert: string }>();
let stopping: Promise<never> | undefined;

const selfIn = (table: readonly ProcessRow[]): { pid: number; pgid: number } => ({
  pid: process.pid,
  pgid: table.find((row) => row.pid === process.pid)?.pgid ?? process.pid,
});

/** One reading of the process table, and the processes of the run in it (the rule of `execute` in engine/process.ts). */
async function readRun(): Promise<{ table: ProcessRow[]; rows: ProcessRow[] } | null> {
  // Taken before the reading: a command that ends during it is still the parent in that table.
  const engine = exited ? null : (child.pid ?? null);
  const table = await readProcesses();
  if (table === null) return null;
  const rows = runTree({ table, known, engine, self: selfIn(table) });
  known = [...new Map([...known, ...rows].map((row) => [`${String(row.pid)} ${row.start}`, row])).values()];
  last = { rows, at: new Date().toISOString() };
  return { table, rows };
}

/** SIGKILL to every process of the run, until none is left. Says what may stay, `null` when nothing does. */
async function endProcesses(): Promise<string | null> {
  const deadline = performance.now() + SWEEP_MS;
  for (;;) {
    const found = await readRun();
    if (found === null) {
      // Without the table no start time can be checked: only the group of a command that still runs is surely its own.
      if (child.pid !== undefined && !exited) await endProcessGroup(child.pid);
      if (performance.now() >= deadline) return "the processes could not be read: some of the run may stay";
      await sleep(POLL_MS);
      continue;
    }
    // The watcher's own readers (`ps`, `git`) are its children too and are not of the run.
    const table = found.table.filter((row) => row.ppid !== process.pid || row.pid === child.pid);
    const rows = toEnd({ table, known, self: selfIn(found.table) });
    const read = await states(rows.map((row) => row.pid));
    const left = read === null ? rows : rows.filter((row) => read.get(row.pid)?.state.startsWith("Z") === false);
    if (left.length === 0) return null;
    for (const row of left) {
      try {
        process.kill(row.pid, "SIGKILL");
      } catch {
        // Gone already.
      }
    }
    if (performance.now() >= deadline) return `processes still there: ${left.map((row) => String(row.pid)).join(", ")}`;
    await sleep(POLL_MS);
  }
}

/** Set once the watcher only clears its files and waits for its reader: a signal then begins no stop. */
let quitting = false;
/** The exit code of the first signal. The watcher ends with it, whatever it was ending for. */
let received: number | undefined;
/** Aborted by a signal that comes once the command has ended, or once `quit` has begun: the reader is no longer waited for. */
const cutWait = new AbortController();
const waitCut = once(cutWait.signal, "abort");

const clearProgress = (): Promise<unknown> =>
  Promise.all([progressFile, `${progressFile}.part`].map((file) => rm(file, { force: true }).catch(() => undefined)));

/** Done once the reader has every byte of the command: `process.exit` drops what the pipe has not taken yet. */
async function handOver(): Promise<void> {
  await clearProgress();
  // What the command left behind may write for ever, and that is not waited for.
  child.stdout.destroy();
  child.stderr.destroy();
  await Promise.all(
    [process.stdout, process.stderr].map(
      (stream) =>
        new Promise<void>((done) => {
          stream.once("error", () => {
            done();
          });
          stream.write("", () => {
            done();
          });
        }),
    ),
  );
}

/** The only end of the watcher once the command has started: a signal shortens it, and never ends the watcher itself. */
async function quit(result: number): Promise<never> {
  quitting = true;
  factsCut.abort();
  await Promise.race([handOver(), waitCut]);
  if (cutWait.signal.aborted) {
    const left = await endProcesses();
    // A stop has said and recorded its own.
    if (left !== null && stopping === undefined) {
      say(left);
      await note({ kind: "stop", cause: "signal", fact: "the watcher received a signal once the command was over", left, record });
    }
    // After them: a process left behind may write the file again until its end.
    await clearProgress();
  }
  // No wait stands between the check above and here: a signal is either seen by it or comes too late for any code.
  process.exit(received ?? result);
}

/**
 * Ends the whole tree of the run, then says why and records it, then ends the watcher. The processes come first: nothing
 * that can fail or wait stands before their end (ADR-0076).
 */
function stop(cause: string, fact: string, result: number): Promise<never> {
  stopping ??= (async () => {
    const left = await endProcesses();
    say(`STOPPED (${cause}): ${fact}`);
    if (left !== null) say(left);
    const dropped = [...pending].map((report) => report.alert);
    if (dropped.length > 0) say(`the facts of ${dropped.join(" and ")} are not recorded: the stop came before they were gathered`);
    await note({ kind: "stop", cause, fact, left, test: ((await progress()) ?? done)?.running ?? null, record, ...(dropped.length > 0 ? { notRecorded: dropped } : {}) });
    // What the command wrote before its end is read first; a command that cannot die is not waited for.
    await Promise.race([over, sleep(SWEEP_MS)]);
    return quit(result);
  })();
  return stopping;
}

for (const name of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(name, () => {
    received ??= 128 + constants.signals[name];
    if (exited || quitting) cutWait.abort();
    if (!quitting) void stop("signal", `the watcher received ${name}`, received);
  });
}

say(`watching ${[command, ...args].join(" ")} (pid ${String(child.pid)}), record ${record}`);
// Read between two looks too, as the kernel does: what is seen once stays of the run.
child.on("spawn", () => void readRun());
setInterval(() => void readRun(), TABLE_MS);
let before: Look = { tree: [], outputBytes: 0, ended: null };
let counts: Counts = { still: 0, noEnd: 0 };
/** The state and CPU time of the processes, from the last look that could read them. */
let sampled: { readonly samples: readonly Sample[]; readonly at: string } | undefined;
/** The reports already made in the row of looks that goes on. */
const reported = new Set<string>();

/** Read through a call: the run may end, or a stop begin, during any wait. After either, no look is written. */
const isOver = (): boolean => ended.signal.aborted || stopping !== undefined;

for (;;) {
  await sleep(settings.intervalMs, undefined, { signal: ended.signal }).catch(() => undefined);
  if (isOver()) break;
  const found = await readRun();
  const rows = found?.rows ?? [];
  const pids = rows.map((row) => row.pid);
  const read = found === null ? null : await states(owner === undefined ? pids : [...pids, owner.pid]);
  const tree = read === null ? null : rows.flatMap((row) => {
    const state = read.get(row.pid);
    return state === undefined ? [] : [{ pid: row.pid, start: row.start, ...state }];
  });
  // A reading that fails keeps what the last one said.
  if (tree !== null) sampled = { samples: tree, at: new Date().toISOString() };
  done = (await progress()) ?? done;
  const now: Look = { tree, outputBytes, ended: done === null ? null : done.testsEnded + done.filesDone };
  const judged = judge(before, now, settings.cpuFloorMs);
  before = { ...now, tree: tree ?? before.tree };
  counts = count(counts, judged);
  if (isOver()) break;
  const files = done === null ? "" : `, ${String(done.filesDone)}/${String(done.filesTotal)} files`;
  say(`${judged.verdict}${judged.signs.length > 0 ? ` (${judged.signs.join(", ")})` : ""}${files}`);

  const reached = [
    { alert: "NO PROGRESS", due: counts.still >= settings.stillLooks, blind: false },
    { alert: "NO TEST ENDS", due: counts.noEnd >= settings.busyLooks, blind: done === null },
  ];
  for (const { alert, due, blind } of reached) {
    // One report for one row of looks. It holds processes: until one reading has worked, it waits.
    if (!due) reported.delete(alert);
    if (!due || reported.has(alert) || last === undefined) continue;
    reported.add(alert);
    say(`${alert}: the run goes on, its facts are added to ${record}${blind ? " (no progress file exists: no test can be seen to end)" : ""}`);
    const report = { alert };
    pending.add(report);
    // What this look could not read is from an earlier one, and says of when.
    const earlier = {
      ...(found === null ? { processesReadAt: last.at } : {}),
      ...(read === null && sampled !== undefined ? { statesReadAt: sampled.at } : {}),
    };
    const added = facts(last.rows, sampled?.samples ?? [])
      .then((gathered) => ({ ...earlier, ...gathered }))
      // A stop that began meanwhile names this report in its own entry, which stays the last one.
      .then((gathered) => {
        const written = (stopping === undefined ? note({ kind: alert, ...gathered }) : undefined);
        if (written !== undefined) pending.delete(report);
        return written;
      })
      .catch((error: unknown) => {
        pending.delete(report);
        say(`${alert}: the facts were not gathered: ${error instanceof Error ? error.message : String(error)}`);
      });
    gathering = Promise.all([gathering, added]);
  }

  const cause = stopCause({
    owner,
    ownerState: owner === undefined ? undefined : read?.get(owner.pid)?.state,
    table: found?.table ?? null,
    ref: refName === undefined || refAtStart === undefined ? undefined : { name: refName, atStart: refAtStart, now: await commitOf(refName, READING_MS).catch(() => null) },
    disks: await disks(),
    diskFloorMb: settings.diskFloorMb,
  });
  // A run that ended during this look is not stopped: its result is there.
  if (cause !== undefined && !isOver()) await stop(cause.cause, cause.fact, STOPPED);
}

await over;
const cut = setTimeout(() => {
  factsCut.abort();
}, FACTS_AFTER_END_MS);
await gathering;
clearTimeout(cut);
await stopping;
await quit(code ?? 1);
