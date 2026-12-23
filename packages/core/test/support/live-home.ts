/** Live files, live rows and the processes they name, for the tests of the live runs. */
import { spawn } from "node:child_process";
import { once } from "node:events";
import { writeLiveRun } from "@factory/kernel/src/engine/live-files.ts";
import { readProcesses } from "@factory/kernel/src/engine/process.ts";
import type { Problem } from "@factory/kernel/src/spec/read.ts";
import type { LiveRun } from "@factory/kernel/src/story/live-run.ts";
import { openCopy } from "../../src/db/database.ts";
import { dataFolder, rowsOf, type Run } from "./import-home.ts";

export interface LiveDocument {
  readonly live: number | null;
  readonly removed: number | null;
  readonly problems: readonly Problem[];
}

type CoreDatabase = Extract<ReturnType<typeof openCopy>, { ok: true }>["database"];

/** The start of a process that is not the one of any test. */
export const OLD_START = "Wed Dec 23 10:11:12 2026";

export function liveRun(name: string, change: Partial<LiveRun> = {}): LiveRun {
  return {
    format: 1,
    name,
    target: "REQ-010/S-1",
    step: "red",
    agent: "test-author",
    runner: "direct",
    started_at: "2026-12-23T10:11:12.345Z",
    time_limit_ms: 2_700_000,
    pid: process.pid,
    process_start: null,
    ...change,
  };
}

/** Writes the live file of a run as the kernel does. */
export async function writeLive(checkout: string, run: LiveRun): Promise<void> {
  const problems = await writeLiveRun(checkout, run);
  if (problems.length > 0) throw new Error(`the live file was refused: ${JSON.stringify(problems)}`);
}

/** The pid of a process that has ended. */
export async function endedPid(): Promise<number> {
  const child = spawn(process.execPath, ["--version"], { stdio: "ignore" });
  await once(child, "exit");
  if (child.pid === undefined) throw new Error("the process did not start");
  return child.pid;
}

/** The start of the test's own process; `null` where the process table cannot be read, as in the macOS sandbox. */
export async function ownStart(): Promise<string | null> {
  return (await readProcesses())?.find((row) => row.pid === process.pid)?.start ?? null;
}

export function liveOf(run: Run): LiveDocument {
  try {
    return JSON.parse(run.stdout) as LiveDocument;
  } catch {
    throw new Error(`stdout is not one JSON document: ${run.stdout}\n${run.stderr}`);
  }
}

/** Works on the migrated database of this home, opened as the commands do. */
export function withCopy<T>(home: string, work: (database: CoreDatabase) => T): T {
  const opened = openCopy({ folder: dataFolder(home), home });
  if (!opened.ok) throw new Error(`the open was refused: ${JSON.stringify(opened.problems)}`);
  try {
    return work(opened.database);
  } finally {
    opened.database.close();
  }
}

/** The rows of every table but `live_runs`, the epoch of the copy with them; without the last id SQLite may note for `live_runs`. */
export function otherTablesOf(home: string): Readonly<Record<string, unknown>> {
  const tables = rowsOf(home, "SELECT name FROM sqlite_schema WHERE type = 'table' AND name <> 'live_runs' ORDER BY name").map((row) => String(row["name"]));
  // The table `events` has no rowid.
  const rows = (table: string) => rowsOf(home, `SELECT * FROM "${table}" ORDER BY ${table === "events" ? "n" : "rowid"}`);
  return Object.fromEntries(tables.map((table) => [table, table === "sqlite_sequence" ? rows(table).filter((row) => row["name"] !== "live_runs") : rows(table)]));
}
