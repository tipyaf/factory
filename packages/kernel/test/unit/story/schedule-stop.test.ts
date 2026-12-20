import { describe, expect, it } from "vitest";
import { SCHEDULE_STAGES, type ScheduleStage, type StageState, type Standing, type Unit } from "../../../src/story/schedule.ts";
import type { SchedulePlan } from "../../../src/story/schedule-plan.ts";
import {
  capTargets,
  childrenText,
  classifyEnd,
  deferral,
  madeProgress,
  maxStartsVerdict,
  parseChildren,
  recoverChildren,
  SCHEDULED_BY_ENV,
  type ScheduleResult,
  scheduleDocument,
  scheduleExit,
  spawnRequest,
  stopStep,
} from "../../../src/story/schedule-stop.ts";

const NOW = 1_800_000_000_000;
const TOKEN = "0123456789abcdef0123456789abcdef";
const STARTED_AT = "2026-12-19T10:00:00.000Z";
const BUILD_010 = ["request", "run", "REQ-010"];

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function unitOf(request: string, stage: ScheduleStage, argv: readonly string[]): Unit {
  return { request, stage, argv, exclusive: stage === "specs" };
}

function standingOf(current: ScheduleStage, unit: Unit, states: Readonly<Partial<Record<ScheduleStage, StageState>>> = {}): Standing {
  const all = Object.fromEntries(SCHEDULE_STAGES.map((stage) => [stage, states[stage] ?? "open"])) as Record<ScheduleStage, StageState>;
  return { request: "REQ-010", states: all, reasons: {}, current, unit, wait: null };
}

