import { describe, expect, it } from "vitest";
import type { Footprint } from "../../../src/story/footprint.ts";
import { planTick } from "../../../src/story/schedule-plan.ts";
import { SCHEDULE_STAGES, type ScheduleStage, type Standing, type Unit, type Wait } from "../../../src/story/schedule.ts";
import type { Backlog } from "../../../src/story/schedule-world.ts";

const NOW = "2026-12-19T12:00:00.000Z";
const UNTIL = "2026-12-19T15:00:00.000Z";

const ARGV: Readonly<Partial<Record<ScheduleStage, (id: string) => string[]>>> = {
  breakdown: (id) => ["spec", "breakdown", id],
  specs: (id) => ["gate", "specs", id],
  build: (id) => ["request", "run", id],
  acceptance: (id) => ["request", "accept", id],
  pr: (id) => ["request", "pr", id],
};
const EXCLUSIVE: readonly ScheduleStage[] = ["design", "breakdown", "architecture", "specs"];

/** A request of the world, as `readWorld` gives it. */
interface WorldRequest {
  readonly request: string;
  readonly standing: Standing;
  readonly footprint: Footprint;
  readonly groups: readonly (readonly string[])[];
  readonly delivered: boolean;
  readonly inFlight: boolean;
  readonly ignored: boolean;
  readonly baseMoved: readonly string[];
  readonly pausedUntil?: string;
  readonly held: boolean;
  readonly blocked?: string;
}

interface Running {
  readonly request: string | null;
  readonly exclusive: boolean;
  readonly label?: string;
  /** The stage of the command, as the scheduler names it. */
  readonly stage?: ScheduleStage;
}

function unitOf(request: string, stage: ScheduleStage): Unit {
  const argv = ARGV[stage];
  if (argv === undefined) throw new Error(`no command for ${stage}`);
  return { request, stage, argv: argv(request), exclusive: EXCLUSIVE.includes(stage) };
}

function standingOf(request: string, current: ScheduleStage | null, unit: Unit | null, wait: Wait | null): Standing {
  const states = Object.fromEntries(SCHEDULE_STAGES.map((stage) => [stage, "open"])) as Record<ScheduleStage, "open">;
  return { request, states, reasons: {}, current, unit, wait };
}

function known(...files: string[]): Footprint {
  return { known: true, files };
}

const UNKNOWN: Footprint = { known: false, why: ["S-1 has no predicted_files"] };

let disjoint = 0;

/** A footprint that no other one made by this function shares. */
function own(): Footprint {
  disjoint += 1;
  return known(`src/own-${String(disjoint)}.ts`);
}

/** A request ready for `stage`: its unit is the stage's, nothing holds it. */
function ready(request: string, stage: ScheduleStage, extra: Partial<WorldRequest> = {}): WorldRequest {
  return {
    request,
    standing: standingOf(request, stage, unitOf(request, stage), null),
    footprint: own(),
    groups: [["S-1"]],
    delivered: false,
    inFlight: false,
    ignored: false,
    baseMoved: [],
    held: false,
    ...extra,
  };
}

/** A request whose standing waits: no unit. */
function waiting(request: string, current: ScheduleStage | null, wait: Wait, extra: Partial<WorldRequest> = {}): WorldRequest {
  return { ...ready(request, "build", extra), standing: standingOf(request, current, null, wait) };
}

interface Reason {
  readonly code: string;
  readonly detail?: string;
}

interface PlanEntry {
  readonly request: string;
  readonly decision: string;
  readonly stage?: ScheduleStage | null;
  readonly reasons: readonly Reason[];
}

interface Deviation {
  readonly request: string;
  readonly reason: string;
  readonly ahead: string;
}

/** What `planTick` gives for one tick. */
interface SchedulePlan {
  readonly entries: readonly PlanEntry[];
  readonly start: readonly Unit[];
  readonly deviations: readonly Deviation[];
  readonly delivered: readonly string[];
  readonly ignored: readonly string[];
}

