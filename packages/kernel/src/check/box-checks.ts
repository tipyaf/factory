import { parseDocument } from "yaml";

export interface BoxCheck {
  readonly id: string;
  readonly command: string;
  readonly timeoutMin: number;
}

export type KernelCheckId = "secrets" | "supply-chain" | "audit" | "gitleaks";

export interface KernelCheck {
  readonly id: KernelCheckId;
  readonly timeoutMin: number;
}

export interface BoxChecksProblem {
  readonly code: "BOX_CHECKS_INVALID";
  readonly message: string;
}

export type BoxChecksResult =
  | {
      readonly branches: readonly string[];
      readonly checks: readonly BoxCheck[];
      readonly kernelChecks: readonly KernelCheck[];
      readonly problems?: undefined;
    }
  | { readonly problems: readonly BoxChecksProblem[] };

const PREFIX = /^[a-z0-9][a-z0-9._-]{0,30}\/$/;
const ID = /^[a-z0-9][a-z0-9.-]{0,39}$/;
const COMMAND = /^[A-Za-z0-9_./:=@+-]+(?: [A-Za-z0-9_./:=@+-]+)*$/;
const MAX_LIST = 20;
const MAX_COMMAND = 200;
const MAX_TIMEOUT = 60;
const KERNEL_IDS: readonly KernelCheckId[] = ["secrets", "supply-chain", "audit", "gitleaks"];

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
  if (!isTimeout(timeout)) {
    problems.push(problem(`check ${String(place)}: timeout_min must be a whole number from 1 to 60`));
  }
  if (problems.length > 0) return { problems };
  return { check: { id: id as string, command: command as string, timeoutMin: timeout as number }, problems };
}

function isTimeout(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_TIMEOUT;
}

function kernelProblems(value: unknown, seen: Set<string>): { readonly kernelChecks: KernelCheck[]; readonly problems: BoxChecksProblem[] } {
  const kernelChecks: KernelCheck[] = [];
  if (!Array.isArray(value) || value.length < 1 || value.length > KERNEL_IDS.length) {
    return { kernelChecks, problems: [problem("kernel_checks must be a list of 1 to 4 checks")] };
  }
  const problems: BoxChecksProblem[] = [];
  (value as unknown[]).forEach((entry, index) => {
    const named = `kernel check ${String(index + 1)}`;
    if (!isRecord(entry) || !hasExactKeys(entry, ["id", "timeout_min"])) {
      problems.push(problem(`${named} must hold exactly the keys id and timeout_min`));
      return;
    }
    const id = KERNEL_IDS.find((known) => known === entry["id"]);
    const timeout = entry["timeout_min"];
    if (id === undefined) problems.push(problem(`${named}: id must be one of ${KERNEL_IDS.join(", ")}`));
    else if (seen.has(id)) problems.push(problem(`${named}: id ${id} is used twice`));
    else seen.add(id);
    if (!isTimeout(timeout)) problems.push(problem(`${named}: timeout_min must be a whole number from 1 to 60`));
    else if (id !== undefined) kernelChecks.push({ id, timeoutMin: timeout });
  });
  return { kernelChecks, problems };
}

/** Reads the text of box/checks.yaml; it fails closed: the checks and branches, or the problems, never both. */
export function parseBoxChecks(text: string): BoxChecksResult {
  const parsed = parseDocument(text, { logLevel: "silent" });
  if (parsed.errors.length > 0 || parsed.warnings.length > 0) {
    return { problems: [problem("box/checks.yaml is not valid YAML")] };
  }
  const document: unknown = parsed.toJS();
  if (document === null || document === undefined) return { problems: [problem("box/checks.yaml is not valid YAML")] };
  const keys = ["version", "branches", "checks"];
  if (!isRecord(document) || !hasExactKeys(document, "kernel_checks" in document ? [...keys, "kernel_checks"] : keys)) {
    return { problems: [problem("the file must hold exactly the keys version, branches and checks")] };
  }
  const problems: BoxChecksProblem[] = [];
  let branchList: readonly string[] = [];
  const checks: BoxCheck[] = [];
  const seen = new Set<string>();
  for (const key of Object.keys(document)) {
    if (key === "version") {
      if (document["version"] !== 1) problems.push(problem("version must be 1"));
    } else if (key === "branches") {
      const branches = branchProblems(document["branches"]);
      branchList = branches.branches;
      problems.push(...branches.problems);
    } else if (key === "checks") {
      const list = document["checks"];
      if (!Array.isArray(list) || list.length < 1 || list.length > MAX_LIST) {
        problems.push(problem("checks must be a list of 1 to 20 checks"));
      } else {
        (list as unknown[]).forEach((entry, index) => {
          const result = checkProblems(entry, index + 1, seen);
          problems.push(...result.problems);
          if (result.check !== undefined) checks.push(result.check);
        });
      }
    }
  }
  const kernel = Object.hasOwn(document, "kernel_checks") ? kernelProblems(document["kernel_checks"], seen) : { kernelChecks: [], problems: [] };
  problems.push(...kernel.problems);
  if (problems.length > 0) return { problems };
  return { branches: branchList, checks, kernelChecks: kernel.kernelChecks };
}
