import { createHash } from "node:crypto";
import type { Cause, RunsCause, SecretCause } from "./alerts.ts";
import {
  parseLedger,
  printable,
  type LedgerCorrection,
  type LedgerGate,
  type LedgerRecords,
  type LedgerRows,
  type LedgerRun,
  type LedgerStep,
} from "./boundary.ts";
import { targetOf } from "./groups.ts";

type Source = "run" | "gate" | "defect" | "finding" | "correction" | "alert";
type State = "open" | "advisory" | "closed" | "overridden" | "superseded" | "dropped";

export interface Owner {
  readonly agent: string;
  readonly model: string;
  readonly run: string | null;
}

export interface Evidence {
  readonly kind: "run" | "gate" | "override" | "step" | "correction" | "alert";
  readonly at: string | null;
  readonly record: string | null;
  readonly run: string | null;
  readonly commit: string | null;
  /** Of a closed alert only: the ids of what cleared it. */
  readonly runs?: readonly (string | number)[];
}

export interface LedgerEntry {
  readonly id: string;
  readonly project: string | null;
  readonly target: string | null;
  readonly source: Source;
  readonly code: string;
  readonly at: string;
  readonly owner: Owner;
  readonly state: State;
  readonly evidence: Evidence | null;
}

export interface DroppedStories {
  readonly project: string;
  readonly request: string;
  readonly dropped: readonly string[];
}

const UNKNOWN = "unknown";
const NOBODY: Owner = { agent: UNKNOWN, model: UNKNOWN, run: null };

const STAGE_AGENTS = new Map([
  ["build", "developer"],
  ["specs", "spec-writer"],
  ["architecture", "architect"],
  ["breakdown", "planner"],
  ["design", "designer"],
]);
const KIND_AGENTS = new Map([
  ["red_failed", "test-author"],
  ["review_red_failed", "test-author"],
  ["ruling_failed", "test-author"],
  ["stuck", "developer"],
  ["test_tampering", "developer"],
  ["dispute_limit", "developer"],
  ["review_failed", "reviewer"],
]);
const CAUSE_AGENTS = new Map([
  ["test", "test-author"],
  ["spec", "spec-writer"],
  ["code", "developer"],
]);

type Entry = Omit<LedgerEntry, "state" | "evidence">;
type Verdict = Pick<LedgerEntry, "state" | "evidence">;
interface Proof extends Evidence {
  readonly at: string;
  readonly record: string;
}

interface Place {
  readonly project: string;
  readonly hash: string;
  readonly at: string;
  readonly target: string;
}

const OPEN: Verdict = { state: "open", evidence: null };

function samePlace(a: Place, b: Place): boolean {
  return a.project === b.project && a.target === b.target;
}

function isLater(a: Place, b: Place): boolean {
  return samePlace(a, b) && a.at > b.at;
}

function proof(kind: Evidence["kind"], { at, hash }: Place, run: string | null = null, commit: string | null = null): Proof {
  return { kind, at, record: hash, run, commit };
}

/** The earliest of the proofs, the same whatever their order. */
function earliest(proofs: readonly Proof[]): Proof | undefined {
  return [...proofs].sort((a, b) => a.at.localeCompare(b.at) || a.record.localeCompare(b.record))[0];
}

function verdict(state: State, proofs: readonly Proof[]): Verdict | undefined {
  const evidence = earliest(proofs);
  return evidence === undefined ? undefined : { state, evidence };
}

/** The proofs of the corrections that name an entry and hold a commit. */
function namedBy(id: string, records: LedgerRecords): Proof[] {
  return records.corrections
    .filter(({ closes, commit }) => closes === id && commit !== null)
    .map((correction) => proof("correction", correction, null, correction.commit));
}

function buildPasses(record: Place, records: LedgerRecords): Proof[] {
  return records.gates
    .filter((gate) => gate.stage === "build" && gate.result === "pass" && !gate.overridden && isLater(gate, record))
    .map((gate) => proof("gate", gate));
}

