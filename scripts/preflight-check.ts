import { readFileSync } from "node:fs";
import { stripVTControlCharacters } from "node:util";

/**
 * Checks the block printed by scripts/preflight.sh, as pasted in a pull request body.
 *
 * Usage: node scripts/preflight-check.ts --head <sha> [--base <sha>] < text
 * Exits 0 when the last preflight block of the text is well formed, names the given head (and base), has no failed step
 * and no unexplained skip; 1 with one line per problem otherwise; 2 on wrong usage.
 */

export const STEP_NAMES = [
  "clean",
  "merge",
  "scope",
  "records",
  "gates",
  "accepted",
  "typecheck",
  "lint",
  "unused",
  "sast",
  "test-linux",
  "test-macos",
  "flaky",
  "shellcheck",
  "npx",
] as const;

export type StepStatus = "pass" | "fail" | "skip";

export interface BlockStep {
  readonly name: string;
  readonly status: string;
  readonly detail: string;
}

export interface PreflightBlock {
  readonly versioned: boolean;
  readonly head: string | undefined;
  readonly base: string | undefined;
  readonly platform: string | undefined;
  /** The `relies` line: the request check the test steps rely on. Only scripts/merge.ts checks it. */
  readonly relies: string | undefined;
  readonly steps: readonly BlockStep[];
  readonly result: string | undefined;
}

export interface PreflightProblem {
  readonly code: string;
  readonly message: string;
}

const START = "<!-- preflight v1 -->";
const END = "<!-- /preflight -->";

/** The detail of a step that `fx check scope` says this change does not need (docs/kernel/code-quality.md). */
export const NOT_NEEDED = "not needed for this change";

/** The steps that any change may do without, then those that only a change of documents may. */
const NEEDED_BY_FILES = ["typecheck", "lint", "unused", "sast", "flaky", "shellcheck", "npx"];

/** The only other detail a step may be skipped with; a step absent from this table is skipped as `NOT_NEEDED` or never. */
const SKIP_DETAILS: Readonly<Record<string, string>> = {
  gates: "no request changed",
  "test-macos": "not macOS",
  flaky: "no test file changed",
  shellcheck: "no shell file changed",
};

/** The kind of the change, the first word of the `scope` step; a word that is not one of the kinds of documents is code. */
function kindOf(steps: readonly BlockStep[]): string {
  return steps.find((step) => step.name === "scope" && step.status === "pass")?.detail.split(" ")[0] ?? "";
}

/** True when the step may be skipped with its detail on `platform`, in a block with these steps. */
export function skipAllowed({ name, detail }: BlockStep, platform: string | undefined, steps: readonly BlockStep[]): boolean {
  if (detail === NOT_NEEDED) {
    const kind = kindOf(steps);
    if (name === "test-linux") return kind === "document";
    if (name === "test-macos") return kind === "document" || kind === "tested-document";
    return NEEDED_BY_FILES.includes(name);
  }
  if (name === "test-macos" && platform === "darwin") return false;
  return SKIP_DETAILS[name] === detail;
}

export interface PowerState {
  readonly onBattery: boolean;
  readonly percent: number | undefined;
}

export type SleepRisk = { readonly refusal: string } | { readonly warning: string };

/** The lid as `ioreg -r -k AppleClamshellState` gives it; undefined on a Mac without a lid. Pure. */
export function lidClosed(text: string): boolean | undefined {
  const state = /"AppleClamshellState" = (Yes|No)\b/.exec(text)?.[1];
  return state === undefined ? undefined : state === "Yes";
}

/** The power as `pmset -g batt` gives it, or undefined when it does not say. Pure. */
export function powerState(text: string): PowerState | undefined {
  const source = /Now drawing from '(AC|Battery) Power'/.exec(text)?.[1];
  if (source === undefined) return undefined;
  const percent = /\b(\d+)%/.exec(text)?.[1];
  return { onBattery: source === "Battery", percent: percent === undefined ? undefined : Number(percent) };
}

