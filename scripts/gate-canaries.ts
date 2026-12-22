/**
 * Gate canaries (REQ-038): runs each real gate command on a known-good and a known-bad fixture project,
 * and compares the real exit code (and, for a bad fixture, the problem code) with what the fixture expects.
 * Run from the repository root: `node scripts/gate-canaries.ts`.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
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

/**
 * Runs one `fx` child. The box guard (REQ-051/S-4) refuses project code on a computer that never accepted the risk, so the child
 * gets a valid record, named by FX_BOX_RISK_FILE, in a folder under the temporary root that is removed after the call.
 */
function fx(args: readonly string[], cwd: string) {
  const root = tempRoot();
  const folder = mkdtempSync(join(root, "fx-gate-risk-"));
  try {
    const file = join(folder, "risk-accepted.json");
    writeFileSync(file, `${JSON.stringify({ format: 1, accepted_at: new Date().toISOString() })}\n`, { mode: 0o600 });
    chmodSync(file, 0o600);
    return spawnSync("node", [kernelEntry, "--json", ...args], { cwd, env: { ...process.env, TMPDIR: root, FX_BOX_RISK_FILE: file }, encoding: "utf8" });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function runCanary(canary: Canary): string | Skipped | undefined {
  const dir = mkdtempSync(join(tmpdir(), "fx-gate-canary-"));
  try {
    if (canary.check !== undefined) {
      for (const [path, text] of Object.entries(canary.files ?? {})) {
        mkdirSync(dirname(join(dir, path)), { recursive: true });
        writeFileSync(join(dir, path), text);
      }
      symlinkSync(realpathSync(join(process.cwd(), "scripts")), join(dir, "scripts"));
      const child = spawnSync("sh", ["-c", canary.check], { cwd: dir, env: process.env, encoding: "utf8" });
      return judge(canary, child.status, child.stdout);
    }
    const fixture = join(fixturesDir, canary.fixture);
    if (!existsSync(fixture)) return `fixture folder missing: ${canary.fixture}`;
    cpSync(fixture, dir, { recursive: true });
    for (const args of canary.before ?? []) {
      const step = fx(args, dir);
      if (step.status !== 0 && sandboxMissing(step.stdout)) return { skipped: "no macOS sandbox on this machine" };
      if (step.status !== 0) return `before ${args.join(" ")} exited ${String(step.status)}`;
    }
    const child = fx(canary.args, dir);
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

const all = [...CANARIES, ...testCheckCanaries()];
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
for (const canary of all) {
  const reason = runCanary(canary);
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
