/**
 * What one look of the watcher (scripts/watch-run.ts) says, and what stops a run (ADR-0076). Pure: every reading is given.
 * A look never stops a run by itself; only a proven cause does.
 */

/** One process of the run at one look. */
export interface Sample {
  readonly pid: number;
  /** With the pid, it names one process. */
  readonly start: string;
  /** As `ps` or `/proc` gives it: `U` (macOS) and `D` (Linux) wait for a disk or the swap. */
  readonly state: string;
  readonly cpuMs: number;
}

export interface Look {
  /** `null` when the processes could not be read. */
  readonly tree: readonly Sample[] | null;
  readonly outputBytes: number;
  /** Tests and test files that ended, from the progress file; `null` without one. */
  readonly ended: number | null;
}

export type Sign = "test ended" | "output" | "new process" | "cpu" | "disk wait";

export interface Judged {
  readonly verdict: "ADVANCING" | "UNKNOWN" | "STILL";
  readonly signs: readonly Sign[];
}

/** `before.tree` is the last tree that was read. A failed reading is UNKNOWN, never a sign that nothing moves. */
export function judge(before: Look, now: Look, cpuFloorMs: number): Judged {
  const signs: Sign[] = [];
  // Any change counts: a second test run of the same command starts again at 0.
  if (now.ended !== null && now.ended !== (before.ended ?? 0)) signs.push("test ended");
  if (now.outputBytes > before.outputBytes) signs.push("output");
  if (now.tree !== null && before.tree !== null) {
    const old = new Map(before.tree.map((row) => [`${String(row.pid)} ${row.start}`, row.cpuMs]));
    let cpu = 0;
    let started = false;
    for (const row of now.tree) {
      const cpuBefore = old.get(`${String(row.pid)} ${row.start}`);
      if (cpuBefore === undefined) started = true;
      else cpu += Math.max(0, row.cpuMs - cpuBefore);
    }
    if (started) signs.push("new process");
    if (cpu >= cpuFloorMs) signs.push("cpu");
    if (now.tree.some((row) => row.state.startsWith("U") || row.state.startsWith("D"))) signs.push("disk wait");
  }
  if (signs.length > 0) return { verdict: "ADVANCING", signs };
  return { verdict: now.tree === null || before.tree === null ? "UNKNOWN" : "STILL", signs };
}

export interface Counts {
  /** Looks in a row without any sign. */
  readonly still: number;
  /** Looks in a row in which no test ended; without a progress file, looks with CPU used and no output. */
  readonly busy: number;
}

/**
 * An UNKNOWN look neither counts nor starts again. With a progress file only a test or a test file that ends starts the
 * count of `busy` again: no output, new process or idle CPU does. Without one, output is what shows that something ended.
 */
export function count(counts: Counts, judged: Judged, hasProgress: boolean): Counts {
  const ended = judged.signs.includes(hasProgress ? "test ended" : "output");
  if (judged.verdict === "UNKNOWN") return counts;
  return {
    still: judged.verdict === "STILL" ? counts.still + 1 : 0,
    busy: !ended && (hasProgress || judged.signs.includes("cpu")) ? counts.busy + 1 : 0,
  };
}

export interface Proofs {
  /** The process that reads the result of the run; `undefined` for a run that was detached on purpose. */
  readonly owner: { readonly pid: number; readonly start: string } | undefined;
  /** The state of the owner as `ps` or `/proc` gives it; `undefined` when it was not read. */
  readonly ownerState: string | undefined;
  /** `null` when the processes could not be read: nothing is proven then. */
  readonly table: readonly { readonly pid: number; readonly start: string }[] | null;
  /** `now` is `null` when the ref could not be read. */
  readonly ref: { readonly name: string; readonly atStart: string; readonly now: string | null } | undefined;
  readonly disks: readonly { readonly path: string; readonly freeMb: number | null }[];
  readonly diskFloorMb: number;
}

export interface Cause {
  readonly cause: "lost" | "useless result" | "danger";
  readonly fact: string;
}

/**
 * The proven causes that stop a run. "Blocked" is not one of them yet: every lock of the factory refuses at once, takes
 * the lock of a dead process over, or gives up by itself, so no process waits for such a lock. An endless loop is a
 * person's judgement.
 */
export function stopCause(proofs: Proofs): Cause | undefined {
  const { owner, ownerState, table, ref, disks, diskFloorMb } = proofs;
  // An owner that ended stays in the table, in state Z, until its parent reads its exit code.
  const there = (table: NonNullable<Proofs["table"]>, pid: number, start: string): boolean =>
    ownerState?.startsWith("Z") !== true && table.some((row) => row.pid === pid && row.start === start);
  if (owner !== undefined && table !== null && !there(table, owner.pid, owner.start)) {
    return { cause: "lost", fact: `the owner ${String(owner.pid)} is gone` };
  }
  if (ref !== undefined && ref.now !== null && ref.now !== ref.atStart) {
    return { cause: "useless result", fact: `${ref.name} moved from ${ref.atStart} to ${ref.now}` };
  }
  const full = disks.find((disk) => disk.freeMb !== null && disk.freeMb < diskFloorMb);
  if (full === undefined) return undefined;
  return { cause: "danger", fact: `${String(full.freeMb)} MB free at ${full.path}, under the floor of ${String(diskFloorMb)} MB` };
}

/** The CPU time of `ps -o time=`: `M:SS.ss` or `H:MM:SS`. */
export function cpuTimeMs(text: string): number {
  return Math.round(text.split(":").reduce((total, part) => total * 60 + Number(part), 0) * 1000);
}

/** The lines of `ps -axo pid=,stat=,time=`, by pid. */
export function parseStates(text: string): Map<number, { state: string; cpuMs: number }> {
  return new Map(
    text.split("\n").flatMap((line) => {
      const match = /^\s*(\d+)\s+(\S+)\s+([\d:.]+)\s*$/.exec(line);
      return match === null ? [] : [[Number(match[1]), { state: match[2] ?? "", cpuMs: cpuTimeMs(match[3] ?? "") }]];
    }),
  );
}

/** The state and CPU time of one `/proc/<pid>/stat`; `utime` and `stime` are in ticks of 10 ms (USER_HZ is 100). */
export function parseStat(text: string): { state: string; cpuMs: number } | undefined {
  const fields = text.slice(text.lastIndexOf(")") + 1).trim().split(/\s+/);
  const [state, user, system] = [fields[0], Number(fields[11]), Number(fields[12])];
  if (state === undefined || !Number.isFinite(user) || !Number.isFinite(system)) return undefined;
  return { state, cpuMs: (user + system) * 10 };
}