/** Why a long test run would be cut by sleep: `caffeinate -i` does not keep awake a Mac with its lid closed on battery. Pure. */
export function sleepRisk(closed: boolean | undefined, power: PowerState | undefined): SleepRisk | undefined {
  if (power === undefined) return undefined;
  if (!power.onBattery) {
    return closed === true ? { warning: "the lid is closed: the Mac stays awake only with an external display on mains power" } : undefined;
  }
  if (closed === true) return { refusal: "the lid is closed and the Mac is on battery, so it would sleep during the tests: open the lid or plug it in" };
  const { percent } = power;
  return percent !== undefined && percent < 50 ? { refusal: `the battery is at ${String(percent)} %, below 50 %: plug the Mac in` } : undefined;
}

/** The last preflight block of a text, or undefined when there is none. */
export function parseBlock(text: string): PreflightBlock | undefined {
  const lines = text.split(/\r?\n/);
  const end = lines.lastIndexOf(END);
  if (end < 0) return undefined;
  let start = -1;
  for (let index = end - 1; index >= 0; index -= 1) {
    if (lines[index] === START) {
      start = index;
      break;
    }
  }
  if (start < 0) return undefined;
  const fields = new Map<string, string>();
  const steps: BlockStep[] = [];
  let versioned = false;
  for (const line of lines.slice(start + 1, end)) {
    if (line === "preflight v1") versioned = true;
    const stepMatch = /^step (\S+) (\S+)(?: (.*))?$/.exec(line);
    if (stepMatch !== null) {
      steps.push({ name: stepMatch[1] ?? "", status: stepMatch[2] ?? "", detail: stepMatch[3] ?? "" });
      continue;
    }
    const fieldMatch = /^(head|base|platform|relies|result) (.*)$/.exec(line);
    if (fieldMatch !== null && !fields.has(fieldMatch[1] ?? "")) fields.set(fieldMatch[1] ?? "", fieldMatch[2] ?? "");
  }
  return { versioned, head: fields.get("head"), base: fields.get("base"), platform: fields.get("platform"), relies: fields.get("relies"), steps, result: fields.get("result") };
}

/** How much a green test run did. */
export interface TestCounts {
  readonly files: number;
  readonly tests: number;
}

/**
 * The counts of the Vitest summary in `text`; undefined when it has none, when no test file or no test passed, or when one
 * failed. Vitest exits 0 when it finds no test (`passWithNoTests`), so an exit code alone never proves a run.
 */
export function testCounts(text: string): TestCounts | undefined {
  const lines = stripVTControlCharacters(text).split("\n").map((line) => line.trim());
  const passed = (label: RegExp): number | undefined => {
    const found = lines.filter((line) => label.test(line));
    if (found.some((line) => line.includes("failed"))) return undefined;
    const counts = found.map((line) => Number(/\b(\d+) passed\b/.exec(line)?.[1] ?? 0));
    return counts.length === 0 || counts.includes(0) ? undefined : counts.at(-1);
  };
  const [files, tests] = [passed(/^Test Files\s/), passed(/^Tests\s/)];
  return files === undefined || tests === undefined ? undefined : { files, tests };
}

/** The detail of a test-macos step that ran the whole of `pnpm test:macos`; scripts/merge.ts takes no other as a proof. */
export function fullMacosDetail({ files, tests }: TestCounts): string {
  return `pnpm test:macos exit 0, ${String(files)} test files and ${String(tests)} tests passed`;
}

/** True for a detail that `fullMacosDetail` writes for a run with at least one test file and one test. */
export function isFullMacosDetail(detail: string): boolean {
  return /^pnpm test:macos exit 0, [1-9]\d* test files and [1-9]\d* tests passed$/.test(detail);
}

function problem(code: string, message: string): PreflightProblem {
  return { code, message };
}

