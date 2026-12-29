import type { ScreenDecision } from "./bug-design.ts";

export const SCHEDULE_STAGES = ["design", "breakdown", "architecture", "specs", "build", "acceptance", "pr"] as const;

export type ScheduleStage = (typeof SCHEDULE_STAGES)[number];
export type StageState = "done" | "open" | "stale" | "failed" | "skipped";
export type GateState = "none" | "passing" | "failed" | "stale";

export interface GateFact {
  readonly state: GateState;
  readonly changed: readonly string[];
}

export interface StoryFact {
  readonly id: string;
  readonly gate: GateFact;
  readonly landed: boolean;
}

export interface Facts {
  readonly gates: {
    readonly design: GateFact;
    readonly breakdown: GateFact;
    readonly architecture: GateFact;
    readonly specs: GateFact;
    readonly acceptance: GateFact;
  };
  readonly designValidated: boolean;
  readonly outputs: {
    readonly dossier: boolean;
    readonly breakdown: boolean;
    readonly architecture: boolean;
    readonly specsChecklist: boolean;
  };
  readonly stories: readonly StoryFact[];
  readonly prOpened: boolean;
  /** The screen decision of a bug with no dossier; absent for any other request. */
  readonly screen?: ScreenDecision;
  /** `main` changed files the request has to take, and no pull request is recorded. */
  readonly mainMoved?: boolean;
  /** The integration branch is no longer on the head that was checked, and no pull request is recorded. */
  readonly checkedElsewhere?: boolean;
  /** No `spec_gated` pass and no amendment followed the writer's specs. */
  readonly specsPending?: boolean;
  /** The stages that wait for the answer to a question. */
  readonly asked?: readonly ScheduleStage[];
}

export interface Unit {
  readonly request: string;
  readonly stage: ScheduleStage;
  readonly argv: readonly string[];
  readonly exclusive: boolean;
}

export type Wait =
  | { readonly kind: "human"; readonly what: "design validation" | "design session" | "screen answer" | "question" }
  | { readonly kind: "failed"; readonly stage: ScheduleStage; readonly target: string }
  | { readonly kind: "merge" };

export interface Standing {
  readonly request: string;
  readonly states: Readonly<Record<ScheduleStage, StageState>>;
  readonly reasons: Readonly<Partial<Record<ScheduleStage, string>>>;
  readonly current: ScheduleStage | null;
  readonly unit: Unit | null;
  readonly wait: Wait | null;
}

type CommandKey =
  | "design:gate"
  | "breakdown:make"
  | "breakdown:gate"
  | "architecture:make"
  | "architecture:gate"
  | "specs:make"
  | "specs:gate"
  | "build"
  | "acceptance"
  | "pr";

/** The command of each stage, from the request ID alone (and a story ID where the stage gates one story). */
export const STAGE_COMMANDS: Readonly<Record<CommandKey, (target: string) => readonly string[]>> = {
  "design:gate": (r) => ["gate", "design", r],
  "breakdown:make": (r) => ["spec", "breakdown", r, "--ask"],
  "breakdown:gate": (r) => ["gate", "breakdown", r],
  "architecture:make": (r) => ["spec", "architect", r],
  "architecture:gate": (r) => ["gate", "architecture", r],
  "specs:make": (r) => ["spec", "write", r, "--ask"],
  "specs:gate": (r) => ["gate", "specs", r],
  build: (r) => ["request", "run", r],
  acceptance: (r) => ["request", "accept", r],
  pr: (r) => ["request", "pr", r],
};

const LATER_EVIDENCE = "later stages have evidence";
const NO_CHECKLIST = "no request checklist";
const STORY_ID = /^S-[1-9]\d*$/;

export function gateFact(input: {
  readonly result: "pass" | "fail" | undefined;
  readonly passing: boolean;
  readonly changed: readonly string[];
}): GateFact {
  if (input.result === undefined) return { state: "none", changed: [] };
  if (input.passing) return { state: "passing", changed: [] };
  if (input.result === "fail" && input.changed.length === 0) return { state: "failed", changed: [] };
  return { state: "stale", changed: [...new Set(input.changed)].sort() };
}

function storyNumber(id: string): bigint {
  return BigInt(id.slice(2));
}

