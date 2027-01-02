import { stat } from "node:fs/promises";
import { join } from "node:path";
import { declaredActor } from "../../gate/override.ts";
import { projectLevel, gitUser } from "./gate.ts";
import { readLease, requestStop } from "../../loop/schedule-lock.ts";
import { appendStep, readSteps } from "../../state/steps.ts";
import { controlChanges, stopOutcome, type GuardProblem } from "../../story/schedule-guard.ts";
import { requestHold } from "../../story/schedule-world.ts";
import { realPorts } from "../../loop/schedule-ports.ts";
import { runSchedule } from "../../loop/schedule-run.ts";
import { listRequests, readStanding } from "../../loop/schedule-state.ts";
import { readMachineFacts } from "../../loop/machine-facts.ts";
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

const USAGE =
  "usage: fx schedule status [REQ-nnn] | fx schedule plan [--open-pr] | fx schedule run [--open-pr] [--wait] [--max-starts <n>] [--accept-state]\n" +
  "       fx schedule hold REQ-nnn [--reason <text>] | fx schedule resume REQ-nnn | fx schedule stop\n";
const WRITING = ["run", "hold", "resume", "stop"];
const DEFAULT_MAX_STARTS = 20;

/** `fx schedule plan [--open-pr]`: prints what one tick would start and why the others wait; it writes and starts nothing (REQ-033/S-8). */
async function plan(root: string, openPr: boolean, json: boolean, io: Pick<CommandContext, "stdout">): Promise<number> {
  const now = (): string => new Date().toISOString();
  const { backlog, ceiling, world, lastStart, problems } = await readTickInput(root, now);
  if (problems.length > 0) {
    if (json) io.stdout(JSON.stringify({ entries: [], start: [], deviations: [], delivered: [], ignored: [], problems }) + "\n");
    else io.stdout(problems.map((item) => `${problemLine(item)}\n`).join(""));
    return EXIT.problems;
  }
  const result = planTick({ requests: world.requests, backlog, ceiling, running: [], now: now(), openPr, machine: await readMachineFacts(), lastStart });
  if (json) io.stdout(JSON.stringify({ ...result, problems: [] }) + "\n");
  else io.stdout(planLines(result).map((line) => `${line}\n`).join(""));
  return EXIT.ok;
}

/** The options of `fx schedule run`; `undefined` for a flag it does not know or a `--max-starts` that is not an integer from 1 to 100. */
function runOptions(args: readonly string[]): RunOptions | undefined {
  let openPr = false;
  let wait = false;
  let maxStarts = DEFAULT_MAX_STARTS;
  let acceptState = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--open-pr") openPr = true;
    else if (arg === "--wait") wait = true;
    else if (arg === "--accept-state") acceptState = true;
    else if (arg === "--max-starts") {
      index += 1;
      const value = args[index];
      if (value === undefined || !/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 100) return undefined;
      maxStarts = Number(value);
    } else return undefined;
  }
  return { openPr, wait, maxStarts, acceptState };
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

/** Prints the problems of a refused control: one document under `--json`, `<code> <message>` lines on stderr otherwise. */
function refuse(context: CommandContext, problems: readonly GuardProblem[]): number {
  if (context.json) context.stdout(JSON.stringify({ problems }) + "\n");
  else context.stderr(problems.map((item) => `${item.code} ${item.message}\n`).join(""));
  return EXIT.problems;
}

/** `fx schedule stop`: creates the stop marker when the lease is live (REQ-033/S-6). */
async function stop(root: string, context: CommandContext): Promise<number> {
  const outcome = stopOutcome(await readLease(root));
  if ("problems" in outcome) return refuse(context, outcome.problems);
  const problems = await requestStop(root);
  if (problems.length > 0) return refuse(context, problems.map(({ path, code, message }) => ({ path, line: 1, code, message })));
  if (context.json) context.stdout(JSON.stringify({ requested: true, pid: outcome.pid, problems: [] }) + "\n");
  else context.stdout(`stop requested for the scheduler of pid ${String(outcome.pid)}\n`);
  return EXIT.ok;
}

/** The reason of `fx schedule hold REQ-nnn [--reason <text>]`; `undefined` for any other arguments. */
function holdReason(rest: readonly string[]): { readonly reason?: string } | undefined {
  if (rest.length === 0) return {};
  const [flag, text, ...more] = rest;
  return flag === "--reason" && text !== undefined && more.length === 0 ? { reason: text } : undefined;
}

/** `fx schedule hold` and `fx schedule resume`: one step record, or none when the request is already there (REQ-033/S-6). */
async function control(root: string, name: "hold" | "resume", request: string, reason: string | undefined, context: CommandContext): Promise<number> {
  const state = requestHold(await readSteps(root), request);
  if (!controlChanges(name, state)) {
    if (context.json) context.stdout(JSON.stringify({ request, changed: false, problems: [] }) + "\n");
    else context.stdout(name === "hold" ? `${request} is already held\n` : `${request} is neither held nor blocked\n`);
    return EXIT.ok;
  }
  const by = await gitUser(root);
  const step = name === "hold" ? "schedule_held" : "schedule_resumed";
  const at = new Date().toISOString();
  const level = await projectLevel(root);
  await appendStep(root, { at, level, target: request, step, by, ...(reason === undefined ? {} : { reason }) });
  if (context.json) context.stdout(JSON.stringify({ request, changed: true, by, ...(reason === undefined ? {} : { reason }), problems: [] }) + "\n");
  else context.stdout(name === "hold" ? `held ${request}\n` : `resumed ${request}\n`);
  return EXIT.ok;
}

/** `fx schedule status [REQ-nnn]`: prints where each request stands, from the records and the files; it writes and starts nothing (REQ-033/S-7). */
export const scheduleCommand: Command = {
  name: "schedule",
  summary: "Show where each request stands: schedule status [REQ-nnn]",
  async run(given) {
    const context = { ...given, json: given.json || given.args.includes("--json"), args: given.args.filter((arg) => arg !== "--json") };
    const [name, named, ...rest] = context.args;
    if (name !== undefined && WRITING.includes(name) && process.env["FX_AGENT_RUN"] !== undefined) {
      return refuse(context, [{ path: ".fx/scheduler", line: 1, code: "SCHEDULE_AGENT_RUN", message: `fx schedule ${name} cannot run inside an agent run` }]);
    }
    if (name === "hold" || name === "resume" || name === "stop") {
      const reason = name === "hold" ? holdReason(rest) : rest.length === 0 ? {} : undefined;
      const idOk = name === "stop" ? named === undefined : named !== undefined && /^REQ-\d{3,}$/.test(named);
      const base = idOk && reason !== undefined ? await findFactoryRoot(process.cwd(), nodeFs) : undefined;
      if (!idOk || reason === undefined) {
        context.stderr(USAGE);
        return EXIT.usage;
      }
      if (base === undefined) {
        context.stderr(`no .factory folder found in ${process.cwd()} or above\n`);
        return EXIT.usage;
      }
      if (name === "stop") return stop(base, context);
      if (named === undefined || !(await stat(join(base, ".factory", "requests", named)).then((info) => info.isDirectory(), () => false))) {
        context.stderr(USAGE);
        return EXIT.usage;
      }
      return control(base, name, named, reason.reason, context);
    }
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
    if (running !== undefined) {
      const declared = declaredActor(process.env);
      if ("problem" in declared) {
        const { code, message } = declared.problem;
        return refuse(context, [{ path: "", line: 1, code, message }]);
      }
      return run(root, running, context);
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
