export interface InfraRetryInput {
  readonly exitCode: number;
  readonly status: string;
  /** Set when the run was ended by the engine for its context (REQ-035/S-4). */
  readonly stoppedFor?: string | undefined;
  /** Tries so far, 1 for the first run. */
  readonly tries: number;
  readonly delays: readonly number[];
}

export type InfraRetry = { readonly retry: true; readonly delayMs: number } | { readonly retry: false };

/** A run is an infrastructure failure when its exit code is not 0 and its status is not `success`, unless the engine stopped it. Pure. */
export function isInfraFailure(run: { readonly exitCode: number; readonly status: string; readonly stoppedFor?: string | undefined }): boolean {
  return run.stoppedFor === undefined && run.exitCode !== 0 && run.status !== "success";
}

/** Whether to retry a run after `tries` tries, and after how long (ADR-0042). Pure. */
export function infraRetry(input: InfraRetryInput): InfraRetry {
  const delayMs = input.delays[input.tries - 1];
  if (!isInfraFailure(input) || input.tries > input.delays.length || delayMs === undefined) return { retry: false };
  return { retry: true, delayMs };
}
