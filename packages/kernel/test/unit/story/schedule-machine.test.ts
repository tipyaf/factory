import { describe, expect, it } from "vitest";
import { earliestPause } from "../../../src/story/schedule-lines.ts";
import { memoryShort, planTick, type RunningCommand, type SchedulePlan, type TickInput, type WorldRequest } from "../../../src/story/schedule-plan.ts";
import { SCHEDULE_STAGES, type ScheduleStage } from "../../../src/story/schedule.ts";

/** REQ-086/S-2: what the measure of the machine and a usage pause hold. */

const NOW = "2026-12-30T12:00:00.000Z";
const UNTIL = "2026-12-30T15:00:00.000Z";
const AFTER = "2026-12-30T15:00:01.000Z";

const ARGV: Readonly<Partial<Record<ScheduleStage, readonly string[]>>> = {
  breakdown: ["spec", "breakdown"],
  specs: ["gate", "specs"],
  build: ["request", "run"],
  acceptance: ["request", "accept"],
};

/** A request ready for `stage`, side by side with any other, with a file of its own. */
function ready(request: string, stage: ScheduleStage, extra: Partial<WorldRequest> = {}): WorldRequest {
  const states = Object.fromEntries(SCHEDULE_STAGES.map((name) => [name, "open"])) as Record<ScheduleStage, "open">;
  const unit = { request, stage, argv: [...(ARGV[stage] ?? []), request], exclusive: false };
  return {
    request,
    standing: { request, states, reasons: {}, current: stage, unit, wait: null },
    footprint: { known: true, files: [`src/${request}.ts`] },
    groups: [["S-1"]],
    delivered: false,
    inFlight: false,
    ignored: false,
    baseMoved: [],
    held: false,
    ...extra,
  };
}

const IDLE = { load: 0.5, cores: 12, memoryShort: false };
const RUNNING: RunningCommand = { request: "REQ-001", exclusive: false, stage: "build" };

/** A tick at a ceiling of 8; the requests are in rank order. */
function tick(requests: readonly WorldRequest[], extra: Partial<TickInput> = {}): SchedulePlan {
  return planTick({ requests, backlog: { order: requests.map((item) => item.request), after: {} }, ceiling: 8, running: [], now: NOW, openPr: false, ...extra });
}

/** The same tick while the build of REQ-001, the first request, runs. */
function besideBuild(others: readonly WorldRequest[], extra: Partial<TickInput> = {}): SchedulePlan {
  return tick([ready("REQ-001", "build", { inFlight: true }), ...others], { running: [RUNNING], ...extra });
}

function started(plan: SchedulePlan): string[] {
  return plan.start.map((unit) => unit.request);
}

/** The reasons of a request as text: `<code>` or `<code> <detail>`. */
function said(plan: SchedulePlan, request: string): string[] {
  const entry = plan.entries.find((item) => item.request === request);
  if (entry === undefined) throw new Error(`no entry for ${request}`);
  return entry.reasons.map((reason) => (reason.detail === undefined ? reason.code : `${reason.code} ${reason.detail}`));
}

function ago(ms: number): string {
  return new Date(Date.parse(NOW) - ms).toISOString();
}

describe("REQ-086/S-2 the load of the machine", () => {
  it("REQ-086/S-2/AC-1 holds a second build, lets a specs stage start, and records the deviation", () => {
    const plan = besideBuild([ready("REQ-002", "build"), ready("REQ-003", "specs")], { machine: { ...IDLE, load: 14.2 } });
    expect(said(plan, "REQ-002")).toEqual(["load 14.2 of 12 cores"]);
    expect(started(plan)).toEqual(["REQ-003"]);
    expect(plan.deviations).toEqual([{ request: "REQ-002", reason: "load 14.2 of 12 cores", ahead: "REQ-003" }]);
  });

  it("REQ-086/S-2/AC-1 holds from a load equal to the cores, an acceptance too, and nothing below it or without facts", () => {
    for (const stage of ["build", "acceptance"] as const) {
      const others = [ready("REQ-002", stage)];
      expect(said(besideBuild(others, { machine: { ...IDLE, load: 12 } }), "REQ-002"), stage).toEqual(["load 12 of 12 cores"]);
      expect(started(besideBuild(others, { machine: { ...IDLE, load: 11.9 } })), stage).toEqual(["REQ-002"]);
      expect(started(besideBuild(others)), stage).toEqual(["REQ-002"]);
    }
  });
});

