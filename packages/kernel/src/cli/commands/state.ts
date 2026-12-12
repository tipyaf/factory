import { join } from "node:path";
import { syncState } from "../../loop/sync.ts";
import { findFactoryRoot } from "../../spec/project.ts";
import { readLoopConfig } from "../../story/config.ts";
import { nodeFs } from "../node-fs.ts";
import { EXIT, type Command } from "../registry.ts";

const USAGE = "usage: fx state sync\n";

/** `fx state sync` (REQ-006/S-7). */
export const stateCommand: Command = {
  name: "state",
  summary: "Update the main checkout, keeping the local records: state sync",
  async run(context) {
    if (context.args.length !== 1 || context.args[0] !== "sync") {
      context.stderr(USAGE);
      return EXIT.usage;
    }
    const root = await findFactoryRoot(process.cwd(), nodeFs);
    if (root === undefined) {
      context.stderr(`no .factory folder found in ${process.cwd()} or above\n`);
      return EXIT.usage;
    }
    const config = readLoopConfig((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "");
    const outcome = await syncState(root, config.mainBranch);
    if (context.json) context.stdout(JSON.stringify(outcome) + "\n");
    else if (outcome.ok) {
      context.stdout(`state sync: HEAD is ${outcome.head}${outcome.kept.length > 0 ? `; kept ${outcome.kept.join(", ")}` : ""}\n`);
      for (const item of outcome.merged) context.stdout(`merged ${item.path}: ${String(item.local)} local records not on origin/${config.mainBranch}\n`);
    }
    else context.stdout(outcome.problems.map((item) => `${item.code} ${item.message}\n`).join("") + "state sync: failed\n");
    return outcome.ok ? EXIT.ok : EXIT.problems;
  },
};
