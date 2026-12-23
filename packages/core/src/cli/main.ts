import { homedir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../db/database.ts";
import { internalProblem, outputOf, parseCommandLine, type Command, type Outcome, type Output } from "../rules/boundary.ts";

interface Folders {
  readonly folder: string;
  readonly home: string;
}

interface CoreCommand extends Command {
  run(folders: Folders): Outcome;
}

function migrate({ folder, home }: Folders): Outcome {
  const refused = (problems: Outcome["problems"]): Outcome => ({ values: { from: null, to: null }, text: "", problems });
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

const COMMANDS: readonly CoreCommand[] = [{ name: "migrate", arguments: [], run: migrate }];

function run(argv: readonly string[]): Output {
  const line = parseCommandLine(argv, COMMANDS);
  if (!line.ok) return outputOf(line.json, { values: {}, text: "", problems: [line.problem] });
  try {
    process.umask(0o077);
    const home = homedir();
    const folder = line.data ?? join(home, ".local", "share", "factory");
    const command = COMMANDS.find(({ name }) => name === line.name);
    if (command === undefined) throw new Error(`no code for ${line.name}`);
    return outputOf(line.json, command.run({ folder, home }));
  } catch (error) {
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    return outputOf(line.json, { values: {}, text: "", problems: [internalProblem(code)] });
  }
}

const output = run(process.argv.slice(2));
process.stdout.write(output.stdout);
process.stderr.write(output.stderr);
process.exitCode = output.status;
