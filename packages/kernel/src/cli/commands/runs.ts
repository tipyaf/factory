import { buildReport, formatReport, type GroupBy } from "../../measure/report.ts";
import { findFactoryRoot } from "../../spec/project.ts";
import { readRunRecords } from "../../state/runs.ts";
import { nodeFs } from "../node-fs.ts";
import { EXIT, type Command } from "../registry.ts";

const USAGE = "usage: fx runs report [--target <REQ-nnn or REQ-nnn/S-n>] [--agent <name>] [--since <date>] [--by agent|target|step|request|effort]\n";

interface ReportArgs {
  readonly by: GroupBy;
  readonly target?: string;
  readonly agent?: string;
  readonly since?: string;
}

const GROUPINGS: readonly string[] = ["agent", "target", "step", "request", "effort"];

function parseArgs(args: readonly string[]): ReportArgs | undefined {
  let by: GroupBy = "agent";
  let target: string | undefined;
  let agent: string | undefined;
  let since: string | undefined;
  for (let index = 0; index < args.length; index += 2) {
    const [flag, value] = [args[index], args[index + 1]];
    if (value === undefined) return undefined;
    if (flag === "--target") target = value;
    else if (flag === "--agent") agent = value;
    else if (flag === "--since" && !Number.isNaN(Date.parse(value))) since = value;
    else if (flag === "--by" && GROUPINGS.includes(value)) by = value as GroupBy;
    else return undefined;
  }
  return { by, ...(target === undefined ? {} : { target }), ...(agent === undefined ? {} : { agent }), ...(since === undefined ? {} : { since }) };
}

/** `fx runs report` (REQ-005/S-4). */
export const runsCommand: Command = {
  name: "runs",
  summary: "Report on recorded agent runs: runs report [--target <id>] [--agent <name>] [--since <date>] [--by agent|target|step|request|effort]",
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
