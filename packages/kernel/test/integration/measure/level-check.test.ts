import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot, run, type RunResult } from "../../support/temp-workspace.ts";

const MAIN = join(repoRoot, "packages", "kernel", "src", "cli", "main.ts");

function at(minute: number): string {
  return `2026-12-07T10:${String(minute).padStart(2, "0")}:00.000Z`;
}

function landed(target: string, minute: number, level = "L1"): string {
  return JSON.stringify({ at: at(minute), level, target, step: "landed" });
}

function build(target: string, minute: number, result: "pass" | "fail", level = "L1"): string {
  return JSON.stringify({ at: at(minute), level, stage: "build", target, result, problems: [], fingerprints: {}, overridden: false });
}

interface Records {
  readonly level: string;
  readonly steps?: readonly string[];
  readonly gates?: readonly string[];
  readonly overrides?: readonly string[];
}

/** A fresh project at `level`; a record file left undefined is not written. */
async function withProject<T>(records: Records, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "fx-level-"));
  try {
    await mkdir(join(dir, ".factory", "state"), { recursive: true });
    await writeFile(join(dir, ".factory", "project.yaml"), `format: 1\nproject:\n  id: demo\n  autonomy_level: ${records.level}\ncomponents:\n  kernel: {}\n`);
    for (const name of ["steps", "gates", "overrides"] as const) {
      const lines = records[name];
      if (lines !== undefined) await writeFile(join(dir, ".factory", "state", `${name}.jsonl`), lines.map((line) => line + "\n").join(""));
    }
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function fx(args: readonly string[], cwd: string): Promise<RunResult> {
  return run(process.execPath, [MAIN, ...args], cwd);
}

const A = "REQ-010/S-1";
const B = "REQ-010/S-2";

/** Two clean L1 landings: a passing build gate before each landing. */
const clean = {
  steps: [landed(A, 1), landed(B, 3)],
  gates: [build(A, 0, "pass"), build(B, 2, "pass")],
};

describe("REQ-012/S-2 the fx level check command", () => {
  it("REQ-012/S-2/AC-1 prints the counter, with a missing overrides file counted as empty", async () => {
    const result = await withProject({ level: "L1", ...clean }, (dir) => fx(["level", "check"], dir));
    expect(result.stdout).toContain("L1 → L2: 2/10");
    expect(result.stdout).toContain("not met");
    expect(result.stdout).not.toContain("bypass:");
    expect(result.code).toBe(0);
  });

  it("REQ-012/S-2/AC-1 a level without a promotion criterion says so", async () => {
    const result = await withProject({ level: "L2", ...clean, overrides: [] }, (dir) => fx(["level", "check"], dir));
    expect(result.stdout).toContain("L2: no promotion criterion computable yet");
    expect(result.stdout).not.toContain("→");
    expect(result.code).toBe(0);
  });

  it("REQ-012/S-2/AC-2 a bypass is an error in --json", async () => {
    const records = { level: "L1", steps: [landed(A, 1), landed(B, 3)], gates: [build(A, 0, "fail"), build(B, 2, "pass")], overrides: [] };
    const result = await withProject(records, (dir) => fx(["level", "check", "--json"], dir));
    const document = JSON.parse(result.stdout) as { bypasses: { target: string }[] };
    expect(document.bypasses.map((bypass) => bypass.target)).toEqual([A]);
    expect(result.code).toBe(1);
  });

  it("REQ-012/S-2/AC-2 a bypass is printed with its landing time", async () => {
    const records = { level: "L1", steps: [landed(A, 1)], gates: [build(A, 0, "fail")] };
    const result = await withProject(records, (dir) => fx(["level", "check"], dir));
    expect(result.stdout).toContain(`bypass: ${A} landed at ${at(1)} without a passing build gate`);
    expect(result.code).toBe(1);
  });

  it("REQ-012/S-2/AC-2 no bypass exits 0 in --json", async () => {
    const result = await withProject({ level: "L1", ...clean }, (dir) => fx(["level", "check", "--json"], dir));
    const document = JSON.parse(result.stdout) as { bypasses: unknown[]; count: number };
    expect(document.bypasses).toEqual([]);
    expect(document.count).toBe(2);
    expect(result.code).toBe(0);
  });
});
