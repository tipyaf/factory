import type { CheckIdentity } from "../story/check-identity.ts";
import type { CheckResult } from "../story/green.ts";

/** What one `fx` process keeps of its last check and red runs, per worktree; nothing is written to disk. */
export interface KeptChecks { readonly checkedAt: string; readonly identity: CheckIdentity; readonly checks: readonly CheckResult[]; }
export interface KeptRed { readonly identity: CheckIdentity; readonly files: readonly string[]; readonly output: string; }

const checksPlaces = new Map<string, KeptChecks>();
const redPlaces = new Map<string, KeptRed>();

export function keptChecks(worktree: string): KeptChecks | undefined {
  return checksPlaces.get(worktree);
}

export function keptRed(worktree: string): KeptRed | undefined {
  return redPlaces.get(worktree);
}

export function keepChecks(worktree: string, kept: KeptChecks): void {
  checksPlaces.set(worktree, kept);
}

export function keepRed(worktree: string, kept: KeptRed): void {
  redPlaces.set(worktree, kept);
}

export function forgetChecks(worktree: string): void {
  checksPlaces.delete(worktree);
}

export function forgetRed(worktree: string): void {
  redPlaces.delete(worktree);
}
