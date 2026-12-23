import type { LiveRun, LiveState } from "@factory/kernel/src/story/live-run.ts";
import { describe, expect, it } from "vitest";
import { liveChange, type LiveRow, type StoredLiveRow } from "../../../src/rules/live.ts";

type Checkout = Parameters<typeof liveChange>[0]["checkouts"][number];

const ALPHA = { company: "local", id: 7 };
const BETA = { company: "other", id: 8 };

function run(name: string, state: LiveState): { run: LiveRun; state: LiveState } {
  return {
    run: {
      format: 1,
      name,
      target: "REQ-010/S-1",
      step: "red",
      agent: "test-author",
      runner: "container",
      started_at: "2026-12-23T10:11:12.345Z",
      time_limit_ms: 2_700_000,
      pid: 4321,
      process_start: state === "unknown" ? null : "Wed Dec 23 10:11:12 2026",
    },
    state,
  };
}

/** The row that `run(name, state)` of this checkout gives. */
function rowOf(name: string, state: LiveState, checkout: string, project = ALPHA): LiveRow {
  return {
    companyId: project.company,
    projectId: project.id,
    name,
    checkout,
    target: "REQ-010/S-1",
    step: "red",
    agent: "test-author",
    runner: "container",
    startedAt: "2026-12-23T10:11:12.345Z",
    timeLimitMs: 2_700_000,
    pid: 4321,
    processStart: state === "unknown" ? null : "Wed Dec 23 10:11:12 2026",
  };
}

/** Runs `liveChange` on stored rows given with their state; `put` by name and `remove` by id, in order. */
function change(stored: readonly (readonly [id: number, name: string, checkout: string, state: LiveState])[], checkouts: readonly Checkout[]) {
  const rows: StoredLiveRow[] = stored.map(([id, name, checkout, state]) => ({ ...rowOf(name, state, checkout), id, seenAt: "2026-12-23T10:12:00.000Z" }));
  const states = new Map(stored.map(([id, , , state]) => [id, state]));
  const { put, remove } = liveChange({ rows, checkouts, rowState: (row: StoredLiveRow) => states.get(row.id) ?? "unknown" });
  return {
    put: [...put].sort((left: LiveRow, right: LiveRow) => left.name.localeCompare(right.name)),
    remove: [...remove].sort((left: number, right: number) => left - right),
  };
}

describe("REQ-061/S-5 liveChange", () => {
  it("REQ-061/S-5/AC-1 puts the runs that are not dead and removes the dead rows and those whose file is gone", () => {
    const changed = change(
      [
        [11, "known", "/work/one", "unknown"],
        [12, "ended", "/work/one", "dead"],
        [13, "gone", "/work/one", "alive"],
        [14, "unread-alive", "/work/two", "alive"],
        [15, "unread-dead", "/work/two", "dead"],
        [16, "undeclared-alive", "/work/three", "alive"],
        [17, "undeclared-dead", "/work/three", "dead"],
      ],
      [
        { path: "/work/one", project: ALPHA, runs: [run("new", "alive"), run("known", "unknown"), run("ended", "dead")], readable: true },
        { path: "/work/two", project: BETA, runs: [], readable: false },
        { path: "/work/four", project: null, runs: [run("no-project", "alive")], readable: true },
      ],
    );
    expect(changed.put).toEqual([rowOf("known", "unknown", "/work/one"), rowOf("new", "alive", "/work/one")]);
    expect(changed.remove).toEqual([12, 13, 15, 17]);
  });

  it("REQ-061/S-5/AC-1 keeps the rows that cannot be judged and still puts the runs read in an unreadable checkout", () => {
    const changed = change(
      [
        [21, "unread", "/work/two", "unknown"],
        [22, "undeclared", "/work/three", "unknown"],
      ],
      [{ path: "/work/two", project: BETA, runs: [run("read", "alive"), run("read-dead", "dead")], readable: false }],
    );
    expect(changed).toEqual({ put: [rowOf("read", "alive", "/work/two", BETA)], remove: [] });
  });
});
