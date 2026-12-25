/**
 * Gate canaries (REQ-038): runs each real gate command on a known-good and a known-bad fixture project,
 * and compares the real exit code (and, for a bad fixture, the problem code) with what the fixture expects.
 * Run from the repository root: `node scripts/gate-canaries.ts`.
 */
import { spawn, type ChildProcessByStdio } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { Readable } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";

interface Canary {
  readonly gate: string;
  readonly fixture: string;
  readonly args: readonly string[];
  readonly exit: number | "non-zero";
  readonly problem?: string;
  /** `fx` argument lists run, each expected to exit 0, before the canary's own command. */
  readonly before?: readonly (readonly string[])[];
  /** A profile check run with `sh -c` on a fixture written at run time, instead of an `fx` command. */
  readonly check?: string;
  readonly files?: Readonly<Record<string, string>>;
  /** Files of the current folder copied into the fixture: the real settings of a tool. */
  readonly settings?: readonly string[];
  /** Links to the current folder put into the fixture. */
  readonly links?: readonly string[];
  /** Texts that the output of `check` must hold: one for each kind of defect in the fixture. */
  readonly output?: readonly string[];
}

const CANARIES: readonly Canary[] = [
  { gate: "spec check", fixture: "spec-good", args: ["spec", "check"], exit: 0 },
  { gate: "spec check", fixture: "spec-bad-no-then", args: ["spec", "check"], exit: 1, problem: "AC_STRUCTURE" },
  { gate: "gate specs", fixture: "spec-good", args: ["gate", "specs", "REQ-001/S-1"], exit: 0 },
  { gate: "gate specs", fixture: "specs-bad-anchor", args: ["gate", "specs", "REQ-001/S-1"], exit: 1, problem: "ANCHOR_TARGET_MISSING" },
  { gate: "gate specs", fixture: "specs-bad-item", args: ["gate", "specs", "REQ-001/S-1"], exit: 1, problem: "CHECKLIST_ITEM_MISSING" },
  { gate: "check coverage", fixture: "spec-good", args: ["check", "coverage", "REQ-001"], exit: 0 },
  { gate: "check coverage", fixture: "coverage-bad-untested", args: ["check", "coverage", "REQ-001"], exit: 1, problem: "AC_UNTESTED" },
  { gate: "gate build", fixture: "build-good", args: ["gate", "build", "REQ-001/S-1"], exit: 0, before: [["gate", "specs", "REQ-001/S-1"]] },
  { gate: "gate build", fixture: "build-bad-no-specs", args: ["gate", "build", "REQ-001/S-1"], exit: 1, problem: "STAGE_NOT_PASSED" },
];

const TEST_FILE = "packages/app/test/a.test.ts";
const GOOD_TEST = 'it("REQ-001/S-1/AC-1 adds", () => {});\n';
// Assembled from parts so that no committed file holds the pattern the profile and check-tests.ts refuse.
const BAD_TEST = `${"it." + "skip" + "("}"REQ-001/S-1/AC-1 adds", () => {});\n`;

const KERNEL_SOURCE = "packages/kernel/src";
const AREA = `${KERNEL_SOURCE}/area.ts`;
const sum = (name: string, lines: readonly string[]): string => `export function ${name}(value: number): number {\n  let total = value;\n${lines.join("\n")}\n  return total;\n}\n`;
const steps = (count: number, line: (step: number) => string): string[] => Array.from({ length: count }, (_, step) => `  ${line(step)}`);
const SMALL = sum("small", ["  total += 1;"]);
const COPIED = steps(20, (step) => `total += value * ${String(step)};`);
const NO_COPIES = `${JSON.stringify({ version: 2, fingerprints: {} })}\n`;
const NO_SUPPRESSIONS = `${JSON.stringify({ version: 1, suppressions: {} })}\n`;
const MANIFEST = `${JSON.stringify({ name: "fixture", private: true, type: "module" })}\n`;

const LINT = {
  gate: "code lint",
  args: [],
  check: `node scripts/lint-changed.ts ${AREA}`,
  settings: ["eslint.config.js", "packages/core/lint.config.js", "tsconfig.base.json", "packages/kernel/tsconfig.json", ".jscpd.json"],
  links: ["scripts", "node_modules"],
} as const;
// jscpd refuses a folder of its settings that is not there, and a scan where every file is too short to compare.
const LINT_FILES = { "package.json": MANIFEST, ".jscpd-baseline.json": NO_COPIES, "packages/core/src/a.ts": SMALL, "packages/spike/src/a.ts": SMALL };

