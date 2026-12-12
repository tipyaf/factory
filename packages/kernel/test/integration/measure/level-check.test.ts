import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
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
  readonly corrections?: readonly string[];
  /** Extra files of the project, by path relative to its root. */
  readonly files?: Readonly<Record<string, string>>;
}

/** A fresh project at `level`; a record file left undefined is not written. */
async function withProject<T>(records: Records, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "fx-level-"));
  try {
    await mkdir(join(dir, ".factory", "state"), { recursive: true });
    await writeFile(join(dir, ".factory", "project.yaml"), `format: 1\nproject:\n  id: demo\n  autonomy_level: ${records.level}\ncomponents:\n  kernel: {}\n`);
    for (const name of ["steps", "gates", "overrides", "corrections"] as const) {
      const lines = records[name];
      if (lines !== undefined) await writeFile(join(dir, ".factory", "state", `${name}.jsonl`), lines.map((line) => line + "\n").join(""));
    }
    for (const [path, text] of Object.entries(records.files ?? {})) {
      await mkdir(dirname(join(dir, path)), { recursive: true });
      await writeFile(join(dir, path), text);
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

function correction(target: string, minute: number, level = "L1"): string {
  return JSON.stringify({ at: at(minute), level, target, by: "Ada", reason: "fixture spelled apart by hand", cause: "kernel" });
}

function storyFile(id: string, kind?: string): string {
  return ["---", "format: 1", `id: ${id}`, "request: REQ-010", `title: Story ${id}`, "component: kernel", ...(kind === undefined ? [] : [`kind: ${kind}`]), "---", "## Behaviour", "Something.", ""].join("\n");
}

describe("REQ-020/S-6 fx level check with corrections and test-only stories", () => {
  it("REQ-020/S-6/AC-4 reads corrections.jsonl and the kind of each landed story", async () => {
    const records = {
      level: "L1",
      steps: [landed(A, 1), landed(B, 4)],
      gates: [build(A, 0, "pass"), build(B, 3, "pass")],
      corrections: [correction(A, 2)],
      files: {
        ".factory/requests/REQ-010/stories/S-1.md": storyFile("S-1"),
        ".factory/requests/REQ-010/stories/S-2.md": storyFile("S-2", "tests"),
      },
    };
    const result = await withProject(records, (dir) => fx(["level", "check"], dir));
    expect(result.stdout).toContain("L1 → L2: 0/10 consecutive stories without human correction — not met (1 test-only stories not counted)");
    expect(result.code).toBe(0);
  });

  it("REQ-020/S-6/AC-4 a missing story file counts as a code story", async () => {
    // S-2 has no story file: its landing after the correction of S-1 counts.
    const records = { level: "L1", ...clean, corrections: [correction(A, 2)], files: { ".factory/requests/REQ-010/stories/S-1.md": storyFile("S-1") } };
    const result = await withProject(records, (dir) => fx(["level", "check"], dir));
    expect(result.stdout).toContain("L1 → L2: 1/10 consecutive stories without human correction — not met\n");
    expect(result.stdout).not.toContain("test-only");
    expect(result.code).toBe(0);
  });
});
