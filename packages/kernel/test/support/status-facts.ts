import type { requestStatus } from "../../src/measure/status.ts";
import type { RunRecord } from "../../src/measure/record.ts";
import type { PlanLot } from "../../src/spec/plan.ts";
import type { GateRecord } from "../../src/state/records.ts";
import type { StepName, StepRecord } from "../../src/story/steps.ts";

/**
 * The facts of REQ-044/S-3, as `requestStatus(facts, request)` takes them:
 * `{ plan, requests: { [id]: { folder, wave, stories } }, sources: [{ name, main, steps, runs, gates }],
 * branches: { [id]: [{ name, tip }] }, reviews: [wave] }`, and `ahead: [id]`, the requests whose branch holds code
 * that the main commit does not (REQ-083/S-4).
 */
export type Facts = Parameters<typeof requestStatus>[0];
export type Source = Facts["sources"][number];

export const MAIN = "main";
export const BRANCH = "refs/heads/fx/REQ-010/integration";

export function step(at: string, target: string, name: StepName, extra: Partial<StepRecord> = {}): StepRecord {
  return { at, level: "L1", target, step: name, ...extra };
}

export function gate(at: string, target: string): GateRecord {
  return { at, level: "L1", stage: "specs", target, result: "pass", problems: [], fingerprints: {}, overridden: false };
}

export interface RunInput {
  readonly runId: string;
  readonly target: string;
  readonly step: string;
  readonly at?: string;
  readonly tokens?: number;
  readonly cost: number | null;
}

/** A run whose five token counts are `tokens` each, so its token total is five times `tokens`. */
export function run(input: RunInput): RunRecord {
  const each = input.tokens ?? 0;
  const tokens = { input: each, cache_write_5m: each, cache_write_1h: each, cache_read: each, output: each };
  return {
    run_id: input.runId,
    at: input.at ?? "2026-12-01T00:00:00.000Z",
    level: "L1",
    target: input.target,
    step: input.step,
    agent: "test-author",
    attempt: 1,
    engine: "claude-code",
    engine_version: null,
    models: {},
    tokens,
    duration_ms: null,
    turns: null,
    cost_reported: null,
    cost_computed: input.cost,
    status: "success",
    raw_ref: ".factory/state/raw/x.jsonl",
  };
}

export function source(name: string, main: boolean, records: { steps?: StepRecord[]; runs?: RunRecord[]; gates?: GateRecord[] } = {}): Source {
  return { name, main, steps: records.steps ?? [], runs: records.runs ?? [], gates: records.gates ?? [] };
}

export function lot(id: string, requests: readonly string[]): PlanLot {
  return { id, wave: "W2", lane: "lot", table: "W2", requests, dependsOn: [], summary: `Lot ${id}` };
}

export interface RequestInput {
  readonly folder?: boolean;
  readonly wave?: string;
  readonly stories?: readonly string[];
}

export interface FactsInput {
  readonly lots?: readonly PlanLot[];
  readonly requests: Readonly<Record<string, RequestInput>>;
  readonly sources?: readonly Source[];
  readonly branches?: Readonly<Record<string, readonly { readonly name: string; readonly tip: string }[]>>;
  readonly reviews?: readonly string[];
  readonly ahead?: readonly string[];
}

/** Facts with a main source, no branch and no request ahead by default. */
export function facts(input: FactsInput): Facts {
  const requests: Record<string, { folder: boolean; wave: string; stories: readonly string[] }> = {};
  for (const [id, request] of Object.entries(input.requests)) {
    requests[id] = { folder: request.folder ?? true, wave: request.wave ?? "W2", stories: request.stories ?? ["S-1", "S-2"] };
  }
  const all = {
    plan: { lots: input.lots ?? [] },
    requests,
    sources: input.sources ?? [source(MAIN, true)],
    branches: input.branches ?? {},
    reviews: input.reviews ?? [],
    ahead: input.ahead ?? [],
  };
  return all;
}
