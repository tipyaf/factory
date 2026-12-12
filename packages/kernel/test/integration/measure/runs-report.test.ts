import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot, run, type RunResult } from "../../support/temp-workspace.ts";

const MAIN = join(repoRoot, "packages", "kernel", "src", "cli", "main.ts");

function record(agent: string, target: string, output: number, step = "green"): string {
  return JSON.stringify({
    run_id: `run-20261207T100000000Z-${String(output).padStart(4, "0")}`,
    at: "2026-12-07T10:00:00.000Z",
    level: "L0",
    target,
    step,
    agent,
    attempt: 1,
    engine: "claude-code",
    engine_version: "2.1.307",
    models: {},
    tokens: { input: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, output },
    duration_ms: 1000,
    turns: 1,
    cost_reported: 0.1,
    cost_computed: 0.1,
    status: "success",
    raw_ref: ".factory/state/raw/a.jsonl",
  });
}

async function withRuns<T>(lines: readonly string[] | undefined, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "fx-report-"));
  try {
    await mkdir(join(dir, ".factory", "state"), { recursive: true });
    await writeFile(join(dir, ".factory", "project.yaml"), "format: 1\ncomponents:\n  kernel: {}\n");
    if (lines !== undefined) await writeFile(join(dir, ".factory", "state", "runs.jsonl"), lines.map((line) => line + "\n").join(""));
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function fx(args: readonly string[], cwd: string): Promise<RunResult> {
  return run(process.execPath, [MAIN, ...args], cwd);
}

describe("REQ-005/S-4 the fx runs report command", () => {
  it("REQ-005/S-4/AC-1 totals and medians per agent", async () => {
    const lines = [record("developer", "REQ-010/S-1", 100), record("developer", "REQ-010/S-1", 300), record("developer", "REQ-010/S-2", 200), record("test-author", "REQ-010/S-1", 7)];
    await withRuns(lines, async (dir) => {
      const text = await fx(["runs", "report"], dir);
      expect(text.code).toBe(0);
      expect(text.stdout).toContain("developer: 3 runs, cost 0.3 USD");
      expect(text.stdout).toContain("  output: total 600, median 200\n");
      expect(text.stdout).toContain("test-author: 1 run,");
      const json = await fx(["--json", "runs", "report"], dir);
      const report = JSON.parse(json.stdout) as { by: string; groups: { key: string; runs: number; tokens: { total: { output: number } } }[] };
      expect(report.by).toBe("agent");
      expect(report.groups.map((group) => [group.key, group.runs, group.tokens.total.output])).toEqual([
        ["developer", 3, 600],
        ["test-author", 1, 7],
      ]);
    });
  });

  it("REQ-005/S-4/AC-2 --target keeps the runs of one request", async () => {
    const lines = [record("developer", "REQ-010/S-1", 1), record("developer", "REQ-010/S-2", 2), record("developer", "REQ-011/S-1", 4)];
    await withRuns(lines, async (dir) => {
      const result = await fx(["runs", "report", "--target", "REQ-010"], dir);
      expect(result.stdout).toContain("developer: 2 runs,");
      expect(result.stdout).toContain("  output: total 3, median 1.5\n");
      const byTarget = await fx(["runs", "report", "--by", "target"], dir);
      expect(byTarget.stdout.split("\n").filter((line) => !line.startsWith(" "))).toEqual([
        "REQ-010/S-1: 1 run, cost 0.1 USD, median duration 1000 ms, cache read share -",
        "REQ-010/S-2: 1 run, cost 0.1 USD, median duration 1000 ms, cache read share -",
        "REQ-011/S-1: 1 run, cost 0.1 USD, median duration 1000 ms, cache read share -",
        "",
      ]);
    });
  });

  it("REQ-005/S-4/AC-4 no runs, and usage errors", async () => {
    await withRuns(undefined, async (dir) => {
      expect(await fx(["runs", "report"], dir)).toMatchObject({ code: 0, stdout: "No runs.\n" });
      await writeFile(join(dir, ".factory", "state", "runs.jsonl"), "");
      expect(await fx(["runs", "report", "--target", "REQ-999"], dir)).toMatchObject({ code: 0, stdout: "No runs.\n" });
      for (const args of [["runs"], ["runs", "list"], ["runs", "report", "--by", "lot"], ["runs", "report", "--target"], ["runs", "report", "extra"]]) {
        expect((await fx(args, dir)).code, args.join(" ")).toBe(2);
      }
    });
  });
});

describe("REQ-016/S-5 the fx runs report command by step and by request", () => {
  it("REQ-016/S-5/AC-2 --by step --json groups the runs by step", async () => {
    const lines = [record("test-author", "REQ-010/S-1", 1, "red"), record("developer", "REQ-010/S-1", 2, "green"), record("test-author", "REQ-010/S-2", 3, "red")];
    await withRuns(lines, async (dir) => {
      const result = await fx(["--json", "runs", "report", "--by", "step"], dir);
      expect(result.code).toBe(0);
      const report = JSON.parse(result.stdout) as { by: string; groups: { key: string; runs: number }[] };
      expect(report.by).toBe("step");
      expect(report.groups.map((group) => [group.key, group.runs])).toEqual([
        ["green", 1],
        ["red", 2],
      ]);
    });
  });

  it("REQ-016/S-5/AC-2 --by request prints one group per request", async () => {
    const lines = [record("developer", "REQ-010/S-1", 1), record("developer", "REQ-010/S-2", 2), record("developer", "REQ-011/S-1", 4)];
    await withRuns(lines, async (dir) => {
      const result = await fx(["runs", "report", "--by", "request"], dir);
      expect(result.code).toBe(0);
      expect(result.stdout.split("\n").filter((line) => !line.startsWith(" "))).toEqual([
        "REQ-010: 2 runs, cost 0.2 USD, median duration 1000 ms, cache read share -",
        "REQ-011: 1 run, cost 0.1 USD, median duration 1000 ms, cache read share -",
        "",
      ]);
    });
  });
});
