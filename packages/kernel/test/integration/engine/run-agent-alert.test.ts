import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runAgent } from "../../../src/engine/claude-code.ts";
import { appendLine, fakeClaude, jsonLines, STEPS, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const RUNS = ".factory/state/runs.jsonl";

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

const saved = { ...process.env };

afterEach(() => {
  for (const key of ["FX_CLAUDE_BIN", "FX_FAKE_CLAUDE"]) {
    if (saved[key] === undefined) Reflect.deleteProperty(process.env, key);
    else process.env[key] = saved[key];
  }
});

/** Appends `count` past `test-author`/`red` successes of 100, 200, … ms and 4, 5, … turns. */
async function history(root: string, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await appendLine(root, RUNS, {
      run_id: `run-20261201T10000000${String(index)}Z-0000`,
      at: `2026-12-01T10:00:00.00${String(index)}Z`,
      level: "L0",
      target: TARGET,
      step: "red",
      agent: "test-author",
      attempt: 1,
      engine: "claude-code",
      engine_version: "2.1.307",
      models: {},
      requested_model: null,
      effort: null,
      tokens: { input: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, output: 0 },
      duration_ms: (index + 1) * 100,
      turns: index + 4,
      cost_reported: null,
      cost_computed: null,
      status: "success",
      raw_ref: `.factory/state/raw/past-${String(index)}.jsonl`,
    });
  }
}

async function alerts(root: string): Promise<Record<string, unknown>[]> {
  return (await jsonLines(root, STEPS)).filter((record) => record["step"] === "alert");
}

describe("REQ-025/S-1 an agent run past its threshold raises one alert", () => {
  it("REQ-025/S-1/AC-5 appends one alert per cause, none on a nine-run history, and the run still succeeds", async () => {
    await withStoryRepo(async ({ root }) => {
      await history(root, 10);
      const fake = await fakeClaude(join(root, "..", "fake"), [{}, {}]);
      Object.assign(process.env, fake.env);
      const first = await runAgent({ ...INPUT, root, workdir: root });
      expect(first).toMatchObject({ ok: true, status: "success" });
      if (!first.ok) return;
      const [record, ...others] = await alerts(root);
      expect(others).toEqual([]);
      expect(record).toMatchObject({ target: TARGET, step: "alert", run_id: first.runId, run_step: "red", metric: "duration_ms", value: 2237, threshold: 1650 });
      const [run] = (await jsonLines(root, RUNS)).filter((item) => item["run_id"] === first.runId);
      expect(record?.["at"]).toBe(run?.["at"]);
      expect(record?.["level"]).toBe(run?.["level"]);

      const second = await runAgent({ ...INPUT, root, workdir: root, attempt: 2 });
      expect(second).toMatchObject({ ok: true, status: "success" });
      expect(await alerts(root)).toHaveLength(1);
    });

    await withStoryRepo(async ({ root }) => {
      await history(root, 9);
      const fake = await fakeClaude(join(root, "..", "fake"), [{}]);
      Object.assign(process.env, fake.env);
      const result = await runAgent({ ...INPUT, root, workdir: root });
      expect(result).toMatchObject({ ok: true, status: "success" });
      expect(await alerts(root)).toEqual([]);
    });
  });
});
