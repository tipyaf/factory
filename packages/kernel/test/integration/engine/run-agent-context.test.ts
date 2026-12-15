import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runAgentOnce } from "../../../src/engine/claude-code-run.ts";
import { runAgentWithRetry } from "../../../src/loop/agent.ts";
import { checkCostCaps } from "../../../src/measure/caps.ts";
import { readRunRecords } from "../../../src/state/runs.ts";
import { DEFAULT_CONTEXT } from "../../../src/story/context-config.ts";
import { fakeClaude, jsonLines, TARGET, withStoryRepo, type FakeRun, type StreamLine } from "../../support/story-repo.ts";

const INPUT = {
  agent: "test-author",
  playbook: "You write tests.",
  prompt: "Write the tests.",
  writablePaths: ["packages/kernel/test/**"],
  readOnlyPaths: [],
  target: TARGET,
  step: "red",
  attempt: 1,
};

const ENFORCE = { ...DEFAULT_CONTEXT, mode: "enforce" as const };
const MEASURE = { ...DEFAULT_CONTEXT, mode: "measure" as const };

/** A pricing table that prices the fake's model. */
const PRICED = {
  ".factory/pricing/2026-01.yaml": "format: 1\nmodels:\n  claude-opus-5-5: { input: 4, cache_write_5m: 5, cache_write_1h: 8, cache_read: 0.2, output: 20 }\n",
};

const ENV_KEYS = ["FX_CLAUDE_BIN", "FX_FAKE_CLAUDE", "FX_CONTEXT_KILL_GRACE_MS"];
const saved = { ...process.env };

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) Reflect.deleteProperty(process.env, key);
    else process.env[key] = saved[key];
  }
});

const INIT = JSON.stringify({ type: "system", subtype: "init", session_id: "s-1", model: "claude-opus-5-5", claude_code_version: "2.1.307", tools: [] });

function turn(id: string, size: number, tool: string | null): string {
  const content = tool === null ? [{ type: "text", text: "done" }] : [{ type: "tool_use", id: tool, name: "Bash", input: { command: "ls" } }];
  const usage = {
    input_tokens: 2,
    cache_creation_input_tokens: 1000,
    cache_read_input_tokens: size - 1002,
    cache_creation: { ephemeral_5m_input_tokens: 1000, ephemeral_1h_input_tokens: 0 },
    output_tokens: 10,
  };
  return JSON.stringify({ type: "assistant", message: { id, model: "claude-opus-5-5", role: "assistant", content, usage, stop_reason: null }, parent_tool_use_id: null, session_id: "s-1" });
}

function result(tool: string): string {
  return JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: tool, content: "ok" }] }, parent_tool_use_id: null, session_id: "s-1" });
}

const RESULT = JSON.stringify({
  type: "result",
  subtype: "success",
  is_error: false,
  duration_ms: 1500,
  num_turns: 3,
  total_cost_usd: 0.5,
  session_id: "s-1",
  usage: { cache_creation: { ephemeral_5m_input_tokens: 3000, ephemeral_1h_input_tokens: 0 } },
  modelUsage: { "claude-opus-5-5": { inputTokens: 6, outputTokens: 30, cacheReadInputTokens: 247994, cacheCreationInputTokens: 3000, contextWindow: 200000 } },
});

const TURN_3 = turn("m3", 96000, "t3");
const RESULT_2 = result("t2");

/** Three turns of growing context, each followed by its tool result, 300 ms apart; the second is in the hard band. */
const THREE_TURNS: readonly StreamLine[] = [
  { line: INIT },
  { line: turn("m1", 60000, "t1"), delayMs: 300 },
  { line: result("t1") },
  { line: turn("m2", 95000, "t2"), delayMs: 300 },
  { line: RESULT_2 },
  { line: TURN_3, delayMs: 300 },
  { line: result("t3") },
  { line: RESULT, delayMs: 300 },
];

type LogEntry = Record<string, unknown>;

