import type { ClassifiedFinding } from "../story/review.ts";
import type { StepRecord } from "../story/steps.ts";

export type DebtFinding = ClassifiedFinding & { readonly target: string };

function storyNumber(target: string): number {
  return Number(target.slice(target.lastIndexOf("-") + 1));
}

/** The `advisory` findings of the latest `review` record of each story of the request, in target order. Pure. */
export function advisoryFindings(steps: readonly StepRecord[], request: string): readonly DebtFinding[] {
  const latest = new Map<string, StepRecord>();
  for (const record of steps) {
    if (record.step === "review" && new RegExp(`^${request}/S-\\d+$`).test(record.target)) latest.set(record.target, record);
  }
  return [...latest.keys()]
    .sort((a, b) => storyNumber(a) - storyNumber(b))
    .flatMap((target) => (latest.get(target)?.findings ?? []).filter((item) => item.class === "advisory").map((item) => ({ ...item, target })));
}

export interface UnreviewedStory {
  readonly target: string;
  readonly kind: string;
}

/** The stories of the request with no `review` record, in story-number order. Pure. */
export function unreviewedStories(
  steps: readonly StepRecord[],
  request: string,
  stories: readonly { readonly id: string; readonly kind: string }[],
): readonly UnreviewedStory[] {
  const reviewed = new Set(steps.filter((record) => record.step === "review").map((record) => record.target));
  return stories
    .map((item) => ({ target: `${request}/${item.id}`, kind: item.kind }))
    .filter((item) => !reviewed.has(item.target))
    .sort((a, b) => storyNumber(a.target) - storyNumber(b.target));
}
