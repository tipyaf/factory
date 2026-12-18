import { execFile } from "node:child_process";
import { readStatusFacts } from "../../loop/status-facts.ts";
import {
  ciOf,
  ciUnknown,
  formatInFlight,
  formatLots,
  sourcesOf,
  statusJson,
  type Ci,
  type LotView,
  type RequestView,
} from "../../measure/status-format.ts";
import { inFlight, lotStatus, requestStatus, type StatusFacts } from "../../measure/status.ts";
import { findFactoryRoot } from "../../spec/project.ts";
import { nodeFs } from "../node-fs.ts";
import { EXIT, type Command } from "../registry.ts";

const USAGE = "usage: fx status [--wave W<n>] [--in-flight] [--clone <path>]... [--ci] [--json]\n";

interface Options {
  readonly wave: string | undefined;
  readonly inFlight: boolean;
  readonly ci: boolean;
  readonly json: boolean;
  readonly clones: readonly string[];
}

function parseOptions(args: readonly string[], json: boolean): Options | undefined {
  let wave: string | undefined;
  let flight = false;
  let ci = false;
  let asJson = json;
  const clones: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--in-flight") flight = true;
    else if (arg === "--ci") ci = true;
    else if (arg === "--json") asJson = true;
    else if (arg === "--wave" || arg === "--clone") {
      const value = args[index + 1];
      if (value === undefined || value.startsWith("--")) return undefined;
      index += 1;
      if (arg === "--clone") clones.push(value);
      else if (/^W\d+$/.test(value)) wave = value;
      else return undefined;
    } else return undefined;
  }
  return { wave, inFlight: flight, ci, json: asJson, clones };
}

/** `gh pr view` for `url`: the pull request's state and the state of its checks, or an unknown with the reason. */
function pullRequestCi(url: string): Promise<Ci> {
  return new Promise((resolve) => {
    execFile("gh", ["pr", "view", url, "--json", "state,statusCheckRollup"], { maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error === null) resolve(ciOf(stdout));
      else if ((error as NodeJS.ErrnoException).code === "ENOENT") resolve({ state: "unknown", error: "gh not found" });
      else resolve(ciUnknown(stderr === "" ? error.message : stderr));
    });
  });
}

async function requestViews(facts: StatusFacts, ids: readonly string[], ci: boolean): Promise<RequestView[]> {
  return Promise.all(
    ids.map(async (request) => {
      const status = requestStatus(facts, request);
      const view = { ...status, request, sources: sourcesOf(facts, request) };
      if (!ci || status.state !== "pr_open") return view;
      return { ...view, ci: status.url === undefined ? ciUnknown("no pull request url") : await pullRequestCi(status.url) };
    }),
  );
}

/** `fx status` (REQ-044/S-4): where each lot stands, read from the main branch and the integration branches. */
export const statusCommand: Command = {
  name: "status",
  summary: "Show where each lot stands, from the records of main and of the integration branches: status [--wave W<n>] [--in-flight] [--clone <path>]... [--ci] [--json]",
  async run(context) {
    const options = parseOptions(context.args, context.json);
    if (options === undefined) {
      context.stderr(USAGE);
      return EXIT.usage;
    }
    const root = await findFactoryRoot(process.cwd(), nodeFs);
    if (root === undefined) {
      context.stderr(`no .factory folder found in ${process.cwd()} or above\n`);
      return EXIT.usage;
    }
    const read = await readStatusFacts(root, { clones: options.clones });
    if (!read.ok) {
      const text = read.problems.map((item) => `${item.code}: ${item.message}\n`).join("");
      if (options.json && !read.usage) context.stdout(JSON.stringify({ ok: false, problems: read.problems }) + "\n");
      context.stderr(text);
      return read.usage ? EXIT.usage : EXIT.problems;
    }
    const { facts, main } = read;
    const plan = facts.plan.lots.filter((lot) => options.wave === undefined || lot.wave === options.wave);
    const lots: LotView[] = plan.map((lot) => ({ ...lotStatus(facts, lot.id), requests: lot.requests }));
    if (options.json) {
      const ids = [...new Set(plan.flatMap((lot) => lot.requests))];
      if (options.wave === undefined) ids.push(...Object.keys(facts.requests).filter((id) => !ids.includes(id)));
      context.stdout(statusJson(main, lots, await requestViews(facts, ids, options.ci)));
    } else {
      context.stdout(options.inFlight ? formatInFlight(inFlight(lots) as LotView[]) : formatLots(main, lots));
    }
    return EXIT.ok;
  },
};
