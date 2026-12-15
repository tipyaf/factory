import { describe, expect, it } from "vitest";
import type { RunRecord } from "../../../src/measure/record.ts";
import type { GateRecord } from "../../../src/state/records.ts";
import { prBody, prDecision } from "../../../src/story/pr-body.ts";
import type { StepRecord } from "../../../src/story/steps.ts";

const TOKENS = { input: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, output: 0 };

function runRecord(target: string, step: string, computed: number | null, reported: number | null = computed): RunRecord {
  return {
    run_id: `${target}-${step}`,
    at: "2026-12-07T10:00:00.000Z",
    level: "L0",
    target,
    step,
    agent: "test-author",
    attempt: 1,
    engine: "claude-code",
    engine_version: "2.1.307",
    models: {},
    tokens: TOKENS,
    duration_ms: 1000,
    turns: 1,
    cost_reported: reported,
    cost_computed: computed,
    status: "success",
    raw_ref: "raw.jsonl",
  };
}

const STORIES = [
  { target: "REQ-010/S-1", title: "Double and half", commit: "abc1234" },
  { target: "REQ-010/S-2", title: "Square", commit: "def5678" },
];

const CHECKS = [
  { name: "unit tests", ok: true },
  { name: "coverage", ok: true },
];

const H = "0123456789abcdef0123456789abcdef01234567";
const H2 = "fedcba9876543210fedcba9876543210fedcba98";
const U = "https://github.com/acme/app/pull/1";
const U2 = "https://github.com/acme/app/pull/2";

function step(fields: Partial<StepRecord> & Pick<StepRecord, "step">, target = "REQ-010"): StepRecord {
  return { at: "2026-12-07T10:00:00.000Z", level: "L1", target, ...fields };
}

function checked(head: string, result: "pass" | "fail", checks?: StepRecord["checks"], target = "REQ-010"): StepRecord {
  return step(checks === undefined ? { step: "request_checked", head, result } : { step: "request_checked", head, result, checks }, target);
}

function opened(head: string, url: string): StepRecord {
  return step({ step: "pr_opened", head, url });
}

const LANDED = step({ step: "landed" });

const ACCEPTED: GateRecord = {
  at: "2026-12-07T10:00:00.000Z",
  level: "L1",
  stage: "acceptance",
  target: "REQ-010",
  result: "pass",
  problems: [],
  fingerprints: { ".factory/requests/REQ-010/request.md": "sha256:0" },
  overridden: false,
};

const NOT_CHECKED = {
  code: "REQUEST_NOT_CHECKED",
  message: `REQ-010 has no passing request check at the tip ${H.slice(0, 7)} of its integration branch; run fx request check REQ-010`,
  line: 1,
};

describe("REQ-024/S-2 the pull request body and decision", () => {
  it("REQ-024/S-2/AC-1 gives exactly the stated lines, with and without the verify row", () => {
    const runs = [
      runRecord("REQ-010/S-1", "red", 0.5),
      runRecord("REQ-010/S-1", "green", 0.25),
      runRecord("REQ-010/S-2", "verify", 0.3),
      runRecord("REQ-010/S-2", "red", 0.4),
    ];
    const head = ["## REQ-010 Arithmetic", "", "### Stories", "", "| Story | Title | Landed |", "| --- | --- | --- |", "| REQ-010/S-1 | Double and half | abc1234 |", "| REQ-010/S-2 | Square | def5678 |", "", "### Cost", "", "| Step | Runs | USD |", "| --- | --- | --- |", "| red | 2 | 0.90 |", "| green | 1 | 0.25 |"];
    const tail = ["", "### Checks", "", "- unit tests: pass", "- coverage: pass", ""];

    const body = prBody({ request: "REQ-010", title: "Arithmetic", stories: STORIES, runs, checks: CHECKS });
    expect(body.split("\n")).toEqual([...head, "| specs gate (verify) | 1 | 0.30 |", "| total | 4 | 1.45 |", ...tail]);

    const withoutVerify = prBody({ request: "REQ-010", title: "Arithmetic", stories: STORIES, runs: runs.filter((run) => run.step !== "verify"), checks: CHECKS });
    expect(withoutVerify.split("\n")).toEqual([...head, "| total | 3 | 1.15 |", ...tail]);
  });

  it("REQ-024/S-2/AC-2 orders the stories by number, a target without a story number first", () => {
    const targets = ["REQ-010/S-11x", "REQ-010/S-10", "REQ-010/S-1", "REQ-010"];
    const body = prBody({
      request: "REQ-010",
      title: "Arithmetic",
      stories: targets.map((target) => ({ target, title: "T", commit: "abc1234" })),
      runs: [],
      checks: [],
    });
    const rows = body.split("\n").filter((line) => line.startsWith("| REQ-010"));
    expect(rows).toEqual(["| REQ-010/S-11x | T | abc1234 |", "| REQ-010 | T | abc1234 |", "| REQ-010/S-1 | T | abc1234 |", "| REQ-010/S-10 | T | abc1234 |"]);
  });

  it("REQ-024/S-2/AC-3 refuses a failed check or a check at another head", () => {
    for (const steps of [[checked(H, "fail")], [checked(H2, "pass")]]) {
      expect(prDecision("REQ-010", H, steps, ACCEPTED)).toEqual({ kind: "refused", problem: NOT_CHECKED });
    }
  });

  it("REQ-024/S-2/AC-3 refuses without a check of the request", () => {
    for (const steps of [[], [checked(H, "pass", undefined, "REQ-999")]]) {
      expect(prDecision("REQ-010", H, steps, ACCEPTED)).toEqual({ kind: "refused", problem: NOT_CHECKED });
    }
  });

  it("REQ-024/S-2/AC-4 reports the open PR at this head, the last pr_opened record deciding", () => {
    expect(prDecision("REQ-010", H, [checked(H, "pass"), opened(H, U)], ACCEPTED)).toEqual({ kind: "already", url: U });
    expect(prDecision("REQ-010", H, [checked(H, "pass"), opened(H, U), opened(H, U2)], ACCEPTED)).toEqual({ kind: "already", url: U2 });
    expect(prDecision("REQ-010", H, [checked(H, "pass"), opened(H, U), LANDED], ACCEPTED)).toEqual({ kind: "already", url: U });
  });

  it("REQ-024/S-2/AC-4 refuses an open PR at another head", () => {
    const decision = prDecision("REQ-010", H, [checked(H, "pass"), opened(H2, U)], ACCEPTED);
    expect(decision.kind).toBe("refused");
    if (decision.kind !== "refused") return;
    expect(decision.problem.code).toBe("PR_EXISTS");
    expect(decision.problem.message).toBe(`REQ-010 already has the open PR ${U} at another head; push the new commits to it`);
  });

  it("REQ-024/S-2/AC-5 opens with the check's checks, none without the checks key", () => {
    expect(prDecision("REQ-010", H, [checked(H, "pass", [{ name: "unit tests", ok: true }])], ACCEPTED)).toEqual({ kind: "open", checks: [{ name: "unit tests", ok: true }] });
    expect(prDecision("REQ-010", H, [checked(H, "pass")], ACCEPTED)).toEqual({ kind: "open", checks: [] });
    expect(prDecision("REQ-010", H, [checked(H, "pass"), LANDED], ACCEPTED)).toEqual({ kind: "open", checks: [] });
  });

  it("REQ-024/S-2/AC-5 refuses when the last check failed at another head", () => {
    expect(prDecision("REQ-010", H, [checked(H, "pass"), checked(H2, "fail")], ACCEPTED)).toEqual({ kind: "refused", problem: NOT_CHECKED });
  });
});

