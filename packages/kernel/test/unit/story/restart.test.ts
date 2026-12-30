import { describe, expect, it } from "vitest";
import type { OverrideRecord } from "../../../src/state/records.ts";
import * as restart from "../../../src/story/restart.ts";
import { STAGE_COMMANDS } from "../../../src/story/schedule.ts";
import type { StepRecord } from "../../../src/story/steps.ts";
import { INTEGRATION, RESTART_WAYS } from "../../support/integration-commit.ts";

const T = "REQ-010/S-1";
const AT = "2026-12-07T12:00:00.000Z";
const TIP = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const INTEGRATION_TIP = "b2c3d4e5f60718293a4b5c6d7e8f901234567890";
const OTHER = "c3d4e5f60718293a4b5c6d7e8f9012345678901a";
const TAG = "backup/REQ-010-S-1-a1b2c3d";
const REASON = "the integration branch moved";
const PROBLEM = { path: "", line: 1, code: "GREEN_CHECK_FAILED", message: "npm run check failed" };

function step(name: string, at: string, extra: Record<string, unknown> = {}): StepRecord {
  return { at, level: "L1", target: T, step: name, ...extra } as unknown as StepRecord;
}

const BASE_STEPS = [step("started", "2026-12-07T10:00:00.000Z"), step("red", "2026-12-07T10:05:00.000Z", { fingerprints: { a: "1" } })];

/** The plan function as the tests call it: the inputs are values the tests vary freely, refused ones included. */
const callPlan = restart.planRestart as unknown as (input: unknown) => unknown;

/** What the tests read of a plan, whatever its variant. */
interface PlanView {
  readonly ok: boolean;
  readonly problems?: readonly { readonly code: string; readonly message: string }[];
  readonly tag?: string;
  readonly resume?: boolean;
  readonly step?: unknown;
  readonly override?: unknown;
  readonly gate?: { readonly problems: unknown };
}

function plan(changes: Record<string, unknown> = {}): PlanView {
  const value = {
    steps: BASE_STEPS,
    overrides: [],
    target: T,
    reason: REASON,
    cause: "kernel",
    by: "Ada",
    level: "L1",
    at: AT,
    storyTip: TIP,
    integrationTip: INTEGRATION_TIP,
    integrationInStory: false,
    uncommitted: [],
    checkedOutElsewhere: [],
    tagAt: undefined,
    spent: 1,
    cap: 5,
    ...changes,
  };
  return callPlan(value) as PlanView;
}

function problemsOf(view: PlanView): readonly { readonly code: string; readonly message: string }[] {
  expect(view.ok).toBe(false);
  return view.problems ?? [];
}

function codes(changes: Record<string, unknown>): string[] {
  return problemsOf(plan(changes)).map((item) => item.code);
}

const RESTARTED_HERE = step("restarted", "2026-12-07T11:00:00.000Z", { reason: REASON, cause: "kernel", from: TIP, integration: INTEGRATION_TIP, backup: TAG });

