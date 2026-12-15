/**
 * Gate canaries (REQ-038): runs each real gate command on a known-good and a known-bad fixture project,
 * and compares the real exit code (and, for a bad fixture, the problem code) with what the fixture expects.
 * Run from the repository root: `node scripts/gate-canaries.ts`.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

interface Canary {
  readonly gate: string;
  readonly fixture: string;
  readonly args: readonly string[];
  readonly exit: number;
  readonly problem?: string;
}

const CANARIES: readonly Canary[] = [
  { gate: "spec check", fixture: "spec-good", args: ["spec", "check"], exit: 0 },
  { gate: "spec check", fixture: "spec-bad-no-then", args: ["spec", "check"], exit: 1, problem: "AC_STRUCTURE" },
  { gate: "gate specs", fixture: "spec-good", args: ["gate", "specs", "REQ-001/S-1"], exit: 0 },
  { gate: "gate specs", fixture: "specs-bad-anchor", args: ["gate", "specs", "REQ-001/S-1"], exit: 1, problem: "ANCHOR_TARGET_MISSING" },
  { gate: "gate specs", fixture: "specs-bad-item", args: ["gate", "specs", "REQ-001/S-1"], exit: 1, problem: "CHECKLIST_ITEM_MISSING" },
  { gate: "check coverage", fixture: "spec-good", args: ["check", "coverage", "REQ-001"], exit: 0 },
  { gate: "check coverage", fixture: "coverage-bad-untested", args: ["check", "coverage", "REQ-001"], exit: 1, problem: "AC_UNTESTED" },
];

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

/** The reason the canary fails, or undefined when it is ok. */
function judge(canary: Canary, code: number | null, stdout: string): string | undefined {
  if (code !== canary.exit) return `exit ${String(code)}, expected ${String(canary.exit)}`;
  if (canary.problem !== undefined && !hasProblem(stdout, canary.problem)) return `no ${canary.problem} in the output`;
  return undefined;
}

function runCanary(canary: Canary): string | undefined {
  const dir = mkdtempSync(join(tmpdir(), "fx-gate-canary-"));
  try {
    const fixture = join(fixturesDir, canary.fixture);
    if (!existsSync(fixture)) return `fixture folder missing: ${canary.fixture}`;
    cpSync(fixture, dir, { recursive: true });
    const child = spawnSync("node", [kernelEntry, "--json", ...canary.args], { cwd: dir, env: process.env, encoding: "utf8" });
    return judge(canary, child.status, child.stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

let failed = 0;
for (const canary of CANARIES) {
  const reason = runCanary(canary);
  if (reason === undefined) console.log(`ok    ${canary.gate}: ${canary.fixture}`);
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