interface Tick {
  readonly requests: readonly WorldRequest[];
  readonly ceiling: number;
  readonly running?: readonly Running[];
  readonly after?: Readonly<Record<string, readonly string[]>>;
  readonly openPr?: boolean;
}

function tick(input: Tick): SchedulePlan {
  const order = input.requests.filter((item) => !item.ignored).map((item) => item.request);
  const backlog: Backlog = { order, after: input.after ?? {} };
  const plan: SchedulePlan = planTick({ requests: input.requests, backlog, ceiling: input.ceiling, running: input.running ?? [], now: NOW, openPr: input.openPr ?? false });
  return plan;
}

type Entry = PlanEntry;

function entryOf(plan: SchedulePlan, request: string): Entry {
  const entry = plan.entries.find((item) => item.request === request);
  if (entry === undefined) throw new Error(`no entry for ${request}`);
  return entry;
}

/** The reasons of an entry as text: `<code>` or `<code> <detail>`. */
function said(plan: SchedulePlan, request: string): string[] {
  return entryOf(plan, request).reasons.map((reason) => (reason.detail === undefined ? reason.code : `${reason.code} ${reason.detail}`));
}

function decision(plan: SchedulePlan, request: string): string {
  return entryOf(plan, request).decision;
}

function started(plan: SchedulePlan): string[] {
  return plan.start.map((unit) => unit.request);
}

function deviations(plan: SchedulePlan): { request: string; reason: string; ahead: string }[] {
  return plan.deviations.map((item) => ({ request: item.request, reason: item.reason, ahead: item.ahead }));
}

/** AC-1's first input: ten requests, one of each kind that is not eligible, and REQ-009 ready; REQ-007 is ready too without its pause. */
function notEligible(pause: Partial<WorldRequest> = { pausedUntil: UNTIL }): SchedulePlan {
  return tick({
    ceiling: 4,
    after: { "REQ-008": ["REQ-004"], "REQ-009": ["REQ-001"] },
    requests: [
      waiting("REQ-001", null, { kind: "merge" }, { delivered: true }),
      waiting("REQ-002", "design", { kind: "human", what: "design validation" }),
      ready("REQ-003", "build", { held: true, inFlight: true }),
      ready("REQ-004", "build", { blocked: "build failed", inFlight: true }),
      waiting("REQ-005", "specs", { kind: "failed", stage: "specs", target: "REQ-005/S-1" }),
      waiting("REQ-006", null, { kind: "merge" }),
      ready("REQ-007", "build", pause),
      ready("REQ-008", "build"),
      ready("REQ-009", "build"),
      ready("REQ-010", "build", { ignored: true }),
    ],
  });
}