describe("REQ-034/S-2 restart plan", () => {
  it("REQ-034/S-2/AC-1 plans the backup tag and the three records", () => {
    const view = plan();
    expect(view.ok).toBe(true);
    expect(view.tag).toBe(TAG);
    expect(view.resume === true).toBe(false);
    expect(view.step).toEqual({ at: AT, level: "L1", target: T, step: "restarted", reason: REASON, cause: "kernel", from: TIP, integration: INTEGRATION_TIP, backup: TAG });
    expect(view.override).toEqual({ at: AT, level: "L1", stage: "build", target: T, by: "Ada", reason: REASON, previous_result: "fail", cause: "kernel" });
    expect(view.gate).toEqual({ at: AT, level: "L1", stage: "build", target: T, result: "fail", problems: [], fingerprints: {}, overridden: true });

    const defect = step("defect", "2026-12-07T10:30:00.000Z", { kind: "stuck", problems: [PROBLEM] });
    expect(plan({ steps: [...BASE_STEPS, defect] }).gate?.problems).toEqual([PROBLEM]);
    const cleared: OverrideRecord = { at: "2026-12-07T10:40:00.000Z", level: "L1", stage: "build", target: T, by: "Ada", reason: "fixed the playbook", previous_result: "fail" };
    expect(plan({ steps: [...BASE_STEPS, defect], overrides: [cleared] }).gate?.problems).toEqual([]);
  });

  it("REQ-034/S-2/AC-1 refuses each case with its problem, and all that apply in order", () => {
    const landed = [...BASE_STEPS, step("landed", "2026-12-07T11:30:00.000Z")];
    expect(codes({ steps: landed })).toEqual(["STORY_LANDED"]);
    expect(codes({ reason: "moved now" })).toEqual(["OVERRIDE_REASON"]);
    expect(codes({ cause: "kernal" })).toEqual(["OVERRIDE_CAUSE"]);
    expect(codes({ storyTip: undefined })).toEqual(["STORY_NOT_STARTED"]);
    const uncommitted = problemsOf(plan({ uncommitted: ["packages/kernel/src/math.ts"] }));
    expect(uncommitted.map((item) => item.code)).toEqual(["STORY_UNCOMMITTED"]);
    expect(uncommitted[0]?.message).toContain("packages/kernel/src/math.ts");
    const elsewhere = problemsOf(plan({ checkedOutElsewhere: ["/tmp/other"] }));
    expect(elsewhere.map((item) => item.code)).toEqual(["STORY_CHECKED_OUT"]);
    expect(elsewhere[0]?.message).toContain("/tmp/other");
    expect(codes({ integrationInStory: true })).toEqual(["RESTART_NOTHING"]);
    expect(codes({ spent: 5 })).toEqual(["COST_CAP_REACHED"]);
    expect(codes({ tagAt: OTHER })).toEqual(["RESTART_GIT_FAILED"]);
    expect(codes({ steps: landed, reason: "abc", integrationInStory: true })).toEqual(["STORY_LANDED", "OVERRIDE_REASON", "RESTART_NOTHING"]);
  });

  it("REQ-034/S-2/AC-1 resumes a restart whose records are written, and writes them for another story tip", () => {
    const steps = [...BASE_STEPS, RESTARTED_HERE];
    for (const changes of [{}, { integrationInStory: true }, { spent: 5 }, { reason: "abc" }]) {
      const view = plan({ steps, ...changes });
      expect(view.ok, JSON.stringify(changes)).toBe(true);
      expect(view.resume).toBe(true);
      expect(view.tag).toBe(TAG);
      expect("step" in view || "override" in view || "gate" in view).toBe(false);
    }
    expect(codes({ steps, uncommitted: ["packages/kernel/src/math.ts"] })).toEqual(["STORY_UNCOMMITTED"]);
    expect(codes({ steps: [...steps, step("landed", "2026-12-07T11:30:00.000Z")] })).toEqual(["STORY_LANDED"]);

    const elsewhere = step("restarted", "2026-12-07T11:00:00.000Z", { reason: REASON, cause: "kernel", from: OTHER, integration: INTEGRATION_TIP, backup: "backup/REQ-010-S-1-c3d4e5f" });
    const view = plan({ steps: [...BASE_STEPS, elsewhere] });
    expect(view.ok).toBe(true);
    expect(view.resume === true).toBe(false);
    expect(view.tag).toBe(TAG);
    expect(view.step).toEqual({ at: AT, level: "L1", target: T, step: "restarted", reason: REASON, cause: "kernel", from: TIP, integration: INTEGRATION_TIP, backup: TAG });
    expect(view.override).toBeDefined();
    expect(view.gate).toBeDefined();
  });
});

describe("REQ-056/S-3 the actor of a restart plan", () => {
  it("REQ-056/S-3/AC-2 names the actor in the override record only", () => {
    const view = plan({ actor: "user" });
    expect(view.ok).toBe(true);
    expect(view.override).toHaveProperty("actor", "user");
    expect(view.step).toMatchObject({ step: "restarted" });
    expect(view.step).not.toHaveProperty("actor");
    expect(view.gate).toMatchObject({ stage: "build" });
    expect(view.gate).not.toHaveProperty("actor");
  });
});

