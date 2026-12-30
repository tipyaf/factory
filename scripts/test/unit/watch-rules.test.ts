import { describe, expect, it } from "vitest";
import { count, judge, parseStat, parseStates, stopCause, type Look, type Proofs, type Sample } from "../../watch-rules.ts";

const row = (pid: number, cpuMs: number, state = "S"): Sample => ({ pid, start: "s", state, cpuMs });
const look = (tree: readonly Sample[] | null, outputBytes = 0, ended: number | null = null): Look => ({ tree, outputBytes, ended });

describe("UN-49 what a look says", () => {
  it("UN-49 a slow run that writes, uses the CPU, starts a process or waits for a disk is advancing; a silent one is still", () => {
    const before = look([row(1, 100)]);
    expect(judge(before, look([row(1, 100)], 5), 1000)).toEqual({ verdict: "ADVANCING", signs: ["output"] });
    expect(judge(before, look([row(1, 1100)]), 1000).signs).toEqual(["cpu"]);
    expect(judge(before, look([row(1, 100), row(2, 0)]), 1000).signs).toEqual(["new process"]);
    expect(judge(before, look([row(1, 100, "U+")]), 1000).signs).toEqual(["disk wait"]);
    expect(judge(before, look([row(1, 600)]), 1000).verdict).toBe("STILL");
  });

  it("UN-49 processes that cannot be read are unknown and never count as no progress", () => {
    const judged = judge(look([row(1, 100)]), look(null), 1000);
    expect(judged.verdict).toBe("UNKNOWN");
    expect(count({ still: 4, busy: 2 }, judged, false)).toEqual({ still: 4, busy: 2 });
  });

  it("UN-49 CPU used while no test ends counts as busy, even while the run writes", () => {
    const judged = judge(look([row(1, 0)], 0, 3), look([row(1, 2000)], 10, 3), 1000);
    expect(count({ still: 0, busy: 1 }, judged, true)).toEqual({ still: 0, busy: 2 });
  });

  it("UN-49 a look that moves starts the count of still looks again", () => {
    const judged = judge(look([row(1, 100)]), look([row(1, 100)], 5), 1000);
    expect(count({ still: 4, busy: 0 }, judged, false).still).toBe(0);
  });

  it("UN-49 with a progress file only a test or a test file that ends starts the count of looks without one again", () => {
    const printing = judge(look([row(1, 0)], 0, 45), look([row(1, 0), row(2, 0)], 10, 45), 1000);
    expect(count({ still: 0, busy: 1 }, printing, true)).toEqual({ still: 0, busy: 2 });
    const silent = judge(look([row(1, 0)], 0, 45), look([row(1, 0)], 0, 45), 1000);
    expect(count({ still: 0, busy: 1 }, silent, true)).toEqual({ still: 1, busy: 2 });
    // A second test run of the same command counts from 0 again: the change is what moves, not the number.
    const again = judge(look([row(1, 0)], 0, 45), look([row(1, 0)], 0, 1), 1000);
    expect(count({ still: 1, busy: 2 }, again, true)).toEqual({ still: 0, busy: 0 });
  });

  it("UN-49 nothing is proven by a reading that failed", () => {
    const proofs: Proofs = {
      owner: { pid: 7, start: "s" },
      ownerState: undefined,
      table: null,
      ref: { name: "main", atStart: "a", now: null },
      disks: [{ path: "/", freeMb: null }],
      diskFloorMb: 100,
    };
    expect(stopCause(proofs)).toBeUndefined();
    // The same pid with another start is another process: the owner is gone.
    expect(stopCause({ ...proofs, table: [{ pid: 7, start: "later" }] })?.cause).toBe("lost");
    // Ended and not reaped: it is still in the table, and it reads nothing any more.
    const zombie = { ...proofs, table: [{ pid: 7, start: "s" }] };
    expect(stopCause(zombie)).toBeUndefined();
    expect(stopCause({ ...zombie, ownerState: "Z+" })?.cause).toBe("lost");
  });

  it("UN-49 the state and the CPU time of ps and of /proc are read", () => {
    expect([...parseStates("  12 Ss    1:02.50\n  13 R+  1:00:00.00\nnot a line\n")]).toEqual([
      [12, { state: "Ss", cpuMs: 62_500 }],
      [13, { state: "R+", cpuMs: 3_600_000 }],
    ]);
    expect(parseStat("12 (a ) b) D 1 2 3 4 5 6 7 8 9 10 150 50 0 0")).toEqual({ state: "D", cpuMs: 2000 });
  });
});