function indexOfWrote(log: readonly LogEntry[], line: string): number {
  return log.findIndex((entry: LogEntry) => entry["wrote"] === line);
}

function indexOfSignal(log: readonly LogEntry[]): number {
  return log.findIndex((entry: LogEntry) => entry["signal"] === "SIGTERM");
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function goneBy(pid: number, deadline: number): Promise<boolean> {
  while (alive(pid) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
  return !alive(pid);
}

async function expectStoppedAtTurnTwo(root: string, result: Record<string, unknown>): Promise<void> {
  expect(result).toMatchObject({ ok: true, status: "incomplete", stoppedFor: "context", stop: { turn: 2, size: 95000, band: "hard", final: false }, alerts: ["hard_band"] });
  const runs = await jsonLines(root, ".factory/state/runs.jsonl");
  expect(runs).toHaveLength(1);
  expect(runs[0]?.["run_id"]).toBe(result["runId"]);
  expect(runs[0]?.["context"]).toMatchObject({ stopped: true, turns: 2 });
  const cost = Number(runs[0]?.["cost_computed"]);
  expect(cost).toBeGreaterThan(0);
  expect(checkCostCaps(await readRunRecords(root), TARGET, { story: null, request: null, problems: [] }).story).toBeCloseTo(cost, 6);
}

async function useFake(root: string, runs: readonly FakeRun[]): Promise<() => Promise<LogEntry[]>> {
  const fake = await fakeClaude(join(root, "..", "fake"), runs);
  Object.assign(process.env, fake.env);
  return () => fake.calls();
}

/**
 * The launch arguments with the `hiddenPaths()` list left out of the `--settings` JSON. That list is read again from
 * /private/tmp on every launch, so a folder created between two launches changes it; everything else must stay equal.
 */
function withoutHiddenList(args: unknown, root: string): unknown {
  if (!Array.isArray(args)) return args;
  const keep = (entries: unknown): unknown => (Array.isArray(entries) ? entries.filter((entry) => typeof entry !== "string" || !entry.startsWith("/private/tmp/") || entry === root) : entries);
  const list: readonly unknown[] = args;
  return list.map((arg, index): unknown => {
    if (list[index - 1] !== "--settings" || typeof arg !== "string") return arg;
    const settings = JSON.parse(arg) as { sandbox?: { filesystem?: Record<string, unknown> } };
    const filesystem = settings.sandbox?.filesystem;
    if (filesystem !== undefined) {
      filesystem["denyRead"] = keep(filesystem["denyRead"]);
      filesystem["denyWrite"] = keep(filesystem["denyWrite"]);
    }
    return settings;
  });
}

describe("REQ-035/S-4 the engine ends a run at a safe point and still prices it", () => {
  it("REQ-035/S-4/AC-4 in enforce mode the run is ended after the tool result and still recorded", async () => {
    await withStoryRepo(async ({ root }) => {
      const calls = await useFake(root, [{ stream: THREE_TURNS, onTerm: [RESULT] }]);
      const result: Record<string, unknown> = await runAgentOnce({ ...INPUT, root, workdir: root, context: ENFORCE, restarts: 0 });
      const log = await calls();
      expect(indexOfSignal(log)).toBeGreaterThan(indexOfWrote(log, RESULT_2));
      expect(indexOfWrote(log, RESULT_2)).toBeGreaterThan(-1);
      expect(indexOfWrote(log, TURN_3)).toBe(-1);
      await expectStoppedAtTurnTwo(root, result);
    }, PRICED);
  });

  it("REQ-035/S-4/AC-4 a result event written after the signal is ignored by the output and the record", async () => {
    await withStoryRepo(async ({ root }) => {
      await useFake(root, [{ stream: THREE_TURNS, onTerm: [RESULT] }]);
      const outcome = await runAgentOnce({ ...INPUT, root, workdir: root, context: ENFORCE, restarts: 0 });
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) return;
      expect(outcome.stoppedFor).toBe("context");
      expect(outcome.output.problems.map((problem) => problem.code)).toContain("MEASURE_NO_RESULT");
      const [run] = await jsonLines(root, ".factory/state/runs.jsonl");
      expect(run?.["turns"]).not.toBe(3);
      expect(run?.["duration_ms"]).not.toBe(1500);
      expect(run?.["context"]).toMatchObject({ stopped: true, turns: 2 });
      expect((run?.["context"] as Record<string, unknown> | undefined)?.["window"]).not.toBe(200000);
    }, PRICED);
  });

  it("REQ-035/S-4/AC-8 the loop does not retry a run the engine stopped for its context", async () => {
    await withStoryRepo(async ({ root }) => {
      const calls = await useFake(root, [{ stream: THREE_TURNS, onTerm: [RESULT] }, { stream: THREE_TURNS, onTerm: [RESULT] }]);
      const outcome = await runAgentWithRetry({ ...INPUT, root, workdir: root, context: { ...ENFORCE, max_restarts: 0 }, restarts: 0 }, [0]);
      expect(outcome.ok).toBe(false);
      if (outcome.ok) return;
      expect(outcome.problems.map((problem) => problem.code)).toEqual(["CONTEXT_LIMIT_REACHED"]);
      expect(await jsonLines(root, ".factory/state/runs.jsonl")).toHaveLength(1);
      expect((await calls()).filter((entry: LogEntry) => "prompt" in entry)).toHaveLength(1);
    }, PRICED);
  });

  it("REQ-035/S-4/AC-5 the signal never comes between a tool call and its result", async () => {
    await withStoryRepo(async ({ root }) => {
      const late = result("t1");
      const stream: StreamLine[] = [{ line: INIT }, { line: turn("m1", 95000, "t1") }, { line: late, delayMs: 500 }, { line: turn("m2", 96000, null), delayMs: 300 }, { line: RESULT }];
      const calls = await useFake(root, [{ stream }]);
      const outcome: Record<string, unknown> = await runAgentOnce({ ...INPUT, root, workdir: root, context: ENFORCE, restarts: 0 });
      const log = await calls();
      expect(outcome["stoppedFor"]).toBe("context");
      expect(indexOfWrote(log, late)).toBeGreaterThan(-1);
      expect(indexOfSignal(log)).toBeGreaterThan(indexOfWrote(log, late));
    }, PRICED);
  });

  it("REQ-035/S-4/AC-5 inside a message, the signal comes after a result and no tool call is written after it", async () => {
    await withStoryRepo(async ({ root }) => {
      const first = result("t1");
      const stream: StreamLine[] = [
        { line: INIT },
        { line: turn("m", 95000, "t1") },
        { line: first, delayMs: 300 },
        { line: turn("m", 95000, "t2"), delayMs: 300 },
        { line: result("t2"), delayMs: 300 },
        { line: RESULT, delayMs: 300 },
      ];
      const calls = await useFake(root, [{ stream }]);
      await runAgentOnce({ ...INPUT, root, workdir: root, context: ENFORCE, restarts: 0 });
      const log = await calls();
      const signal = indexOfSignal(log);
      expect(signal).toBeGreaterThan(indexOfWrote(log, first));
      expect(indexOfWrote(log, first)).toBeGreaterThan(-1);
      const after = log.slice(signal + 1).filter((entry: LogEntry) => typeof entry["wrote"] === "string" && entry["wrote"].includes('"tool_use"'));
      expect(after).toEqual([]);
    }, PRICED);
  });

  it("REQ-035/S-4/AC-6 measure mode and no configuration change nothing a run does, and onStart comes before the child", async () => {
    await withStoryRepo(async ({ root }) => {
      const calls = await useFake(root, [{ stream: THREE_TURNS }]);
      const started: number[] = [];
      const hooks = { onStart: (): void => void started.push(Date.now()) };
      const measured: Record<string, unknown> = await runAgentOnce({ ...INPUT, root, workdir: root, context: MEASURE, restarts: 0 }, hooks);
      const plain: Record<string, unknown> = await runAgentOnce({ ...INPUT, root, workdir: root });
      for (const outcome of [measured, plain]) {
        expect(outcome).toMatchObject({ ok: true, status: "success" });
        expect("stoppedFor" in outcome).toBe(false);
      }
      expect(measured["alerts"]).toEqual(["hard_band"]);
      expect(plain["alerts"] ?? []).toEqual([]);
      const runs = await jsonLines(root, ".factory/state/runs.jsonl");
      expect(runs).toHaveLength(2);
      for (const run of runs) {
        const context = run["context"];
        expect(typeof context).toBe("object");
        expect(Object.keys(context ?? {})).not.toContain("stopped");
      }
      const log = await calls();
      expect(indexOfSignal(log)).toBe(-1);
      const runCalls = log.filter((entry: LogEntry) => "prompt" in entry);
      expect(runCalls).toHaveLength(2);
      expect(withoutHiddenList(runCalls[0]?.["args"], root)).toEqual(withoutHiddenList(runCalls[1]?.["args"], root));
      expect(started).toHaveLength(1);
      expect(started[0]).toBeLessThanOrEqual(Number(runCalls[0]?.["at"]));
    }, PRICED);
  });

  it("REQ-035/S-4/AC-6 onStart is not called when the story's cost cap is already reached", async () => {
    await withStoryRepo(async ({ root }) => {
      const calls = await useFake(root, [{ stream: THREE_TURNS }]);
      const project = await readFile(join(root, ".factory", "project.yaml"), "utf8");
      await writeFile(join(root, ".factory", "project.yaml"), `${project}cost_caps:\n  story: 1\n`);
      await mkdir(join(root, ".factory", "state"), { recursive: true });
      await writeFile(join(root, ".factory", "state", "runs.jsonl"), JSON.stringify({ run_id: "run-20260101T000000000Z-0000", target: TARGET, cost_computed: 2, cost_reported: null }) + "\n");
      let started = 0;
      const outcome: Record<string, unknown> = await runAgentOnce({ ...INPUT, root, workdir: root, context: MEASURE, restarts: 0 }, { onStart: () => void (started += 1) });
      expect(outcome["ok"]).toBe(false);
      expect(started).toBe(0);
      expect((await calls()).filter((entry: LogEntry) => "prompt" in entry)).toEqual([]);
    }, PRICED);
  });

  it("REQ-035/S-4/AC-7 a child that ignores the signal is killed with its processes after the grace", async () => {
    await withStoryRepo(async ({ root }) => {
      process.env["FX_CONTEXT_KILL_GRACE_MS"] = "200";
      const calls = await useFake(root, [{ stream: THREE_TURNS, ignoreTerm: true, child: ["sh", "-c", "trap '' TERM; sleep 30"], linger: 30000 }]);
      const result: Record<string, unknown> = await runAgentOnce({ ...INPUT, root, workdir: root, context: ENFORCE, restarts: 0 });
      const log = await calls();
      const signal = log.find((entry: LogEntry) => entry["signal"] === "SIGTERM");
      expect(signal).toBeDefined();
      const deadline = Number(signal?.["at"]) + 2000;
      const fakePid = Number(log.find((entry: LogEntry) => "prompt" in entry)?.["pid"]);
      const childPid = Number(log.find((entry: LogEntry) => "childPid" in entry)?.["childPid"]);
      try {
        expect(await goneBy(fakePid, deadline)).toBe(true);
        expect(await goneBy(childPid, deadline)).toBe(true);
      } finally {
        for (const pid of [fakePid, childPid]) if (Number.isInteger(pid) && alive(pid)) process.kill(pid, "SIGKILL");
      }
      expect(indexOfWrote(log, TURN_3)).toBe(-1);
      await expectStoppedAtTurnTwo(root, result);
    }, PRICED);
  });
});