const MOVED = { path: "docs/p.md", line: 1, code: "STORY_BRANCH_MOVED", message: "commit c3d4e5f changes docs/p.md" };
const ADDED = { path: "packages/kernel/test/support/person.ts", line: 1, code: "TEST_ADDED", message: "commit c3d4e5f adds packages/kernel/test/support/person.ts" };

/** The steps of a story whose latest record is a defect of this kind. */
function withDefect(kind: string, problem: Readonly<Record<string, unknown>>): StepRecord[] {
  return [...BASE_STEPS, step("defect", "2026-12-07T10:30:00.000Z", { kind, problems: [problem] })];
}

const CLEARED: OverrideRecord = { at: "2026-12-07T10:40:00.000Z", level: "L1", stage: "build", target: T, by: "Ada", reason: "try it again", previous_result: "fail" };

describe("REQ-078/S-1 a restart on a moved branch or a changed test", () => {
  it("REQ-078/S-1/AC-1 plans a restart on each of the two defects and keeps their problems in the override record", () => {
    for (const [kind, problem] of [["branch_moved", MOVED], ["test_tampering", ADDED]] as const) {
      const view = plan({ steps: withDefect(kind, problem), integrationInStory: true, actor: "user" });
      expect(view.ok, `${kind}: ${JSON.stringify(view.problems)}`).toBe(true);
      expect(view.tag).toBe(TAG);
      expect(view.step).toEqual({ at: AT, level: "L1", target: T, step: "restarted", reason: REASON, cause: "kernel", from: TIP, integration: INTEGRATION_TIP, backup: TAG });
      expect(view.override).toEqual({ at: AT, level: "L1", stage: "build", target: T, by: "Ada", actor: "user", reason: REASON, previous_result: "fail", cause: "kernel", problems: [problem] });
      expect(view.gate?.problems).toEqual([problem]);
    }
    // The problems of another kind stay out of the override record.
    const stuck = plan({ steps: withDefect("stuck", PROBLEM), actor: "user" });
    expect(stuck.ok).toBe(true);
    expect(stuck.override).not.toHaveProperty("problems");
  });

  it("REQ-078/S-1/AC-2 keeps every other refusal, and says how to clear uncommitted files", () => {
    const moved = { steps: withDefect("branch_moved", MOVED), integrationInStory: true };
    expect(codes({ integrationInStory: true })).toEqual(["RESTART_NOTHING"]);
    expect(codes({ ...moved, overrides: [CLEARED] })).toEqual(["RESTART_NOTHING"]);
    expect(codes({ steps: withDefect("stuck", PROBLEM), integrationInStory: true })).toEqual(["RESTART_NOTHING"]);

    const uncommitted = problemsOf(plan({ ...moved, uncommitted: ["packages/kernel/src/math.ts"], worktree: "/tmp/wt" }));
    expect(uncommitted.map((item) => item.code)).toEqual(["STORY_UNCOMMITTED"]);
    expect(uncommitted[0]?.message).toContain("packages/kernel/src/math.ts");
    expect(uncommitted[0]?.message).toContain("keep what you need, then clear them with git reset --hard and git clean -fd in /tmp/wt");
    expect(codes({ ...moved, spent: 5 })).toEqual(["COST_CAP_REACHED"]);
    expect(codes({ ...moved, checkedOutElsewhere: ["/tmp/other"] })).toEqual(["STORY_CHECKED_OUT"]);

    const commands = Object.values(STAGE_COMMANDS).map((command) => command(T).join(" "));
    expect(commands).not.toHaveLength(0);
    for (const command of commands) expect(command).not.toContain("restart");
  });

  it("REQ-078/S-1/AC-5 says both ways with the target and the integration branch in place", () => {
    const { restartWays } = restart as unknown as { readonly restartWays?: (target: string, integrationBranch: string) => string };
    expect(restartWays?.(T, INTEGRATION)).toBe(RESTART_WAYS);
  });
});
