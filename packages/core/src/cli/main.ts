import { homedir } from "node:os";
import { join } from "node:path";
import { serve } from "../api/serve.ts";
import { openDatabase } from "../db/database.ts";
import { NO_ALERTS, runAlerts } from "../import/alerts.ts";
import { NO_ERRORS, runErrors } from "../import/errors.ts";
import { NO_IMPORT, runImport } from "../import/importer.ts";
import { NO_LIVE, runLive } from "../import/live.ts";
import { NO_EXPORT, NOT_COMPARED, runCompare, runExport } from "../import/rehearsal.ts";
import { runStatus, UNKNOWN_STATUS } from "../import/status.ts";
import { NO_USAGE, runUsage } from "../import/usage.ts";
import { runService } from "./service.ts";
import { internalProblem, namedCommand, outputOf, parseCommandLine, type Command, type Digest, type Outcome, type Output } from "../rules/boundary.ts";

interface Folders {
  readonly folder: string;
  readonly home: string;
  /** The arguments of the command. */
  readonly args: readonly string[];
  /** Null without `--digest`. */
  readonly digest: Digest | null;
  /** True with `--open`. */
  readonly open: boolean;
  /** True with `--by-model`. */
  readonly byModel: boolean;
  /** The umask before the command made its own files private. */
  readonly umask: number;
}

interface CoreCommand extends Command {
  /** The values of the JSON document when they are not known after a refusal. */
  readonly unknown: Outcome["values"];
  run(folders: Folders): Outcome | Promise<Outcome>;
}

const NO_VERSIONS = { from: null, to: null };
const NO_SOCKET = { socket: null };

function migrate({ folder, home }: Folders): Outcome {
  const refused = (problems: Outcome["problems"]): Outcome => ({ values: NO_VERSIONS, text: "", problems });
  const opened = openDatabase({ folder, home, create: true });
  if (!opened.ok) return refused(opened.problems);
  let migrated;
  let closing;
  try {
    migrated = opened.database.migrate();
  } finally {
    closing = opened.database.close();
  }
  if ("problems" in migrated) return refused([...migrated.problems, ...closing]);
  const { from, to } = migrated;
  return { values: { from, to }, text: `schema version ${String(from)} -> ${String(to)}`, problems: closing };
}

const clock = {
  now: () => new Date(),
  steady: () => performance.now(),
  after: (ms: number, run: () => void) => {
    const timer = setTimeout(run, ms);
    return () => {
      clearTimeout(timer);
    };
  },
};

/** Returns once the server listens; a signal, also one of the start, then stops it. */
async function runServe({ folder, home }: Folders): Promise<Outcome> {
  // Without a listener, a write to a closed pipe ends the process: the server outlives the readers of its output and its log.
  for (const output of [process.stdout, process.stderr]) output.on("error", () => undefined);
  const signalled = new Promise<void>((resolve) => {
    for (const signal of ["SIGINT", "SIGTERM"]) {
      process.on(signal, () => {
        resolve();
      });
    }
  });
  const started = await serve({ folder, home, clock, log: (line) => process.stderr.write(`${line}\n`) });
  if (!started.ok) return { values: NO_SOCKET, text: "", problems: started.problems };
  void signalled.then(started.stop).then(
    () => process.exit(0),
    () => process.exit(2),
  );
  return { values: { socket: started.socket }, text: started.socket, problems: [] };
}

const COMMANDS: readonly CoreCommand[] = [
  { name: "migrate", arguments: [], unknown: NO_VERSIONS, run: migrate },
  { name: "import", arguments: [], unknown: NO_IMPORT, run: runImport },
  { name: "status", arguments: [], unknown: UNKNOWN_STATUS, run: runStatus },
  { name: "export", arguments: ["folder"], unknown: NO_EXPORT, run: runExport },
  { name: "compare", arguments: ["folder"], unknown: NOT_COMPARED, run: runCompare },
  { name: "usage", arguments: [], unknown: NO_USAGE, run: runUsage },
  { name: "alerts", arguments: [], digest: true, unknown: NO_ALERTS, run: runAlerts },
  { name: "errors", arguments: [], open: true, byModel: true, unknown: NO_ERRORS, run: runErrors },
  { name: "live", arguments: [], unknown: NO_LIVE, run: runLive },
  { name: "serve", arguments: [], unknown: NO_SOCKET, run: runServe },
  { name: "service", arguments: ["checkout"], unknown: {}, run: runService },
];

async function run(argv: readonly string[]): Promise<Output> {
  const line = parseCommandLine(argv, COMMANDS);
  const command = namedCommand(argv, COMMANDS);
  const values = command?.unknown ?? {};
  if (!line.ok) return outputOf(line.json, { values, text: "", problems: [line.problem] });
  try {
    const umask = process.umask(0o077);
    const home = homedir();
    const folder = line.data ?? join(home, ".local", "share", "factory");
    if (command === undefined) throw new Error(`no code for ${line.name}`);
    return outputOf(line.json, await command.run({ folder, home, args: line.values, digest: line.digest ?? null, open: line.open === true, byModel: line.byModel === true, umask }));
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    return outputOf(line.json, { values, text: "", problems: [internalProblem(code)] });
  }
}

const output = await run(process.argv.slice(2));
process.stdout.write(output.stdout);
process.stderr.write(output.stderr);
process.exitCode = output.status;
