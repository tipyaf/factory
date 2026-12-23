import { describe, expect, it } from "vitest";
import { entryExit } from "../../../src/engine/container-entry.ts";
import { endLimit } from "../../../src/story/container.ts";
import { limitReason, limitStop } from "../../../src/story/run-limits.ts";
import { readRunnerSettings } from "../../../src/story/runner-settings.ts";

/** The text of `memory.events` of a control group; `oom` and `oom_group_kill` count other things than a killed process. */
function memoryEvents(kills: number): string {
  return `low 0\nhigh 0\nmax 12\noom 3\noom_kill ${String(kills)}\noom_group_kill 2\n`;
}

describe("REQ-061/S-3 the end of a container run", () => {
  it("REQ-061/S-3/AC-4 gives one meaning to each end: a kill for memory, a killed container, a stop of the kernel", () => {
    const exits: readonly (readonly [number | null, string | null, number, number])[] = [
      // code, signal, then what entryExit gives without a kill for memory and with one
      [0, null, 0, 0],
      [1, null, 1, 98],
      [2, null, 2, 98],
      [97, null, 1, 98],
      [98, null, 1, 98],
      [137, null, 1, 98],
      [null, "SIGKILL", 1, 98],
    ];
    for (const [code, signal, plain, killed] of exits) {
      const label = `${String(code)} ${String(signal)}`;
      expect([memoryEvents(0), null, "low 0\n"].map((text) => entryExit({ code, signal }, text)), label).toEqual([plain, plain, plain]);
      expect(entryExit({ code, signal }, memoryEvents(1)), label).toBe(killed);
    }

    const codes = [98, 137, 1, 0];
    expect(codes.map((code) => endLimit({ code, limit: null, stopped: false }))).toEqual(["RUN_MEMORY_LIMIT", "RUN_CONTAINER_KILLED", null, null]);
    expect(codes.map((code) => endLimit({ code, limit: null, stopped: true }))).toEqual([null, null, null, null]);
    expect([98, 137].map((code) => endLimit({ code, limit: "RUN_TIME_LIMIT", stopped: false }))).toEqual(["RUN_TIME_LIMIT", "RUN_TIME_LIMIT"]);

    const { settings } = readRunnerSettings("runner:\n  memory_mb: 2048\n  worktree_mb: 512\n");
    const worktree = limitReason("RUN_WORKTREE_LIMIT", settings).message;
    const memory = limitReason("RUN_MEMORY_LIMIT", settings).message;
    const container = limitReason("RUN_CONTAINER_KILLED", settings).message;
    expect(new Set([worktree, memory, container]).size).toBe(3);
    expect(worktree).toContain("536870912");
    expect(memory).toContain("2147483648");
    expect(container).toContain("memory limit");
    expect(limitStop([{ code: "RUN_CONTAINER_KILLED", message: container, line: 1 }])).toBe(true);
  });
});
