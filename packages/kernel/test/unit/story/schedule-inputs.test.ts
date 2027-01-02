import { describe, expect, it } from "vitest";
import { readSchedulerConfig } from "../../../src/story/config.ts";
import { footprintOf } from "../../../src/story/footprint.ts";
import { baseMovedFiles, isDelivered, isInFlight, latestPause, predictedOf, requestHold, scheduleClass } from "../../../src/story/schedule-world.ts";
import type { StepRecord } from "../../../src/story/steps.ts";

function project(scheduler: readonly string[] | null): string {
  return ["format: 1", "project:", "  id: demo", ...(scheduler === null ? [] : ["scheduler:", ...scheduler]), ""].join("\n");
}

let tick = 0;

function at(): string {
  tick += 1;
  return new Date(Date.UTC(2026, 11, 19, 10, 0, tick)).toISOString();
}

function held(target = "REQ-010"): StepRecord {
  return { at: at(), level: "request", target, step: "schedule_held", by: "someone", reason: "wait" };
}

function resumed(target = "REQ-010"): StepRecord {
  return { at: at(), level: "request", target, step: "schedule_resumed", by: "someone" };
}

function ended(reason: string, target = "REQ-010", stage = "build"): StepRecord {
  return { at: at(), level: "request", target, step: "schedule_ended", stage, command: ["fx", "request", "run", target], exit: 1, reason };
}

describe("REQ-033/S-3 the ceiling and the holds", () => {
  it("REQ-033/S-3/AC-4 the ceiling is 8 when absent and the configured integer otherwise", () => {
    const absent = readSchedulerConfig(project(null));
    expect(absent.problems).toEqual([]);
    expect(absent.maxParallel).toBe(8);
    const three = readSchedulerConfig(project(["  max_parallel: 3"]));
    expect(three.problems).toEqual([]);
    expect(three.maxParallel).toBe(3);
  });

  it("REQ-033/S-3/AC-4 a ceiling that is not an integer from 1 to 8 is refused", () => {
    for (const value of ["0", "9", "1.5", '"2"']) {
      const result = readSchedulerConfig(project([`  max_parallel: ${value}`]));
      expect(result.problems.map((item: { code: string }) => item.code), value).toEqual(["SCHEDULER_CONFIG_INVALID"]);
      expect(result.problems[0]?.message, value).toContain("scheduler.max_parallel must be an integer from 1 to 8");
    }
  });

  it("REQ-033/S-3/AC-4 the bounds 1 and 8 are accepted", () => {
    const one = readSchedulerConfig(project(["  max_parallel: 1"]));
    const eight = readSchedulerConfig(project(["  max_parallel: 8"]));
    expect([one.problems, one.maxParallel]).toEqual([[], 1]);
    expect([eight.problems, eight.maxParallel]).toEqual([[], 8]);
  });

  it("REQ-033/S-3/AC-4 a hold and a block are read from the step records of the request", () => {
    const failed = ended("failed");
    expect(requestHold([], "REQ-010")).toEqual({ held: false });
    expect(requestHold([held()], "REQ-010")).toEqual({ held: true });
    expect(requestHold([held(), resumed()], "REQ-010")).toEqual({ held: false });
    expect(requestHold([failed], "REQ-010")).toEqual({ held: false, blocked: "build failed" });
    expect(requestHold([failed, resumed()], "REQ-010")).toEqual({ held: false });
    expect(requestHold([ended("done")], "REQ-010")).toEqual({ held: false });
    expect(requestHold([ended("paused")], "REQ-010")).toEqual({ held: false });
    expect(requestHold([ended("no-progress", "REQ-011")], "REQ-010")).toEqual({ held: false });
  });

  it("REQ-033/S-3/AC-4 no-progress and cap block, and a hold after a resume holds again", () => {
    expect(requestHold([ended("no-progress", "REQ-010", "specs")], "REQ-010")).toEqual({ held: false, blocked: "specs no-progress" });
    expect(requestHold([ended("cap")], "REQ-010")).toEqual({ held: false, blocked: "build cap" });
    expect(requestHold([held(), resumed(), held()], "REQ-010")).toEqual({ held: true });
    expect(requestHold([resumed(), ended("failed")], "REQ-010")).toEqual({ held: false, blocked: "build failed" });
  });

  it("REQ-033/S-3/AC-4 a scheduler that is not a map is refused, not read as the ceiling 1", () => {
    for (const text of ["format: 1\nscheduler: 3\n", "format: 1\nscheduler: [max_parallel, 3]\n"]) {
      const result = readSchedulerConfig(text);
      expect(result.problems.map((item: { code: string }) => item.code), text).toEqual(["SCHEDULER_CONFIG_INVALID"]);
    }
  });
});

