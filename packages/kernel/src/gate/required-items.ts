/** Stages that have a gate in W0, in pipeline order. Later waves add design, breakdown, architecture, acceptance. */
export const STAGES = ["specs", "build"] as const;
export type Stage = (typeof STAGES)[number];

/** The checklist items each stage requires (REQ-003 notes). The only place these lists are defined. */
export const REQUIRED_ITEMS: Readonly<Record<Stage, readonly string[]>> = {
  specs: ["behaviour-described", "ac-verifiable", "rules-listed", "files-predicted"],
  build: ["red-gate-passed", "tests-intact", "commit-order", "story-tests-green", "profile-rules-pass", "no-forbidden-pattern", "sources-classified", "review-closed"],
};

export function isStage(value: unknown): value is Stage {
  return (STAGES as readonly unknown[]).includes(value);
}