/** The plain mistakes, one function for each rule: the same four functions with the mistake and without it. */
const mistakes = (made: boolean): string => `type Kind = "a" | "b";

export function label(kind: Kind): number {
  let found = 0;
  switch (kind) {
    case "a":
      found = 1;
      break;${made ? "" : '\n    case "b":\n      found = 2;\n      break;'}
  }
  return found;
}

export function kept(values: readonly number[]): unknown[] {
  return values.map((value) => {
    ${made ? "if (value > 1) return value;" : "return value > 1 ? value : 0;"}
  });
}

export function firstLarge(values: readonly number[]): number {
  for (const value of values) {
    ${made ? "" : "if (value > 1) "}return value;
  }
  return 0;
}

export function countDown(value: number): number {
  let left = value;
  let total = 0;
  while (left > 0) {
    total += 1;
${made ? "" : "    left -= 1;\n"}  }
  return total;
}
`;

const ENTRY = `${KERNEL_SOURCE}/cli/main.ts`;
const UNUSED = { gate: "unused code", args: [], settings: ["knip.json", "pnpm-workspace.yaml"], links: ["node_modules"] } as const;
const KERNEL_MANIFEST = { name: "fixture-kernel", private: true, type: "module", bin: "src/cli/main.ts" };
const KERNEL_WITH_YAML = `${JSON.stringify({ ...KERNEL_MANIFEST, dependencies: { yaml: "*" } })}\n`;
const UNUSED_FILES = {
  "package.json": MANIFEST,
  "packages/kernel/package.json": `${JSON.stringify(KERNEL_MANIFEST)}\n`,
  ".knip-suppressions.json": NO_SUPPRESSIONS,
  [ENTRY]: 'import { left } from "../left.ts";\n\nconsole.log(left());\n',
};

/** The defects that `pnpm lint` and `pnpm unused` refuse (REQ-067), found by the commands and the settings of the current folder. */
function codeQualityCanaries(): Canary[] {
  const { scripts } = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8")) as { scripts: Record<string, string> };
  const check = `PATH="$PWD/node_modules/.bin:$PATH" ${scripts["unused"] ?? "false"}`;
  return [
    { ...LINT, fixture: "lint-good", files: { ...LINT_FILES, [AREA]: `${sum("alone", COPIED)}\n${mistakes(false)}` }, exit: 0 },
    {
      ...LINT,
      fixture: "lint-bad-complex-long-copied",
      files: {
        ...LINT_FILES,
        [AREA]: [
          sum("complex", steps(25, (step) => `if (value === ${String(step)}) total += 1;`)),
          sum("long", steps(97, () => "total += 1;")),
          sum("copied", COPIED),
        ].join("\n"),
        [`${KERNEL_SOURCE}/other.ts`]: sum("other", COPIED),
      },
      exit: "non-zero",
      output: ["has a complexity of 26", "has too many lines (101)", "copies are not in .jscpd-baseline.json"],
    },
    {
      ...LINT,
      fixture: "lint-bad-plain-mistakes",
      files: { ...LINT_FILES, [AREA]: mistakes(true) },
      exit: "non-zero",
      output: ["switch-exhaustiveness-check", "array-callback-return", "no-unreachable-loop", "no-unmodified-loop-condition"],
    },
    {
      ...UNUSED,
      check,
      fixture: "unused-good",
      files: {
        ...UNUSED_FILES,
        "packages/kernel/package.json": KERNEL_WITH_YAML,
        [`${KERNEL_SOURCE}/left.ts`]:
          'import { stringify } from "yaml";\nimport type { Size } from "./size.ts";\n\nconst size: Size = { value: 1 };\nexport const left = (): string => stringify(size);\n',
        [`${KERNEL_SOURCE}/size.ts`]: "export interface Size {\n  readonly value: number;\n}\n",
      },
      exit: 0,
    },
    {
      ...UNUSED,
      check,
      fixture: "unused-bad-export-cycle",
      files: {
        ...UNUSED_FILES,
        [`${KERNEL_SOURCE}/left.ts`]: 'import { right } from "./right.ts";\n\nexport const left = (): number => right(0);\nexport const neverUsed = 1;\n',
        [`${KERNEL_SOURCE}/right.ts`]: 'import { left } from "./left.ts";\n\nexport const right = (value: number): number => (value > 0 ? left() : value);\n',
      },
      exit: "non-zero",
      output: ["neverUsed", "Circular dependencies (1)"],
    },
    {
      ...UNUSED,
      check,
      fixture: "unused-bad-file-type-dependency",
      files: {
        ...UNUSED_FILES,
        "packages/kernel/package.json": KERNEL_WITH_YAML,
        [`${KERNEL_SOURCE}/left.ts`]: "export interface NeverNamed {\n  readonly value: number;\n}\n\nexport const left = (): number => 1;\n",
        [`${KERNEL_SOURCE}/size.ts`]: "console.log(1);\n",
      },
      exit: "non-zero",
      output: ["Unused files (1)", "Unused dependencies (1)", "Unused exported types (1)"],
    },
  ];
}

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const fixturesDir = join(scriptsDir, "canaries", "fixtures", "gates");
const kernelEntry = resolve(process.env["FX_CANARY_KERNEL"] ?? join(scriptsDir, "..", "packages", "kernel", "src", "cli", "main.ts"));

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** True when the stdout is JSON whose `problems` hold an entry with the code. */
function hasProblem(stdout: string, code: string): boolean {
  let data: unknown;
  try {
    data = JSON.parse(stdout);
  } catch {
    return false;
  }
  if (!isRecord(data) || !Array.isArray(data["problems"])) return false;
  return data["problems"].some((entry: unknown) => isRecord(entry) && entry["code"] === code);
}

