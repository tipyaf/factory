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
    expect(count({ still: 4, noEnd: 2 }, judged)).toEqual({ still: 4, noEnd: 2 });
  });

  it("UN-49 every look in which no test and no test file ended counts, whatever makes the run look alive", () => {
    const before = look([row(1, 0)], 0, 45);
    const alive = [
      look([row(1, 0)], 10, 45), // output
      look([row(1, 0), row(2, 0)], 0, 45), // a new process
      look([row(1, 2000)], 0, 45), // CPU
      look([row(1, 0, "U")], 0, 45), // a disk wait
      look([row(1, 0)], 0, 45), // nothing at all
    ];
    for (const now of alive) expect(count({ still: 0, noEnd: 2 }, judge(before, now, 1000)).noEnd).toBe(3);
    // Without a progress file no test can be seen to end.
    expect(count({ still: 0, noEnd: 2 }, judge(look([row(1, 0)]), look([row(1, 0)], 10), 1000)).noEnd).toBe(3);
  });

  it("UN-49 a look that moves starts the count of still looks again", () => {
    const judged = judge(look([row(1, 100)]), look([row(1, 100)], 5), 1000);
    expect(count({ still: 4, noEnd: 0 }, judged).still).toBe(0);
  });

  it("UN-49 a test or a test file that ends starts the count of looks without one again", () => {
    // A second test run of the same command counts from 0 again: the change is what moves, not the number.
    for (const ended of [46, 1]) {
      const judged = judge(look([row(1, 0)], 0, 45), look([row(1, 0)], 0, ended), 1000);
      expect(count({ still: 1, noEnd: 2 }, judged)).toEqual({ still: 0, noEnd: 0 });
    }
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
