/** Stages that have a gate, in pipeline order. Later waves add design, breakdown, architecture. */
export const STAGES = ["specs", "build", "acceptance"] as const;
export type Stage = (typeof STAGES)[number];

/** The checklist items each stage requires (REQ-003 notes). The only place these lists are defined. */
export const REQUIRED_ITEMS: Readonly<Record<Stage, readonly string[]>> = {
  specs: ["behaviour-described", "ac-verifiable", "rules-listed", "files-predicted"],
  build: ["red-gate-passed", "tests-intact", "commit-order", "story-tests-green", "profile-rules-pass", "no-forbidden-pattern", "sources-classified", "review-closed"],
  acceptance: ["stories-landed", "tests-green", "profile-checks-pass", "coverage-complete"],
};

/** The items only the verifier can judge (gate layer 3, ADR-0001); the build stage has none, its review step covers it. */
export const SEMANTIC_ITEMS: Readonly<Record<Stage, readonly string[]>> = {
  specs: ["behaviour-described", "ac-verifiable"],
  build: [],
  acceptance: [],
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

/** The stages that gate a target: a story goes through specs and build, a request through acceptance. */
export function stagesOf(target: string): readonly Stage[] {
  return targetKind(target) === "request" ? ["acceptance"] : ["specs", "build"];
}