/** A canary that was not run: the reason, to print after `skip`. */
interface Skipped {
  readonly skipped: string;
}

/**
 * True when the gate refused to start because this machine has no macOS sandbox (REQ-037 preflight).
 * Only off macOS: on darwin that output is a real failure, never a skip.
 */
function sandboxMissing(stdout: string): boolean {
  return process.platform !== "darwin" && hasProblem(stdout, "ENGINE_SANDBOX_UNAVAILABLE");
}

/** The reason the canary fails, or undefined when it is ok. */
function judge(canary: Canary, code: number | null, stdout: string): string | undefined {
  const ok = canary.exit === "non-zero" ? code !== 0 : code === canary.exit;
  if (!ok) return `exit ${String(code)}, expected ${String(canary.exit)}`;
  if (canary.problem !== undefined && !hasProblem(stdout, canary.problem)) return `no ${canary.problem} in the output`;
  return undefined;
}

/** The kernel's command temporary root (story/sandbox.ts), repeated here: a copy of `scripts/` in another folder cannot import the kernel. */
function tempRoot(): string {
  const tmp = realpathSync(tmpdir());
  if (process.platform === "linux") return `${tmp}/`.startsWith(`${realpathSync(homedir())}/`) ? "/tmp" : tmp;
  return `${tmp}/`.startsWith("/private/var/folders/") ? "/private/tmp" : tmp;
}

