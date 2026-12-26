import type { RateWindow } from "@factory/kernel/src/measure/claude-code-output.ts";
import type { RunRecord } from "@factory/kernel/src/measure/record.ts";
import { windowState } from "@factory/kernel/src/measure/thresholds.ts";
import type { GroupTotals } from "./groups.ts";

type State = ReturnType<typeof windowState>;

export interface ProjectLimits {
  readonly project: string;
  readonly known: boolean;
  readonly state: State;
  readonly windows: readonly (RateWindow & { readonly at: string; readonly state: State })[];
}

const UNNAMED = "unnamed";

function stateOf(states: readonly State[]): State {
  if (states.includes("near")) return "near";
  return states.length > 0 && states.every((state) => state === "below") ? "below" : "unknown";
}

function windowsOf(runs: readonly RunRecord[], now: string): ProjectLimits["windows"] {
  const newest = runs
    .flatMap(({ at, rate_limit }) => (rate_limit === undefined ? [] : [{ at, windows: rate_limit }]))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  const latest = new Map<string, { readonly window: RateWindow; readonly at: string; readonly index: number }>();
  newest.forEach(({ at, windows }, index) => {
    for (const window of windows) if (!latest.has(window.window)) latest.set(window.window, { window, at, index });
  });
  const firstNamed = newest.findIndex(({ windows }) => windows.some(({ window }) => window !== UNNAMED));
  return [...latest.values()]
    .filter(({ window, index }) => {
      if (window.window === UNNAMED) return index === 0;
      const over = window.resets_at !== null && Date.parse(window.resets_at) <= Date.parse(now);
      // A record that holds the window is at `index`, so a named one before it is without it.
      return !(over && firstNamed >= 0 && firstNamed < index);
    })
    .map(({ window, at }) => ({ ...window, at, state: windowState(window, now) }));
}

export function limitsOf({ projects, now }: { readonly projects: readonly { readonly project: string; readonly runs: readonly RunRecord[] }[]; readonly now: string }): ProjectLimits[] {
  return projects.map(({ project, runs }) => {
    const windows = windowsOf(runs, now);
    const known = runs.some((run) => run.rate_limit !== undefined);
    return { project, known, state: stateOf(windows.map((window) => window.state)), windows };
  });
}

export function usageText(groups: readonly GroupTotals[], limits: readonly ProjectLimits[]): string {
  const number = (value: number | null) => (value === null ? "unknown" : String(value));
  return [
    ...groups.map(
      ({ project, type, step, agent, stack, size, runs, cost_computed, cost_unknown, duration_ms, turns }) =>
        `${project} ${type} ${step} ${agent} ${stack} ${size}: runs ${String(runs)}, cost ${number(cost_computed)}, cost unknown ${String(cost_unknown)}, duration_ms ${number(duration_ms)}, turns ${number(turns)}`,
    ),
    ...limits.map(({ project, state, windows }) =>
      [`${project} limits ${state}`, ...windows.map((window) => `${window.window} ${number(window.utilization)} ${window.state}`)].join(", "),
    ),
  ].join("\n");
}
