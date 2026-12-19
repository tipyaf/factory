import { describe, expect, it } from "vitest";
import { exitCheck } from "../../../src/check/exit-check.ts";
import type { RunRecord } from "../../../src/measure/record.ts";
import { lotStatus } from "../../../src/measure/status.ts";
import type { PlanLot } from "../../../src/spec/plan.ts";
import { renderPlanTables } from "../../../src/spec/plan-render.ts";
import type { GateRecord } from "../../../src/state/records.ts";
import type { StepRecord } from "../../../src/story/steps.ts";
import { facts, gate, lot, MAIN, run, source, step, type RequestInput } from "../../support/status-facts.ts";

/**
 * The facts of `exitCheck`: S-4's facts, extended with `autonomyLevel` (`project.autonomy_level` of
 * `.factory/project.yaml`), `stateFiles` (the text of each `.factory/state/*.jsonl` file of the main branch, by its
 * path) and `wavesDoc` (the text of `docs/bootstrap/03-waves.md`, whose generated tables S-2's check compares).
 */
type ExitFacts = Parameters<typeof exitCheck>[0];
type ExitProblem = ReturnType<typeof exitCheck>[number];

const STEPS = ".factory/state/steps.jsonl";
const RUNS = ".factory/state/runs.jsonl";
const GATES = ".factory/state/gates.jsonl";
const QUESTIONS = ".factory/state/questions.jsonl";

const T0 = "2026-12-10T08:00:00.000Z";
const T1 = "2026-12-10T09:00:00.000Z";
const T2 = "2026-12-10T10:00:00.000Z";
const T3 = "2026-12-10T11:00:00.000Z";
const T4 = "2026-12-10T12:00:00.000Z";
const TODAY = "2026-12-19";
const URL = "https://github.com/example/factory/pull/12";

const MARKERS = "# Waves\n\n<!-- plan-table: W2 -->\n<!-- /plan-table -->\n";

interface Case {
  readonly lots: readonly PlanLot[];
  readonly requests: Readonly<Record<string, RequestInput>>;
  readonly steps?: readonly StepRecord[];
  readonly runs?: readonly RunRecord[];
  readonly gates?: readonly GateRecord[];
  /** Raw lines appended to the main branch's state files, by path, after the records' own lines. */
  readonly extra?: Readonly<Record<string, readonly string[]>>;
  readonly autonomy?: string;
}

function jsonl(records: readonly object[], extra: readonly string[] = []): string {
  return [...records.map((record) => JSON.stringify(record)), ...extra].map((text) => `${text}\n`).join("");
}

/** A question and its answer: the answer names its question by `id` and carries no `target`. */
const QUESTION_LINES = [
  { at: T0, level: "L1", record: "question", id: "Q-1", target: "REQ-910/S-1", text: "Which unit?" },
  { at: T1, level: "L1", record: "answer", id: "Q-1", answer: "Metres." },
];

/** Exit facts whose main source and main state files hold the same records; the 03-waves tables are current. */
function exitFacts(input: Case): ExitFacts {
  const steps = input.steps ?? [];
  const runs = input.runs ?? [];
  const gates = input.gates ?? [];
  const base = facts({ lots: input.lots, requests: input.requests, sources: [source(MAIN, true, { steps: [...steps], runs: [...runs], gates: [...gates] })] });
  const counts: Record<string, number> = {};
  for (const [id, request] of Object.entries(base.requests)) if (request.folder) counts[id] = request.stories.length;
  const rendered = renderPlanTables(MARKERS, base.plan, counts);
  expect(rendered.problems).toEqual([]);
  const extra = input.extra ?? {};
  return {
    ...base,
    autonomyLevel: input.autonomy ?? "L1",
    stateFiles: {
      [STEPS]: jsonl(steps, extra[STEPS]),
      [RUNS]: jsonl(runs, extra[RUNS]),
      [GATES]: jsonl(gates, extra[GATES]),
      [QUESTIONS]: jsonl(QUESTION_LINES, extra[QUESTIONS]),
    },
    wavesDoc: rendered.text,
  };
}

function check(value: ExitFacts, today = TODAY): readonly ExitProblem[] {
  const statuses = value.plan.lots.map((planned: PlanLot) => lotStatus(value, planned.id));
  return exitCheck(value, statuses, today);
}

function codes(problems: readonly ExitProblem[]): string[] {
  return problems.map((problem) => problem.code);
}

// REQ-910 is specified (a specs gate record), REQ-911 merged with its record chain complete, REQ-912 a W3 request in no lot.
const LOTS = [lot("2.1", ["REQ-910"]), lot("2.2", ["REQ-911"])];
const REQUESTS: Readonly<Record<string, RequestInput>> = {
  "REQ-910": { stories: ["S-1", "S-2"] },
  "REQ-911": { stories: ["S-1", "S-2"] },
  "REQ-912": { wave: "W3", stories: ["S-1"] },
};
const LANDED = [step(T1, "REQ-911/S-1", "landed"), step(T1, "REQ-911/S-2", "landed")];
const CHECKED = step(T2, "REQ-911", "request_checked", { result: "pass" });
const OPENED = step(T3, "REQ-911", "pr_opened", { url: URL });
const RUN = run({ runId: "run-1", target: "REQ-911/S-1", step: "green", at: T1, cost: 1 });
const GATE = gate(T0, "REQ-910/S-1");

