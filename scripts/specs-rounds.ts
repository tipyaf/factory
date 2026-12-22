import { appendFileSync, existsSync, readFileSync, statSync } from "node:fs";

/**
 * Caps the red-team rounds of a specs pull request at MAX_ROUNDS, counted from the lines of the coordination log.
 *
 *   specs-rounds.ts start <PR> --log <file> --tag <tag> [--at <ISO instant>Z]
 *   specs-rounds.ts check <PR> --log <file>
 *
 * `start` appends the round line when the round is allowed (n <= MAX_ROUNDS, or a user ruling line for n); `check` reports
 * the recorded rounds above MAX_ROUNDS that have no ruling line. The log is only ever appended to.
 *
 * Exits 0 when all is well, 1 when a round is refused or found without its ruling, 2 on wrong usage or a log that cannot be read or written.
 */

export interface RoundProblem {
  readonly code: "SPECS_ROUND_LIMIT";
  readonly round: number;
  readonly message: string;
}

export const MAX_ROUNDS = 2;
export const RULING_TAG = "orchestrator";

const TAG_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const PR_PATTERN = /^[1-9]\d*$/;
const INSTANT_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const ISO = String.raw`\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z`;
const USAGE = [
  "usage: specs-rounds.ts start <PR> --log <file> --tag <tag> [--at <ISO instant>Z]",
  "       specs-rounds.ts check <PR> --log <file>",
].join("\n");

/** The rounds `k` of the round lines of `pr` (a line that holds RULING-USER is never a round line). */
export function roundLines(text: string, pr: string): readonly number[] {
  const pattern = new RegExp(`^${ISO} \\[[^\\]]+\\] SPECS-ROUND #${pr} r([1-9]\\d*)(?: |$)`);
  const found: number[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.includes("RULING-USER")) continue;
    const match = pattern.exec(line);
    if (match?.[1] !== undefined) found.push(Number(match[1]));
  }
  return found;
}

/** The rounds `k` that have a ruling line of `pr` (only the tag RULING_TAG counts). */
export function rulingRounds(text: string, pr: string): ReadonlySet<number> {
  const pattern = new RegExp(`^${ISO} \\[${RULING_TAG}\\] RULING-USER SPECS-ROUND #${pr} r([1-9]\\d*)(?: |$)`);
  const found = new Set<number>();
  for (const line of text.split(/\r?\n/)) {
    const match = pattern.exec(line);
    if (match?.[1] !== undefined) found.add(Number(match[1]));
  }
  return found;
}

/** The next round of `pr`: the highest recorded round plus 1, or 1 when there is none. */
export function nextRound(text: string, pr: string): number {
  return Math.max(0, ...roundLines(text, pr)) + 1;
}

function limitProblem(round: number, pr: string, message: string): RoundProblem {
  return { code: "SPECS_ROUND_LIMIT", round, message: `SPECS_ROUND_LIMIT round ${String(round)} of #${pr} ${message}` };
}

/** The refusal of round `n` of `pr`, or undefined when the round is allowed. */
export function startProblem(text: string, pr: string): RoundProblem | undefined {
  const round = nextRound(text, pr);
  if (round <= MAX_ROUNDS || rulingRounds(text, pr).has(round)) return undefined;
  return limitProblem(round, pr, "needs a user ruling: ask the orchestrator for a ruling line");
}

/** One problem per distinct recorded round above MAX_ROUNDS that has no ruling line, in round order. */
export function checkRounds(text: string, pr: string): readonly RoundProblem[] {
  const rulings = rulingRounds(text, pr);
  const over = [...new Set(roundLines(text, pr))].filter((round) => round > MAX_ROUNDS && !rulings.has(round));
  return over.sort((a, b) => a - b).map((round) => limitProblem(round, pr, "was recorded without a user ruling"));
}

/** The line `start` appends. */
export function roundLine(at: string, tag: string, pr: string, round: number): string {
  return `${at} [${tag}] SPECS-ROUND #${pr} r${String(round)}`;
}

interface Options {
  readonly command: "start" | "check";
  readonly pr: string;
  readonly log: string;
  readonly tag: string | undefined;
  readonly at: string | undefined;
}

/** True for an ISO instant ending in Z that exists on the calendar (2026-02-30 does not). */
function isInstant(value: string): boolean {
  if (!INSTANT_PATTERN.test(value)) return false;
  const time = Date.parse(value);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 19) === value.slice(0, 19);
}

/** The options of the command line, or undefined when it is a usage error. */
export function parseArguments(args: readonly string[], now: string): Options | undefined {
  const [command, pr, ...rest] = args;
  if ((command !== "start" && command !== "check") || pr === undefined || !PR_PATTERN.test(pr)) return undefined;
  const flags = new Map<string, string>();
  for (let index = 0; index < rest.length; index += 2) {
    const name = rest[index];
    const value = rest[index + 1];
    if (name === undefined || value === undefined || flags.has(name)) return undefined;
    flags.set(name, value);
  }
  const allowed = command === "start" ? ["--log", "--tag", "--at"] : ["--log"];
  if ([...flags.keys()].some((name) => !allowed.includes(name))) return undefined;
  const log = flags.get("--log");
  if (log === undefined || log === "") return undefined;
  if (command === "check") return { command, pr, log, tag: undefined, at: undefined };
  const tag = flags.get("--tag");
  if (tag === undefined || !TAG_PATTERN.test(tag) || tag === RULING_TAG) return undefined;
  const at = flags.get("--at") ?? now;
  if (!isInstant(at)) return undefined;
  return { command, pr, log, tag, at };
}

function usageError(): number {
  process.stderr.write(`${USAGE}\n`);
  return 2;
}

function fileError(action: "read" | "write", path: string): number {
  process.stderr.write(`cannot ${action} ${path}\n`);
  return 2;
}

export function main(args: readonly string[]): number {
  const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  const options = parseArguments(args, now);
  if (options === undefined) return usageError();
  if (!existsSync(options.log) || !statSync(options.log).isFile()) return usageError();
  let text: string;
  try {
    text = readFileSync(options.log, "utf8");
  } catch {
    return fileError("read", options.log);
  }
  if (options.command === "check") {
    const problems = checkRounds(text, options.pr);
    for (const problem of problems) process.stdout.write(`${problem.message}\n`);
    return problems.length === 0 ? 0 : 1;
  }
  const refused = startProblem(text, options.pr);
  if (refused !== undefined) {
    process.stderr.write(`${refused.message}\n`);
    return 1;
  }
  const line = roundLine(options.at ?? now, options.tag ?? "", options.pr, nextRound(text, options.pr));
  try {
    appendFileSync(options.log, `${text === "" || text.endsWith("\n") ? "" : "\n"}${line}\n`);
  } catch {
    return fileError("write", options.log);
  }
  process.stdout.write(`${line}\n`);
  return 0;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
