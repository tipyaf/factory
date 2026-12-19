import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { readStanding } from "../../loop/schedule-state.ts";
import { findFactoryRoot } from "../../spec/project.ts";
import type { Standing } from "../../story/schedule.ts";
import { distinctProblems, problemLine, requestIds, standingLines, type ScheduleProblem } from "../../story/schedule-format.ts";
import { nodeFs } from "../node-fs.ts";
import { EXIT, type Command } from "../registry.ts";

const USAGE = "usage: fx schedule status [REQ-nnn]\n";

async function isFile(path: string): Promise<boolean> {
  return stat(path).then((info) => info.isFile(), () => false);
}

async function listedRequests(root: string): Promise<string[]> {
  const names = await readdir(join(root, ".factory", "requests")).catch(() => []);
  const found: string[] = [];
  for (const name of requestIds(names)) {
    if (await isFile(join(root, ".factory", "requests", name, "request.md"))) found.push(name);
  }
  return found;
}

/** `fx schedule status [REQ-nnn]`: prints where each request stands, from the records and the files; it writes and starts nothing (REQ-033/S-7). */
export const scheduleCommand: Command = {
  name: "schedule",
  summary: "Show where each request stands: schedule status [REQ-nnn]",
  async run(given) {
    const context = { ...given, json: given.json || given.args.includes("--json"), args: given.args.filter((arg) => arg !== "--json") };
    const [name, named, ...rest] = context.args;
    if (name !== "status" || rest.length > 0 || (named !== undefined && !/^REQ-\d{3,}$/.test(named))) {
      context.stderr(USAGE);
      return EXIT.usage;
    }
    const root = await findFactoryRoot(process.cwd(), nodeFs);
    if (root === undefined) {
      context.stderr(`no .factory folder found in ${process.cwd()} or above\n`);
      return EXIT.usage;
    }
    if (named !== undefined && !(await stat(join(root, ".factory", "requests", named)).then((info) => info.isDirectory(), () => false))) {
      context.stderr(USAGE);
      return EXIT.usage;
    }
    const standings: Standing[] = [];
    const problems: ScheduleProblem[] = [];
    for (const request of named === undefined ? await listedRequests(root) : [named]) {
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
