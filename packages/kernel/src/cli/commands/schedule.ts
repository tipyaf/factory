import { stat } from "node:fs/promises";
import { join } from "node:path";
import { realPorts } from "../../loop/schedule-ports.ts";
import { runSchedule } from "../../loop/schedule-run.ts";
import { listRequests, readStanding } from "../../loop/schedule-state.ts";
import { readTickInput } from "../../loop/schedule-tick.ts";
import { findFactoryRoot } from "../../spec/project.ts";
import type { Standing } from "../../story/schedule.ts";
import { distinctProblems, planLines, problemLine, standingLines, type ScheduleProblem } from "../../story/schedule-format.ts";
import { resultProblemLine, summaryLines } from "../../story/schedule-lines.ts";
import { planTick } from "../../story/schedule-plan.ts";
import { scheduleDocument, scheduleExit, type RunOptions } from "../../story/schedule-stop.ts";
import { nodeFs } from "../node-fs.ts";
import { EXIT, type Command, type CommandContext } from "../registry.ts";

export { summaryLines };

const USAGE = "usage: fx schedule status [REQ-nnn] | fx schedule plan [--open-pr] | fx schedule run [--open-pr] [--wait] [--max-starts <n>]\n";
const DEFAULT_MAX_STARTS = 20;

/** `fx schedule plan [--open-pr]`: prints what one tick would start and why the others wait; it writes and starts nothing (REQ-033/S-8). */
async function plan(root: string, openPr: boolean, json: boolean, io: Pick<CommandContext, "stdout">): Promise<number> {
  const now = (): string => new Date().toISOString();
  const { backlog, ceiling, world, problems } = await readTickInput(root, now);
  if (problems.length > 0) {
    if (json) io.stdout(JSON.stringify({ entries: [], start: [], deviations: [], delivered: [], ignored: [], problems }) + "\n");
    else io.stdout(problems.map((item) => `${problemLine(item)}\n`).join(""));
    return EXIT.problems;
  }
  const result = planTick({ requests: world.requests, backlog, ceiling, running: [], now: now(), openPr });
  if (json) io.stdout(JSON.stringify({ ...result, problems: [] }) + "\n");
  else io.stdout(planLines(result).map((line) => `${line}\n`).join(""));
  return EXIT.ok;
}

/** The options of `fx schedule run`; `undefined` for a flag it does not know or a `--max-starts` that is not an integer from 1 to 100. */
function runOptions(args: readonly string[]): RunOptions | undefined {
  let openPr = false;
  let wait = false;
  let maxStarts = DEFAULT_MAX_STARTS;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--open-pr") openPr = true;
    else if (arg === "--wait") wait = true;
    else if (arg === "--max-starts") {
      index += 1;
      const value = args[index];
      if (value === undefined || !/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 100) return undefined;
      maxStarts = Number(value);
    } else return undefined;
  }
  return { openPr, wait, maxStarts };
}

/** `fx schedule run`: the loop of `runSchedule` with the real ports; the event lines go to stderr under `--json` (CODE-003). */
async function run(root: string, options: RunOptions, context: CommandContext): Promise<number> {
  const print = (line: string): void => {
    (context.json ? context.stderr : context.stdout)(`${line}\n`);
  };
  const result = await runSchedule(root, options, realPorts({ execPath: process.execPath, script: process.argv[1] ?? "" }), print);
  if (context.json) {
    context.stdout(JSON.stringify(scheduleDocument(result)) + "\n");
  } else {
    for (const line of [...result.problems.map(resultProblemLine), ...summaryLines(result)]) context.stdout(`${line}\n`);
  }
  return scheduleExit(result);
}

/** `fx schedule status [REQ-nnn]`: prints where each request stands, from the records and the files; it writes and starts nothing (REQ-033/S-7). */
export const scheduleCommand: Command = {
  name: "schedule",
  summary: "Show where each request stands: schedule status [REQ-nnn]",
  async run(given) {
    const context = { ...given, json: given.json || given.args.includes("--json"), args: given.args.filter((arg) => arg !== "--json") };
    const [name, named, ...rest] = context.args;
    const running = name === "run" ? runOptions(context.args.slice(1)) : undefined;
    if (name === "run" && running === undefined) {
      context.stderr(USAGE);
      return EXIT.usage;
    }
    const planned = name === "plan" && (named === undefined || named === "--open-pr") && rest.length === 0;
    if (!planned && running === undefined && name !== "status") {
      context.stderr(USAGE);
      return EXIT.usage;
    }
    if (!planned && running === undefined && (rest.length > 0 || (named !== undefined && !/^REQ-\d{3,}$/.test(named)))) {
      context.stderr(USAGE);
      return EXIT.usage;
    }
    const root = await findFactoryRoot(process.cwd(), nodeFs);
    if (root === undefined) {
      context.stderr(`no .factory folder found in ${process.cwd()} or above\n`);
      return EXIT.usage;
    }
    if (running !== undefined) return run(root, running, context);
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
