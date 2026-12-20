import type { Problem } from "../spec/read.ts";
import type { GuardProblem } from "../story/schedule-guard.ts";
import { toolchainReport } from "../story/toolchain.ts";
import { EXIT, type CommandIo, type Registry } from "./registry.ts";

export interface RunCliOptions {
  readonly registry: Registry;
  readonly io: CommandIo;
  readonly version: string;
  readonly checkToolchain: (args: readonly string[]) => Problem[] | Promise<Problem[]>;
  /** The problems that refuse a command beside a live scheduler; none lets it run (REQ-033/S-6). */
  readonly guard?: (name: string, args: readonly string[]) => Promise<readonly GuardProblem[]>;
  /** Called after the command, also when it threw or was refused. */
  readonly release?: () => void;
}

const HELP_SUMMARY = "List the commands";

function helpText(registry: Registry): string {
  const entries = [{ name: "help", summary: HELP_SUMMARY }, ...registry.list()];
  const width = Math.max(...entries.map((entry) => entry.name.length));
  const lines = entries.map((entry) => `  ${entry.name.padEnd(width)}  ${entry.summary}`);
  return ["Usage: fx [--json] <command> [arguments]", "", "Commands:", ...lines, ""].join("\n");
}

/** Parses global flags, dispatches to the command, and turns any uncaught error into exit code 2. */
export async function runCli(argv: readonly string[], options: RunCliOptions): Promise<number> {
  const { registry, io, version } = options;
  const args = [...argv];
  let json = false;
  while (args[0]?.startsWith("--") === true) {
    const flag = args.shift();
    if (flag === "--json") json = true;
    else if (flag === "--version") {
      io.stdout(version + "\n");
      return EXIT.ok;
    } else {
      io.stderr(`unknown option: ${String(flag)}\n`);
      return EXIT.usage;
    }
  }
  const name = args.shift();
  if (name === undefined || name === "help") {
    io.stdout(helpText(registry));
    return EXIT.ok;
  }
  const command = registry.get(name);
  if (command === undefined) {
    io.stderr(`unknown command: ${name}\n${helpText(registry)}`);
    return EXIT.usage;
  }
  const problems = await options.checkToolchain([name, ...args]);
  if (problems.length > 0) {
    if (json) io.stdout(JSON.stringify({ problems: problems.map(({ code, message, line }) => ({ code, message, line })) }) + "\n");
    else io.stderr(toolchainReport(problems));
    return EXIT.usage;
  }
  try {
    const refused = (await options.guard?.(name, args)) ?? [];
    if (refused.length > 0) {
      const items = refused.map(({ path, line, code, message }) => ({ path, line, code, message }));
      if (json) io.stdout(JSON.stringify({ problems: items }) + "\n");
      else io.stderr(items.map((item) => `${item.code} ${item.message}\n`).join(""));
      return EXIT.problems;
    }
    return await command.run({ args, json, stdout: io.stdout, stderr: io.stderr });
  } catch (error) {
    io.stderr(`${error instanceof Error ? error.message : String(error)}\n`);
    return EXIT.usage;
  } finally {
    options.release?.();
  }
}