/** The latest run of the agent that is not after the record; the spec writer may have run on the request. */
function ownerOf(agent: string | undefined, record: Place, records: LedgerRecords): Owner {
  if (agent === undefined) return NOBODY;
  const request = agent === "spec-writer" ? targetOf(record.target)?.request : undefined;
  const run = records.runs
    .filter((one) => one.project === record.project && one.agent === agent && one.at <= record.at)
    .filter((one) => one.target === record.target || one.target === request)
    .sort((a, b) => a.at.localeCompare(b.at) || (a.run_id ?? "").localeCompare(b.run_id ?? ""))
    .at(-1);
  return { agent, model: run?.model ?? UNKNOWN, run: run?.run_id ?? null };
}

function entryOf(source: Source, record: Place, code: string, owner: Owner, suffix = ""): Entry {
  const { project, target, at, hash } = record;
  return { id: `E-${hash}${suffix}`, project, target, source, code, at, owner };
}

function runEntry(run: LedgerRun, records: LedgerRecords): LedgerEntry {
  const owner = { agent: run.agent, model: run.model ?? UNKNOWN, run: run.run_id };
  const reruns = records.runs
    .filter((one) => run.step !== null && one.step === run.step && one.status === "success" && isLater(one, run))
    .map((one) => proof("run", one, one.run_id));
  const passes = targetOf(run.target)?.story == null ? [] : buildPasses(run, records);
  return { ...entryOf("run", run, run.code ?? run.status, owner), ...(verdict("closed", [...reruns, ...passes]) ?? OPEN) };
}

function gateEntry(gate: LedgerGate, records: LedgerRecords): LedgerEntry {
  const entry = entryOf("gate", gate, gate.code ?? "fail", ownerOf(STAGE_AGENTS.get(gate.stage), gate, records));
  const passes = records.gates
    .filter((one) => one.stage === gate.stage && one.result === "pass" && !one.overridden && isLater(one, gate))
    .map((one) => proof("gate", one));
  const overrides = records.overrides.filter((one) => one.stage === gate.stage && isLater(one, gate)).map((one) => proof("override", one));
  const found = verdict("closed", [...passes, ...namedBy(entry.id, records)]) ?? verdict("overridden", overrides);
  return { ...entry, ...(found ?? OPEN) };
}

function defectEntry(step: LedgerStep, records: LedgerRecords): LedgerEntry {
  const kind = step.kind ?? UNKNOWN;
  const entry = entryOf("defect", step, step.code ?? kind, ownerOf(KIND_AGENTS.get(kind), step, records));
  const overrides = records.overrides
    .filter((one) => one.stage === "build" && samePlace(one, step) && one.at >= step.at)
    .map((one) => proof("override", one));
  const found = verdict("closed", buildPasses(step, records)) ?? verdict("overridden", overrides);
  return { ...entry, ...(found ?? OPEN) };
}

function findingEntries(review: LedgerStep, records: LedgerRecords): LedgerEntry[] {
  const owner = ownerOf("developer", review, records);
  const later = (name: string) =>
    records.steps.filter((one) => one.step === name && isLater(one, review)).map((one) => proof("step", one, one.run_id));
  const fixed = earliest(later("review_fixed"));
  const withdrawn = later("review_superseded").filter(({ at }) => fixed === undefined || at < fixed.at);
  return review.findings.map((code, index) => {
    const entry = entryOf("finding", review, code, owner, `-${String(index + 1)}`);
    const found =
      verdict("superseded", withdrawn) ??
      verdict("closed", [...(code === "fix" && fixed !== undefined ? [fixed] : []), ...namedBy(entry.id, records)]);
    return { ...entry, ...(found ?? (code === "advisory" ? { state: "advisory", evidence: null } : OPEN)) };
  });
}

function correctionEntry(correction: LedgerCorrection, records: LedgerRecords): LedgerEntry {
  const owner = ownerOf(CAUSE_AGENTS.get(correction.cause), correction, records);
  const entry = entryOf("correction", correction, correction.cause, owner);
  const { commit } = correction;
  const proofs =
    commit === null
      ? namedBy(entry.id, records).filter(({ at }) => at > correction.at)
      : [proof("correction", correction, null, commit)];
  return { ...entry, ...(verdict("closed", proofs) ?? OPEN) };
}

