import type { RateWindow } from "@factory/kernel/src/measure/claude-code-output.ts";
import type { RunRecord } from "@factory/kernel/src/measure/record.ts";
import { describe, expect, it } from "vitest";
import { limitsOf } from "../../../src/rules/usage.ts";
import { at, runRecord } from "../../support/read-records.ts";
import type { UsageLimit } from "../../support/spec-files.ts";

const NOW = "2026-12-21T00:00:00.000Z";
const LATER = "2026-12-22T00:00:00.000Z";
const PAST = "2026-12-20T23:00:00.000Z";

function limit(window: string, utilization: number | null, resets_at: string | null = LATER): RateWindow {
  return { window, utilization, resets_at };
}

function run(minute: number, ...rate_limit: readonly RateWindow[]): RunRecord {
  return runRecord("REQ-010/S-1", minute, rate_limit.length === 0 ? {} : { rate_limit });
}

/** The limits of one project, its windows by name. */
function limitOf(runs: readonly RunRecord[]): UsageLimit | undefined {
  const [first, ...others]: readonly UsageLimit[] = limitsOf({ projects: [{ project: "alpha", runs }], now: NOW });
  expect(others).toEqual([]);
  return first;
}

describe("REQ-072/S-3 limitsOf", () => {
  it("REQ-072/S-3/AC-2 each window comes from the latest record that holds it, and a window that is over is left out", () => {
    const projects = [
      // The newer record comes first: the time decides, not the order.
      { project: "newer-window", runs: [run(9, limit("five_hour", 0.2)), run(1, limit("five_hour", 0.95), limit("seven_day", 0.5))] },
      { project: "past-reset", runs: [run(1, limit("five_hour", 0.99, PAST), limit("seven_day", 0.5))] },
      { project: "unnamed-first", runs: [run(1, limit("unnamed", null)), run(2, limit("five_hour", 0.2))] },
      { project: "window-gone", runs: [run(1, limit("seven_day", 0.99, PAST)), run(2, limit("five_hour", 0.2))] },
      { project: "no-limit", runs: [run(1)] },
    ];
    const limits: readonly UsageLimit[] = limitsOf({ projects, now: NOW });
    expect(limits).toHaveLength(projects.length);
    const byProject = new Map(limits.map((one) => [one.project, { ...one, windows: [...one.windows].sort((a, b) => a.window.localeCompare(b.window)) }]));

    const fiveHour = (minute: number) => ({ window: "five_hour", utilization: 0.2, resets_at: LATER, at: at(minute), state: "below" });
    const sevenDay = { window: "seven_day", utilization: 0.5, resets_at: LATER, at: at(1), state: "below" };
    expect(byProject.get("newer-window")).toEqual({ project: "newer-window", known: true, state: "below", windows: [fiveHour(9), sevenDay] });
    const over = { window: "five_hour", utilization: 0.99, resets_at: PAST, at: at(1), state: "unknown" };
    expect(byProject.get("past-reset")).toEqual({ project: "past-reset", known: true, state: "unknown", windows: [over, sevenDay] });
    expect(byProject.get("unnamed-first")).toEqual({ project: "unnamed-first", known: true, state: "below", windows: [fiveHour(2)] });
    expect(byProject.get("window-gone")).toEqual({ project: "window-gone", known: true, state: "below", windows: [fiveHour(2)] });
    expect(byProject.get("no-limit")).toEqual({ project: "no-limit", known: false, state: "unknown", windows: [] });
  });

  it("REQ-072/S-3/AC-2 one near window makes the project near, also beside an unknown one and after a run that reports none", () => {
    const near = limitOf([run(1, limit("five_hour", 0.95), limit("seven_day", null)), run(2)]);
    expect(near).toMatchObject({ known: true, state: "near" });
    expect(near?.windows.map(({ window, state }) => [window, state]).sort()).toEqual([["five_hour", "near"], ["seven_day", "unknown"]]);
  });

  it("REQ-072/S-3/AC-2 an unnamed entry of the latest record that reports a limit is kept, and the project is unknown", () => {
    const refused = limitOf([run(1, limit("five_hour", 0.2)), run(2, limit("unnamed", null)), run(3)]);
    expect(refused).toMatchObject({ known: true, state: "unknown" });
    expect(refused?.windows.map(({ window, state }) => [window, state]).sort()).toEqual([["five_hour", "below"], ["unnamed", "unknown"]]);
  });
});
