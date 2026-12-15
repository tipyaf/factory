import { realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runAgent } from "../../../src/engine/claude-code.ts";
import { runAgentWithRetry } from "../../../src/loop/agent.ts";
import type { ContextConfig } from "../../../src/story/context-config.ts";
import { appendLine, fakeClaude, git, jsonLines, PROJECT_FILES, STEPS, TARGET, withStoryRepo, type FakeRun, type StoryRepo } from "../../support/story-repo.ts";

const PROMPT = "Do the task.\n";
const SEPARATOR = "\n\n---\n\n";

const INPUT = {
  agent: "test-author",
  playbook: "You write tests.",
  prompt: PROMPT,
  writablePaths: ["packages/kernel/test/**"],
  readOnlyPaths: [],
  target: TARGET,
  step: "red",
  attempt: 1,
};

/** A pricing table that prices the fake's model. */
const PRICING = "format: 1\nmodels:\n  claude-opus-5-5: { input: 4, cache_write_5m: 5, cache_write_1h: 8, cache_read: 0.2, output: 20 }\n";

/** The fixture project, its pricing, and `extra` appended to its `project.yaml`. */
function project(extra: string): Record<string, string> {
  return { ".factory/pricing/2026-01.yaml": PRICING, ".factory/project.yaml": `${PROJECT_FILES[".factory/project.yaml"] ?? ""}${extra}` };
}

const ENFORCE = "context:\n  mode: enforce\n";

const ENV_KEYS = ["FX_CLAUDE_BIN", "FX_FAKE_CLAUDE"];
const saved = { ...process.env };

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) Reflect.deleteProperty(process.env, key);
    else process.env[key] = saved[key];
  }
});

const INIT = JSON.stringify({ type: "system", subtype: "init", session_id: "s-1", model: "claude-opus-5-5", claude_code_version: "2.1.307", tools: [] });

function assistant(id: string, size: number, content: readonly Record<string, unknown>[]): string {
  const usage = {
    input_tokens: 2,
    cache_creation_input_tokens: 1000,
    cache_read_input_tokens: size - 1002,
    cache_creation: { ephemeral_5m_input_tokens: 1000, ephemeral_1h_input_tokens: 0 },
    output_tokens: 10,
  };
  return JSON.stringify({ type: "assistant", message: { id, model: "claude-opus-5-5", role: "assistant", content, usage, stop_reason: null }, parent_tool_use_id: null, session_id: "s-1" });
}

function bash(id: string, size: number, tool: string): string {
  return assistant(id, size, [{ type: "tool_use", id: tool, name: "Bash", input: { command: "ls" } }]);
}

function write(id: string, size: number, tool: string, path: string): string {
  return assistant(id, size, [{ type: "tool_use", id: tool, name: "Write", input: { file_path: path, content: "export {};\n" } }]);
}

function result(tool: string): string {
  return JSON.stringify({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: tool, content: "ok", is_error: false }] }, parent_tool_use_id: null, session_id: "s-1" });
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

/**
 * A run that writes `file` of `workdir` through a `Write` call (result accepted), then grows to `size` tokens at its
 * second turn, followed by a tool result (a safe point); left alone, it goes on to a third turn and ends normally.
 */
function growing(workdir: string, file: string, size: number, firstDelayMs = 300): FakeRun {
  return {
    stream: [
      { line: INIT },
      { line: write("m1", 60000, "w1", join(workdir, file)), delayMs: 100 },
      { line: result("w1") },
      { line: bash("m2", size, "t2"), delayMs: firstDelayMs },
      { line: result("t2") },
      { line: bash("m3", size + 1000, "t3"), delayMs: 300 },
      { line: result("t3") },
      { line: RESULT, delayMs: 300 },
    ],
    onTerm: [RESULT],
  };
}

/** A run that ends normally far below any band. */
const NORMAL: FakeRun = { stream: [{ line: INIT }, { line: assistant("n1", 20000, [{ type: "text", text: "done" }]), delayMs: 100 }, { line: RESULT }] };

/** A run that ends on an infrastructure failure: no result, a non-zero exit. */
const BROKEN: FakeRun = { stream: [{ line: INIT }], exit: 1 };

type Entry = Record<string, unknown>;

interface Fake {
  readonly calls: () => Promise<Entry[]>;
  readonly prompts: () => Promise<string[]>;
}

