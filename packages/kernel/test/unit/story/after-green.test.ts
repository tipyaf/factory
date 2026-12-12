import { describe, expect, it } from "vitest";
import { fixFindings, fixRoundPlan } from "../../../src/story/fix.ts";
import { classifyFindings, isMutationProof, readMutationSetting, reviewClosed, type ClassifiedFinding, type Finding } from "../../../src/story/review.ts";
import { nextAfterGreen, openDefect, pausedUntil, pauseUntil } from "../../../src/story/run.ts";
import type { StepName, StepRecord } from "../../../src/story/steps.ts";

const AT = "2026-12-12T10:00:00.000Z";

function record(target: string, step: StepName, extra: Partial<StepRecord> = {}): StepRecord {
  return { at: AT, level: "story", target, step, ...extra };
}

function classified(title: string, cls: ClassifiedFinding["class"]): ClassifiedFinding {
  return { title, severity: "medium", criterion: "REQ-010/S-1/AC-1", proof: { command: "check", output: "" }, class: cls };
}

function review(target: string, findings: readonly ClassifiedFinding[]): StepRecord {
  return record(target, "review", { findings });
}

function problemOf(message: string): { path: string; line: number; code: string; message: string } {
  return { path: "", line: 1, code: "QUESTION_OPEN", message };
}

describe("after green: fix findings", () => {
  const a = classified("a", "fix");
  const b = classified("b", "advisory");
  const z = classified("z", "fix");
  const records = [review("REQ-010/S-1", [a, b]), review("REQ-010/S-2", [z])];

  it("REQ-018/S-4/AC-1 gives the fix findings of the target's latest review until a later review_fixed of the target", () => {
    expect(fixFindings(records, "REQ-010/S-1")).toEqual([a]);
    expect(fixFindings([...records, record("REQ-010/S-1", "review_fixed")], "REQ-010/S-1")).toEqual([]);
    expect(fixFindings([...records, record("REQ-010/S-2", "review_fixed")], "REQ-010/S-1")).toEqual([a]);
    expect(fixFindings([record("REQ-010/S-1", "review_fixed"), ...records], "REQ-010/S-1")).toEqual([a]);
  });

  it("REQ-018/S-4/AC-1 gives nothing on a review without findings or without a review", () => {
    expect(fixFindings([record("REQ-010/S-1", "review")], "REQ-010/S-1")).toEqual([]);
    expect(fixFindings([record("REQ-010/S-1", "green"), review("REQ-010/S-2", [z])], "REQ-010/S-1")).toEqual([]);
  });
});

describe("after green: fix round without criterion", () => {
  it("REQ-018/S-4/AC-2 fails the round when the finding has no criterion, whatever the test titles", () => {
    const item: ClassifiedFinding = { title: "t", severity: "medium", rule: "CODE-001", proof: { command: "pnpm test", output: "" }, class: "fix" };
    const plan = fixRoundPlan({
      findings: [item],
      replays: [{ exitCode: 1, timedOut: false }],
      tests: [{ title: "undefined is not a criterion", status: "failed" }],
    });
    expect(plan.closed).toEqual([]);
    expect(plan.developer).toEqual([]);
    expect(plan.problems.map((p) => p.code)).toEqual(["PROOF_STILL_FAILS"]);
    expect(plan.problems.map((p) => p.message)).toEqual([
      'the proof of "t" exits with 1 with the new tests, and no new failing test names its criterion: pnpm test',
    ]);
  });
});

describe("after green: next step and pause", () => {
  it("REQ-018/S-4/AC-3 gives review, fix, land and review", () => {
    expect(nextAfterGreen([], "REQ-010/S-1")).toBe("review");
    expect(nextAfterGreen([review("REQ-010/S-1", [classified("f", "fix")])], "REQ-010/S-1")).toBe("fix");
    expect(nextAfterGreen([review("REQ-010/S-1", [classified("b", "advisory")])], "REQ-010/S-1")).toBe("land");
    expect(nextAfterGreen([review("REQ-010/S-2", [classified("f", "fix")])], "REQ-010/S-1")).toBe("review");
  });

  it("REQ-018/S-4/AC-3 pauses until the reset time, else 5 hours later", () => {
    expect(pauseUntil(null, "2026-12-12T08:00:00.000Z")).toBe("2026-12-12T13:00:00.000Z");
    expect(pauseUntil("2026-12-12T09:30:00.000Z", "2026-12-12T08:00:00.000Z")).toBe("2026-12-12T09:30:00.000Z");
  });

  it("REQ-018/S-4/AC-3 reads the target's latest paused record only while it is later than now", () => {
    const now = "2026-12-12T10:00:00.000Z";
    const steps = [
      record("REQ-010/S-1", "paused", { until: "2026-12-12T13:00:00.000Z" }),
      record("REQ-010/S-2", "paused", { until: "2026-12-12T20:00:00.000Z" }),
      record("REQ-010/S-1", "red"),
    ];
    expect(pausedUntil(steps, "REQ-010/S-1", now)).toBe("2026-12-12T13:00:00.000Z");
    expect(pausedUntil([record("REQ-010/S-1", "red")], "REQ-010/S-1", now)).toBeUndefined();
    expect(pausedUntil([record("REQ-010/S-1", "paused")], "REQ-010/S-1", now)).toBeUndefined();
    expect(pausedUntil([record("REQ-010/S-1", "paused", { until: "2026-12-12T09:00:00.000Z" })], "REQ-010/S-1", now)).toBeUndefined();
  });
});