describe("REQ-034/S-1 a checked head followed by state commits is the same head", () => {
  const sameAs = (head: string) => (recorded: string): boolean => recorded === head;

  it("REQ-034/S-1/AC-2 opens on a head the same rule ties to the checked head, refuses with the default rule", () => {
    const steps = [checked(H, "pass", CHECKS)];
    expect(prDecision("REQ-010", H2, steps, ACCEPTED, sameAs(H))).toEqual({ kind: "open", checks: CHECKS });
    const refused = prDecision("REQ-010", H2, steps, ACCEPTED);
    expect(refused.kind === "refused" ? refused.problem.code : refused.kind).toBe("REQUEST_NOT_CHECKED");
  });

  it("REQ-034/S-1/AC-2 reports the PR opened at the same head, the default rule refusing the check first, PR_EXISTS at another head", () => {
    const steps = [checked(H, "pass"), opened(H, U)];
    expect(prDecision("REQ-010", H2, steps, ACCEPTED, sameAs(H))).toEqual({ kind: "already", url: U });
    const refused = prDecision("REQ-010", H2, steps, ACCEPTED);
    expect(refused.kind === "refused" ? refused.problem.code : refused.kind).toBe("REQUEST_NOT_CHECKED");

    const exists = prDecision("REQ-010", H2, [checked(H2, "pass"), opened(H, U)], ACCEPTED, sameAs(H2));
    expect(exists.kind === "refused" ? exists.problem.code : exists.kind).toBe("PR_EXISTS");
  });
});

describe("REQ-027/S-4 the pull request decision reads the acceptance gate", () => {
  it("REQ-027/S-4/AC-1 refuses without a valid acceptance gate, opens with one, after the earlier decisions", () => {
    const steps = [checked("abc1234", "pass")];
    const refused = prDecision("REQ-010", "abc1234", steps, null);
    expect(refused.kind).toBe("refused");
    if (refused.kind !== "refused") return;
    expect(refused.problem.code).toBe("REQUEST_NOT_ACCEPTED");
    expect(refused.problem.message).toBe("REQ-010 has no valid passing acceptance gate; run fx request check REQ-010, which records it");
    expect(prDecision("REQ-010", "abc1234", steps, ACCEPTED)).toEqual({ kind: "open", checks: [] });

    const failed = prDecision("REQ-010", "abc1234", [checked("abc1234", "fail")], null);
    expect(failed.kind === "refused" ? failed.problem.code : failed.kind).toBe("REQUEST_NOT_CHECKED");
    expect(prDecision("REQ-010", "abc1234", [checked("abc1234", "pass"), opened("abc1234", U)], null)).toEqual({ kind: "already", url: U });
    const exists = prDecision("REQ-010", "abc1234", [checked("abc1234", "pass"), opened(H2, U)], null);
    expect(exists.kind === "refused" ? exists.problem.code : exists.kind).toBe("PR_EXISTS");
  });
});
