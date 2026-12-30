import { docInvariants, type DocFacts } from "./doc-invariants.ts";
import { STAGES } from "../gate/required-items.ts";
import type { LotStatus, StatusFacts } from "../measure/status.ts";
import { renderPlanTables } from "../spec/plan-render.ts";
import type { StepName } from "../story/steps.ts";

/** The facts of `fx status`, plus the main branch's other state files and project level (REQ-044/S-5). */
export interface ExitFacts extends StatusFacts {
  /** `project.autonomy_level` of `.factory/project.yaml`; undefined when absent. */
  readonly autonomyLevel: string | undefined;
  /** The text of each `.factory/state/*.jsonl` file of the main branch, by its path. */
  readonly stateFiles: Readonly<Record<string, string>>;
  /** The text of `docs/bootstrap/03-waves.md` the generated tables are compared with. */
  readonly wavesDoc: string;
  /** The story counts the tables are rendered with; the request folders' stories when absent. */
  readonly storyCounts?: Readonly<Record<string, number>>;
  /** The documents of invariants 3, 6, 7, 8 and 9 (REQ-044/S-6); no document invariant is checked when absent. */
  readonly docs?: DocFacts;
}

export interface ExitProblem {
  readonly code: string;
  /** The file, the request or the lot the problem is about. */
  readonly path: string;
  readonly message: string;
  readonly line?: number;
}

export const WAVES_DOC = "docs/bootstrap/03-waves.md";
const STATE = /^\.factory\/state\/[^/]+\.jsonl$/;
const STEPS = ".factory/state/steps.jsonl";
const RUNS = ".factory/state/runs.jsonl";
const GATES = ".factory/state/gates.jsonl";
const QUESTIONS = ".factory/state/questions.jsonl";
const CHECKED_WAVES = ["W0", "W1", "W2"];

/** Every step name: a name of `StepName` that is missing here, or one too many, does not compile. */
const STEP_NAMES = Object.keys({
  started: true, red: true, green: true, landed: true, discard: true, defect: true,
  dispute: true, ruling: true, review: true, review_red: true, review_fixed: true, review_superseded: true,
  paused: true, red_refused: true, environment_refused: true, request_checked: true, acceptance_fix: true, pr_opened: true,
  alert: true, verify: true, spec_written: true, spec_gated: true, spec_correction: true, architect_written: true, architect_gated: true,
  context_restart: true, context_alert: true, context_tuned: true, restarted: true, breakdown_written: true, breakdown_gated: true, need_judged: true,
  design_written: true, design_gated: true, design_validated: true, design_skipped: true, scheduled: true, schedule_held: true, schedule_resumed: true,
  schedule_ended: true, committing: true,
} satisfies Readonly<Record<StepName, true>>);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** What is wrong with one line of a state file, or undefined. */
function lineFault(path: string, text: string): string | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return "is not JSON";
  }
  if (!isObject(value)) return "is not a JSON object";
  if (typeof value["at"] !== "string") return "has no string `at`";
  if (typeof value["level"] !== "string") return "has no string `level`";
  const answer = path === QUESTIONS && value["record"] === "answer";
  if (answer ? typeof value["id"] !== "string" : typeof value["target"] !== "string") return answer ? "has no string `id`" : "has no string `target`";
  if (path === STEPS && !(STEP_NAMES as readonly unknown[]).includes(value["step"])) return "has a `step` that is not a step name";
  if (path === GATES && !(STAGES as readonly unknown[]).includes(value["stage"])) return "has a `stage` that is not a gate stage";
  return undefined;
}

function schemaProblems(files: ExitFacts["stateFiles"]): ExitProblem[] {
  const problems: ExitProblem[] = [];
  for (const [path, text] of Object.entries(files)) {
    if (!STATE.test(path)) continue;
    text.split("\n").forEach((raw, index) => {
      if (raw.trim() === "") return;
      const fault = lineFault(path, raw);
      if (fault !== undefined) problems.push({ code: "EXIT_RECORD_SCHEMA", path, line: index + 1, message: `${path} line ${String(index + 1)} ${fault}` });
    });
  }
  return problems;
}

/** The `level` of the latest record (by `at`) of a state file's valid lines. */
function latestLevel(text: string): string | undefined {
  let best: { at: string; level: string } | undefined;
  for (const raw of text.split("\n")) {
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!isObject(value) || typeof value["at"] !== "string" || typeof value["level"] !== "string") continue;
    if (best === undefined || value["at"] >= best.at) best = { at: value["at"], level: value["level"] };
  }
  return best?.level;
}

