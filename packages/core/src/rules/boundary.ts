import type { Problem } from "@factory/kernel/src/spec/read.ts";

export interface Command {
  readonly name: string;
  readonly arguments: readonly string[];
}

export type CommandLine =
  | { readonly ok: true; readonly name: string; readonly json: boolean; readonly data: string | null; readonly values: readonly string[] }
  | { readonly ok: false; readonly json: boolean; readonly problem: Problem };

export interface Outcome {
  /** The fields of the JSON document beside `problems`. */
  readonly values: Readonly<Record<string, unknown>>;
  /** The result as text, without a line end; empty when there is none. */
  readonly text: string;
  readonly problems: readonly Problem[];
}

export interface Output {
  readonly stdout: string;
  readonly stderr: string;
  readonly status: 0 | 1 | 2;
}

/** The codes of wrong usage and of an internal error (CODE-002). */
const STATUS_TWO = new Set(["USAGE", "INTERNAL"]);

export function parseCommandLine(argv: readonly string[], commands: readonly Command[]): CommandLine {
  const json = argv.includes("--json");
  const usage = (message: string): CommandLine => ({ ok: false, json, problem: { code: "USAGE", message, line: 1 } });
  const words: string[] = [];
  const seen = new Set<string>();
  let data: string | null = null;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index] ?? "";
    if (!argument.startsWith("-")) {
      words.push(argument);
      continue;
    }
    if (argument !== "--json" && argument !== "--data") return usage(`unknown option ${argument}`);
    if (seen.has(argument)) return usage(`${argument} is given twice`);
    seen.add(argument);
    if (argument === "--data") {
      index += 1;
      const value = argv[index];
      if (value === undefined || value === "" || value.startsWith("-")) return usage("--data needs a folder");
      data = value;
    }
  }
  const [name, ...values] = words;
  if (name === undefined) return usage("a command is needed");
  const command = commands.find((candidate) => candidate.name === name);
  if (command === undefined) return usage(`unknown command ${name}`);
  if (values.length !== command.arguments.length) {
    return usage(`${name} takes ${String(command.arguments.length)} arguments, not ${String(values.length)}`);
  }
  return { ok: true, name, json, data, values };
}

/** The command an argument list names, also when the list is refused. */
export function namedCommand<C extends Command>(argv: readonly string[], commands: readonly C[]): C | undefined {
  const name = argv.find((argument, index) => !argument.startsWith("-") && argv[index - 1] !== "--data");
  return commands.find((command) => command.name === name);
}

export function internalProblem(errorCode: unknown): Problem {
  const code = typeof errorCode === "string" || typeof errorCode === "number" ? String(errorCode) : "unknown";
  return { code: "INTERNAL", message: `unexpected error, code ${code}`, line: 1 };
}

function problemLine({ path, line, code, message }: Problem): string {
  const place = path === undefined ? "" : `${path}:${String(line)} `;
  return `${place}${code} ${message}\n`;
}

export function outputOf(json: boolean, { values, text, problems }: Outcome): Output {
  const document = `${JSON.stringify({ ...values, problems })}\n`;
  const plain = text === "" ? "" : `${text}\n`;
  return {
    stdout: json ? document : plain,
    stderr: problems.map(problemLine).join(""),
    status: problems.some(({ code }) => STATUS_TWO.has(code)) ? 2 : problems.length > 0 ? 1 : 0,
  };
}
