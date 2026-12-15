import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appendLine, fakeClaude, fx, jsonLines, MATH_FILE, MATH_GOOD, PROJECT_FILES, RED_TEST, RED_TEST_FILE, TARGET, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";

const RUNS = ".factory/state/runs.jsonl";
const PROJECT = PROJECT_FILES[".factory/project.yaml"] ?? "";

function withCaps(caps: string): Readonly<Record<string, string>> {
  return { ".factory/project.yaml": `${PROJECT}cost_caps:\n${caps}` };
}

function runRecord(target: string, cost: number, step = "red", at = "2026-12-07T10:00:00.000Z"): Record<string, unknown> {
  return {
    run_id: "run-20261207T100000000Z-0000",
    at,
    level: "L0",
    target,
    step,
    agent: "test-author",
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

async function started(repo: StoryRepo, spentOn: string, cost: number): Promise<void> {
  const start = await fx(["story", "start", TARGET], repo.root);
  if (start.code !== 0) throw new Error(`start failed: ${start.stdout}${start.stderr}`);
  await appendLine(repo.root, RUNS, runRecord(spentOn, cost, "red", new Date(Date.now() + 1000).toISOString()));
}

describe("REQ-014/S-1 fx story run with cost caps", () => {
  it("REQ-014/S-1/AC-4 an invalid cap stops the loop before any run", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }, { write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code).toBe(1);
      expect(result.stdout + result.stderr).toContain("COST_CAP_INVALID");
      expect((await fake.calls()).filter((call) => "prompt" in call)).toEqual([]);
    }, withCaps("  story: -1\n"));
  });
});

describe("REQ-014/S-3 no agent run past a cap", () => {
  it("REQ-014/S-3/AC-1 the story cap stops the next run", async () => {
    await withStoryRepo(async (repo) => {
      await started(repo, TARGET, 1.2);
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }, { write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain("COST_CAP_REACHED");
      expect(await fake.prompts()).toEqual([]);
      expect(await jsonLines(repo.root, RUNS)).toHaveLength(1);
    }, withCaps("  story: 1\n"));
  });

  it("REQ-014/S-3/AC-2 the request cap counts the other stories", async () => {
    await withStoryRepo(async (repo) => {
      await started(repo, "REQ-010/S-2", 2.5);
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }, { write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toMatch(/COST_CAP_REACHED.*REQ-010\b/);
      expect(await fake.prompts()).toEqual([]);
    }, withCaps("  request: 2\n"));
  });

  it("REQ-014/S-3/AC-3 raising the cap lets the story go on", async () => {
    await withStoryRepo(async (repo) => {
      await started(repo, TARGET, 1.2);
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }, { write: { [MATH_FILE]: MATH_GOOD } }]);
      const stopped = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(stopped.code, stopped.stdout + stopped.stderr).toBe(1);
      await writeFile(join(repo.root, ".factory", "project.yaml"), `${PROJECT}cost_caps:\n  story: 10\n`);
      const again = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(again.code, again.stdout + again.stderr).toBe(0);
      expect(await fake.prompts()).toHaveLength(2);
      expect((await fx(["story", "status", TARGET], repo.root)).stdout).toContain("landed");
    }, withCaps("  story: 1\n"));
  });
});

describe("REQ-041/S-3 the story cap leaves out the specs gating", () => {
  it("REQ-041/S-3/AC-2 a verify run past the cap before the start does not stop the red run", async () => {
    await withStoryRepo(async (repo) => {
      await appendLine(repo.root, RUNS, runRecord(TARGET, 5, "verify", "2026-12-07T10:00:00.000Z"));
      const start = await fx(["story", "start", TARGET], repo.root);
      expect(start.code, start.stdout + start.stderr).toBe(0);
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }]);
      const result = await fx(["story", "red", TARGET], repo.root, fake.env);
      expect(result.stdout + result.stderr).not.toContain("COST_CAP_REACHED");
      expect(await fake.prompts()).toHaveLength(1);
    }, withCaps("  story: 1\n"));
  });

  it("REQ-041/S-3/AC-2 a build run of the current attempt past the cap stops the red run", async () => {
    await withStoryRepo(async (repo) => {
      const start = await fx(["story", "start", TARGET], repo.root);
      expect(start.code, start.stdout + start.stderr).toBe(0);
      await appendLine(repo.root, RUNS, runRecord(TARGET, 5, "red", new Date(Date.now() + 1000).toISOString()));
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }]);
      const result = await fx(["story", "red", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain("COST_CAP_REACHED");
      expect(result.stdout + result.stderr).toContain("on the build runs of its current attempt");
      expect(await fake.prompts()).toEqual([]);
    }, withCaps("  story: 1\n"));
  });
});