function consistent(change: Partial<Case> = {}): ExitFacts {
  return exitFacts({ lots: LOTS, requests: REQUESTS, steps: [...LANDED, CHECKED, OPENED], runs: [RUN], gates: [GATE], ...change });
}

describe("exitCheck", () => {
  it("REQ-044/S-5/AC-1 reports a request not planned, a missing request folder, a missing pr_opened and a request partly landed", () => {
    const cases: [string, ExitFacts, string][] = [
      ["a", consistent({ requests: { ...REQUESTS, "REQ-913": { stories: ["S-1"] } } }), "REQ-913"],
      ["b", consistent({ lots: [...LOTS, lot("2.3", ["REQ-099"])], requests: { ...REQUESTS, "REQ-099": { folder: false } } }), "REQ-099"],
      ["c", consistent({ steps: [...LANDED, CHECKED] }), "REQ-911"],
      ["d", consistent({ steps: [...LANDED, CHECKED, OPENED, step(T4, "REQ-910/S-1", "landed")] }), "REQ-910"],
    ];

    const got = cases.map(([name, value, request]) => {
      const problems = check(value);
      return [name, codes(problems).join(","), problems.every((problem) => JSON.stringify(problem).includes(request))];
    });

    expect(got).toEqual([
      ["a", "EXIT_REQUEST_NOT_PLANNED", true],
      ["b", "EXIT_REQUEST_MISSING", true],
      ["c", "EXIT_PR_RECORD_MISSING", true],
      ["d", "EXIT_PARTLY_LANDED_ON_MAIN", true],
    ]);
  });

  it("REQ-044/S-5/AC-1 reports a record line outside the schema by file and line, and a level that is not the project's", () => {
    const flying = JSON.stringify({ at: T4, level: "L1", target: "REQ-910/S-1", step: "flying" });
    const noAt = JSON.stringify({ level: "L1", stage: "specs", target: "REQ-910/S-2", result: "pass", problems: [], fingerprints: {}, overridden: false });
    const schema = check(consistent({ extra: { [STEPS]: [flying], [GATES]: [noAt] } }));
    const level = check(consistent({ steps: [...LANDED, CHECKED, OPENED, step(T4, "REQ-910/S-1", "started", { level: "L2" })] }));

    const located = schema.map((problem) => [problem.code, problem.path, problem.line]);
    expect(located).toHaveLength(2);
    expect(located).toContainEqual(["EXIT_RECORD_SCHEMA", STEPS, 5]);
    expect(located).toContainEqual(["EXIT_RECORD_SCHEMA", GATES, 2]);
    expect(codes(level)).toEqual(["EXIT_LEVEL_MISMATCH"]);
  });

  it("REQ-044/S-5/AC-1 consistent facts return no problem: a W3 request outside the plan, an answer naming its question by id", () => {
    expect(check(consistent())).toEqual([]);
  });

  it("REQ-044/S-5/AC-2 a building lot is past its limit after its date or above its spend, with the date, spend and limit named", () => {
    const late = check(limitFacts(12), "2026-12-23");
    const spent = check(limitFacts(31), "2026-12-22");

    expect(codes(late)).toEqual(["LOT_OVER_LIMIT"]);
    expect(late[0]?.message).toContain("2026-12-22");
    expect(codes(spent)).toEqual(["LOT_OVER_LIMIT"]);
    expect(spent[0]?.message).toContain("31");
    expect(spent[0]?.message).toContain("30");
  });

  it("REQ-044/S-5/AC-2 a lot on its last day within its spend, or merged after its date, is not reported", () => {
    const lastDay = check(limitFacts(12), "2026-12-22");
    const merged = check(limitFacts(12, true), "2026-12-23");

    expect(lastDay).toEqual([]);
    expect(merged).toEqual([]);
  });
});

/** Lot 2.19 with `limit: { by: 2026-12-22, build_usd: 30 }`: building with `buildUsd` spent, or merged. */
function limitFacts(buildUsd: number, merged = false): ExitFacts {
  const limited: PlanLot = { ...lot("2.19", ["REQ-910"]), limit: { by: "2026-12-22", buildUsd: 30 } };
  const steps = [step(T1, "REQ-910/S-1", "started"), ...(merged ? [step(T3, "REQ-910/S-1", "landed")] : [])];
  const value = exitFacts({
    lots: [limited],
    requests: { "REQ-910": { stories: ["S-1"] } },
    steps,
    runs: [run({ runId: "run-2", target: "REQ-910/S-1", step: "green", at: T2, cost: buildUsd })],
  });
  const status = lotStatus(value, "2.19");
  expect([status.state, status.buildUsd]).toEqual([merged ? "merged" : "building", buildUsd]);
  return value;
}
