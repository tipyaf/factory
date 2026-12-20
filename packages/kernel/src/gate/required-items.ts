/** Stages that have a gate, in pipeline order. */
export const STAGES = ["design", "breakdown", "architecture", "specs", "build", "acceptance"] as const;
export type Stage = (typeof STAGES)[number];

/** The checklist items each stage requires (REQ-003 notes). The only place these lists are defined. */
export const REQUIRED_ITEMS: Readonly<Record<Stage, readonly string[]>> = {
  design: ["domain-complete", "questions-resolved", "decisions-recorded", "request-faithful", "rules-respected", "english"],
  breakdown: ["needs-mapped", "graph-acyclic", "stories-sized", "mapping-faithful"],
  architecture: ["stories-mapped", "interfaces-defined", "files-predicted", "choices-cited"],
  specs: ["behaviour-described", "ac-verifiable", "rules-listed", "files-predicted"],
  build: ["red-gate-passed", "tests-intact", "commit-order", "story-tests-green", "profile-rules-pass", "no-forbidden-pattern", "sources-classified", "review-closed"],
  acceptance: ["stories-landed", "tests-green", "profile-checks-pass", "coverage-complete"],
};

/** The items only the verifier can judge (gate layer 3, ADR-0001); the build stage has none, its review step covers it. */
export const SEMANTIC_ITEMS: Readonly<Record<Stage, readonly string[]>> = {
  design: ["request-faithful", "rules-respected", "english"],
  breakdown: ["stories-sized", "mapping-faithful"],
  architecture: ["stories-mapped", "interfaces-defined"],
  specs: ["behaviour-described", "ac-verifiable"],
  build: [],
  acceptance: [],
};

/** The items a request target requires at a stage that gates a request; acceptance reads `REQUIRED_ITEMS`. */
export const REQUEST_REQUIRED_ITEMS: Readonly<Partial<Record<Stage, readonly string[]>>> = {
  architecture: ["stories-mapped", "interfaces-defined", "files-predicted", "choices-cited"],
  specs: ["need-described", "scope-covered", "stories-gated", "rules-listed"],
};

/** The items of a request target only the verifier can judge. */
export const REQUEST_SEMANTIC_ITEMS: Readonly<Partial<Record<Stage, readonly string[]>>> = {
  architecture: ["stories-mapped", "interfaces-defined"],
  specs: ["need-described", "scope-covered"],
};

export function isStage(value: unknown): value is Stage {
  return (STAGES as readonly unknown[]).includes(value);
}

export const STORY_TARGET = /^REQ-\d{3,}\/S-[1-9]\d*$/;
export const REQUEST_TARGET = /^REQ-\d{3,}$/;

export type TargetKind = "story" | "request";

export function targetKind(target: string): TargetKind | undefined {
  if (STORY_TARGET.test(target)) return "story";
  if (REQUEST_TARGET.test(target)) return "request";
  return undefined;
}

/** The stages that gate a target: a story goes through specs and build, a request through design, breakdown, architecture, specs and acceptance. */
export function stagesOf(target: string): readonly Stage[] {
  return targetKind(target) === "request" ? ["design", "breakdown", "architecture", "specs", "acceptance"] : ["specs", "build"];
}

/** The items a stage requires of a target of this kind. */
export function requiredItems(stage: Stage, kind: TargetKind): readonly string[] {
  return (kind === "request" ? REQUEST_REQUIRED_ITEMS[stage] : undefined) ?? REQUIRED_ITEMS[stage];
}

/** The items of a stage only the verifier judges, for a target of this kind. */
export function semanticItems(stage: Stage, kind: TargetKind): readonly string[] {
  return (kind === "request" ? REQUEST_SEMANTIC_ITEMS[stage] : undefined) ?? SEMANTIC_ITEMS[stage];
}
