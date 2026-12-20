import { parseDocument } from "yaml";

export interface BoxCheck {
  readonly id: string;
  readonly command: string;
  readonly timeoutMin: number;
}

export interface BoxChecksProblem {
  readonly code: "BOX_CHECKS_INVALID";
  readonly message: string;
}

export type BoxChecksResult =
  | { readonly branches: readonly string[]; readonly checks: readonly BoxCheck[]; readonly problems?: undefined }
  | { readonly problems: readonly BoxChecksProblem[] };

const PREFIX = /^[a-z0-9][a-z0-9._-]{0,30}\/$/;
const ID = /^[a-z0-9][a-z0-9.-]{0,39}$/;
const COMMAND = /^[A-Za-z0-9_./:=@+-]+(?: [A-Za-z0-9_./:=@+-]+)*$/;
const MAX_LIST = 20;
const MAX_COMMAND = 200;
const MAX_TIMEOUT = 60;

function problem(message: string): BoxChecksProblem {
  return { code: "BOX_CHECKS_INVALID", message };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => own.includes(key));
}

function branchProblems(value: unknown): { readonly branches: readonly string[]; readonly problems: BoxChecksProblem[] } {
  const wrong = problem("branches must be a list of 1 to 20 prefixes like fx/");
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_LIST) return { branches: [], problems: [wrong] };
  const items: unknown[] = value;
  if (!items.every((item): item is string => typeof item === "string" && PREFIX.test(item))) {
    return { branches: [], problems: [wrong] };
  }
  const seen = new Set<string>();
  const problems: BoxChecksProblem[] = [];
  for (const prefix of items) {
    if (seen.has(prefix)) problems.push(problem(`branch prefix ${prefix} is used twice`));
    seen.add(prefix);
  }
  return { branches: items, problems };
}

function checkProblems(
  entry: unknown,
  place: number,
  seen: Set<string>,
): { readonly check?: BoxCheck; readonly problems: BoxChecksProblem[] } {
  if (!isRecord(entry) || !hasExactKeys(entry, ["id", "command", "timeout_min"])) {
    return { problems: [problem(`check ${String(place)} must hold exactly the keys id, command and timeout_min`)] };
  }
  const { id, command, timeout_min: timeout } = entry;
  const problems: BoxChecksProblem[] = [];
  if (typeof id !== "string" || !ID.test(id) || id === "gate") {
    problems.push(problem(`check ${String(place)}: id must match ^[a-z0-9][a-z0-9.-]{0,39}$ and not be gate`));
  } else if (seen.has(id)) {
    problems.push(problem(`check ${String(place)}: id ${id} is used twice`));
  } else {
    seen.add(id);
  }
  if (typeof command !== "string" || command.length > MAX_COMMAND || !COMMAND.test(command)) {
    problems.push(
      problem(
        `check ${String(place)}: command must be words of [A-Za-z0-9_./:=@+-] separated by one space, at most 200 characters`,
      ),
    );
  }
  if (typeof timeout !== "number" || !Number.isInteger(timeout) || timeout < 1 || timeout > MAX_TIMEOUT) {
    problems.push(problem(`check ${String(place)}: timeout_min must be a whole number from 1 to 60`));
  }
  if (problems.length > 0) return { problems };
  return { check: { id: id as string, command: command as string, timeoutMin: timeout as number }, problems };
}

/** Reads the text of box/checks.yaml; it fails closed: the checks and branches, or the problems, never both. */
export function parseBoxChecks(text: string): BoxChecksResult {
  const parsed = parseDocument(text, { logLevel: "silent" });
  if (parsed.errors.length > 0 || parsed.warnings.length > 0) {
    return { problems: [problem("box/checks.yaml is not valid YAML")] };
  }
  const document: unknown = parsed.toJS();
  if (document === null || document === undefined) return { problems: [problem("box/checks.yaml is not valid YAML")] };
  if (!isRecord(document) || !hasExactKeys(document, ["version", "branches", "checks"])) {
    return { problems: [problem("the file must hold exactly the keys version, branches and checks")] };
  }
  const problems: BoxChecksProblem[] = [];
  let branchList: readonly string[] = [];
  const checks: BoxCheck[] = [];
  for (const key of Object.keys(document)) {
    if (key === "version") {
      if (document["version"] !== 1) problems.push(problem("version must be 1"));
    } else if (key === "branches") {
      const branches = branchProblems(document["branches"]);
      branchList = branches.branches;
      problems.push(...branches.problems);
    } else {
      const list = document["checks"];
      if (!Array.isArray(list) || list.length < 1 || list.length > MAX_LIST) {
        problems.push(problem("checks must be a list of 1 to 20 checks"));
      } else {
        const seen = new Set<string>();
        (list as unknown[]).forEach((entry, index) => {
          const result = checkProblems(entry, index + 1, seen);
          problems.push(...result.problems);
          if (result.check !== undefined) checks.push(result.check);
        });
      }
    }
  }
  if (problems.length > 0) return { problems };
  return { branches: branchList, checks };
}
