import { declaredActor } from "../../gate/override.ts";
import { cleanCheckout, type CheckoutOutcome } from "../../loop/clean-checkout.ts";
import { moveLog, readLog } from "../../loop/clean-log.ts";
import { clean, type CleanOutcome } from "../../loop/clean.ts";
import { CHECKOUT_USAGE, checkoutLines, parseCheckoutArgs } from "../../story/clean-checkout.ts";
import { listLine, LOG_USAGE, parseLogArgs } from "../../story/clean-log.ts";
import { cleanLines, parseArgs, printable, USAGE } from "../../story/clean.ts";
import { factoryRoot } from "../factory-root.ts";
import { EXIT, type Command, type CommandContext } from "../registry.ts";

function report(context: CommandContext, outcome: CleanOutcome, apply: boolean): number {
  const { items, problems } = outcome;
  if (context.json) context.stdout(JSON.stringify({ items, problems }) + "\n");
  else context.stdout(cleanLines(items, problems, apply).map((line) => `${line}\n`).join(""));
  return problems.length > 0 ? EXIT.problems : EXIT.ok;
}

function agentRefusal(apply: boolean): { readonly code: string; readonly message: string } | undefined {
  const declared = declaredActor(process.env);
  return apply && "problem" in declared && declared.problem.code === "ACTOR_AGENT_RUN" ? declared.problem : undefined;
}

function reportCheckout(context: CommandContext, outcome: CheckoutOutcome, apply: boolean): number {
  const { plan, removed, problems } = outcome;
  const kept = plan !== undefined && plan.reasons.length > 0;
  if (context.json) context.stdout(JSON.stringify({ plan, removed, problems }) + "\n");
  else {
    const judged = plan !== undefined && problems.length === 0 ? checkoutLines(plan, apply, removed) : [];
    const lines = [...judged, ...problems.map((item) => `${item.code} ${item.message}`)];
    context.stdout(lines.map((line) => `${printable(line)}\n`).join(""));
  }
  return problems.length > 0 || (apply && kept) ? EXIT.problems : EXIT.ok;
}

/** `fx clean checkout <folder> [--raw-to <folder>] [--apply]` (REQ-080/S-2). */
async function runCheckout(context: CommandContext, args: readonly string[]): Promise<number> {
  const options = parseCheckoutArgs(args);
  if (options === undefined) {
    context.stderr(CHECKOUT_USAGE);
    return EXIT.usage;
  }
  const agent = agentRefusal(options.apply);
  if (agent !== undefined) return reportCheckout(context, { plan: undefined, removed: false, problems: [{ code: agent.code, message: agent.message }] }, true);
  const root = await factoryRoot(context);
  if (root === undefined) return EXIT.usage;
  return reportCheckout(context, await cleanCheckout(root, process.cwd(), options), options.apply);
}

function refuseLog(context: CommandContext, code: string, message: string): number {
  if (context.json) context.stdout(JSON.stringify({ problems: [{ code, message }] }) + "\n");
  else context.stdout(`${printable(`${code} ${message}`)}\n`);
  return EXIT.problems;
}

/** `fx clean log <file> [--keep-days <n>] [--apply]` (REQ-080/S-4). */
async function runLog(context: CommandContext, args: readonly string[]): Promise<number> {
  const options = parseLogArgs(args);
  if (options === undefined) {
    context.stderr(LOG_USAGE);
    return EXIT.usage;
  }
  const agent = agentRefusal(options.apply);
  if (agent !== undefined) return refuseLog(context, agent.code, agent.message);
  const input = { file: options.file, now: new Date().toISOString(), keepDays: options.keepDays };
  if (!options.apply) {
    const read = await readLog(input);
    if (!read.ok) return refuseLog(context, "CLEAN_LOG_REFUSED", read.reason);
    context.stdout(context.json ? JSON.stringify({ counts: read.split.counts }) + "\n" : `${listLine(read.split.counts)}\nnothing was written: --apply does it\n`);
    return EXIT.ok;
  }
  const moved = await moveLog(input);
  if (!moved.ok) return refuseLog(context, "CLEAN_LOG_REFUSED", moved.reason);
  const said = moved.archive === null ? "no entry is older than the delay: nothing was written" : `older entries moved to ${moved.archive}`;
  context.stdout(context.json ? JSON.stringify({ archive: moved.archive }) + "\n" : `${printable(said)}\n`);
  return EXIT.ok;
}

/** `fx clean [--apply]` (REQ-080/S-1). It records nothing, so no actor is asked for. */
export const cleanCommand: Command = {
  name: "clean",
  summary: "List what a merged request left, or remove it: clean [--apply], clean checkout <folder> [--raw-to <folder>] [--apply], clean log <file> [--keep-days <n>] [--apply]",
  async run(context) {
    if (context.args[0] === "checkout") return runCheckout(context, context.args.slice(1));
    if (context.args[0] === "log") return runLog(context, context.args.slice(1));
    const options = parseArgs(context.args);
    if (options === undefined) {
      context.stderr(USAGE);
      return EXIT.usage;
    }
    const agent = agentRefusal(options.apply);
    if (agent !== undefined) return report(context, { items: [], problems: [{ code: agent.code, message: agent.message }] }, true);
    const root = await factoryRoot(context);
    if (root === undefined) return EXIT.usage;
    return report(context, await clean(root, options.apply), options.apply);
  },
};
