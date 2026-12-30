/** The decision to run a refused fetch again (REQ-083/S-2); no I/O. */

/** About 3 s in all, for 5 fetches. */
const WAITS_MS = [200, 400, 800, 1600];

/** A lock another process holds, or a ref it moved meanwhile; other `cannot lock ref` refusals stay as they are. */
const HELD_REF = /cannot lock ref .*(Unable to create '.*\.lock': File exists|is at \S+ but expected|reference already exists)/;

/** The wait before the fetch that follows the refused fetch number `attempt`; undefined when its result stands. Git must have answered in English. */
export function fetchRetryWait(attempt: number, result: { readonly code: number; readonly stderr: string }): number | undefined {
  if (result.code === 0 || !HELD_REF.test(result.stderr)) return undefined;
  return WAITS_MS[attempt - 1];
}
