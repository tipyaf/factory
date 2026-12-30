import { describe, expect, it } from "vitest";
import { count, judge, parseStat, parseStates, stopCause, type Look, type Proofs, type Sample } from "../../watch-rules.ts";

const row = (pid: number, cpuMs: number, state = "S"): Sample => ({ pid, start: "s", state, cpuMs });
const look = (tree: readonly Sample[] | null, outputBytes = 0, testsEnded: number | null = null): Look => ({ tree, outputBytes, testsEnded });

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

  it("UN-49 nothing is proven by a reading that failed", () => {
    const proofs: Proofs = {
      owner: { pid: 7, start: "s" },
      table: null,
      ref: { name: "main", atStart: "a", now: null },
      disks: [{ path: "/", freeMb: null }],
      diskFloorMb: 100,
    };
    expect(stopCause(proofs)).toBeUndefined();
    // The same pid with another start is another process: the owner is gone.
    expect(stopCause({ ...proofs, table: [{ pid: 7, start: "later" }] })?.cause).toBe("lost");
  });

  it("UN-49 the state and the CPU time of ps and of /proc are read", () => {
    expect([...parseStates("  12 Ss    1:02.50\n  13 R+  1:00:00.00\nnot a line\n")]).toEqual([
      [12, { state: "Ss", cpuMs: 62_500 }],
      [13, { state: "R+", cpuMs: 3_600_000 }],
    ]);
    expect(parseStat("12 (a ) b) D 1 2 3 4 5 6 7 8 9 10 150 50 0 0")).toEqual({ state: "D", cpuMs: 2000 });
  });
});
