import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { effectiveContextConfig } from "../../../src/story/context-config.ts";
import type { StepRecord } from "../../../src/story/steps.ts";
import { repoRoot, run, type RunResult } from "../../support/temp-workspace.ts";

const MAIN = join(repoRoot, "packages", "kernel", "src", "cli", "main.ts");

function atOf(i: number): string {
  return new Date(Date.UTC(2026, 11, 7, 10, 0, 0) + i * 60_000).toISOString();
}

function runIdOf(i: number): string {
  return `run-20261207T100000000Z-${String(i).padStart(4, "0")}`;
}

/** One of 50 run records: the first 10 peak at 80000 (they reach a watch of 35 % or less of 150000), the others at 20000. */
function record(i: number): string {
  const peak = i < 10 ? 80000 : 20000;
  const tokens = { input: 1000, cache_write_5m: 0, cache_write_1h: 0, cache_read: 1000, output: 0 };
  return JSON.stringify({
    run_id: runIdOf(i),
    at: atOf(i),
    level: "L2",
    target: "REQ-010/S-1",
    step: "green",
    agent: "developer",
    attempt: 1,
    engine: "claude-code",
    engine_version: "2.1.307",
    models: { m: tokens },
    tokens,
    duration_ms: 1000,
    turns: 2,
    cost_reported: 0.1,
    cost_computed: 0.1,
    status: "success",
    raw_ref: ".factory/state/raw/a.jsonl",
    context: { window: 200000, turns: 2, peak, peak_turn: 2, drops: 0, compact_events: 0, series: [8000, peak], series_step: 1 },
  });
}

const RUNS = Array.from({ length: 50 }, (_, i) => record(i));
const FIRST_STEP = JSON.stringify({ at: atOf(0), level: "L2", target: "REQ-010/S-1", step: "started" });
const RESTARTS = Array.from({ length: 16 }, (_, i) =>
  JSON.stringify({ at: atOf(i), level: "L2", target: "REQ-010/S-1", step: "context_restart", agent: "developer", agent_step: "green", run_id: runIdOf(i) }),
);
const PRICING = "format: 1\nmodels:\n  m:\n    input: 3\n    cache_write_5m: 2\n    cache_write_1h: 4\n    cache_read: 1\n    output: 0\n";
const PROJECT = "format: 1\nproject:\n  id: demo\n  autonomy_level: L2\ncomponents:\n  kernel: {}\n";
const TUNED_PROJECT = PROJECT + "context:\n  mode: enforce\n  watch: 20\n";

async function withRepo<T>(project: string, steps: readonly string[], fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "fx-context-tune-"));
  try {
    await mkdir(join(dir, ".factory", "state"), { recursive: true });
    await mkdir(join(dir, ".factory", "pricing"), { recursive: true });
    await writeFile(join(dir, ".factory", "project.yaml"), project);
    await writeFile(join(dir, ".factory", "pricing", "2026-12.yaml"), PRICING);
    await writeFile(join(dir, ".factory", "state", "runs.jsonl"), RUNS.map((line) => line + "\n").join(""));
    await writeFile(join(dir, ".factory", "state", "steps.jsonl"), steps.map((line) => line + "\n").join(""));
    const init = await run("git", ["init", "-q"], dir);
    expect(init.code, init.stderr).toBe(0);
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function fx(args: readonly string[], cwd: string): Promise<RunResult> {
  return run(process.execPath, [MAIN, ...args], cwd);
}

function stepsPath(dir: string): string {
  return join(dir, ".factory", "state", "steps.jsonl");
}

const ALERTS = ["enforce_recommended", "restarts_too_frequent", "window_too_small", "out_of_bounds"];

interface TuneJson {
  readonly before: { readonly watch: number };
  readonly after: { readonly watch: number };
  readonly reasons: readonly string[];
  readonly alerts: readonly unknown[];
}

describe("REQ-035/S-7 the fx context tune command", () => {
  it("REQ-035/S-7/AC-6 prints the before, the after and the reason, and writes nothing", async () => {
    await withRepo(PROJECT, [FIRST_STEP], async (dir) => {
      const before = await readFile(stepsPath(dir));
      const result = await fx(["context", "tune"], dir);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain("watch");
      expect(result.stdout).toContain("35");
      expect(result.stdout).toContain("40");
      for (const alert of ALERTS) expect(result.stdout + result.stderr).not.toContain(alert);
      expect((await readFile(stepsPath(dir))).equals(before)).toBe(true);
    });
  });

  it("REQ-035/S-7/AC-6 --json prints one document with before, after, reasons and alerts", async () => {
    await withRepo(PROJECT, [FIRST_STEP], async (dir) => {
      const before = await readFile(stepsPath(dir));
      const result = await fx(["context", "tune", "--json"], dir);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const document = JSON.parse(result.stdout) as TuneJson;
      expect(document.before.watch).toBe(35);
      expect(document.after.watch).toBe(40);
      expect(document.reasons.length).toBeGreaterThan(0);
      expect(document.alerts).toEqual([]);
      expect((await readFile(stepsPath(dir))).equals(before)).toBe(true);
    });
  });

  it("REQ-035/S-7/AC-7 --apply appends the tuning and its alerts, the next run reads them, a second apply appends nothing", async () => {
    await withRepo(TUNED_PROJECT, [FIRST_STEP, ...RESTARTS], async (dir) => {
      const before = await readFile(stepsPath(dir), "utf8");
      const first = await fx(["context", "tune", "--apply"], dir);
      expect(first.code, first.stdout + first.stderr).toBe(0);
      const after = await readFile(stepsPath(dir), "utf8");
      expect(after.startsWith(before)).toBe(true);
      const added = after.slice(before.length).split("\n").filter((line: string) => line !== "").map((line: string) => JSON.parse(line) as StepRecord);
      expect(added).toHaveLength(3);
      const tuned = added.filter((item: StepRecord) => item.step === "context_tuned");
      expect(tuned).toHaveLength(1);
      const record = tuned[0];
      expect(record?.target).toBe("factory");
      expect(record?.level).toBe("L2");
      expect(Object.keys(record?.before ?? {}).sort()).toEqual(["handoff", "hard", "max_restarts", "mode", "watch", "working_window"]);
      expect(Object.keys(record?.after ?? {}).sort()).toEqual(["handoff", "hard", "max_restarts", "mode", "watch", "working_window"]);
      expect(record?.after?.["mode"]).toBe("measure");
      expect(Array.isArray(record?.reasons)).toBe(true);
      const alerts = added.filter((item: StepRecord) => item.step === "context_alert");
      expect(alerts.map((item: StepRecord) => item.alert).sort()).toEqual(["out_of_bounds", "restarts_too_frequent"]);
      for (const item of alerts) expect(item.target).toBe("factory");
      expect(new Set(added.map((item: StepRecord) => item.at)).size).toBe(1);

      const lines = after.split("\n").filter((line: string) => line !== "").map((line: string) => JSON.parse(line) as StepRecord);
      const effective = effectiveContextConfig(TUNED_PROJECT, lines);
      expect(effective.config).toEqual(record?.after);
      expect(effective.config.mode).toBe("measure");

      const second = await fx(["context", "tune", "--apply"], dir);
      expect(second.code, second.stdout + second.stderr).toBe(0);
      expect(await readFile(stepsPath(dir), "utf8")).toBe(after);
    });
  });
});
