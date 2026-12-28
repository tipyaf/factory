import { describe, expect, it } from "vitest";
import { toEnd, type ProcessRow } from "../../../src/story/process-tree.ts";

function row(pid: number, ppid: number, pgid: number, start = `start-${String(pid)}`): ProcessRow {
  return { pid, ppid, pgid, start };
}

function pids(rows: readonly ProcessRow[]): number[] {
  return rows.map((item) => item.pid).sort((a, b) => a - b);
}

/** The command, in the group of the shell that started it. */
const SELF = { pid: 10, pgid: 9 };
/** The first process, the shell, the command, a sibling in its group and a stranger: none of them is signalled. */
const SPARED = [row(1, 0, 1), row(9, 1, 9), row(10, 9, 9), row(11, 9, 9), row(400, 1, 400)];
const CHILD_IN_GROUP = row(100, 10, 9);
/** A child that leads a group, a grandchild in that group, and a process of it whose parent is gone. */
const OTHER_GROUP = [row(200, 10, 200), row(201, 200, 200), row(202, 1, 200)];

describe("REQ-074/S-2 the processes a command ends", () => {
  it("REQ-074/S-2/AC-4 chooses the descendants and the groups they are in, not its parents, a sibling or a stranger", () => {
    const table = [...SPARED, CHILD_IN_GROUP, ...OTHER_GROUP];
    expect(pids(toEnd({ table, known: [], self: SELF }))).toEqual([100, 200, 201, 202]);
  });

  it("REQ-074/S-2/AC-4 leaves out a pid that another process has taken since the first choice", () => {
    const known = toEnd({ table: [...SPARED, CHILD_IN_GROUP, ...OTHER_GROUP], known: [], self: SELF });
    const reused = row(100, 10, 9, "a later start");
    expect(pids(toEnd({ table: [...SPARED, reused, ...OTHER_GROUP], known, self: SELF }))).toEqual([200, 201, 202]);
  });
});