async function useFake(root: string, runs: readonly FakeRun[]): Promise<Fake> {
  const fake = await fakeClaude(join(root, "..", "fake"), runs);
  Object.assign(process.env, fake.env);
  return { calls: () => fake.calls(), prompts: () => fake.prompts() };
}

/** A story worktree of the fixture repository, with its real path, as `fx story start` makes it. */
async function storyWorktree(repo: StoryRepo): Promise<string> {
  const worktree = join(await realpath(repo.root), "..", "demo.worktrees", "REQ-010-S-1");
  await git(["worktree", "add", "-q", "-b", "fx/REQ-010/S-1", worktree], repo.root);
  return worktree;
}

async function contextSteps(root: string, step: string): Promise<Entry[]> {
  return (await jsonLines(root, STEPS)).filter((entry: Entry) => entry["step"] === step);
}

async function alerts(root: string, alert: string): Promise<Entry[]> {
  return (await contextSteps(root, "context_alert")).filter((entry: Entry) => entry["alert"] === alert);
}

function codes(outcome: Entry): unknown[] {
  const problems = outcome["problems"];
  return Array.isArray(problems) ? problems.map((item: unknown) => (item as Entry)["code"]) : [];
}

/** The body of the handoff section `heading` of a prompt, as lines. */
function section(prompt: string, heading: string): string[] {
  const start = prompt.indexOf(`## ${heading}\n`);
  if (start < 0) return [];
  const rest = prompt.slice(start + heading.length + 4);
  const end = rest.indexOf("\n## ");
  return (end < 0 ? rest : rest.slice(0, end)).split("\n");
}

function ms(at: unknown): number {
  return typeof at === "string" ? Date.parse(at) : Number(at);
}

/** The time of the first line of output of the `n`-th run (from 0) of the fake. */
function firstOutputAt(log: readonly Entry[], n: number): number {
  const starts = log.flatMap((entry: Entry, index: number) => ("prompt" in entry ? [index] : []));
  const from = starts[n] ?? log.length;
  return ms(log.slice(from).find((entry: Entry) => "wrote" in entry)?.["at"]);
}

async function expectMeasured(root: string, outcome: Entry, runs: number): Promise<void> {
  expect(outcome).toMatchObject({ ok: true, status: "success" });
  expect("stoppedFor" in outcome).toBe(false);
  expect(await contextSteps(root, "context_restart")).toEqual([]);
  const records = await jsonLines(root, ".factory/state/runs.jsonl");
  expect(records).toHaveLength(runs);
  for (const record of records) {
    expect(typeof record["context"]).toBe("object");
    expect(Object.keys(record["context"] ?? {})).not.toContain("stopped");
  }
}

