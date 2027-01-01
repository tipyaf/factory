import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runAgent } from "../../../src/engine/claude-code.ts";
import { appendLine, fakeClaude, jsonLines, PROJECT_FILES, withStoryRepo } from "../../support/story-repo.ts";

const RUNS = ".factory/state/runs.jsonl";
const PROJECT = PROJECT_FILES[".factory/project.yaml"] ?? "";
const CAPS = { ".factory/project.yaml": `${PROJECT}cost_caps:\n  story: 5\n  request: 40\n` };

const INPUT = {
  agent: "architect",
  playbook: "You design.",
  prompt: "Design the request.",
  writablePaths: [".factory/requests/**"],
  readOnlyPaths: [],
  target: "REQ-010",
  step: "architect",
  attempt: 1,
};

function runRecord(cost: number): Record<string, unknown> {
  return {
    run_id: "run-20261207T100000000Z-0000",
    at: "2026-12-07T10:00:00.000Z",
    level: "L0",
    target: "REQ-010",
    step: "architect",
    agent: "architect",
    attempt: 1,
    engine: "claude-code",
    engine_version: "2.1.307",
    models: {},
    requested_model: null,
    effort: null,
    tokens: { input: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, output: 0 },
    duration_ms: 1000,
    turns: 1,
    cost_reported: null,
    cost_computed: cost,
    status: "success",
    raw_ref: ".factory/state/raw/run-20261207T100000000Z-0000.jsonl",
  };
}

const saved = { ...process.env };

afterEach(() => {
  for (const key of ["FX_CLAUDE_BIN", "FX_FAKE_CLAUDE"]) {
    if (saved[key] === undefined) Reflect.deleteProperty(process.env, key);
    else process.env[key] = saved[key];
  }
});

describe("REQ-030/S-8 runAgent on a request target", () => {
  it("REQ-030/S-8/AC-4 runs past the story cap while below the request cap", async () => {
    await withStoryRepo(async ({ root }) => {
      await appendLine(root, RUNS, runRecord(6));
      const fake = await fakeClaude(join(root, "..", "fake"), [{}]);
      Object.assign(process.env, fake.env);
      const result = await runAgent({ ...INPUT, root, workdir: root });
      expect(result.ok, JSON.stringify(result)).toBe(true);
      expect(await fake.prompts()).toEqual(["Design the request."]);
      const runs = await jsonLines(root, RUNS);
      expect(runs).toHaveLength(2);
      expect(runs[0]?.["cost_computed"]).toBe(6);
      expect(runs[1]?.["target"]).toBe("REQ-010");

      // The verifier of an amendment of a landed story is not stopped by what its build cost.
      await appendLine(root, RUNS, { ...runRecord(6), target: "REQ-010/S-1", step: "green", agent: "developer" });
      await appendLine(root, ".factory/state/steps.jsonl", { at: "2026-12-07T11:00:00.000Z", level: "L0", target: "REQ-010/S-1", step: "landed" });
      const amendment = await runAgent({ ...INPUT, agent: "verifier", target: "REQ-010/S-1", step: "verify", root, workdir: root });
      expect(amendment.ok, JSON.stringify(amendment)).toBe(true);
    }, CAPS);
  });

  it("REQ-030/S-8/AC-4 stops at the request cap without calling claude", async () => {
    await withStoryRepo(async ({ root }) => {
      await appendLine(root, RUNS, runRecord(40.5));
      const before = await readFile(join(root, RUNS), "utf8");
      const fake = await fakeClaude(join(root, "..", "fake"), [{}]);
      Object.assign(process.env, fake.env);
      const result = await runAgent({ ...INPUT, root, workdir: root });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.problems.map((item) => item.code)).toEqual(["COST_CAP_REACHED"]);
      expect(result.problems[0]?.message).toContain("cost_caps.request");
      expect(await fake.prompts()).toEqual([]);
      expect(await readFile(join(root, RUNS), "utf8")).toBe(before);
    }, CAPS);
  });
});
