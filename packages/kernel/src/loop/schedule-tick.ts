import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { nodeFs } from "../cli/node-fs.ts";
import type { Problem } from "../spec/read.ts";
import { readSteps } from "../state/steps.ts";
import { readSchedulerConfig } from "../story/config.ts";
import { distinctProblems, type ScheduleProblem } from "../story/schedule-format.ts";
import { lastTestStart } from "../story/schedule-lines.ts";
import { parseBacklog, type Backlog } from "../story/schedule-world.ts";
import { listRequests, readWorld, type World } from "./schedule-state.ts";

const BACKLOG = ".factory/backlog.yaml";
const PROJECT = ".factory/project.yaml";

export interface TickInput {
  readonly backlog: Backlog;
  readonly ceiling: number;
  readonly world: World;
  /** The time of the last start of a build or acceptance, from the `scheduled` records. */
  readonly lastStart: string | undefined;
  /** Every problem found reading the backlog, the configuration and the world; the world is empty when there is one before it. */
  readonly problems: readonly ScheduleProblem[];
}

function located(path: string, found: readonly Problem[]): ScheduleProblem[] {
  return found.map((item) => ({ path: item.path ?? path, line: item.line, code: item.code, message: item.message }));
}

/** The text of the backlog: undefined when the file is absent, a problem when it cannot be read. */
async function readBacklogText(root: string): Promise<{ text: string | undefined } | { problem: ScheduleProblem }> {
  try {
    return { text: await readFile(join(root, BACKLOG), "utf8") };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { text: undefined };
    const message = error instanceof Error ? error.message : String(error);
    return { problem: { path: BACKLOG, line: 1, code: "SCHEDULE_STATE_INVALID", message: `cannot read the backlog: ${message}` } };
  }
}

/** What one tick reads: the backlog, the ceiling and the world, with the problems of reading them (S-3 and S-8). */
export async function readTickInput(root: string, clock: () => string): Promise<TickInput> {
  const config = readSchedulerConfig((await nodeFs.readText(join(root, PROJECT))) ?? "");
  const read = await readBacklogText(root);
  const parsed = "problem" in read ? { backlog: { order: [], after: {} } as Backlog, problems: [] as Problem[] } : parseBacklog(read.text, await listRequests(root));
  const problems = [...("problem" in read ? [read.problem] : []), ...located(BACKLOG, parsed.problems), ...located(PROJECT, config.problems)];
  const world = problems.length > 0 ? { requests: [], problems: [] } : await readWorld(root, clock, parsed.backlog);
  const found = distinctProblems([...problems, ...world.problems]);
  const lastStart = found.length > 0 ? undefined : lastTestStart(await readSteps(root));
  return { backlog: parsed.backlog, ceiling: config.maxParallel, world, lastStart, problems: found };
}