describe("REQ-035/S-5 a stopped step restarts with a fresh agent, inside the cost caps", () => {
  it("REQ-035/S-5/AC-1 a stopped run is restarted with the handoff in its prompt", async () => {
    await withStoryRepo(async (repo) => {
      const { root } = repo;
      const workdir = await storyWorktree(repo);
      await writeFile(join(workdir, "untracked.txt"), "left by someone\n");
      const fake = await useFake(root, [growing(workdir, "a.ts", 95000), NORMAL]);
      const outcome: Entry = await runAgent({ ...INPUT, root, workdir });
      const records = await jsonLines(root, ".factory/state/runs.jsonl");
      expect(records).toHaveLength(2);
      expect(records[0]?.["status"]).toBe("incomplete");
      expect(records[0]?.["context"]).toMatchObject({ stopped: true });
      expect(outcome).toMatchObject({ ok: true, status: "success" });
      expect("stoppedFor" in outcome).toBe(false);
      expect(outcome["runId"]).toBe(records[1]?.["run_id"]);

      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(2);
      expect(prompts[0]).toBe(PROMPT);
      expect(prompts[1]?.startsWith(`${PROMPT}${SEPARATOR}`)).toBe(true);
      expect(section(prompts[1] ?? "", "Files changed so far")).toContain("a.ts");
      expect(section(prompts[1] ?? "", "Worktree")).toContain("?? untracked.txt");

      const restarts = await contextSteps(root, "context_restart");
      expect(restarts).toHaveLength(1);
      expect(restarts[0]).toMatchObject({ target: TARGET, agent: "test-author", agent_step: "red", n: 1, run_id: records[0]?.["run_id"], size: 95000, turn: 2, band: "hard" });
      expect(typeof restarts[0]?.["level"]).toBe("string");
      expect(ms(restarts[0]?.["at"])).toBeLessThanOrEqual(firstOutputAt(await fake.calls(), 1));
    }, project(ENFORCE));
  });

  it("REQ-035/S-5/AC-2 in the handoff band the restarts go on up to the limit, then the run ends normally", async () => {
    await withStoryRepo(async ({ root }) => {
      const fake = await useFake(root, [growing(root, "a.ts", 85000), growing(root, "b.ts", 85000), growing(root, "c.ts", 85000)]);
      const outcome: Entry = await runAgent({ ...INPUT, root, workdir: root });
      expect(outcome).toMatchObject({ ok: true, status: "success" });
      expect("stoppedFor" in outcome).toBe(false);
      expect(await fake.prompts()).toHaveLength(3);
      expect((await contextSteps(root, "context_restart")).map((entry: Entry) => entry["n"])).toEqual([1, 2]);
      expect(await alerts(root, "restarts_exhausted")).toHaveLength(1);
    }, project(`${ENFORCE}  max_restarts: 2\n`));
  });

  it("REQ-035/S-5/AC-2 in the hard band the last restart is stopped for good, with the files of every stopped run handed on", async () => {
    await withStoryRepo(async ({ root }) => {
      const fake = await useFake(root, [growing(root, "a.ts", 95000), growing(root, "b.ts", 95000), growing(root, "c.ts", 95000)]);
      const outcome: Entry = await runAgent({ ...INPUT, root, workdir: root });
      expect(outcome["ok"]).toBe(false);
      expect(codes(outcome)).toEqual(["CONTEXT_LIMIT_REACHED"]);
      expect("stoppedFor" in outcome).toBe(false);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(3);
      const files = section(prompts[2] ?? "", "Files changed so far");
      expect(files).toContain("a.ts");
      expect(files).toContain("b.ts");
      expect(await contextSteps(root, "context_restart")).toHaveLength(2);
      expect(await alerts(root, "restarts_exhausted")).toHaveLength(1);
    }, project(`${ENFORCE}  max_restarts: 2\n`));
  });

  it("REQ-035/S-5/AC-2 with no restart allowed the hard band stops the first run for good", async () => {
    await withStoryRepo(async ({ root }) => {
      const fake = await useFake(root, [growing(root, "a.ts", 95000)]);
      const outcome: Entry = await runAgent({ ...INPUT, root, workdir: root });
      expect(outcome["ok"]).toBe(false);
      expect(codes(outcome)).toEqual(["CONTEXT_LIMIT_REACHED"]);
      expect(await fake.prompts()).toHaveLength(1);
      expect(await contextSteps(root, "context_restart")).toEqual([]);
      expect(await alerts(root, "restarts_exhausted")).toEqual([]);
      expect(await alerts(root, "hard_band")).toHaveLength(1);
    }, project(`${ENFORCE}  max_restarts: 0\n`));
  });

  it("REQ-035/S-5/AC-3 a restart the cost caps refuse is an alert and a plain failure", async () => {
    await withStoryRepo(async (repo) => {
      const { root } = repo;
      const workdir = await storyWorktree(repo);
      await writeFile(join(workdir, "untracked.txt"), "left by someone\n");
      const fake = await useFake(root, [growing(workdir, "a.ts", 95000), NORMAL]);
      const outcome: Entry = await runAgent({ ...INPUT, root, workdir });
      const records = await jsonLines(root, ".factory/state/runs.jsonl");
      expect(records).toHaveLength(1);
      expect(Number(records[0]?.["cost_computed"])).toBeGreaterThanOrEqual(0.01);
      expect(outcome["ok"]).toBe(false);
      expect(codes(outcome)).toContain("COST_CAP_REACHED");
      expect("stoppedFor" in outcome).toBe(false);
      expect(await fake.prompts()).toHaveLength(1);
      const refused = await alerts(root, "restart_refused");
      expect(refused).toHaveLength(1);
      expect(String(refused[0]?.["detail"])).toContain("COST_CAP_REACHED");
      expect(await contextSteps(root, "context_restart")).toEqual([]);
    }, project(`${ENFORCE}cost_caps:\n  story: 0.01\n`));
  });

  it("REQ-035/S-5/AC-4 in measure mode nothing restarts, the hard band is alerted and the handoff band writes no step", async () => {
    await withStoryRepo(async ({ root }) => {
      await useFake(root, [growing(root, "a.ts", 95000)]);
      const outcome: Entry = await runAgent({ ...INPUT, root, workdir: root });
      await expectMeasured(root, outcome, 1);
      const hard = await alerts(root, "hard_band");
      expect(hard).toHaveLength(1);
      // The detail names the run, the turn and the size (step 3).
      const records = await jsonLines(root, ".factory/state/runs.jsonl");
      const detail = String(hard[0]?.["detail"]);
      expect(detail).toContain(String(records[0]?.["run_id"]));
      expect(detail).toMatch(/turn\D{0,3}2\b/);
      expect(detail).toContain("95000");
    }, project(""));
    await withStoryRepo(async ({ root }) => {
      await useFake(root, [growing(root, "a.ts", 85000)]);
      const before = await jsonLines(root, STEPS);
      const outcome: Entry = await runAgent({ ...INPUT, root, workdir: root });
      await expectMeasured(root, outcome, 1);
      expect(await jsonLines(root, STEPS)).toEqual(before);
    }, project(""));
  });

  it("REQ-035/S-5/AC-5 the tuned configuration is read and restarts the step", async () => {
    await withStoryRepo(async ({ root }) => {
      await appendLine(root, STEPS, { at: "2026-01-01T00:00:00.000Z", level: "W1", target: "factory", step: "context_tuned", agent: "tuner", after: { mode: "enforce", watch: 40 }, reasons: ["fixture"] });
      const fake = await useFake(root, [growing(root, "a.ts", 95000), NORMAL]);
      const outcome: Entry = await runAgent({ ...INPUT, root, workdir: root });
      expect(outcome).toMatchObject({ ok: true, status: "success" });
      expect(await fake.prompts()).toHaveLength(2);
      const restarts = await contextSteps(root, "context_restart");
      expect(restarts).toHaveLength(1);
      expect(restarts[0]).toMatchObject({ n: 1, band: "hard" });
    }, project(ENFORCE));
  });

  it("REQ-035/S-5/AC-5 a tuning record never switches enforce on: the run is measured", async () => {
    await withStoryRepo(async ({ root }) => {
      await appendLine(root, STEPS, { at: "2026-01-01T00:00:00.000Z", level: "W1", target: "factory", step: "context_tuned", agent: "tuner", after: { mode: "enforce" }, reasons: ["fixture"] });
      const fake = await useFake(root, [growing(root, "a.ts", 95000), NORMAL]);
      const outcome: Entry = await runAgent({ ...INPUT, root, workdir: root });
      await expectMeasured(root, outcome, 1);
      expect(await fake.prompts()).toHaveLength(1);
      expect(await alerts(root, "hard_band")).toHaveLength(1);
    }, project("context:\n  mode: measure\n"));
  });

  it("REQ-035/S-5/AC-5 an invalid mode in project.yaml runs as measure, with no exception", async () => {
    await withStoryRepo(async ({ root }) => {
      const fake = await useFake(root, [growing(root, "a.ts", 95000), NORMAL]);
      const outcome: Entry = await runAgent({ ...INPUT, root, workdir: root });
      await expectMeasured(root, outcome, 1);
      expect(await fake.prompts()).toHaveLength(1);
      expect(await alerts(root, "hard_band")).toHaveLength(1);
    }, project("context:\n  mode: auto\n"));
  });

  it("REQ-035/S-5/AC-6 the count of restarts is per agent call", async () => {
    await withStoryRepo(async ({ root }) => {
      await useFake(root, [growing(root, "a.ts", 95000), NORMAL, growing(root, "b.ts", 95000), NORMAL]);
      const red: Entry = await runAgent({ ...INPUT, root, workdir: root, step: "red" });
      const green: Entry = await runAgent({ ...INPUT, root, workdir: root, step: "green" });
      for (const outcome of [red, green]) expect(outcome).toMatchObject({ ok: true, status: "success" });
      const restarts = await contextSteps(root, "context_restart");
      expect(restarts.map((entry: Entry) => entry["n"])).toEqual([1, 1]);
      expect(restarts.map((entry: Entry) => entry["agent_step"])).toEqual(["red", "green"]);
      expect(await alerts(root, "restarts_exhausted")).toEqual([]);
    }, project(`${ENFORCE}  max_restarts: 1\n`));
  });

  it("REQ-035/S-5/AC-6 a retry after an infrastructure failure starts from the original prompt with its own count", async () => {
    await withStoryRepo(async ({ root }) => {
      const fake = await useFake(root, [growing(root, "a.ts", 95000), BROKEN, growing(root, "b.ts", 95000), NORMAL]);
      const outcome: Entry = await runAgentWithRetry({ ...INPUT, root, workdir: root }, [0]);
      expect(outcome).toMatchObject({ ok: true, status: "success" });
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(4);
      expect(prompts[1]?.startsWith(`${PROMPT}${SEPARATOR}`)).toBe(true);
      expect(prompts[2]).toBe(PROMPT);
      expect(prompts[3]?.startsWith(`${PROMPT}${SEPARATOR}`)).toBe(true);
      expect((await contextSteps(root, "context_restart")).map((entry: Entry) => entry["n"])).toEqual([1, 1]);
    }, project(`${ENFORCE}  max_restarts: 1\n`));
  });

  it("REQ-035/S-5/AC-7 a tampered worktree ends the loop instead of restarting", async () => {
    await withStoryRepo(async (repo) => {
      const { root } = repo;
      const workdir = await storyWorktree(repo);
      const fake = await useFake(root, [growing(workdir, "a.ts", 95000, 1500), NORMAL]);
      // The agent's sandbox keeps it from writing `.git`; the redirect is made from outside while the first run is going on.
      const tamper = async (): Promise<void> => {
        while ((await fake.prompts()).length === 0) await new Promise((resolve) => setTimeout(resolve, 20));
        await writeFile(join(workdir, ".git"), `gitdir: ${join(root, "..", "evil")}\n`);
      };
      const [outcome]: [Entry, unknown] = await Promise.all([runAgent({ ...INPUT, root, workdir }), tamper()]);
      expect(outcome["ok"]).toBe(false);
      expect(codes(outcome)).toEqual(["WORKTREE_GIT_TAMPERED"]);
      expect(await fake.prompts()).toHaveLength(1);
      const refused = await alerts(root, "restart_refused");
      expect(refused).toHaveLength(1);
      expect(String(refused[0]?.["detail"])).toContain("WORKTREE_GIT_TAMPERED");
      expect(await contextSteps(root, "context_restart")).toEqual([]);
    }, project(ENFORCE));
  });

  it("REQ-035/S-5/AC-8 a configuration given directly is forced inside the bounds", async () => {
    await withStoryRepo(async ({ root }) => {
      const context: ContextConfig = { mode: "enforce", working_window: 150000, watch: 35, handoff: 55, hard: 95, max_restarts: 9 };
      const fake = await useFake(root, [growing(root, "a.ts", 95000)]);
      const outcome: Entry = await runAgent({ ...INPUT, root, workdir: root, context });
      expect(outcome["ok"]).toBe(false);
      expect(codes(outcome)).toEqual(["CONTEXT_LIMIT_REACHED"]);
      expect(await fake.prompts()).toHaveLength(4);
      const restarts = await contextSteps(root, "context_restart");
      expect(restarts.map((entry: Entry) => entry["n"])).toEqual([1, 2, 3]);
      for (const entry of restarts) expect(entry["band"]).toBe("hard");
      expect(await alerts(root, "restarts_exhausted")).toHaveLength(1);
    }, project("context:\n  mode: measure\n"));
  });

  it("REQ-035/S-5/AC-8 a configuration given directly with an invalid mode runs as measure", async () => {
    await withStoryRepo(async ({ root }) => {
      const context = { mode: "auto" } as unknown as ContextConfig;
      const fake = await useFake(root, [growing(root, "a.ts", 95000)]);
      const outcome: Entry = await runAgent({ ...INPUT, root, workdir: root, context });
      await expectMeasured(root, outcome, 1);
      expect(await fake.prompts()).toHaveLength(1);
      expect(await alerts(root, "hard_band")).toHaveLength(1);
    }, project("context:\n  mode: measure\n"));
  });
});