describe("planTick", () => {
  it("REQ-033/S-8/AC-1 gives every request an entry and says why each one that is not eligible waits", () => {
    const plan = notEligible();
    expect(plan.entries.map((entry) => entry.request)).toEqual(["REQ-001", "REQ-002", "REQ-003", "REQ-004", "REQ-005", "REQ-006", "REQ-007", "REQ-008", "REQ-009", "REQ-010"]);
    expect(decision(plan, "REQ-001")).toBe("delivered");
    expect(said(plan, "REQ-001")).toEqual([]);
    expect(said(plan, "REQ-002")).toEqual(["human design validation"]);
    expect(said(plan, "REQ-003")).toEqual(["held"]);
    expect(said(plan, "REQ-004")).toEqual(["blocked build failed"]);
    expect(said(plan, "REQ-005")).toEqual(["failed REQ-005/S-1"]);
    expect(said(plan, "REQ-006")).toEqual(["merge"]);
    expect(said(plan, "REQ-007")).toEqual([`paused ${UNTIL}`]);
    expect(said(plan, "REQ-008")).toEqual(["after REQ-004 (blocked)"]);
    // REQ-086/S-2: the pause of REQ-007 holds the start of every other request.
    expect(said(plan, "REQ-009")).toEqual([`quota until ${UNTIL}`]);
    for (const id of ["REQ-002", "REQ-003", "REQ-004", "REQ-005", "REQ-006", "REQ-007", "REQ-008", "REQ-009"]) expect(decision(plan, id), id).toBe("wait");
    expect(decision(plan, "REQ-010")).toBe("ignored");
    expect(said(plan, "REQ-010")).toEqual(["no-records"]);
    expect(entryOf(plan, "REQ-001").stage ?? null).toBeNull();
    expect(entryOf(plan, "REQ-010").stage ?? null).toBeNull();
    expect(plan.start).toEqual([]);
    expect(plan.delivered).toEqual(["REQ-001"]);
    expect(plan.ignored).toEqual(["REQ-010"]);
  });

  it("REQ-033/S-8/AC-1 records a deviation only for the requests that were eligible and passed over", () => {
    const plan = notEligible({});
    expect(plan.start).toEqual([unitOf("REQ-007", "build"), unitOf("REQ-009", "build")]);
    expect(deviations(plan)).toEqual([{ request: "REQ-008", reason: "after REQ-004 (blocked)", ahead: "REQ-009" }]);
    // REQ-086/S-2: nothing starts beside a pause, so nothing is passed over.
    expect(deviations(notEligible())).toEqual([]);
  });

  it("REQ-033/S-8/AC-1 a pull request unit waits for --open-pr", () => {
    const requests = [ready("REQ-010", "pr")];
    const closed = tick({ requests, ceiling: 1, openPr: false });
    expect(decision(closed, "REQ-010")).toBe("wait");
    expect(said(closed, "REQ-010")).toEqual(["needs-open-pr"]);
    expect(closed.start).toEqual([]);

    const open = tick({ requests, ceiling: 1, openPr: true });
    expect(decision(open, "REQ-010")).toBe("start");
    expect(open.start).toEqual([unitOf("REQ-010", "pr")]);
  });

  it("REQ-033/S-8/AC-1 a request whose command runs now is not started again", () => {
    const plan = tick({ requests: [ready("REQ-011", "build")], ceiling: 1, running: [{ request: "REQ-011", exclusive: false }] });
    expect(decision(plan, "REQ-011")).toBe("wait");
    expect(said(plan, "REQ-011")).toEqual(["running"]);
    expect(plan.start).toEqual([]);
  });

  it("REQ-033/S-8/AC-2 chains the builds whose footprints overlap a request in flight or chosen in the same tick", () => {
    const plan = tick({
      ceiling: 8,
      requests: [
        ready("REQ-001", "build", { inFlight: true, footprint: known("src/a.ts") }),
        ready("REQ-002", "build", { footprint: known("src/a.ts", "src/b.ts") }),
        ready("REQ-003", "build", { footprint: known("src/c.ts") }),
        ready("REQ-004", "build", { footprint: known("src/c.ts", "src/d.ts") }),
        ready("REQ-005", "build", { footprint: UNKNOWN }),
        ready("REQ-006", "build", { footprint: known("src/e.ts"), baseMoved: ["src/e.ts"] }),
      ],
    });
    expect(started(plan)).toEqual(["REQ-001", "REQ-003"]);
    expect(said(plan, "REQ-002")).toEqual(["overlap REQ-001 (src/a.ts)"]);
    expect(said(plan, "REQ-004")).toEqual(["overlap REQ-003 (src/c.ts)"]);
    expect(entryOf(plan, "REQ-005").reasons).toEqual([
      { code: "overlap", detail: "REQ-001 (unknown)" },
      { code: "overlap", detail: "REQ-003 (unknown)" },
    ]);
    expect(said(plan, "REQ-006")).toEqual(["base-moved src/e.ts"]);
    expect(deviations(plan)).toEqual([{ request: "REQ-002", reason: "overlap REQ-001 (src/a.ts)", ahead: "REQ-003" }]);
  });

  it("REQ-033/S-8/AC-2 a held request in flight still holds an overlapping build, and a specs stage ignores footprints", () => {
    const plan = tick({
      ceiling: 8,
      requests: [
        ready("REQ-001", "build", { held: true, inFlight: true, footprint: known("src/a.ts") }),
        ready("REQ-002", "build", { footprint: known("src/a.ts") }),
        ready("REQ-008", "breakdown", { footprint: UNKNOWN }),
      ],
    });
    expect(said(plan, "REQ-001")).toEqual(["held"]);
    expect(said(plan, "REQ-002")).toEqual(["overlap REQ-001 (src/a.ts)"]);
    expect(decision(plan, "REQ-008")).toBe("start");
    expect(started(plan)).toEqual(["REQ-008"]);
  });

  it("REQ-033/S-8/AC-2 a request running now holds an overlapping build", () => {
    const plan = tick({
      ceiling: 8,
      running: [{ request: "REQ-001", exclusive: false }],
      requests: [ready("REQ-001", "build", { footprint: known("src/a.ts") }), ready("REQ-002", "build", { footprint: known("src/a.ts") })],
    });
    expect(said(plan, "REQ-001")).toEqual(["running"]);
    expect(said(plan, "REQ-002")).toEqual(["overlap REQ-001 (src/a.ts)"]);
    expect(plan.start).toEqual([]);
  });
});

