import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { listRequests, readStanding, readWorld } from "../../loop/schedule-state.ts";
import { findFactoryRoot } from "../../spec/project.ts";
import type { Problem } from "../../spec/read.ts";
import { readSchedulerConfig } from "../../story/config.ts";
import type { Standing } from "../../story/schedule.ts";
import { distinctProblems, planLines, problemLine, standingLines, type ScheduleProblem } from "../../story/schedule-format.ts";
import { planTick } from "../../story/schedule-plan.ts";
import { parseBacklog, type Backlog } from "../../story/schedule-world.ts";
import { nodeFs } from "../node-fs.ts";
import { EXIT, type Command, type CommandContext } from "../registry.ts";

const USAGE = "usage: fx schedule status [REQ-nnn] | fx schedule plan [--open-pr]\n";
const BACKLOG = ".factory/backlog.yaml";
const PROJECT = ".factory/project.yaml";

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

/** `fx schedule plan [--open-pr]`: prints what one tick would start and why the others wait; it writes and starts nothing (REQ-033/S-8). */
async function plan(root: string, openPr: boolean, json: boolean, io: Pick<CommandContext, "stdout">): Promise<number> {
  const config = readSchedulerConfig((await nodeFs.readText(join(root, PROJECT))) ?? "");
  const read = await readBacklogText(root);
  const parsed = "problem" in read ? { backlog: { order: [], after: {} } as Backlog, problems: [] as Problem[] } : parseBacklog(read.text, await listRequests(root));
  const backlog: Backlog = parsed.backlog;
  const problems = [...("problem" in read ? [read.problem] : []), ...located(BACKLOG, parsed.problems), ...located(PROJECT, config.problems)];
  const now = (): string => new Date().toISOString();
  const world = problems.length > 0 ? { requests: [], problems: [] } : await readWorld(root, now, backlog);
  const distinct = distinctProblems([...problems, ...world.problems]);
  if (distinct.length > 0) {
    if (json) io.stdout(JSON.stringify({ entries: [], start: [], deviations: [], delivered: [], ignored: [], problems: distinct }) + "\n");
    else io.stdout(distinct.map((item) => `${problemLine(item)}\n`).join(""));
    return EXIT.problems;
  }
  const result = planTick({ requests: world.requests, backlog, ceiling: config.maxParallel, running: [], now: now(), openPr });
  if (json) io.stdout(JSON.stringify({ ...result, problems: [] }) + "\n");
  else io.stdout(planLines(result).map((line) => `${line}\n`).join(""));
  return EXIT.ok;
}

/** `fx schedule status [REQ-nnn]`: prints where each request stands, from the records and the files; it writes and starts nothing (REQ-033/S-7). */
export const scheduleCommand: Command = {
  name: "schedule",
  summary: "Show where each request stands: schedule status [REQ-nnn]",
  async run(given) {
    const context = { ...given, json: given.json || given.args.includes("--json"), args: given.args.filter((arg) => arg !== "--json") };
    const [name, named, ...rest] = context.args;
    const planned = name === "plan" && (named === undefined || named === "--open-pr") && rest.length === 0;
    if (!planned && name !== "status") {
      context.stderr(USAGE);
      return EXIT.usage;
    }
    if (!planned && (rest.length > 0 || (named !== undefined && !/^REQ-\d{3,}$/.test(named)))) {
      context.stderr(USAGE);
      return EXIT.usage;
    }
    const root = await findFactoryRoot(process.cwd(), nodeFs);
    if (root === undefined) {
      context.stderr(`no .factory folder found in ${process.cwd()} or above\n`);
      return EXIT.usage;
    }
    if (planned) return plan(root, named === "--open-pr", context.json, context);
    if (named !== undefined && !(await stat(join(root, ".factory", "requests", named)).then((info) => info.isDirectory(), () => false))) {
      context.stderr(USAGE);
      return EXIT.usage;
    }
    const standings: Standing[] = [];
    const problems: ScheduleProblem[] = [];
    for (const request of named === undefined ? await listRequests(root) : [named]) {
      const read = await readStanding(root, request);
      if (read.standing !== undefined) standings.push(read.standing);
      problems.push(...read.problems);
    }
    const distinct = distinctProblems(problems);
    if (context.json) {
      const requests = standings.map(({ request, states, reasons, current, unit, wait }) => ({ request, states, reasons, current, unit, wait }));
      context.stdout(JSON.stringify({ requests, problems: distinct }) + "\n");
    } else {
      const lines = [...standings.flatMap(standingLines), ...distinct.map(problemLine)];
      context.stdout(lines.map((line) => `${line}\n`).join(""));
    }
    return distinct.length > 0 ? EXIT.problems : EXIT.ok;
  },
};
