/**
 * When may a preflight leave out what a request check already passed? Read by scripts/preflight.ts, which then runs only
 * the tests the request check does not run. It serves the preflight only: scripts/merge.ts never takes such a run as a proof.
 *
 * It may when `.factory/state/steps.jsonl` of the head holds a `request_checked` record whose code is the code of the head:
 * the checked commit is an ancestor of the head, the two differ only in `.factory/state/*.jsonl` and the request's
 * acceptance checklist, origin/main was merged before the check, and the last such record passed on macOS with the unit and
 * integration tests of each component. Any doubt is a refusal, and a refusal means the full run.
 *
 * What the reliance gives up: the request check runs inside the sandbox, the preflight outside. There the kernel applies no
 * profile of its own (it inherits the outer one), so a test outside test/integration/host/ that starts a command has not
 * been run with the profile applied. The tests that prove the sandbox are the host tests, which the preflight still runs.
 * The record is a file of the branch: who can write the branch can write the record, as they can write the block.
 */
import { spawnSync } from "node:child_process";
import { matchesGlob } from "node:path";

export const RELIES_PREFIX = "relies request-check";

export interface Reliance {
  readonly request: string;
  /** The commit the request check ran on. */
  readonly head: string;
}

export type ReuseAnswer = ({ readonly ok: true } & Reliance) | { readonly ok: false; readonly reason: string };

const STEPS = ".factory/state/steps.jsonl";
const SHA = /^[0-9a-f]{40}$/;
const REQUEST = /^REQ-\d+$/;
const STATE_FILE = /^\.factory\/state\/[^/]+\.jsonl$/;

/** True when a change of `path` after the request check of `request` leaves the checked code as it was. */
export function sameCodePath(path: string, request: string): boolean {
  return STATE_FILE.test(path) || path === `.factory/requests/${request}/checklists/acceptance.yaml`;
}

interface Check {
  readonly name?: unknown;
  readonly ok?: unknown;
}

interface CheckRecord {
  readonly step?: unknown;
  readonly target?: unknown;
  readonly head?: unknown;
  readonly result?: unknown;
  readonly platform?: unknown;
  readonly checks?: unknown;
}

/**
 * Why the record itself does not prove a passing request check on a Mac, or undefined when it does. The check writes one
 * entry of each name for each component that has the runner, and none for one that has not: `components` of each are due.
 */
export function recordProblem(record: CheckRecord, components: number): string | undefined {
  if (record.result !== "pass") return "it did not pass";
  if (record.platform !== "darwin") return `it did not run on macOS (platform ${typeof record.platform === "string" ? record.platform : "not recorded"})`;
  const checks = Array.isArray(record.checks) ? (record.checks as readonly (Check | null)[]) : [];
  if (!checks.every((check) => check?.ok === true)) return "one of its checks did not pass";
  for (const name of ["unit tests", "integration tests"]) {
    const ran = checks.filter((check) => check?.name === name).length;
    if (ran === 0) return `it ran no ${name}`;
    if (ran < components) return `it ran ${name} for ${String(ran)} of ${String(components)} components`;
  }
  return undefined;
}

function git(root: string, args: readonly string[]): { readonly status: number; readonly stdout: string } {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  return { status: result.status ?? -1, stdout: result.stdout };
}

function ancestor(root: string, older: string, newer: string): boolean {
  return git(root, ["merge-base", "--is-ancestor", older, newer]).status === 0;
}

function sameCode(root: string, checked: string, head: string, request: string): boolean {
  if (!ancestor(root, checked, head)) return false;
  const diff = git(root, ["diff", "--name-only", "--no-renames", "--ignore-submodules=none", "-z", checked, head, "--"]);
  return diff.status === 0 && diff.stdout.split("\0").every((path) => path === "" || sameCodePath(path, request));
}

function refuse(reason: string): ReuseAnswer {
  return { ok: false, reason };
}

/** The request check `head` may rely on in the repository at `root`, `base` and `components` being those of origin/main. */
export function findReliance(root: string, head: string, base: string, components: number): ReuseAnswer {
  if (!SHA.test(head) || !SHA.test(base)) return refuse("head or origin/main is not known");
  const shown = git(root, ["show", `${head}:${STEPS}`]);
  if (shown.status !== 0) return refuse(`${STEPS} is not readable at the head`);
  const records: CheckRecord[] = [];
  for (const [index, line] of shown.stdout.split("\n").entries()) {
    if (line.trim() === "") continue;
    try {
      const value: unknown = JSON.parse(line);
      if (typeof value !== "object" || value === null) return refuse(`${STEPS} line ${String(index + 1)} is not a record`);
      records.push(value);
    } catch {
      return refuse(`${STEPS} line ${String(index + 1)} is not JSON`);
    }
  }
  // The last check of this code decides: a failure after a pass of the same code is a doubt.
  for (const record of records.reverse()) {
    if (record.step !== "request_checked") continue;
    const { target, head: checked } = record;
    if (typeof target !== "string" || !REQUEST.test(target) || typeof checked !== "string" || !SHA.test(checked)) continue;
    if (!sameCode(root, checked, head, target)) continue;
    const named = `request check of ${target} at ${checked.slice(0, 8)}`;
    const problem = recordProblem(record, components);
    if (problem !== undefined) return refuse(`${named}: ${problem}`);
    if (!ancestor(root, base, checked)) return refuse(`${named}: origin/main was not merged before it`);
    return { ok: true, request: target, head: checked };
  }
  return refuse("no request check of this code");
}

/** The claim line of a block. */
export function reliesLine(reliance: Reliance): string {
  return `${RELIES_PREFIX} ${reliance.request} ${reliance.head}`;
}

export interface ReducedRun {
  /** Unit test files of scripts/test. */
  readonly unit: readonly string[];
  /** Integration test files that `pnpm test:linux` alone would have run. */
  readonly linux: readonly string[];
  /** Integration test files that `pnpm test:macos` would have run. */
  readonly macos: readonly string[];
}

const HOST = /^packages\/[^/]+\/test\/integration\/host\//;

/** True for a test file the request check does not run: a host test, or a test of the scripts. */
export function outsideRequestCheck(path: string): boolean {
  return HOST.test(path) || path.startsWith("scripts/test/");
}

/**
 * The first test of a package that no component covers: the request check runs the test/unit and test/integration folders of
 * the components of .factory/project.yaml only, so such a test would run nowhere. `components` are their paths.
 */
export function uncoveredTest(tests: readonly string[], components: readonly string[]): string | undefined {
  const covered = components.flatMap((path) => [`${path}/test/unit/`, `${path}/test/integration/`]);
  return tests.find((test) => test.startsWith("packages/") && !outsideRequestCheck(test) && !covered.some((folder) => test.startsWith(folder)));
}

/**
 * The files to run when the request check is relied on, each once: the host tests and scripts/test. `integration` is every
 * integration test file, `scriptUnit` the unit test files of scripts/test, `macInclude` the paths and patterns that
 * vitest.integration.macos.config.ts includes: read from it, so that no second list of the host folders can differ.
 * Undefined, a full run, when a list that cannot be empty is empty.
 */
export function reducedRun(integration: readonly string[], scriptUnit: readonly string[], macInclude: readonly string[]): ReducedRun | undefined {
  const own = integration.filter(outsideRequestCheck);
  const macos = own.filter((path) => macInclude.some((pattern) => matchesGlob(path, pattern)));
  const linux = own.filter((path) => !macos.includes(path));
  return macos.length === 0 || linux.length === 0 || scriptUnit.length === 0 ? undefined : { unit: scriptUnit, linux, macos };
}
