import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot, run, type RunResult } from "../../support/temp-workspace.ts";

const MAIN = join(repoRoot, "packages", "kernel", "src", "cli", "main.ts");
const USAGE = "usage: fx context report [--by agent|step|request|target] [--target <id>] [--json]\n";

function record(agent: string, step: string, target: string, peak: number | null, cost: number): string {
  const context = peak === null ? {} : { context: { window: 200000, turns: 2, peak, peak_turn: 2, drops: 0, compact_events: 0, series: [30000, peak], series_step: 1 } };
  return JSON.stringify({
    run_id: "run-20261207T100000000Z-0000",
    at: "2026-12-07T10:00:00.000Z",
    level: "L0",
    target,
    step,
    agent,
    attempt: 1,
    engine: "claude-code",
    engine_version: "2.1.307",
    models: { m: { input: 1000, cache_write_5m: 0, cache_write_1h: 0, cache_read: 1000, output: 0 } },
    tokens: { input: 1000, cache_write_5m: 0, cache_write_1h: 0, cache_read: 1000, output: 0 },
    duration_ms: 1000,
    turns: 2,
    cost_reported: cost,
    cost_computed: cost,
    status: "success",
    raw_ref: ".factory/state/raw/a.jsonl",
    ...context,
  });
}

const RUNS = [
  record("developer", "green", "REQ-020/S-1", 90000, 0.5),
  record("developer", "green", "REQ-020/S-2", null, 0.25),
  record("reviewer", "review", "REQ-020/S-1", 70000, 0),
  record("reviewer", "review", "REQ-021/S-1", 30000, 0.5),
  record("developer", "review", "REQ-021/S-1", null, 0.125),
];
const STEPS = [JSON.stringify({ at: "2026-12-07T10:00:00.000Z", level: "L0", target: "REQ-020/S-1", step: "context_restart", agent: "developer", agent_step: "green" })];
const PRICING = "format: 1\nmodels:\n  m:\n    input: 3\n    cache_write_5m: 2\n    cache_write_1h: 4\n    cache_read: 1\n    output: 0\n";

async function withRepo<T>(project: string, runs: readonly string[] | undefined, fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "fx-context-report-"));
  try {
    await mkdir(join(dir, ".factory", "state"), { recursive: true });
    await mkdir(join(dir, ".factory", "pricing"), { recursive: true });
    await writeFile(join(dir, ".factory", "project.yaml"), project);
    await writeFile(join(dir, ".factory", "pricing", "2026-12.yaml"), PRICING);
    if (runs !== undefined) {
      await writeFile(join(dir, ".factory", "state", "runs.jsonl"), runs.map((line) => line + "\n").join(""));
      await writeFile(join(dir, ".factory", "state", "steps.jsonl"), STEPS.map((line) => line + "\n").join(""));
    }
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function fx(args: readonly string[], cwd: string): Promise<RunResult> {
  return run(process.execPath, [MAIN, ...args], cwd);
}

const PROJECT = "format: 1\ncomponents:\n  kernel: {}\n";
const CLAMPED = PROJECT + "context:\n  watch: 20\n";

describe("REQ-035/S-6 the fx context report command", () => {
  it("REQ-035/S-6/AC-6 prints the configuration, one block per agent and the limits", async () => {
    await withRepo(CLAMPED, RUNS, async (dir) => {
      const result = await fx(["context", "report", "--by", "agent"], dir);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      for (const word of ["measure", "150000", "30", "55", "60", "developer", "reviewer", "estimate", "lower bound"]) expect(result.stdout).toContain(word);
      expect(result.stderr).toContain("CONTEXT_CONFIG_CLAMPED");
      expect(result.stderr).toContain("watch");
    });
  });

  it("REQ-035/S-6/AC-6 --json prints only the report, its config and its problems", async () => {
    await withRepo(CLAMPED, RUNS, async (dir) => {
      const result = await fx(["context", "report", "--by", "agent", "--json"], dir);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const report = JSON.parse(result.stdout) as { config: { watch: number }; problems: { code: string }[]; groups: { key: string }[] };
      expect(report.config.watch).toBe(30);
      expect(report.problems.map((item: { code: string }) => item.code)).toContain("CONTEXT_CONFIG_CLAMPED");
      expect(report.groups.map((item: { key: string }) => item.key)).toEqual(["developer", "reviewer"]);
    });
  });

  it("REQ-035/S-6/AC-7 an unknown value or a missing one is a usage error", async () => {
    await withRepo(PROJECT, RUNS, async (dir) => {
      for (const args of [["context", "report", "--by", "color"], ["context", "report", "--target"], ["context", "report", "--target", "--json"]]) {
        const result = await fx(args, dir);
        expect(result.stderr, args.join(" ")).toBe(USAGE);
        expect(result.stderr).not.toContain("unknown command");
        expect(result.code, args.join(" ")).toBe(2);
      }
    });
  });

  it("REQ-035/S-6/AC-7 a repository with no run record prints no runs recorded", async () => {
    await withRepo(PROJECT, undefined, async (dir) => {
      const result = await fx(["context", "report"], dir);
      expect(result.stdout).toBe("no runs recorded\n");
      expect(result.code).toBe(0);
    });
  });
});