interface Ended {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Waits for the end of a child; one that cannot start has the status null, as a killed one. */
function ended(child: ChildProcessByStdio<null, Readable, Readable>): Promise<Ended> {
  return new Promise((done) => {
    const text = { stdout: "", stderr: "" };
    for (const name of ["stdout", "stderr"] as const) child[name].setEncoding("utf8").on("data", (part: string) => (text[name] += part));
    child.on("error", (error) => {
      done({ status: null, stdout: text.stdout, stderr: error.message });
    });
    child.on("close", (status) => {
      done({ status, ...text });
    });
  });
}

/**
 * Runs one `fx` child. The box guard (REQ-051/S-4) refuses project code on a computer that never accepted the risk, so the child
 * gets a valid record, named by FX_BOX_RISK_FILE, in a folder under the temporary root that is removed after the call.
 */
async function fx(args: readonly string[], cwd: string): Promise<Ended> {
  const root = tempRoot();
  const folder = mkdtempSync(join(root, "fx-gate-risk-"));
  try {
    const file = join(folder, "risk-accepted.json");
    writeFileSync(file, `${JSON.stringify({ format: 1, accepted_at: new Date().toISOString() })}\n`, { mode: 0o600 });
    chmodSync(file, 0o600);
    const env = { ...process.env, TMPDIR: root, FX_BOX_RISK_FILE: file };
    return await ended(spawn("node", [kernelEntry, "--json", ...args], { cwd, env, stdio: ["ignore", "pipe", "pipe"] }));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

async function runCanary(canary: Canary): Promise<string | Skipped | undefined> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "fx-gate-canary-")));
  try {
    if (canary.check !== undefined) {
      for (const [path, text] of Object.entries(canary.files ?? {})) {
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        writeFileSync(join(dir, path), text);
      }
      for (const path of canary.settings ?? []) {
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        copyFileSync(join(process.cwd(), path), join(dir, path));
      }
      for (const path of canary.links ?? ["scripts"]) symlinkSync(realpathSync(join(process.cwd(), path)), join(dir, path));
      // Accepted risk: a shell runs text read from files. Most commands are those of the repository's own profiles and
      // package.json; a few are constants of this script. This call does NOT run in the command sandbox, as a request check does:
      // the commands run with the rights of the caller, on fixtures in a temporary folder. `fx check sast` does not report this
      // line, so it has no entry in sast-baseline.yaml.
      // ESLint turns on the compile cache of Node, which would stay in the temporary folder.
      const env = { ...process.env, NODE_DISABLE_COMPILE_CACHE: "1" };
      const child = await ended(spawn("sh", ["-c", canary.check], { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"] }));
      const missing = (canary.output ?? []).find((text) => !`${child.stdout}${child.stderr}`.includes(text));
      return judge(canary, child.status, child.stdout) ?? (missing === undefined ? undefined : `no "${missing}" in the output`);
    }
    const fixture = join(fixturesDir, canary.fixture);
    if (!existsSync(fixture)) return `fixture folder missing: ${canary.fixture}`;
    cpSync(fixture, dir, { recursive: true });
    for (const args of canary.before ?? []) {
      const step = await fx(args, dir);
      if (step.status !== 0 && sandboxMissing(step.stdout)) return { skipped: "no macOS sandbox on this machine" };
      if (step.status !== 0) return `before ${args.join(" ")} exited ${String(step.status)}`;
    }
    const child = await fx(canary.args, dir);
    if (sandboxMissing(child.stdout)) return { skipped: "no macOS sandbox on this machine" };
    return judge(canary, child.status, child.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

interface Profile {
  readonly test_checks?: readonly { readonly id: string; readonly check: string }[];
}

/** The canaries of the test checks of every profile under `.factory/profiles/` of the current folder. */
function testCheckCanaries(): Canary[] {
  const profiles = join(process.cwd(), ".factory", "profiles");
  if (!existsSync(profiles)) return [];
  const { parse } = createRequire(join(process.cwd(), "package.json"))("yaml") as { parse: (text: string) => unknown };
  const canaries: Canary[] = [];
  for (const name of readdirSync(profiles).filter((file) => file.endsWith(".yaml"))) {
    const profile = parse(readFileSync(join(profiles, name), "utf8")) as Profile | null;
    for (const { id, check } of profile?.test_checks ?? []) {
      const gate = `test check ${id}`;
      canaries.push({ gate, fixture: "test-checks-good", args: [], check, files: { [TEST_FILE]: GOOD_TEST }, exit: 0 });
      canaries.push({ gate, fixture: "test-checks-bad-skip", args: [], check, files: { [TEST_FILE]: BAD_TEST }, exit: "non-zero" });
    }
  }
  return canaries;
}

/** The gates that must have a good and a bad canary. */
async function requiredGates(testChecks: readonly Canary[]): Promise<string[]> {
  const entry = pathToFileURL(join(process.cwd(), "packages", "kernel", "src", "gate", "required-items.ts")).href;
  const { stagesOf } = (await import(entry)) as { stagesOf: (target: string) => readonly string[] };
  const gates = [...stagesOf("REQ-001/S-1").map((stage) => `gate ${stage}`), "spec check", "check coverage"];
  for (const canary of testChecks) if (!gates.includes(canary.gate)) gates.push(canary.gate);
  return gates;
}

const all = [...CANARIES, ...testCheckCanaries(), ...codeQualityCanaries()];
let failed = 0;
for (const gate of await requiredGates(all.filter((canary) => canary.check !== undefined))) {
  const own = all.filter((canary) => canary.gate === gate);
  if (!own.some((canary) => canary.exit === 0)) {
    failed += 1;
    console.log(`FAIL  ${gate}: no good canary`);
  }
  if (!own.some((canary) => canary.exit !== 0)) {
    failed += 1;
    console.log(`FAIL  ${gate}: no bad canary`);
  }
}
// Each canary has its own folder, so some run side by side; the lines keep the order of the table.
const SIDE_BY_SIDE = 4;
const reasons: (string | Skipped | undefined)[] = [];
const waiting = all.entries();
await Promise.all(
  Array.from({ length: SIDE_BY_SIDE }, async () => {
    for (const [index, canary] of waiting) reasons[index] = await runCanary(canary);
  }),
);
for (const [index, canary] of all.entries()) {
  const reason = reasons[index];
  if (typeof reason === "object") console.log(`skip  ${canary.gate}: ${canary.fixture} (${reason.skipped})`);
  else if (reason === undefined) console.log(`ok    ${canary.gate}: ${canary.fixture}`);
  else {
    failed += 1;
    console.log(`FAIL  ${canary.gate}: ${canary.fixture} (${reason})`);
  }
}
console.log("");
if (failed === 0) console.log("All gate canaries passed.");
else {
  console.log(`${String(failed)} gate canary check(s) failed.`);
  process.exitCode = 1;
}