describe("planTick: two requests in flight on the same file", () => {
  const inFlight = (request: string): WorldRequest => ready(request, "build", { inFlight: true, footprint: known("src/a.ts") });
  const ORDERS = [["REQ-001", "REQ-002"], ["REQ-002", "REQ-001"]] as const;

  it("REQ-074/S-8/AC-8 the better ranked one starts and only the other waits, whatever the ceiling and the order", () => {
    for (const ceiling of [1, 2]) {
      for (const [first, second] of ORDERS) {
        const plan = tick({ ceiling, requests: [inFlight(first), inFlight(second)] });
        const what = `${first} before ${second}, ceiling ${String(ceiling)}`;
        expect(started(plan), what).toEqual([first]);
        expect(said(plan, first), what).toEqual([]);
        expect(decision(plan, second), what).toBe("wait");
        expect(said(plan, second), what).toContain(`overlap ${first} (src/a.ts)`);
      }
    }
  });

  it("REQ-074/S-8/AC-8 the one whose command runs holds the other back whatever the rank, and a third in flight starts nothing on their file", () => {
    for (const [first, second] of ORDERS) {
      for (const running of [first, second]) {
        const other = running === first ? second : first;
        const plan = tick({ ceiling: 2, requests: [inFlight(first), inFlight(second)], running: [{ request: running, exclusive: false }] });
        expect(plan.start, `${running} runs`).toEqual([]);
        expect(said(plan, running)).toContain("running");
        expect(said(plan, other)).toContain(`overlap ${running} (src/a.ts)`);
      }
    }
    const three = tick({ ceiling: 3, requests: [inFlight("REQ-003"), inFlight("REQ-001"), inFlight("REQ-002")] });
    expect(started(three)).toEqual(["REQ-003"]);
    for (const id of ["REQ-001", "REQ-002"]) expect(said(three, id), id).toContain("overlap REQ-003 (src/a.ts)");
  });
});

describe("planTick: the stage of the command that runs", () => {
  it("REQ-083/S-3/AC-4 a design, breakdown, architecture or specs command holds no build by its files; any other command, or a request in flight, does", () => {
    const beside = (stage: ScheduleStage | undefined, inFlight = false): SchedulePlan =>
      tick({
        ceiling: 4,
        requests: [ready("REQ-001", "breakdown", { footprint: UNKNOWN, inFlight }), ready("REQ-002", "build", { footprint: known("src/a.ts") })],
        running: [{ request: "REQ-001", exclusive: false, ...(stage === undefined ? {} : { stage }) }],
      });
    for (const stage of ["design", "breakdown", "architecture", "specs"] as const) {
      const plan = beside(stage);
      expect(said(plan, "REQ-001"), stage).toEqual(["running"]);
      expect(said(plan, "REQ-002"), stage).toEqual([]);
      expect(started(plan), stage).toEqual(["REQ-002"]);
    }
    const holding = { build: beside("build"), acceptance: beside("acceptance"), pr: beside("pr"), "no stage": beside(undefined), "specs, in flight": beside("specs", true) };
    for (const [what, plan] of Object.entries(holding)) {
      expect(said(plan, "REQ-002"), what).toEqual(["overlap REQ-001 (unknown)"]);
      expect(plan.start, what).toEqual([]);
    }
  });
});