describe("REQ-086/S-2 the ceiling when the key is absent", () => {
  it("REQ-086/S-2/AC-7 is 8 with no scheduler key, and 1 with a problem when the value is invalid", () => {
    expect(readSchedulerConfig(project(null))).toEqual({ maxParallel: 8, problems: [] });
    const nine = readSchedulerConfig(project(["  max_parallel: 9"]));
    expect(nine.maxParallel).toBe(1);
    expect(nine.problems.map((item) => item.code)).toEqual(["SCHEDULER_CONFIG_INVALID"]);
  });
});

describe("REQ-074/S-3 when a lost end blocks", () => {
  it("REQ-074/S-3/AC-4 two lost ends of one stage in a row block the request, and any other sequence with a lost end does not", () => {
    const lost = (stage = "build", target = "REQ-010"): StepRecord => ended("lost", target, stage);
    const passed = (): StepRecord => ({ ...lost(), codes: ["STAGE_PASSED"] });
    const scheduled = (): StepRecord => ({ at: at(), level: "request", target: "REQ-010", step: "scheduled", stage: "build", command: ["request", "run", "REQ-010"] });
    const blocked = (...steps: readonly StepRecord[]): string | undefined => requestHold(steps, "REQ-010").blocked;

    expect({
      lost: blocked(lost()),
      "lost, lost": blocked(lost(), lost()),
      "lost, started again, lost": blocked(scheduled(), lost(), scheduled(), lost()),
      "lost, lost of another request, lost": blocked(lost(), lost("build", "REQ-011"), lost()),
      "lost, done, lost": blocked(lost(), ended("done"), lost()),
      "lost, resumed, lost": blocked(lost(), resumed(), lost()),
      "lost, lost, resumed": blocked(lost(), lost(), resumed()),
      "lost, passed": blocked(lost(), passed()),
      "lost, passed, lost": blocked(lost(), passed(), lost()),
      "lost build, lost acceptance": blocked(lost(), lost("acceptance")),
      failed: blocked(ended("failed")),
      "lost, failed": blocked(lost(), ended("failed")),
    }).toEqual({
      lost: undefined,
      "lost, lost": "build lost",
      "lost, started again, lost": "build lost",
      "lost, lost of another request, lost": "build lost",
      "lost, done, lost": undefined,
      "lost, resumed, lost": undefined,
      "lost, lost, resumed": undefined,
      "lost, passed": undefined,
      "lost, passed, lost": undefined,
      "lost build, lost acceptance": undefined,
      failed: "build failed",
      "lost, failed": "build failed",
    });
  });
});

