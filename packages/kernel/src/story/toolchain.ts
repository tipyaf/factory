import { problem } from "../spec/common.ts";
import type { Problem } from "../spec/read.ts";
import { sandboxProblems, type SandboxFactsInput } from "./sandbox.ts";

export type Version = readonly [number, number, number];

export interface Comparator {
  readonly op: string;
  readonly version: Version;
}

export type RangeResult = { readonly ok: true; readonly range: readonly Comparator[] } | { readonly ok: false; readonly problem: Problem };

export interface ToolchainInput {
  readonly node: {
    readonly version: string;
    readonly rangeText: string;
    readonly range: readonly Comparator[];
    readonly rangeFile: string;
    readonly fixFolder?: string;
  };
  readonly tools: readonly { readonly name: string; readonly found: boolean }[];
  readonly sandbox?: SandboxFactsInput;
}

const VERSION_PART = "v?(\\d+)(?:\\.(\\d+))?(?:\\.(\\d+))?";
const COMPARATOR = new RegExp(`^(>=|>|<=|<|=)?${VERSION_PART}$`);
const BARE_VERSION = new RegExp(`^${VERSION_PART}$`);

function versionOf(match: RegExpMatchArray, first: number): Version {
  return [Number(match[first]), Number(match[first + 1] ?? 0), Number(match[first + 2] ?? 0)];
}

function unreadable(text: string): RangeResult {
  return { ok: false, problem: problem("TOOLCHAIN_RANGE_UNREADABLE", `The Node requirement "${text}" is not a form fx reads`, 1) };
}

export function readNodeRange(text: string, source: "engines" | "nvmrc"): RangeResult {
  const trimmed = text.trim();
  if (trimmed === "") return unreadable(trimmed);
  if (source === "nvmrc") {
    const match = BARE_VERSION.exec(trimmed);
    if (match === null) return unreadable(trimmed);
    const [major, minor, patch] = versionOf(match, 1);
    return {
      ok: true,
      range: [
        { op: ">=", version: [major, minor, patch] },
        { op: "<", version: [major + 1, 0, 0] },
      ],
    };
  }
  const range: Comparator[] = [];
  for (const part of trimmed.split(/\s+/)) {
    const match = COMPARATOR.exec(part);
    if (match === null) return unreadable(trimmed);
    range.push({ op: match[1] ?? "=", version: versionOf(match, 2) });
  }
  return { ok: true, range };
}

