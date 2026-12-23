import { describe, expect, it } from "vitest";
import { parseProcStat, parsePs, runTree, type ProcessRow } from "../../../src/story/process-tree.ts";

const PS = [
  "    1     0     1 Tue Dec  1 08:00:00 2026",
  "  100    10    10 Wed Dec 23 09:05:01 2026",
  "ps: a line of another form",
  "78318   100 78318 Wed Dec 23 09:05:02 2026",
  "",
].join("\n");

/** A `/proc/<pid>/stat` line whose program name holds a `)`; field 22 is the start in ticks. */
const STAT = "4242 (a ) b) S 100 4200 4100 0 -1 4194304 10 0 0 0 1 2 0 0 20 0 1 0 987654 1000000 200 18446744073709551615\n";

function row(pid: number, ppid: number, pgid: number, start = `start-${String(pid)}`): ProcessRow {
  return { pid, ppid, pgid, start };
}

function pids(rows: readonly ProcessRow[]): number[] {
  return rows.map((item) => item.pid).sort((a, b) => a - b);
}

const SELF = { pid: 10, pgid: 10 };
const ENGINE = row(100, 10, 10);
const ORPHAN = row(200, 1, 200);
/** What the table holds besides the engine and its child. */
const OTHERS = [
  row(1, 0, 1),
  row(10, 1, 10),
  row(11, 1, 10),
  ORPHAN,
  row(201, 1, 200),
  row(300, 1, 300, "a later start"),
  row(301, 1, 300),
];
const KNOWN = [ENGINE, ORPHAN, row(300, 100, 300)];

describe("REQ-061/S-1 the processes of a run", () => {
  it("REQ-061/S-1/AC-3 reads the rows of ps and of a /proc stat line", () => {
    const rows = parsePs(PS);
    expect(rows.map(({ pid, ppid, pgid }: ProcessRow) => [pid, ppid, pgid])).toEqual([
      [1, 0, 1],
      [100, 10, 10],
      [78318, 100, 78318],
    ]);
    expect(new Set(rows.map((item: ProcessRow) => item.start)).size).toBe(3);
    expect(parseProcStat(STAT, "boot-1")).toEqual({ pid: 4242, ppid: 100, pgid: 4200, start: "boot-1/987654" });
    expect(parseProcStat("4242 (cut", "boot-1")).toBeUndefined();
  });

  it("REQ-061/S-1/AC-3 finds the engine, its child and a known orphan with its group, and nothing of fx or of a reused pid", () => {
    const table = [...OTHERS, ENGINE, row(101, 100, 10)];
    expect(pids(runTree({ table, known: KNOWN, engine: 100, self: SELF }))).toEqual([100, 101, 200, 201]);

    const reused = [...OTHERS, row(100, 1, 100, "another program"), row(102, 1, 100)];
    expect(pids(runTree({ table: reused, known: KNOWN, engine: null, self: SELF }))).toEqual([200, 201]);
  });

  it("REQ-061/S-1/AC-3 keeps the group of an engine that has ended, and never returns the kernel itself", () => {
    const leader = row(100, 10, 100);
    const table = [row(1, 0, 1), row(10, 1, 10), row(103, 1, 100)];
    expect(pids(runTree({ table, known: [leader], engine: null, self: SELF }))).toEqual([103]);

    const nested = [leader, row(104, 100, 100), row(105, 100, 100)];
    expect(pids(runTree({ table: nested, known: [], engine: 100, self: { pid: 105, pgid: 100 } }))).toEqual([100, 104]);
  });
});
