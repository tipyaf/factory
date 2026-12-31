import { join } from "node:path";
import { buildTimes, formatTimes, TIMES_FILE, type StepTime } from "../../measure/times.ts";
import { buildReport, isIsoDate, formatReport, type GroupBy } from "../../measure/report.ts";
import { findFactoryRoot } from "../../spec/project.ts";
import { parseJsonLines } from "../../state/records.ts";
import { readRunRecords } from "../../state/runs.ts";
import { readSteps } from "../../state/steps.ts";
import { nodeFs } from "../node-fs.ts";
import { EXIT, type Command } from "../registry.ts";

const USAGE = "usage: fx runs report [--target <REQ-nnn or REQ-nnn/S-n>] [--agent <name>] [--since <date>] [--by agent|target|step|request|effort]\n       fx runs times [--since <date>] [--target <REQ-nnn or REQ-nnn/S-n>]\n";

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
    else if (flag === "--since" && isIsoDate(value)) since = value;
    else if (flag === "--by" && GROUPINGS.includes(value)) by = value as GroupBy;
    else return undefined;
  }
  return { by, ...(target === undefined ? {} : { target }), ...(agent === undefined ? {} : { agent }), ...(since === undefined ? {} : { since }) };
}

/** `times` takes some of the options of `report`. */
function parseTimesArgs(args: readonly string[]): ReportArgs | undefined {
  const known = args.every((arg, index) => index % 2 === 1 || arg === "--since" || arg === "--target");
  return known ? parseArgs(args) : undefined;
}

async function reportOutput(root: string, options: ReportArgs, json: boolean): Promise<string> {
  const report = buildReport(await readRunRecords(root), options);
  return json ? JSON.stringify(report) + "\n" : formatReport(report);
}

async function timesOutput(root: string, options: ReportArgs, json: boolean): Promise<string> {
  const times = parseJsonLines<StepTime>((await nodeFs.readText(join(root, TIMES_FILE))) ?? "");
  const report = buildTimes(times, await readSteps(root), options);
  return json ? JSON.stringify(report) + "\n" : formatTimes(report);
}

/** `fx runs report` (REQ-005/S-4) and `fx runs times` (REQ-081/S-3). */
export const runsCommand: Command = {
  name: "runs",
  summary: "Report on recorded agent runs: runs report [--target <id>] [--agent <name>] [--since <date>] [--by agent|target|step|request|effort]; on step times: runs times [--since <date>] [--target <id>]",
  async run(context) {
    const [sub, ...rest] = context.args;
    const options = sub === "times" ? parseTimesArgs(rest) : sub === "report" ? parseArgs(rest) : undefined;
    if (options === undefined) {
      context.stderr(USAGE);
      return EXIT.usage;
    }
    const root = await findFactoryRoot(process.cwd(), nodeFs);
    if (root === undefined) {
      context.stderr(`no .factory folder found in ${process.cwd()} or above\n`);
      return EXIT.usage;
    }
    const output = sub === "times" ? await timesOutput(root, options, context.json) : await reportOutput(root, options, context.json);
    context.stdout(output);
    return EXIT.ok;
  },
};