function compare(left: readonly number[], right: readonly number[]): number {
  for (let index = 0; index < 3; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

function meets(order: number, op: string): boolean {
  switch (op) {
    case ">=":
      return order >= 0;
    case ">":
      return order > 0;
    case "<=":
      return order <= 0;
    case "<":
      return order < 0;
    default:
      return order === 0;
  }
}

function parseVersion(version: string): number[] {
  return version.split(".").map((part) => Number(part));
}

export function satisfies(version: string, range: readonly Comparator[]): boolean {
  const parts = parseVersion(version);
  return range.every((comparator) => meets(compare(parts, comparator.version), comparator.op));
}

const TOOL_ORDER = ["node", "git", "gh", "pnpm", "sandbox"] as const;

function toolsOf(args: readonly string[]): readonly string[] {
  const [command, sub] = args;
  switch (command) {
    case "story":
      return ["git", "pnpm", "sandbox"];
    case "request":
      if (sub === "run" || sub === "check") return ["git", "pnpm", "sandbox"];
      return sub === "pr" ? ["git", "gh"] : [];
    case "gate":
      if (sub === "specs" || sub === "build") return ["git", "sandbox"];
      return sub === "status" || sub === "override" ? ["git"] : [];
    case "state":
      return sub === "sync" ? ["git"] : [];
    case "status":
      return ["git"];
    case "box":
      return sub === "ci" ? ["git", "pnpm"] : [];
    case undefined:
    default:
      return [];
  }
}

export function requiredTools(args: readonly string[]): string[] {
  const needed = new Set(["node", ...toolsOf(args)]);
  return TOOL_ORDER.filter((tool) => needed.has(tool));
}

function lowestVersion(range: readonly Comparator[]): string | undefined {
  const bounds: Version[] = [];
  for (const { op, version } of range) {
    if (op === ">=" || op === "=") bounds.push(version);
    else if (op === ">") bounds.push([version[0], version[1], version[2] + 1]);
  }
  const lowest = bounds.reduce<Version | undefined>((best, bound) => (best === undefined || compare(bound, best) > 0 ? bound : best), undefined);
  return lowest?.join(".");
}

function nodeProblem(node: ToolchainInput["node"]): Problem[] {
  if (satisfies(node.version, node.range)) return [];
  const lowest = lowestVersion(node.range);
  const fix = lowest === undefined ? `a Node that satisfies ${node.rangeText}` : `Node ${lowest}`;
  const where = node.fixFolder === undefined ? "" : `, for example \`nvm use\` in ${node.fixFolder}`;
  return [
    problem(
      "TOOLCHAIN_NODE_VERSION",
      `Node ${node.version} runs fx; ${node.rangeFile} asks for ${node.rangeText}. Fix: use ${fix}${where}`,
      1,
    ),
  ];
}

export function toolchainProblems(input: ToolchainInput): Problem[] {
  const missing = input.tools
    .filter((tool) => !tool.found)
    .map((tool) => problem("TOOLCHAIN_TOOL_MISSING", `${tool.name} is not on the PATH. Fix: install ${tool.name} or add its folder to the PATH`, 1));
  const sandbox = input.sandbox === undefined ? [] : sandboxProblems(input.sandbox, "agent");
  return [...nodeProblem(input.node), ...missing, ...sandbox];
}

export interface RedEnvironmentInput {
  readonly node: {
    readonly version: string | null;
    readonly rangeText?: string;
    readonly range?: readonly Comparator[];
    readonly rangeFile?: string;
    readonly fixFolder?: string;
    readonly rangeProblem?: Problem;
  };
  readonly programs: readonly { readonly name: string; readonly found: boolean }[];
  readonly dependencies: { readonly folder: string; readonly present: boolean };
  readonly sandbox: SandboxFactsInput;
}

function missingTool(name: string): Problem {
  return problem("TOOLCHAIN_TOOL_MISSING", `${name} is not on the PATH. Fix: install ${name} or add its folder to the PATH`, 1);
}

/** The problems of the environment the red step's agent and gate will use, in the order of the report. */
export function redEnvironmentProblems(input: RedEnvironmentInput): Problem[] {
  const { node } = input;
  const problems: Problem[] = [];
  if (node.version === null) problems.push(missingTool("node"));
  if (node.rangeProblem !== undefined) problems.push(node.rangeProblem);
  else if (node.version !== null && node.range !== undefined) {
    problems.push(...nodeProblem({ version: node.version, rangeText: node.rangeText ?? "", range: node.range, rangeFile: node.rangeFile ?? "", ...(node.fixFolder === undefined ? {} : { fixFolder: node.fixFolder }) }));
  }
  for (const program of input.programs) if (!program.found) problems.push(missingTool(program.name));
  if (!input.dependencies.present) {
    problems.push(problem("TOOLCHAIN_DEPENDENCIES_MISSING", `${input.dependencies.folder} does not lead to installed dependencies. Fix: run \`pnpm install\` in the main checkout, then \`fx story start\` again`, 1));
  }
  return [...problems, ...sandboxProblems(input.sandbox, "agent")];
}

export function toolchainReport(problems: readonly Problem[]): string {
  if (problems.length === 0) return "";
  const lines = problems.map((item) => `- ${item.message}`);
  return `fx cannot run here: ${String(problems.length)} problem(s)\n${lines.join("\n")}\n`;
}
