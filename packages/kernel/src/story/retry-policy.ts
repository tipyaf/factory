export interface InfraRetryInput {
  readonly exitCode: number;
  readonly status: string;
  /** Tries so far, 1 for the first run. */
  readonly tries: number;
  readonly delays: readonly number[];
}

export type InfraRetry = { readonly retry: true; readonly delayMs: number } | { readonly retry: false };

/** A run is an infrastructure failure when its exit code is not 0 and its status is not `success`. Pure. */
export function isInfraFailure(run: { readonly exitCode: number; readonly status: string }): boolean {
  return run.exitCode !== 0 && run.status !== "success";
}

/** Whether to retry a run after `tries` tries, and after how long (ADR-0042). Pure. */
export function infraRetry(input: InfraRetryInput): InfraRetry {
  const delayMs = input.delays[input.tries - 1];
  if (!isInfraFailure(input) || input.tries > input.delays.length || delayMs === undefined) return { retry: false };
  return { retry: true, delayMs };
}