/** AC-3's five requests, all ready, with disjoint known footprints. */
function five(): WorldRequest[] {
  return [ready("REQ-001", "build"), ready("REQ-002", "build"), ready("REQ-003", "acceptance"), ready("REQ-004", "breakdown"), ready("REQ-005", "build")];
}

const FIVE = ["REQ-001", "REQ-002", "REQ-003", "REQ-004", "REQ-005"];

describe("planTick capacity", () => {
  it("REQ-033/S-8/AC-3 the ceiling bounds the starts and exclusive wins over ceiling", () => {
    const plan = tick({ requests: five(), ceiling: 2 });
    expect(started(plan)).toEqual(["REQ-001", "REQ-002"]);
    expect(said(plan, "REQ-003")).toEqual(["ceiling 2"]);
    expect(said(plan, "REQ-004")).toEqual(["exclusive REQ-001"]);
    expect(said(plan, "REQ-005")).toEqual(["ceiling 2"]);
    expect(deviations(plan)).toEqual([]);
  });

  it("REQ-033/S-8/AC-3 an exclusive stage waits for what was chosen before it, and the ones below start", () => {
    const plan = tick({ requests: five(), ceiling: 8 });
    expect(started(plan)).toEqual(["REQ-001", "REQ-002", "REQ-003", "REQ-005"]);
    expect(said(plan, "REQ-004")).toEqual(["exclusive REQ-001"]);
    expect(deviations(plan)).toEqual([{ request: "REQ-004", reason: "exclusive REQ-001", ahead: "REQ-005" }]);
  });

  it("REQ-033/S-8/AC-3 an exclusive stage names the running request before the chosen ones", () => {
    const plan = tick({
      requests: [...five(), ready("REQ-009", "build", { inFlight: true })],
      ceiling: 8,
      running: [{ request: "REQ-009", exclusive: false }],
    });
    expect(started(plan)).toEqual(["REQ-001", "REQ-002", "REQ-003", "REQ-005"]);
    expect(said(plan, "REQ-009")).toEqual(["running"]);
    expect(said(plan, "REQ-004")).toEqual(["exclusive REQ-009"]);
    expect(deviations(plan)).toEqual([{ request: "REQ-004", reason: "exclusive REQ-009", ahead: "REQ-005" }]);
  });

  it("REQ-033/S-8/AC-3 an exclusive command running holds every other request", () => {
    const plan = tick({
      requests: [...five(), ready("REQ-009", "build", { inFlight: true })],
      ceiling: 8,
      running: [{ request: "REQ-009", exclusive: true }],
    });
    for (const id of FIVE) expect(said(plan, id), id).toEqual(["exclusive REQ-009"]);
    expect(said(plan, "REQ-009")).toEqual(["running"]);
    expect(plan.start).toEqual([]);
    expect(deviations(plan)).toEqual([]);
  });

  it("REQ-033/S-8/AC-3 a command a person started is exclusive and holds every request", () => {
    const plan = tick({ requests: five(), ceiling: 8, running: [{ request: null, exclusive: true, label: "pid 4242" }] });
    for (const id of FIVE) {
      expect(decision(plan, id), id).toBe("wait");
      expect(said(plan, id), id).toEqual(["exclusive pid 4242"]);
    }
    expect(plan.start).toEqual([]);
    expect(deviations(plan)).toEqual([]);
  });
});