/** Every problem of the last preflight block of `text` for the expected head (and base); none when it is accepted. */
export function checkPreflight(
  text: string,
  expected: { readonly head: string; readonly base?: string },
): readonly PreflightProblem[] {
  const block = parseBlock(text);
  if (block === undefined) return [problem("BLOCK_MISSING", "no preflight block")];
  const problems: PreflightProblem[] = [];
  let follows = true;
  if (!block.versioned) {
    problems.push(problem("VERSION_MISSING", "preflight v1 line missing"));
    follows = false;
  }
  if (block.platform === undefined) {
    problems.push(problem("PLATFORM_MISSING", "platform missing"));
    follows = false;
  }
  if (block.base === undefined) {
    problems.push(problem("BASE_MISSING", "base missing"));
    follows = false;
  }
  for (const step of block.steps) {
    if (!(STEP_NAMES as readonly string[]).includes(step.name)) {
      problems.push(problem("STEP_UNKNOWN", `step ${step.name} unknown`));
      follows = false;
    }
  }
  if (block.head !== expected.head) problems.push(problem("HEAD_MISMATCH", `head is ${block.head ?? "missing"}, expected ${expected.head}`));
  if (expected.base !== undefined && block.base !== expected.base) {
    problems.push(problem("BASE_MISMATCH", `base is ${block.base ?? "missing"}, expected ${expected.base}`));
  }
  for (const name of STEP_NAMES) {
    const found = block.steps.filter((step) => step.name === name);
    const step = found[0];
    if (step === undefined) {
      problems.push(problem("STEP_MISSING", `step ${name} missing`));
      follows = false;
      continue;
    }
    if (found.length > 1) {
      problems.push(problem("STEP_REPEATED", `step ${name} repeated`));
      follows = false;
    }
    if (step.status === "fail") {
      problems.push(problem("STEP_FAILED", `step ${name} failed`));
      follows = false;
    } else if (step.status === "skip") {
      if (!skipAllowed(step, block.platform, block.steps)) {
        problems.push(problem("STEP_SKIPPED", `step ${name} skipped without its reason`));
        follows = false;
      }
    } else if (step.status !== "pass") {
      problems.push(problem("STEP_STATUS", `step ${name} has an unknown status ${step.status}`));
      follows = false;
    }
  }
  const present = block.steps.map((step) => STEP_NAMES.indexOf(step.name as (typeof STEP_NAMES)[number])).filter((index) => index >= 0);
  if (present.some((index, position) => position > 0 && index < (present[position - 1] ?? -1))) {
    problems.push(problem("STEP_ORDER", "steps are out of order"));
    follows = false;
  }
  if (block.result === "pass") {
    if (!follows) problems.push(problem("RESULT_INCONSISTENT", "result pass does not follow from the steps"));
  } else {
    problems.push(problem("RESULT_NOT_PASS", `result is ${block.result ?? "missing"}, expected pass`));
  }
  return problems;
}

function parseArgs(args: readonly string[]): { readonly head: string; readonly base?: string } | undefined {
  let head: string | undefined;
  let base: string | undefined;
  for (let index = 0; index < args.length; index += 2) {
    const value = args[index + 1];
    if (value === undefined) return undefined;
    if (args[index] === "--head") head = value;
    else if (args[index] === "--base") base = value;
    else return undefined;
  }
  if (head === undefined) return undefined;
  return base === undefined ? { head } : { head, base };
}

if (import.meta.main) {
  const expected = parseArgs(process.argv.slice(2));
  if (expected === undefined) {
    process.stderr.write("usage: node scripts/preflight-check.ts --head <sha> [--base <sha>] < text\n");
    process.exit(2);
  }
  const problems = checkPreflight(readFileSync(0, "utf8"), expected);
  for (const item of problems) process.stdout.write(`${item.message}\n`);
  process.exit(problems.length === 0 ? 0 : 1);
}
