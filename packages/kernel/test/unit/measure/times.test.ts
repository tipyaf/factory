import { describe, expect, it } from "vitest";
import { asleepMs, buildTimes, splitTime } from "../../../src/measure/times.ts";
import type { StepRecord } from "../../../src/story/steps.ts";

type StepTime = Parameters<typeof buildTimes>[0][number];
interface Named {
  readonly target: string;
}

describe("REQ-081/S-3 the sleep rule", () => {
  it("REQ-081/S-3/AC-1 a gap in the ticks is sleep, and leaves the span it falls in", () => {
    expect(asleepMs([0, 1000, 2000, 3_602_000, 3_603_000])).toBe(3_599_000);
    expect(asleepMs([0, 59_000, 118_000, 177_000])).toBe(0);
    const ticks = [0, 1000, 2000, 3_602_000, 3_603_000, 3_604_000, 7_204_000];
    expect(splitTime(ticks, [{ from: 1000, to: 3_603_000 }], [{ from: 3_604_000, to: 7_204_000 }])).toEqual({ asleep_ms: 7_198_000, agents_ms: 3000, checks_ms: 1000 });
  });

  it("REQ-081/S-3/AC-1 a gap of exactly 60 seconds is work, one millisecond more is sleep", () => {
    expect(asleepMs([0, 60_000])).toBe(0);
    expect(asleepMs([0, 60_001])).toBe(59_001);
  });

  it("REQ-081/S-3/AC-1 two commands that run at the same time count once", () => {
    const ticks = [0, 1000, 2000, 3000, 4000, 5000, 6000];
    const checks = [{ from: 0, to: 3000 }, { from: 2000, to: 5000 }, { from: 2500, to: 2700 }];
    expect(splitTime(ticks, [], checks)).toEqual({ asleep_ms: 0, agents_ms: 0, checks_ms: 5000 });
  });
});

/** A line of `times.jsonl`; `parts` are its wall, asleep, agents and checks times. */
function time(target: string, step: StepTime["step"], parts: readonly [number, number, number, number], ok = true): StepTime {
  const [wall_ms, asleep_ms, agents_ms, checks_ms] = parts;
  return { at: "2026-12-01T10:00:00.000Z", level: "L0", target, step, ok, wall_ms, asleep_ms, agents_ms, checks_ms };
}

function landed(target: string, day: string): StepRecord {
  return { at: `${day}T10:00:00.000Z`, level: "L0", target, step: "landed" };
}

const [FIRST, SECOND, THIRD, FOURTH, FIFTH] = ["REQ-010/S-1", "REQ-010/S-2", "REQ-010/S-3", "REQ-010/S-4", "REQ-010/S-5"] as const;

describe("REQ-081/S-3 the report of the times", () => {
  it("REQ-081/S-3/AC-4 each story has its parts, and the two groups show the slowdown", () => {
    const times = [
      time(FIRST, "red", [100, 0, 60, 20]),
      time(FIRST, "land", [50, 10, 0, 30]),
      time(SECOND, "red", [200, 0, 100, 40]),
      time(SECOND, "land", [60, 0, 0, 50]),
      time(THIRD, "red", [400, 100, 200, 50]),
      time(THIRD, "land", [100, 0, 0, 90]),
      time(FOURTH, "red", [500, 0, 300, 150]),
      time(FOURTH, "land", [100, 0, 0, 70]),
    ];
    const steps = [landed(FIRST, "2026-11-20"), landed(SECOND, "2026-11-25"), landed(THIRD, "2026-12-02"), landed(FOURTH, "2026-12-03"), landed(FIFTH, "2026-12-04")];
    const report = buildTimes(times, steps, { since: "2026-12-01" });

    const story = (target: string): unknown => report.stories.find((item: Named) => item.target === target);
    expect(story(FIRST)).toMatchObject({ measured: true, landed_at: "2026-11-20T10:00:00.000Z", wall_ms: 150, asleep_ms: 10, agents_ms: 60, checks_ms: 50, other_ms: 30 });
    expect(story(SECOND)).toMatchObject({ measured: true, wall_ms: 260, asleep_ms: 0, agents_ms: 100, checks_ms: 90, other_ms: 70 });
    expect(story(THIRD)).toMatchObject({ measured: true, wall_ms: 500, asleep_ms: 100, agents_ms: 200, checks_ms: 140, other_ms: 60 });
    expect(story(FOURTH)).toMatchObject({ measured: true, wall_ms: 600, asleep_ms: 0, agents_ms: 300, checks_ms: 220, other_ms: 80 });

    const step = (name: string): unknown => report.steps.find((item: { readonly step: string }) => item.step === name);
    expect(report.steps).toHaveLength(2);
    expect(step("red")).toEqual({ step: "red", count: 4, agents_ms: 660, checks_ms: 260, other_ms: 180 });
    expect(step("land")).toEqual({ step: "land", count: 4, agents_ms: 0, checks_ms: 240, other_ms: 60 });

    const before = { total_ms: 200, agents_ms: 80, checks_ms: 70, other_ms: 50 };
    const since = { total_ms: 500, agents_ms: 250, checks_ms: 180, other_ms: 70 };
    expect(report.groups).toEqual([
      { name: "before", count: 2, mean: before, median: before },
      { name: "since", count: 2, mean: since, median: since },
    ]);
    expect(report.difference).toEqual({ total_ms: 300, agents_ms: 170, checks_ms: 110, other_ms: 20 });
    expect(report.not_measured).toBe(1);
  });

  it("REQ-081/S-3/AC-4 without a date one group holds the measured stories of the target, and a landing that failed measures nothing", () => {
    const times = [
      time(FIRST, "red", [100, 0, 100, 0]),
      time(FIRST, "land", [100, 0, 0, 100]),
      time(SECOND, "red", [200, 0, 200, 0]),
      time(SECOND, "land", [100, 0, 0, 100]),
      time(THIRD, "red", [900, 0, 900, 0]),
      time(THIRD, "land", [100, 0, 0, 100]),
      time(FOURTH, "red", [5000, 0, 5000, 0]),
      time(FOURTH, "land", [5000, 0, 0, 5000], false),
      time("REQ-011/S-1", "red", [7000, 0, 7000, 0]),
      time("REQ-011/S-1", "land", [7000, 0, 0, 7000]),
    ];
    const steps = [FIRST, SECOND, THIRD, FOURTH, "REQ-011/S-1"].map((target) => landed(target, "2026-12-02"));
    const report = buildTimes(times, steps, { target: "REQ-010" });
    expect(report.groups).toEqual([
      {
        name: "all",
        count: 3,
        mean: { total_ms: 500, agents_ms: 400, checks_ms: 100, other_ms: 0 },
        median: { total_ms: 300, agents_ms: 200, checks_ms: 100, other_ms: 0 },
      },
    ]);
    expect(report.difference).toBeUndefined();
    expect(report.not_measured).toBe(1);
    expect(report.stories.map((item: Named) => item.target)).not.toContain("REQ-011/S-1");
  });
});