describe("REQ-086/S-2 the memory and a fresh start", () => {
  const second = [ready("REQ-002", "build")];

  it("REQ-086/S-2/AC-2 each hold a second build, which starts when neither is there", () => {
    expect(said(besideBuild(second, { machine: { ...IDLE, memoryShort: true } }), "REQ-002")).toEqual(["memory"]);
    expect(said(besideBuild(second, { machine: IDLE, lastStart: ago(20_000) }), "REQ-002")).toEqual(["settling"]);
    expect(started(besideBuild(second, { machine: IDLE, lastStart: ago(61_000) }))).toEqual(["REQ-002"]);
  });

  it("REQ-086/S-2/AC-2 a start settles for less than 60 s", () => {
    expect(said(besideBuild(second, { machine: IDLE, lastStart: ago(59_999) }), "REQ-002")).toEqual(["settling"]);
    expect(started(besideBuild(second, { machine: IDLE, lastStart: ago(60_000) }))).toEqual(["REQ-002"]);
  });

  it("REQ-086/S-2/AC-2 a build chosen earlier in the tick settles too, a specs stage does not", () => {
    const builds = tick([ready("REQ-002", "build"), ready("REQ-003", "acceptance")], { machine: IDLE });
    expect(started(builds)).toEqual(["REQ-002"]);
    expect(said(builds, "REQ-003")).toEqual(["settling"]);
    expect(started(tick([ready("REQ-002", "specs"), ready("REQ-003", "build")], { machine: IDLE }))).toEqual(["REQ-002", "REQ-003"]);
  });
});

describe("REQ-086/S-2 one unit always goes on", () => {
  const LOADED = { load: 30, cores: 12, memoryShort: true };

  it("REQ-086/S-2/AC-3 the better ranked build starts on a loaded machine where nothing runs, and the other waits", () => {
    const plan = tick([ready("REQ-002", "build"), ready("REQ-001", "build")], { machine: LOADED, lastStart: ago(5_000) });
    expect(started(plan)).toEqual(["REQ-002"]);
    expect(said(plan, "REQ-001")).toEqual(["load 30 of 12 cores"]);
  });

  it("REQ-086/S-2/AC-3 a command of any stage that runs, or is chosen first in the tick, is that unit", () => {
    const specs = ready("REQ-001", "specs");
    const build = ready("REQ-002", "build");
    const beside = tick([specs, build], { machine: LOADED, running: [{ request: "REQ-001", exclusive: false, stage: "specs" }] });
    expect(started(beside)).toEqual([]);
    expect(said(beside, "REQ-002")).toEqual(["load 30 of 12 cores"]);
    const chosen = tick([specs, build], { machine: LOADED });
    expect(started(chosen)).toEqual(["REQ-001"]);
    expect(said(chosen, "REQ-002")).toEqual(["load 30 of 12 cores"]);
  });
});

describe("REQ-086/S-2 a usage pause", () => {
  it("REQ-086/S-2/AC-4 holds the other requests until its time, which a run waits for, also when the paused one is held", () => {
    for (const held of [false, true]) {
      const requests = [ready("REQ-001", "build", { pausedUntil: UNTIL, held }), ready("REQ-002", "breakdown")];
      const what = held ? "held" : "not held";
      const before = tick(requests);
      expect(started(before), what).toEqual([]);
      expect(said(before, "REQ-001"), what).toEqual(held ? ["held"] : [`paused ${UNTIL}`]);
      expect(said(before, "REQ-002"), what).toEqual([`quota until ${UNTIL}`]);
      expect(earliestPause(before), what).toBe(UNTIL);

      const after = tick(requests, { now: AFTER });
      expect(started(after), what).toContain("REQ-002");
      expect(earliestPause(after), what).toBeNull();
    }
  });
});

describe("REQ-086/S-2 the memory values of the system", () => {
  it("REQ-086/S-2/AC-6 memory is short under a tenth available on Linux and at level 4 on macOS, and not for a value that is missing or odd", () => {
    const linux = (available: string, total = "1000 kB"): string => `MemTotal:       ${total}\nMemFree:        1 kB\nMemAvailable:   ${available}\n`;
    expect(memoryShort("linux", linux("99 kB"))).toBe(true);
    expect(memoryShort("darwin", "4\n")).toBe(true);
    for (const text of [linux("100 kB"), linux("none"), linux("0 kB", "none"), "MemAvailable: 1 kB\n", "MemTotal: 1000 kB\n", "4\n", "", undefined]) {
      expect(memoryShort("linux", text), `linux ${String(text)}`).toBe(false);
    }
    for (const text of ["1\n", "2\n", "44\n", "4x\n", "-4\n", linux("99 kB"), "", undefined]) {
      expect(memoryShort("darwin", text), `darwin ${String(text)}`).toBe(false);
    }
  });
});