describe("REQ-033/S-3 the decisions about the world", () => {
  it("REQ-033/S-3/AC-5 delivered, in flight and the class of a request", () => {
    expect(isDelivered({ stories: 2, landed: 2, branch: "absent" })).toBe(true);
    expect(isDelivered({ stories: 2, landed: 2, branch: "ancestor" })).toBe(true);
    expect(isDelivered({ stories: 2, landed: 2, branch: "ahead" })).toBe(false);
    expect(isDelivered({ stories: 2, landed: 1, branch: "absent" })).toBe(false);
    expect(isDelivered({ stories: 0, landed: 0, branch: "absent" })).toBe(false);
    expect(isInFlight({ delivered: false, started: 1 })).toBe(true);
    expect(isInFlight({ delivered: false, started: 0 })).toBe(false);
    expect(isInFlight({ delivered: true, started: 2 })).toBe(false);
    expect(scheduleClass({ listed: true, records: false, delivered: false })).toBe("planned");
    expect(scheduleClass({ listed: false, records: true, delivered: false })).toBe("planned");
    expect(scheduleClass({ listed: false, records: false, delivered: false })).toBe("ignored");
    expect(scheduleClass({ listed: false, records: false, delivered: true })).toBe("delivered");
    expect(scheduleClass({ listed: true, records: true, delivered: true })).toBe("delivered");
  });

  it("REQ-033/S-3/AC-5 the files that moved on main against a footprint", () => {
    const changed = ["packages/kernel/src/Math.ts", "packages/kernel/src/b.ts", ".factory/state/gates.jsonl"];
    expect(baseMovedFiles(changed, { known: true, files: ["packages/kernel/src/math.ts"] })).toEqual(["packages/kernel/src/Math.ts"]);
    expect(baseMovedFiles(["packages/kernel/srcx.ts", "packages/kernel/src/Math.ts"], { known: true, files: ["packages/kernel/src"] })).toEqual([
      "packages/kernel/src/Math.ts",
    ]);
    expect(baseMovedFiles(changed, { known: false, why: ["no stories"] })).toEqual(["packages/kernel/src/Math.ts", "packages/kernel/src/b.ts"]);
  });

  it("REQ-033/S-3/AC-5 the latest pause still to come", () => {
    const now = "2026-12-19T10:00:00.000Z";
    const later = (seconds: number): string => new Date(Date.parse(now) + seconds * 1000).toISOString();
    expect(latestPause([later(-1), later(60), later(5), "soon"], now)).toBe(later(60));
    expect(latestPause([later(-1)], now)).toBeUndefined();
    expect(latestPause([], now)).toBeUndefined();
  });

  it("REQ-033/S-3/AC-5 the predicted files of raw front matter fail closed", () => {
    const first = predictedOf(["src/a.ts", 3, null]);
    expect(first).toEqual(["src/a.ts", "\u0000number", "\u0000null"]);
    expect(predictedOf("src/a.ts")).toBeUndefined();
    expect(predictedOf(undefined)).toBeUndefined();
    expect(predictedOf([])).toEqual([]);
    const footprint = footprintOf([{ id: "S-1", predictedFiles: first }]);
    expect(footprint.known).toBe(false);
    if (footprint.known) return;
    expect(footprint.why).toHaveLength(2);
    expect(footprint.why.every((reason) => reason.startsWith("S-1 predicts an odd path"))).toBe(true);
  });

  it("REQ-033/S-3/AC-5 an object, a list or a boolean in the list is never dropped", () => {
    expect(predictedOf([{ path: "src/a.ts" }, ["src/b.ts"], true])).toEqual(["\u0000object", "\u0000array", "\u0000boolean"]);
    expect(predictedOf({ files: ["src/a.ts"] })).toBeUndefined();
  });

  it("REQ-033/S-3/AC-5 a path with no footprint key and a text that is not an ISO time fail closed", () => {
    const moved = baseMovedFiles(["app/[id]/page.tsx", "app/{a}.ts", "app/b.ts"], { known: true, files: ["app"] });
    expect([...moved].sort()).toEqual(["app/[id]/page.tsx", "app/b.ts", "app/{a}.ts"]);
    const now = "2026-12-19T10:00:00.000Z";
    expect(latestPause(["99999"], now)).toBeUndefined();
    expect(latestPause(["3000"], now)).toBeUndefined();
    const zone = process.env["TZ"];
    try {
      process.env["TZ"] = "Asia/Tokyo";
      const tokyo = latestPause(["2026-12-19T10:30:00"], now);
      process.env["TZ"] = "America/New_York";
      const york = latestPause(["2026-12-19T10:30:00"], now);
      expect(tokyo).toBe(york);
    } finally {
      if (zone === undefined) delete process.env["TZ"];
      else process.env["TZ"] = zone;
    }
  });
});