function sortedStories(stories: readonly StoryFact[]): StoryFact[] {
  const compare = (a: StoryFact, b: StoryFact): number => {
    const x = storyNumber(a.id);
    const y = storyNumber(b.id);
    return x < y ? -1 : x > y ? 1 : 0;
  };
  return stories.filter((s) => STORY_ID.test(s.id)).sort(compare);
}

function fromGate(gate: GateFact): StageState {
  switch (gate.state) {
    case "passing":
      return "done";
    case "failed":
      return "failed";
    case "stale":
      return "stale";
    case "none":
      return "open";
  }
}

function specsState(facts: Facts): StageState {
  const { stories } = facts;
  if (stories.length === 0) return "open";
  if (stories.some((s) => s.gate.state === "failed")) return "failed";
  if (stories.some((s) => s.gate.state === "stale")) return "stale";
  if (stories.some((s) => s.gate.state === "none")) return "open";
  const gate = facts.gates.specs;
  if (gate.state === "none" && !facts.outputs.specsChecklist) return "skipped";
  return fromGate(gate);
}

function skipsDesignChain(request: string, facts: Facts): Readonly<Record<"design" | "breakdown" | "architecture", boolean>> {
  const requestMd = `.factory/requests/${request}/request.md`;
  const { gates, outputs, stories } = facts;
  const storyPassing = stories.some((s) => s.gate.state === "passing");
  const passingAfter = {
    design: [gates.breakdown, gates.architecture, gates.specs, gates.acceptance],
    breakdown: [gates.architecture, gates.specs, gates.acceptance],
    architecture: [gates.specs, gates.acceptance],
  };
  const onlyRequestMd = (gate: GateFact): boolean =>
    gate.state === "stale" && gate.changed.length === 1 && gate.changed[0] === requestMd;
  const hasStories = stories.length > 0;
  const moved = (stage: "design" | "breakdown" | "architecture"): boolean =>
    onlyRequestMd(gates[stage]) && (storyPassing || passingAfter[stage].some((g) => g.state === "passing"));
  // A bug with no dossier may have documents written before its screen decision: only a passing gate makes one evidence.
  const written = (stage: "breakdown" | "architecture"): boolean =>
    outputs[stage] && (facts.screen === undefined || gates[stage].state === "passing");
  return {
    design:
      moved("design") ||
      (gates.design.state === "none" && !outputs.dossier && (written("breakdown") || written("architecture") || hasStories)),
    breakdown:
      moved("breakdown") ||
      (gates.breakdown.state === "none" && !outputs.breakdown && (outputs.architecture || hasStories)),
    architecture:
      moved("architecture") || (gates.architecture.state === "none" && !outputs.architecture && hasStories),
  };
}

function designState(facts: Facts): StageState {
  const gate = facts.gates.design;
  if (gate.state === "passing") return facts.designValidated ? "done" : "open";
  return fromGate(gate);
}

function stageStates(request: string, facts: Facts): { states: Record<ScheduleStage, StageState>; reasons: Partial<Record<ScheduleStage, string>> } {
  const skips = skipsDesignChain(request, facts);
  const reasons: Partial<Record<ScheduleStage, string>> = {};
  const pick = (stage: "design" | "breakdown" | "architecture", state: StageState): StageState => {
    if (state === "failed" || !skips[stage]) return state;
    reasons[stage] = LATER_EVIDENCE;
    return "skipped";
  };
  let design = pick("design", designState(facts));
  const { screen } = facts;
  if (design === "open" && facts.gates.design.state === "none" && screen?.decision === "skip") {
    design = "skipped";
    reasons.design = screen.reason;
  }
  const found = specsState(facts);
  const specs = facts.specsPending === true && (found === "done" || found === "skipped") ? "open" : found;
  if (specs === "skipped") reasons.specs = NO_CHECKLIST;
  const { stories } = facts;
  const states: Record<ScheduleStage, StageState> = {
    design,
    breakdown: pick("breakdown", fromGate(facts.gates.breakdown)),
    architecture: pick("architecture", fromGate(facts.gates.architecture)),
    specs,
    build: stories.length > 0 && stories.every((s) => s.landed) ? "done" : "open",
    acceptance: facts.checkedElsewhere === true && facts.gates.acceptance.state === "passing" ? "stale" : fromGate(facts.gates.acceptance),
    pr: facts.prOpened ? "done" : "open",
  };
  return { states, reasons };
}

