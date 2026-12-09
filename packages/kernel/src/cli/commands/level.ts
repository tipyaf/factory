import { join } from "node:path";
import { formatLevelCheck } from "../../measure/level-format.ts";
import { levelCheck } from "../../measure/level.ts";
import { findFactoryRoot, readProjectLevel } from "../../spec/project.ts";
import { GATES_FILE, OVERRIDES_FILE, parseJsonLines, type GateRecord, type OverrideRecord } from "../../state/records.ts";
import type { StepRecord } from "../../story/steps.ts";
import { nodeFs } from "../node-fs.ts";
import { EXIT, type Command } from "../registry.ts";

const USAGE = "usage: fx level check [--json]\n";
const STEPS_FILE = ".factory/state/steps.jsonl";

async function readRecords<T>(root: string, file: string): Promise<T[]> {
  return parseJsonLines<T>((await nodeFs.readText(join(root, file))) ?? "");
}

/** `fx level check` (REQ-012/S-2). */
export const levelCommand: Command = {
  name: "level",
  summary: "Check the promotion criterion of the autonomy level: level check",
  async run(context) {
    const json = context.json || context.args.includes("--json");
    const args = context.args.filter((arg) => arg !== "--json");
    if (args.length !== 1 || args[0] !== "check") {
      context.stderr(USAGE);
      return EXIT.usage;
    }
    const root = await findFactoryRoot(process.cwd(), nodeFs);
    if (root === undefined) {
      context.stderr(`no .factory folder found in ${process.cwd()} or above\n`);
      return EXIT.usage;
    }
    const level = readProjectLevel((await nodeFs.readText(join(root, ".factory", "project.yaml"))) ?? "");
    if (level === undefined) {
      context.stderr("project.autonomy_level is missing or invalid\n");
      return EXIT.usage;
    }
    const result = levelCheck({
      level,
      steps: await readRecords<StepRecord>(root, STEPS_FILE),
      gates: await readRecords<GateRecord>(root, GATES_FILE),
      overrides: await readRecords<OverrideRecord>(root, OVERRIDES_FILE),
    });
    context.stdout(json ? JSON.stringify(result) + "\n" : formatLevelCheck(result));
    return result.bypasses.length > 0 ? EXIT.problems : EXIT.ok;
  },
};
