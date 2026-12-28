import type { ChildProcess } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { toEnd, type ProcessRow } from "../story/process-tree.ts";

const SIGNALS = ["SIGTERM", "SIGINT", "SIGHUP"] as const;
const POLL_MS = 50;
const TABLE_MS = 1000;
const KILL_AFTER_MS = 5000;
const AFTER_KILL_MS = 1000;

type TableReader = () => Promise<ProcessRow[] | null>;

let stopping = false;
const writes = new Set<Promise<unknown>>();
const undos = new Set<() => Promise<void>>();
/** The groups this process created: signalled only when the process table cannot be read. */
const groups = new Set<number>();

/** Read through a call: a signal may change it during any wait. */
const closed = (): boolean => stopping;

const never = (): Promise<never> => new Promise<never>(() => undefined);

/** Starts `work` and gives its result only when no signal has arrived, before the start or since. */
export async function gated<T>(work: () => Promise<T>): Promise<T> {
  if (closed()) return never();
  try {
    const result = await work();
    return closed() ? await never() : result;
  } catch (error) {
    if (closed()) return never();
    throw error;
  }
}

/** A write that has begun: the process does not end on a signal before it has. */
export function writing(write: Promise<void>): Promise<void> {
  writes.add(write);
  return write.finally(() => writes.delete(write));
}

/** Runs `undo` if a signal ends the process before the returned function is called. */
export function undoOnStop(undo: () => Promise<void>): () => void {
  undos.add(undo);
  return () => void undos.delete(undo);
}

function send(pid: number, name: NodeJS.Signals | 0): boolean {
  try {
    process.kill(pid, name);
    return true;
  } catch {
    return false;
  }
}

/** Keeps the group that `child`, started detached, leads. */
export function keepGroup(child: ChildProcess): void {
  const pid = child.pid;
  if (pid === undefined) return;
  groups.add(pid);
  child.once("exit", () => {
    if (!send(-pid, 0)) groups.delete(pid);
  });
}

async function withinSecond(read: TableReader): Promise<ProcessRow[] | null> {
  const late = new AbortController();
  const table = await Promise.race([read(), sleep(TABLE_MS, null, { signal: late.signal }).catch(() => null)]);
  late.abort();
  return table;
}

/** Sends `name` to what is to be ended now; the targets signalled, a group as a negative number. */
async function signalAll(read: TableReader, known: Map<string, ProcessRow>, name: NodeJS.Signals): Promise<number[]> {
  const table = await withinSecond(read);
  let targets: number[];
  if (table === null) targets = [...groups].map((group) => -group);
  else {
    const pgid = table.find((row) => row.pid === process.pid)?.pgid ?? process.pid;
    const rows = toEnd({ table, known: [...known.values()], self: { pid: process.pid, pgid } });
    for (const row of rows) known.set(`${String(row.pid)} ${row.start}`, row);
    targets = rows.map((row) => row.pid);
  }
  return targets.filter((target) => send(target, name));
}

async function waitGone(targets: readonly number[], until: number, hurry: () => boolean): Promise<void> {
  while (targets.some((target) => send(target, 0)) && performance.now() < until && !hurry()) await sleep(POLL_MS);
}

async function endAll(read: TableReader, hurry: () => boolean): Promise<void> {
  const killAt = performance.now() + KILL_AFTER_MS;
  const known = new Map<string, ProcessRow>();
  let targets = await signalAll(read, known, "SIGTERM");
  // once those are gone, one more reading finds what they started meanwhile
  while (targets.length > 0 && performance.now() < killAt && !hurry()) {
    await waitGone(targets, killAt, hurry);
    if (targets.some((target) => send(target, 0))) break;
    targets = await signalAll(read, known, "SIGTERM");
  }
  if (targets.length === 0) return;
  const left = await signalAll(read, known, "SIGKILL");
  await waitGone(left, performance.now() + AFTER_KILL_MS, () => false);
}

/**
 * From the first SIGTERM, SIGINT or SIGHUP on, closes the gate, ends every process this one started, calls `release`
 * and ends by that signal. A second signal ends the wait before SIGKILL.
 */
export function endOnSignal(read: TableReader, release: () => void): void {
  let again = false;
  const finish = async (name: NodeJS.Signals): Promise<void> => {
    await endAll(read, () => again).catch(() => undefined);
    await Promise.allSettled([...writes]);
    await Promise.allSettled([...undos].map((undo) => undo()));
    release();
    for (const signal of SIGNALS) process.removeAllListeners(signal);
    // a timer holds the process until the signal is delivered
    setTimeout(() => undefined, AFTER_KILL_MS);
    process.kill(process.pid, name);
  };
  const stop = (name: NodeJS.Signals): void => {
    if (stopping) {
      again = true;
      return;
    }
    stopping = true;
    void finish(name);
  };
  for (const signal of SIGNALS) process.on(signal, stop);
}