describe("after green: question defects", () => {
  const defect = record("REQ-010/S-1", "defect", {
    kind: "question",
    problems: [problemOf("tests fail"), problemOf("question Q-2 is open: which?")],
  });
  const later = "2026-12-12T10:05:00.000Z";

  it("REQ-018/S-4/AC-4 closes the defect on an answer to the question it names", () => {
    expect(openDefect([defect], [], "REQ-010/S-1", [{ id: "Q-2", at: later }])).toBeUndefined();
  });

  it("REQ-018/S-4/AC-4 keeps the defect on an answer to another question, or when no problem starts with the question", () => {
    expect(openDefect([defect], [], "REQ-010/S-1", [{ id: "Q-1", at: later }])).toEqual(defect);
    const embedded = record("REQ-010/S-1", "defect", { kind: "question", problems: [problemOf("see: question Q-2 is open")] });
    expect(openDefect([embedded], [], "REQ-010/S-1", [{ id: "Q-2", at: later }])).toEqual(embedded);
  });
});

describe("after green: mutation settings and classes", () => {
  it("REQ-018/S-4/AC-5 reads a mutation setting only from two non-blank texts", () => {
    expect(readMutationSetting({ tool: "stryker", command: "pnpm mutation" })).toEqual({ tool: "stryker", command: "pnpm mutation" });
    expect(readMutationSetting({ tool: " ", command: "x" })).toBeUndefined();
    expect(readMutationSetting({ tool: "s" })).toBeUndefined();
    expect(readMutationSetting(["stryker", "pnpm mutation"])).toBeUndefined();
    expect(readMutationSetting(null)).toBeUndefined();
  });

  it("REQ-018/S-4/AC-5 matches the tool name as a whole word with its characters taken literally", () => {
    const setting = { tool: "stryker.js", command: "pnpm mutation" };
    expect(isMutationProof("npx stryker.js run", setting)).toBe(true);
    expect(isMutationProof("npx strykerXjs run", setting)).toBe(false);
  });

  it("REQ-018/S-4/AC-5 classes findings by replay and criterion", () => {
    const finding = (title: string, criterion: string): Finding => ({ title, severity: "medium", criterion, proof: { command: "check", output: "" } });
    const findings = [
      finding("one", "REQ-010/S-1/AC-1"),
      finding("two", "REQ-010/S-9/AC-1"),
      finding("three", "REQ-010/S-1/AC-1"),
      finding("four", "REQ-010/S-1/AC-1"),
      finding("five", "REQ-010/S-1/AC-1"),
    ];
    const replays = [
      { exitCode: 1, timedOut: false },
      { exitCode: 1, timedOut: false },
      { exitCode: 0, timedOut: false },
      { exitCode: 0, timedOut: true },
    ];
    const classes = classifyFindings(findings, replays, ["REQ-010/S-1/AC-1"]).map((item) => item.class);
    expect(classes).toEqual(["fix", "advisory", "unproven", "unproven", "unproven"]);
  });
});

describe("after green: review closed", () => {
  const fixReview = review("REQ-010/S-1", [classified("f", "fix"), classified("b", "advisory")]);

  it("REQ-018/S-4/AC-6 leaves a fix review open and closes one without fix findings", () => {
    expect(reviewClosed([fixReview], "REQ-010/S-1")).toBe(false);
    expect(reviewClosed([review("REQ-010/S-1", [classified("b", "advisory")])], "REQ-010/S-1")).toBe(true);
    expect(reviewClosed([review("REQ-010/S-1", [])], "REQ-010/S-1")).toBe(true);
  });

  it("REQ-018/S-4/AC-6 closes a fix review only on a later review_fixed of the target", () => {
    expect(reviewClosed([record("REQ-010/S-1", "review_fixed"), fixReview], "REQ-010/S-1")).toBe(false);
    expect(reviewClosed([fixReview, record("REQ-010/S-2", "review_fixed")], "REQ-010/S-1")).toBe(false);
    expect(reviewClosed([fixReview, record("REQ-010/S-1", "review_red"), record("REQ-010/S-1", "review_fixed")], "REQ-010/S-1")).toBe(true);
  });
});
