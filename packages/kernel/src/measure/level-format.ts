import type { LevelCheck } from "./level.ts";

/** The human report of a level check: the counter line, then one line per bypass. */
export function formatLevelCheck(result: LevelCheck): string {
  const head =
    "computable" in result
      ? `${result.from}: no promotion criterion computable yet`
      : `${result.from} → ${result.to}: ${String(result.count)}/${String(result.threshold)} consecutive stories without human correction — ${result.met ? "met" : "not met"}${(result.testsOnly ?? 0) > 0 ? ` (${String(result.testsOnly ?? 0)} test-only stories not counted)` : ""}`;
  const bypasses = result.bypasses.map((bypass) => `bypass: ${bypass.target} landed at ${bypass.at} without a passing build gate`);
  return [head, ...bypasses].join("\n") + "\n";
}
