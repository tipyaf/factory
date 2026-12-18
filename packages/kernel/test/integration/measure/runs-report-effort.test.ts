import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { repoRoot, run, type RunResult } from "../../support/temp-workspace.ts";

const MAIN = join(repoRoot, "packages", "kernel", "src", "cli", "main.ts");

const HIGH_AT = "2026-12-17T12:00:00.000Z";

function record(index: number, at: string, agent: string, target: string, effort: string | undefined, attempt: number): string {
  return JSON.stringify({
    run_id: `run-20261217T100000000Z-${String(index).padStart(4, "0")}`,
    at,
    level: "L1",
    target,
    step: agent === "reviewer" ? "review" : "green",
    agent,
    attempt,
    engine: "claude-code",
    engine_version: "2.1.307",
    models: {},
    requested_model: "claude-opus-5-5",
    ...(effort === undefined ? {} : { effort }),
    tokens: { input: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, output: 10 },
    duration_ms: 1000,
    turns: 1,
    cost_reported: 0.1,
    cost_computed: 0.1,
    status: "success",
    raw_ref: ".factory/state/raw/a.jsonl",
  });
}

const LINES = [
  record(1, "2026-12-17T10:00:00.000Z", "reviewer", "REQ-010/S-1", "medium", 1),
  record(2, "2026-12-17T11:00:00.000Z", "reviewer", "REQ-010/S-1", "medium", 2),
  record(3, "2026-12-17T09:00:00.000Z", "reviewer", "REQ-010/S-2", "medium", 1),
  record(4, HIGH_AT, "reviewer", "REQ-010/S-3", "high", 1),
  record(5, "2026-12-17T13:00:00.000Z", "reviewer", "REQ-010/S-4", undefined, 1),
  record(6, "2026-12-17T14:00:00.000Z", "developer", "REQ-010/S-1", "medium", 2),
];

async function withRuns<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "fx-report-effort-"));
  try {
    await mkdir(join(dir, ".factory", "state"), { recursive: true });
    await writeFile(join(dir, ".factory", "project.yaml"), "format: 1\ncomponents:\n  kernel: {}\n");
    await writeFile(join(dir, ".factory", "state", "runs.jsonl"), LINES.map((line) => line + "\n").join(""));
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function fx(args: readonly string[], cwd: string): Promise<RunResult> {
  return run(process.execPath, [MAIN, ...args], cwd);
}

function headers(stdout: string): string[] {
  return stdout.split("\n").filter((line) => line !== "" && !line.startsWith(" "));
}

describe("REQ-043/S-7 the fx runs report command by effort", () => {
  it("REQ-043/S-7/AC-3 --agent reviewer --by effort, then --since the high run", async () => {
    await withRuns(async (dir) => {
      const all = await fx(["runs", "report", "--agent", "reviewer", "--by", "effort"], dir);
      expect(all.code).toBe(0);
      expect(headers(all.stdout).map((line) => line.split(":")[0])).toEqual(["high", "medium", "none"]);
      expect(all.stdout).toContain("medium: 3 runs,");
      expect(all.stdout).toContain("  stories 2, runs after a refused attempt 1, per story 0.50\n");
      expect(all.stdout.split("\n").filter((line) => line === "  stories 1, runs after a refused attempt 0, per story 0.00")).toHaveLength(2);

      const since = await fx(["runs", "report", "--agent", "reviewer", "--by", "effort", "--since", HIGH_AT], dir);
      expect(since.code).toBe(0);
      expect(headers(since.stdout).map((line) => line.split(":")[0])).toEqual(["high", "none"]);
      expect(since.stdout).not.toContain("medium");
    });
  });

  it("REQ-043/S-7/AC-3 --agent without a value and an invalid --since are usage errors", async () => {
    await withRuns(async (dir) => {
      const noValue = await fx(["runs", "report", "--by", "effort", "--agent"], dir);
      expect(noValue.code).toBe(2);
      const usage = noValue.stdout + noValue.stderr;
      expect(usage).toContain("--agent <name>");
      expect(usage).toContain("--since <date>");
      expect(usage).toContain("effort");
      expect((await fx(["runs", "report", "--agent", "reviewer", "--since", "not-a-date"], dir)).code).toBe(2);
      expect((await fx(["runs", "report", "--agent", "reviewer", "--by", "effort", "--since", "Dec 18"], dir)).code).toBe(2);
      expect((await fx(["runs", "report", "--agent", "reviewer", "--by", "effort", "--since", "2026-02-30"], dir)).code).toBe(2);
    });
  });

  it("REQ-043/S-7/AC-3 this repository's reviewer runs at effort high", async () => {
    const project = parse(await readFile(join(repoRoot, ".factory", "project.yaml"), "utf8")) as { agents: { reviewer: { effort: string } } };
    expect(project.agents.reviewer.effort).toBe("high");
  });
});