describe("REQ-033/S-5 the rules of a run", () => {
  it("REQ-033/S-5/AC-1 classifyEnd tells done, no-progress, paused, cap, failed and stopped", () => {
    const until = "2026-12-19T15:00:00.000Z";
    expect(classifyEnd({ exit: 0, progress: true, capReached: false, stopped: false })).toEqual({ reason: "done" });
    expect(classifyEnd({ exit: 0, progress: false, capReached: false, stopped: false })).toEqual({ reason: "no-progress" });
    expect(classifyEnd({ exit: 1, progress: false, pausedUntil: until, capReached: false, stopped: false })).toEqual({
      reason: "paused",
      codes: ["USAGE_LIMIT"],
    });
    expect(classifyEnd({ exit: 1, progress: false, capReached: true, stopped: false })).toEqual({ reason: "cap", codes: ["COST_CAP_REACHED"] });
    expect(classifyEnd({ exit: 1, progress: false, pausedUntil: until, capReached: true, stopped: false })).toEqual({
      reason: "paused",
      codes: ["USAGE_LIMIT"],
    });
    expect(classifyEnd({ exit: 1, progress: false, capReached: false, stopped: false })).toEqual({ reason: "failed" });
    expect(classifyEnd({ exit: 2, progress: false, capReached: false, stopped: false })).toEqual({ reason: "failed" });
    expect(classifyEnd({ exit: null, progress: false, capReached: false, stopped: false })).toEqual({ reason: "failed" });
  });

  it("REQ-033/S-5/AC-1 a child that ended after the stop signal is stopped whatever it answered", () => {
    expect(classifyEnd({ exit: 0, progress: true, capReached: false, stopped: true })).toEqual({ reason: "stopped" });
    expect(classifyEnd({ exit: null, progress: false, capReached: false, stopped: true })).toEqual({ reason: "stopped" });
  });

  it("REQ-033/S-5/AC-1 madeProgress sees a change of stage, of state or of unit", () => {
    const build = unitOf("REQ-010", "build", BUILD_010);
    const accept = unitOf("REQ-010", "acceptance", ["request", "accept", "REQ-010"]);
    const specs1 = unitOf("REQ-010", "specs", ["gate", "specs", "REQ-010/S-1"]);
    const specs2 = unitOf("REQ-010", "specs", ["gate", "specs", "REQ-010/S-2"]);
    expect(madeProgress(standingOf("build", build), standingOf("build", build))).toBe(false);
    expect(madeProgress(standingOf("build", build), standingOf("acceptance", accept))).toBe(true);
    expect(madeProgress(standingOf("specs", specs1, { specs: "stale" }), standingOf("specs", specs1, { specs: "open" }))).toBe(true);
    expect(madeProgress(standingOf("specs", specs1), standingOf("specs", specs2))).toBe(true);
    expect(madeProgress(standingOf("build", build, { build: "failed" }), standingOf("build", build, { build: "failed" }))).toBe(false);
  });

  it("REQ-033/S-5/AC-2 capTargets keeps the request and its unlanded stories in story-number order", () => {
    const stories = [
      { id: "S-10", landed: false },
      { id: "S-2", landed: false },
      { id: "S-1", landed: true },
    ];
    expect(capTargets("REQ-010", stories)).toEqual(["REQ-010", "REQ-010/S-2", "REQ-010/S-10"]);
    expect(capTargets("REQ-010", [])).toEqual(["REQ-010"]);
  });

  it("REQ-033/S-5/AC-2 maxStartsVerdict stops a run at its number of starts", () => {
    expect(maxStartsVerdict({ maxStarts: 2, started: 1, left: 1 })).toBeUndefined();
    expect(maxStartsVerdict({ maxStarts: 2, started: 2, left: 0 })).toEqual({ outcome: "idle" });
    expect(maxStartsVerdict({ maxStarts: 2, started: 2, left: 1 })).toEqual({
      outcome: "max-starts",
      problem: { code: "SCHEDULE_MAX_STARTS", message: "2 units started; run fx schedule run again to go on" },
    });
  });

  it("REQ-033/S-5/AC-2 deferral waits for another command's recent records and not for the run's own", () => {
    const deferred = { ageMs: 12_000, waitMs: 48_000, line: "deferred REQ-010: written 12 s ago by another command" };
    expect(deferral({ request: "REQ-010", lastRecordAt: iso(NOW - 12_000), now: NOW })).toEqual(deferred);
    expect(deferral({ request: "REQ-010", lastRecordAt: iso(NOW - 12_000), ownEndedAt: iso(NOW - 30_000), now: NOW })).toEqual(deferred);
    expect(deferral({ request: "REQ-010", lastRecordAt: iso(NOW - 60_000), now: NOW })).toBeUndefined();
    expect(deferral({ request: "REQ-010", lastRecordAt: iso(NOW - 12_000), ownEndedAt: iso(NOW - 1_000), now: NOW })).toBeUndefined();
    expect(deferral({ request: "REQ-010", now: NOW })).toBeUndefined();
  });

  it("REQ-033/S-5/AC-3 the stop does nothing without a stop, sends SIGTERM, then SIGKILL after the grace", () => {
    const T = NOW;
    expect(stopStep({ marker: false, signals: 0, running: 2, now: T })).toBe("none");
    expect(stopStep({ marker: true, signals: 0, running: 2, now: T })).toBe("term");
    expect(stopStep({ marker: true, signals: 0, termAt: T, running: 2, now: T + 9_999 })).toBe("wait");
    expect(stopStep({ marker: true, signals: 0, termAt: T, running: 2, now: T + 10_000 })).toBe("kill");
  });

  it("REQ-033/S-5/AC-3 a second signal sends SIGKILL at once", () => {
    const T = NOW;
    expect(stopStep({ marker: false, signals: 1, termAt: T, running: 2, now: T + 1_000 })).toBe("wait");
    expect(stopStep({ marker: false, signals: 2, termAt: T, running: 2, now: T + 1_000 })).toBe("kill");
  });

  it("REQ-033/S-5/AC-3 the stop gives up after the kill wait and is done when no child runs", () => {
    const T = NOW;
    const K = T + 10_000;
    expect(stopStep({ marker: true, signals: 0, termAt: T, killAt: K, running: 1, now: K + 4_999 })).toBe("wait");
    expect(stopStep({ marker: true, signals: 0, termAt: T, killAt: K, running: 1, now: K + 5_000 })).toBe("give-up");
    expect(stopStep({ marker: true, signals: 0, running: 0, now: T })).toBe("done");
  });

  it("REQ-033/S-5/AC-4 the children file is read back", () => {
    const child = { request: "REQ-010", stage: "build" as const, argv: BUILD_010, pid: 4242, startedAt: STARTED_AT };
    const text = childrenText(TOKEN, [child]);
    expect(text.endsWith("}\n")).toBe(true);
    expect(text).toContain('\n  "format": 1');
    expect(parseChildren(text)).toEqual({ token: TOKEN, children: [child] });
    expect(parseChildren(childrenText(TOKEN, []))).toEqual({ token: TOKEN, children: [] });
  });

  it("REQ-033/S-5/AC-4 a text that is not a children file gives undefined", () => {
    const child = { request: "REQ-010", stage: "build", argv: BUILD_010, pid: 4242, startedAt: STARTED_AT };
    const file = (fields: Record<string, unknown>, children: readonly Record<string, unknown>[] = [child]): string =>
      JSON.stringify({ format: 1, token: TOKEN, children, ...fields });
    expect(parseChildren("{ not json")).toBeUndefined();
    expect(parseChildren(file({ format: 2 }))).toBeUndefined();
    expect(parseChildren(file({ token: TOKEN.slice(1) }))).toBeUndefined();
    expect(parseChildren(file({}, [{ ...child, pid: 0 }]))).toBeUndefined();
    expect(parseChildren(file({}, [{ ...child, stage: "deploy" }]))).toBeUndefined();
    expect(parseChildren(file({}, [{ ...child, request: "REQ-1" }]))).toBeUndefined();
    expect(parseChildren(file({}, [{ ...child, startedAt: "2026-02-30T00:00:00.000Z" }]))).toBeUndefined();
  });

  describe("REQ-033/S-5/AC-4 recovery", () => {
    const children = [
      { request: "REQ-010", stage: "build" as const, argv: BUILD_010, pid: 4242, startedAt: STARTED_AT },
      { request: "REQ-011", stage: "acceptance" as const, argv: ["request", "accept", "REQ-011"], pid: 4343, startedAt: STARTED_AT },
      { request: "REQ-014", stage: "build" as const, argv: ["request", "run", "REQ-014"], pid: 4444, startedAt: STARTED_AT },
    ];
    const latest = [
      { request: "REQ-014", step: "scheduled", stage: "build" as const, command: ["request", "run", "REQ-014"] },
      { request: "REQ-010", step: "scheduled", stage: "build" as const, command: BUILD_010 },
      { request: "REQ-011", step: "schedule_ended", stage: "acceptance" as const, command: ["request", "accept", "REQ-011"] },
      { request: "REQ-012", step: "scheduled", stage: "specs" as const, command: ["gate", "specs", "REQ-012/S-1"] },
      { request: "REQ-013", step: "schedule_ended", stage: "build" as const, command: ["request", "run", "REQ-013"] },
    ];

    it("REQ-033/S-5/AC-4 a restart keeps the live child and ends the units whose end was not seen", () => {
      const recovered = recoverChildren({ children, alive: [4242], latest });
      expect(recovered.running).toEqual([children[0]]);
      expect(recovered.problems).toEqual([
        {
          code: "SCHEDULE_CHILD_RUNNING",
          message: "a child of an earlier scheduler is still running: REQ-010 build (pid 4242); wait for it or run with --wait",
        },
      ]);
      expect(recovered.ends).toEqual([
        { request: "REQ-012", stage: "specs", command: ["gate", "specs", "REQ-012/S-1"] },
        { request: "REQ-014", stage: "build", command: ["request", "run", "REQ-014"] },
      ]);
    });

    it("REQ-033/S-5/AC-4 with no child alive every unscheduled end is told, in request-number order", () => {
      const recovered = recoverChildren({ children, alive: [], latest });
      expect(recovered.running).toEqual([]);
      expect(recovered.problems).toEqual([]);
      expect(recovered.ends.map((end: { request: string }) => end.request)).toEqual(["REQ-010", "REQ-012", "REQ-014"]);
    });
  });

  it("REQ-033/S-5/AC-5 a child gets a copy of the unit's argv, the root and the token replacing an old one", () => {
    const unit = unitOf("REQ-010", "build", ["request", "run", "REQ-010"]);
    const env = { HOME: "/home/u", PATH: "/bin", FX_DEBUG: "1", FACTORY_SCHEDULED_BY: "old" };
    const given = { ...env };
    const spawned = spawnRequest({ unit, root: "/r", env, token: "T" });
    expect(spawned.argv).toEqual(["request", "run", "REQ-010"]);
    expect(spawned.argv).not.toBe(unit.argv);
    expect(spawned.cwd).toBe("/r");
    expect(spawned.env).toEqual({ ...env, FACTORY_SCHEDULED_BY: "T" });
    expect(env).toEqual(given);
  });

  it("REQ-033/S-5/AC-5 no name is added or removed but the scheduler's token", () => {
    const unit = unitOf("REQ-010", "build", ["request", "run", "REQ-010"]);
    const env = { HOME: "/home/u", PATH: "/bin" };
    const spawned = spawnRequest({ unit, root: "/r", env, token: "T" });
    expect(Object.keys(spawned.env).sort()).toEqual(["FACTORY_SCHEDULED_BY", "HOME", "PATH"]);
    expect(Object.keys(spawned.env).filter((name) => name.startsWith("FX_"))).toEqual([]);
    expect(env).toEqual({ HOME: "/home/u", PATH: "/bin" });
  });

  it("REQ-033/S-5/AC-5 the token's variable has no FX_ prefix", () => {
    expect(SCHEDULED_BY_ENV).toBe("FACTORY_SCHEDULED_BY");
    expect(SCHEDULED_BY_ENV.startsWith("FX_")).toBe(false);
  });

  describe("REQ-033/S-5/AC-6 the document and the exit code", () => {
    const build = unitOf("REQ-010", "build", BUILD_010);
    const plan: SchedulePlan = {
      entries: [{ request: "REQ-010", stage: "build", decision: "start", reasons: [], groups: [] }],
      start: [build],
      deviations: [],
      delivered: [],
      ignored: [],
    };
    const output = { stdout: "out", stderr: "err" };
    const started = [
      { request: "REQ-010", stage: "build" as const, command: BUILD_010 },
      { request: "REQ-011", stage: "build" as const, command: ["request", "run", "REQ-011"] },
    ];
    const doneEnd = { request: "REQ-011", stage: "build" as const, exit: 0, reason: "done" as const, output };
    const result = (fields: Partial<ScheduleResult>): ScheduleResult => ({
      outcome: "idle",
      started: [],
      ended: [],
      pausedUntil: null,
      problems: [],
      plan: null,
      ...fields,
    });
    const first = result({
      started,
      ended: [{ request: "REQ-010", stage: "build", exit: 1, reason: "failed", output }, doneEnd],
      plan,
    });
    const endOf = (reason: "paused" | "stopped" | "no-progress" | "cap", exit: number | null): ScheduleResult["ended"][number] => ({
      request: "REQ-010",
      stage: "build",
      exit,
      reason,
    });

    it("REQ-033/S-5/AC-6 the document has its six keys, keeps output only where a person looks, and the plan without problems", () => {
      const doc = scheduleDocument(first);
      expect(Object.keys(doc).sort()).toEqual(["ended", "outcome", "pausedUntil", "plan", "problems", "started"]);
      const [failed, done] = doc.ended;
      expect(failed !== undefined && "output" in failed).toBe(true);
      expect(done !== undefined && "output" in done).toBe(false);
      expect(Object.keys(doc.plan ?? {}).sort()).toEqual(["delivered", "deviations", "entries", "ignored", "start"]);
      expect(scheduleDocument({ ...first, plan: null }).plan).toBeNull();
    });

    it("REQ-033/S-5/AC-6 the exit is 0 when no request was blocked and nothing went wrong", () => {
      expect(scheduleExit(result({ started: started.slice(1), ended: [doneEnd] }))).toBe(0);
      expect(scheduleExit(result({ ended: [endOf("paused", 1)], pausedUntil: "2026-12-19T15:00:00.000Z" }))).toBe(0);
      expect(scheduleExit(result({ outcome: "stopped", ended: [endOf("stopped", null)] }))).toBe(0);
    });

    it("REQ-033/S-5/AC-6 the exit is 1 when a request was blocked or the run had a problem", () => {
      const problem = (code: string): { code: string; message: string } => ({ code, message: `${code} happened` });
      expect(scheduleExit(first)).toBe(1);
      expect(scheduleExit(result({ ended: [endOf("no-progress", 0)] }))).toBe(1);
      expect(scheduleExit(result({ ended: [endOf("cap", 1)] }))).toBe(1);
      expect(scheduleExit(result({ outcome: "max-starts", problems: [problem("SCHEDULE_MAX_STARTS")] }))).toBe(1);
      expect(scheduleExit(result({ outcome: "refused", problems: [problem("SCHEDULE_LOCKED")] }))).toBe(1);
      expect(scheduleExit(result({ outcome: "lost", problems: [problem("SCHEDULE_LOCK_LOST")] }))).toBe(1);
      expect(scheduleExit(result({ outcome: "stopped", problems: [problem("SCHEDULE_CHILD_RUNNING")] }))).toBe(1);
    });
  });
});
