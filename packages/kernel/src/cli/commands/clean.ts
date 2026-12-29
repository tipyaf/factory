import { declaredActor } from "../../gate/override.ts";
import { cleanCheckout, type CheckoutOutcome } from "../../loop/clean-checkout.ts";
import { clean, type CleanOutcome } from "../../loop/clean.ts";
import { CHECKOUT_USAGE, checkoutLines, parseCheckoutArgs } from "../../story/clean-checkout.ts";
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

/** `fx clean [--apply]` (REQ-080/S-1). It records nothing, so no actor is asked for. */
export const cleanCommand: Command = {
  name: "clean",
  summary: "List what a merged request left, or remove it: clean [--apply], clean checkout <folder> [--raw-to <folder>] [--apply]",
  async run(context) {
    if (context.args[0] === "checkout") return runCheckout(context, context.args.slice(1));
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
