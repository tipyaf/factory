import { buildReport, formatReport, type GroupBy } from "../../measure/report.ts";
import { findFactoryRoot } from "../../spec/project.ts";
import { readRunRecords } from "../../state/runs.ts";
import { nodeFs } from "../node-fs.ts";
import { EXIT, type Command } from "../registry.ts";

const USAGE = "usage: fx runs report [--target <REQ-nnn or REQ-nnn/S-n>] [--by agent|target|step|request]\n";

interface ReportArgs {
  readonly by: GroupBy;
  readonly target?: string;
}

function parseArgs(args: readonly string[]): ReportArgs | undefined {
  let by: GroupBy = "agent";
  let target: string | undefined;
  for (let index = 0; index < args.length; index += 2) {
    const [flag, value] = [args[index], args[index + 1]];
    if (value === undefined) return undefined;
    if (flag === "--target") target = value;
    else if (flag === "--by" && (value === "agent" || value === "target" || value === "step" || value === "request")) by = value;
    else return undefined;
  }
  return target === undefined ? { by } : { by, target };
}

/** `fx runs report` (REQ-005/S-4). */
export const runsCommand: Command = {
  name: "runs",
  summary: "Report on recorded agent runs: runs report [--target <id>] [--by agent|target|step|request]",
  async run(context) {
    const [sub, ...rest] = context.args;
    const options = sub === "report" ? parseArgs(rest) : undefined;
    if (options === undefined) {
      context.stderr(USAGE);
      return EXIT.usage;
    }
    const root = await findFactoryRoot(process.cwd(), nodeFs);
    if (root === undefined) {
      context.stderr(`no .factory folder found in ${process.cwd()} or above\n`);
      return EXIT.usage;
    }
    const report = buildReport(await readRunRecords(root), options);
    context.stdout(context.json ? JSON.stringify(report) + "\n" : formatReport(report));
    return EXIT.ok;
  },
};
