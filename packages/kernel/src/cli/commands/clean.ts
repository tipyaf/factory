import { declaredActor } from "../../gate/override.ts";
import { clean, type CleanOutcome } from "../../loop/clean.ts";
import { findFactoryRoot } from "../../spec/project.ts";
import { cleanLines, parseArgs, USAGE } from "../../story/clean.ts";
import { nodeFs } from "../node-fs.ts";
import { EXIT, type Command, type CommandContext } from "../registry.ts";

function report(context: CommandContext, outcome: CleanOutcome, apply: boolean): number {
  const { items, problems } = outcome;
  if (context.json) context.stdout(JSON.stringify({ items, problems }) + "\n");
  else context.stdout(cleanLines(items, problems, apply).map((line) => `${line}\n`).join(""));
  return problems.length > 0 ? EXIT.problems : EXIT.ok;
}

/** `fx clean [--apply]` (REQ-080/S-1). It records nothing, so no actor is asked for. */
export const cleanCommand: Command = {
  name: "clean",
  summary: "List what a merged request left, or remove it: clean [--apply]",
  async run(context) {
    const options = parseArgs(context.args);
    if (options === undefined) {
      context.stderr(USAGE);
      return EXIT.usage;
    }
    const declared = declaredActor(process.env);
    if (options.apply && "problem" in declared && declared.problem.code === "ACTOR_AGENT_RUN") {
      const { code, message } = declared.problem;
      return report(context, { items: [], problems: [{ code, message }] }, true);
    }
    const root = await findFactoryRoot(process.cwd(), nodeFs);
    if (root === undefined) {
      context.stderr(`no .factory folder found in ${process.cwd()} or above\n`);
      return EXIT.usage;
    }
    return report(context, await clean(root, options.apply), options.apply);
  },
};