function makeUnit(request: string, stage: ScheduleStage, argv: readonly string[]): Unit {
  return { request, stage, argv, exclusive: stage !== "build" && stage !== "acceptance" };
}

function failedTarget(request: string, stage: ScheduleStage, facts: Facts): string {
  if (stage !== "specs") return request;
  const story = sortedStories(facts.stories).find((s) => s.gate.state === "failed");
  return story === undefined ? request : `${request}/${story.id}`;
}

function designAction(request: string, facts: Facts): { unit: Unit | null; wait: Wait | null } {
  const gate = facts.gates.design;
  if (gate.state === "passing" && !facts.designValidated) {
    return { unit: null, wait: { kind: "human", what: "design validation" } };
  }
  if (gate.state === "none" && !facts.outputs.dossier) {
    return { unit: null, wait: { kind: "human", what: facts.screen?.decision === "ask" ? "screen answer" : "design session" } };
  }
  return { unit: makeUnit(request, "design", STAGE_COMMANDS["design:gate"](request)), wait: null };
}

function makeOrGate(request: string, stage: "breakdown" | "architecture" | "specs", state: StageState, hasOutput: boolean): Unit {
  const make = state === "open" && !hasOutput;
  return makeUnit(request, stage, STAGE_COMMANDS[`${stage}:${make ? "make" : "gate"}` as const](request));
}

function specsAction(request: string, state: StageState, facts: Facts): { unit: Unit | null; wait: Wait | null } {
  if (facts.stories.length === 0) return { unit: makeOrGate(request, "specs", state, false), wait: null };
  const open = sortedStories(facts.stories).find((s) => s.gate.state === "stale" || s.gate.state === "none");
  if (open !== undefined) {
    return { unit: makeUnit(request, "specs", STAGE_COMMANDS["specs:gate"](`${request}/${open.id}`)), wait: null };
  }
  const invalid = facts.stories.find((s) => !STORY_ID.test(s.id) && s.gate.state !== "passing");
  if (invalid !== undefined) {
    return { unit: null, wait: { kind: "failed", stage: "specs", target: `${request}/${invalid.id}` } };
  }
  return { unit: makeUnit(request, "specs", STAGE_COMMANDS["specs:gate"](request)), wait: null };
}

/** Whether the unit is the one that takes `main` into the integration branch. */
export function takesMain(unit: Unit): boolean {
  return unit.argv[0] === "request" && unit.argv[1] === "sync";
}

export function standing(request: string, facts: Facts): Standing {
  const found = stageStanding(request, facts);
  if (facts.mainMoved !== true || found.unit === null) return found;
  return { ...found, unit: { ...found.unit, argv: ["request", "sync", request] } };
}

function stageStanding(request: string, facts: Facts): Standing {
  const { states, reasons } = stageStates(request, facts);
  const current = SCHEDULE_STAGES.find((s) => states[s] !== "done" && states[s] !== "skipped") ?? null;
  const base = { request, states, reasons, current };
  if (current === null) return { ...base, unit: null, wait: { kind: "merge" } };
  const state = states[current];
  if (facts.asked?.includes(current) === true) return { ...base, unit: null, wait: { kind: "human", what: "question" } };
  if (current === "specs" && facts.specsPending === true) {
    return { ...base, unit: makeUnit(request, current, STAGE_COMMANDS["specs:make"](request)), wait: null };
  }
  if (state === "failed") {
    return { ...base, unit: null, wait: { kind: "failed", stage: current, target: failedTarget(request, current, facts) } };
  }
  switch (current) {
    case "design":
      return { ...base, ...designAction(request, facts) };
    case "breakdown":
      return { ...base, unit: makeOrGate(request, current, state, facts.outputs.breakdown), wait: null };
    case "architecture":
      return { ...base, unit: makeOrGate(request, current, state, facts.outputs.architecture), wait: null };
    case "specs":
      return { ...base, ...specsAction(request, state, facts) };
    case "build":
    case "acceptance":
    case "pr":
    default:
      return { ...base, unit: makeUnit(request, current, STAGE_COMMANDS[current](request)), wait: null };
  }
}
