import { SCHEDULE_STAGES, type Standing, type Wait } from "./schedule.ts";

export interface ScheduleProblem {
  readonly path: string;
  readonly line: number;
  readonly code: string;
  readonly message: string;
}

function waitText(wait: Wait): string {
  switch (wait.kind) {
    case "human":
      return `waiting for the person: ${wait.what}`;
    case "failed":
      return `waiting: ${wait.target} gate failed`;
    case "merge":
      return "waiting for the merge";
  }
}

/** The two lines `fx schedule status` prints for a request, or the one line of a request with every stage done. Pure. */
export function standingLines(standing: Standing): string[] {
  const { request, current, unit, wait } = standing;
  if (current === null) return [`${request}: all stages done -> waiting for the merge`];
  const what = unit !== null ? ["fx", ...unit.argv].join(" ") : wait !== null ? waitText(wait) : "waiting";
  const stages = SCHEDULE_STAGES.map((stage) => `${stage}=${standing.states[stage]}`).join(" ");
  return [`${request}: ${current} ${standing.states[current]} -> ${what}`, `  stages: ${stages}`];
}

/** The problems without the repeats: the same path, line and code once, in the order first found. Pure. */
export function distinctProblems(problems: readonly ScheduleProblem[]): ScheduleProblem[] {
  const seen = new Set<string>();
  return problems.filter((item) => {
    const key = `${item.path}\n${String(item.line)}\n${item.code}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function problemLine(item: ScheduleProblem): string {
  return `${item.path}:${String(item.line)} ${item.code} ${item.message}`;
}

/** The request numbers in numeric order, `REQ-999` before `REQ-1000`; names that are not request IDs are left out. Pure. */
export function requestIds(names: readonly string[]): string[] {
  return names
    .filter((name) => /^REQ-\d{3,}$/.test(name))
    .sort((a, b) => {
      const x = BigInt(a.slice(4));
      const y = BigInt(b.slice(4));
      return x < y ? -1 : x > y ? 1 : 0;
    });
}