function levelProblems(facts: ExitFacts): ExitProblem[] {
  const problems: ExitProblem[] = [];
  for (const path of [STEPS, RUNS, GATES]) {
    const level = latestLevel(facts.stateFiles[path] ?? "");
    if (level !== undefined && level !== facts.autonomyLevel) {
      const project = facts.autonomyLevel === undefined ? "project.autonomy_level is absent or invalid" : `project.autonomy_level is ${facts.autonomyLevel}`;
      problems.push({ code: "EXIT_LEVEL_MISMATCH", path, message: `the latest record of ${path} has level ${level}, ${project}` });
    }
  }
  return problems;
}

function planProblems(facts: ExitFacts): ExitProblem[] {
  const problems: ExitProblem[] = [];
  const planned = new Set(facts.plan.lots.flatMap((lot) => lot.requests));
  for (const [id, request] of Object.entries(facts.requests)) {
    if (request.folder && CHECKED_WAVES.includes(request.wave) && !planned.has(id)) {
      problems.push({ code: "EXIT_REQUEST_NOT_PLANNED", path: id, message: `${id} (${request.wave}) is in no lot of the plan` });
    }
  }
  for (const lot of facts.plan.lots) {
    for (const id of lot.requests) {
      if (facts.requests[id]?.folder !== true) problems.push({ code: "EXIT_REQUEST_MISSING", path: id, message: `lot ${lot.id} names ${id}, which has no folder on the main branch` });
    }
  }

  const counts: Record<string, number> = { ...facts.storyCounts };
  if (facts.storyCounts === undefined) for (const [id, request] of Object.entries(facts.requests)) if (request.folder) counts[id] = request.stories.length;
  const rendered = renderPlanTables(facts.wavesDoc, facts.plan, counts);
  for (const item of rendered.problems) problems.push({ code: item.code, path: WAVES_DOC, line: item.line, message: item.message });
  if (rendered.problems.length === 0 && rendered.text !== facts.wavesDoc) {
    problems.push({ code: "PLAN_TABLES_STALE", path: WAVES_DOC, line: 1, message: `the tables of ${WAVES_DOC} differ from the plan; run fx plan render` });
  }
  return problems;
}

function recordProblems(facts: ExitFacts): ExitProblem[] {
  const problems: ExitProblem[] = [];
  const steps = facts.sources.filter((source) => source.main).flatMap((source) => source.steps);
  const has = (step: StepName, target: string): boolean => steps.some((record) => record.step === step && record.target === target);
  const checked = [...new Set(steps.filter((record) => record.step === "request_checked").map((record) => record.target))];
  for (const id of checked) {
    if (!has("pr_opened", id)) problems.push({ code: "EXIT_PR_RECORD_MISSING", path: id, message: `${id} has a request_checked record and no pr_opened record on the main branch` });
  }
  for (const [id, request] of Object.entries(facts.requests)) {
    const landed = request.stories.filter((story) => has("landed", `${id}/${story}`));
    if (landed.length > 0 && landed.length < request.stories.length) {
      problems.push({ code: "EXIT_PARTLY_LANDED_ON_MAIN", path: id, message: `${id} has ${String(landed.length)} of ${String(request.stories.length)} stories landed on the main branch` });
    }
  }
  return problems;
}

function limitProblems(facts: ExitFacts, statuses: readonly LotStatus[], today: string): ExitProblem[] {
  const problems: ExitProblem[] = [];
  for (const lot of facts.plan.lots) {
    const status = statuses.find((item) => item.lot === lot.id);
    if (lot.limit === undefined || status === undefined || status.state === "merged") continue;
    if (today > lot.limit.by || status.buildUsd > lot.limit.buildUsd) {
      problems.push({
        code: "LOT_OVER_LIMIT",
        path: lot.id,
        message: `lot ${lot.id} is not merged: today ${today}, limit date ${lot.limit.by}; build spend ${String(status.buildUsd)} USD, limit ${String(lot.limit.buildUsd)} USD`,
      });
    }
  }
  return problems;
}

/** The problems of the plan, the records and the request folders taken together (invariants 1, 2, 4, 5, 10 and the lot limits). Pure. */
export function exitCheck(facts: ExitFacts, statuses: readonly LotStatus[], today: string): readonly ExitProblem[] {
  return [...planProblems(facts), ...recordProblems(facts), ...schemaProblems(facts.stateFiles), ...levelProblems(facts), ...limitProblems(facts, statuses, today), ...(facts.docs === undefined ? [] : docInvariants(facts.docs))];
}
