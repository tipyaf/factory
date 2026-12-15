export interface AcceptInput {
  /** The number of request checks run so far (1 or 2). */
  readonly checks: number;
  /** The result of the last request check. */
  readonly passed: boolean;
  /** Whether the fix plan has a round to run. */
  readonly fixable: boolean;
}

export type AcceptStep = "accepted" | "fix" | "stopped";

/** What `fx request accept` does after a request check: one fix round after the first failed check, then stop (REQ-027/S-6). Pure. */
export function acceptNext(input: AcceptInput): AcceptStep {
  if (input.passed) return "accepted";
  return input.checks === 1 && input.fixable ? "fix" : "stopped";
}