/** A cause keeps its id, whatever its occurrences and measures. */
function causeId(cause: RunsCause | SecretCause): string {
  const group = cause.cause === "runs" ? [cause.project, cause.type, cause.step, cause.agent, cause.stack, cause.size] : [];
  return `E-${createHash("sha256").update(JSON.stringify([cause.cause, ...group, cause.level])).digest("hex").slice(0, 12)}`;
}

function alertEntry(cause: RunsCause | SecretCause, records: LedgerRecords): LedgerEntry {
  const run = cause.cause === "runs" ? records.runs.find((one) => one.project === cause.project && one.run_id === cause.run) : undefined;
  const cleared: Verdict = {
    state: "closed",
    evidence: { kind: "alert", at: null, record: null, run: null, commit: null, runs: cause.cleared_by },
  };
  return {
    id: causeId(cause),
    project: cause.cause === "runs" ? cause.project : null,
    target: run?.target ?? null,
    source: "alert",
    code: cause.cause,
    at: cause.first,
    owner: run === undefined ? NOBODY : { agent: run.agent, model: run.model ?? UNKNOWN, run: run.run_id },
    ...(cause.state === "cleared" ? cleared : OPEN),
  };
}

function isUnanswered({ state }: LedgerEntry): boolean {
  return state === "open" || state === "advisory";
}

function storyOf({ project, target }: LedgerEntry): { readonly project: string; readonly request: string; readonly story: string } | null {
  const found = target === null ? null : targetOf(target);
  return project === null || found === null || found.story === null ? null : { project, request: found.request, story: found.story };
}

function withDropped(entry: LedgerEntry, facts: readonly DroppedStories[]): LedgerEntry {
  const found = isUnanswered(entry) ? storyOf(entry) : null;
  const dropped =
    found !== null &&
    facts.some((one) => one.project === found.project && one.request === found.request && one.dropped.includes(found.story));
  return dropped ? { ...entry, state: "dropped" } : entry;
}

/** The stories of the open and advisory entries, by their request. */
export function openStories(entries: readonly LedgerEntry[]): { readonly project: string; readonly request: string; readonly stories: string[] }[] {
  const requests = new Map<string, { project: string; request: string; stories: string[] }>();
  for (const found of entries.filter(isUnanswered).map(storyOf)) {
    if (found === null) continue;
    const { project, request, story } = found;
    const key = `${project}/${request}`;
    const held = requests.get(key) ?? { project, request, stories: [] };
    if (!held.stories.includes(story)) held.stories.push(story);
    requests.set(key, held);
  }
  return [...requests.values()];
}

/** Every error of the records and of the causes, by time then id. */
export function ledgerOf(
  input: LedgerRows & { readonly causes: readonly Cause[]; readonly facts: readonly DroppedStories[] },
): LedgerEntry[] {
  const records = parseLedger(input);
  const entries = [
    ...records.runs.filter(({ status }) => status !== "success").map((run) => runEntry(run, records)),
    ...records.gates.filter(({ result, overridden }) => result === "fail" && !overridden).map((gate) => gateEntry(gate, records)),
    ...records.steps.filter(({ step }) => step === "defect").map((step) => defectEntry(step, records)),
    ...records.steps.filter(({ step }) => step === "review").flatMap((step) => findingEntries(step, records)),
    ...records.corrections.filter(({ closes }) => closes === null).map((correction) => correctionEntry(correction, records)),
    ...input.causes
      .filter((cause): cause is RunsCause | SecretCause => (cause.cause === "runs" || cause.cause === "secret-found") && cause.level === "immediate")
      .map((cause) => alertEntry(cause, records)),
  ];
  return entries.map((entry) => withDropped(entry, input.facts)).sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
}

export function ledgerText(entries: readonly LedgerEntry[]): string {
  return entries
    .map(({ state, id, source, code, project, target, at, owner }) =>
      printable(`${state} ${id} ${source} ${code} ${project ?? "-"} ${target ?? "-"} ${at} ${owner.agent} ${owner.model}`),
    )
    .join("\n");
}
