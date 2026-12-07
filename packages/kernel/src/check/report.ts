import type { CoverageProblem } from "./coverage.ts";

/** Full AC IDs of a story: `REQ-nnn/S-n/AC-n`. Pure. */
export function fullCriterionIds(request: string, story: string, numbers: readonly number[]): string[] {
  return numbers.map((number) => `${request}/${story}/AC-${String(number)}`);
}

export interface CoverageSummary {
  readonly problems: readonly CoverageProblem[];
  readonly criteria: number;
  readonly tests: number;
}

/** The human lines: one per problem, then the totals line. Pure. */
export function coverageLines(summary: CoverageSummary): string[] {
  return [
    ...summary.problems.map((item) => `${item.code} ${item.message}`),
    `${String(summary.problems.length)} problems, ${String(summary.criteria)} ACs, ${String(summary.tests)} tests`,
  ];
}
