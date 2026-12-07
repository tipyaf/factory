import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readRunOutput } from "../../../src/measure/claude-code-output.ts";
import { recordRun } from "../../../src/state/runs.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const FIXTURES = join(repoRoot, "packages", "kernel", "test", "fixtures", "claude-code");
const RUNS = ".factory/state/runs.jsonl";
const AT = "2026-12-07T10:00:00.000Z";

async function withProject<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "fx-runs-"));
  try {
    await mkdir(join(dir, ".factory", "pricing"), { recursive: true });
    await writeFile(join(dir, ".factory", "project.yaml"), "format: 1\nproject:\n  autonomy_level: L0\ncomponents:\n  kernel: {}\n");
    await copyFile(join(repoRoot, ".factory", "pricing", "2026-12.yaml"), join(dir, ".factory", "pricing", "2026-12.yaml"));
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function records(dir: string): Promise<Record<string, unknown>[]> {
  const text = await readFile(join(dir, RUNS), "utf8").catch(() => "");
  return text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

describe("REQ-005/S-3 run records", () => {
  it("REQ-005/S-3/AC-1 appends a complete record", async () => {
    await withProject(async (dir) => {
      const output = await readRunOutput(join(FIXTURES, "success-2.1.307.jsonl"));
      const input = { target: "REQ-010/S-1", step: "green", agent: "developer", attempt: 2, rawRef: ".factory/state/raw/a.jsonl", output };
      const result = await recordRun({ root: dir, at: AT, ...input });
      expect(result.problems).toEqual([]);
      const lines = await records(dir);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({
        at: AT,
        level: "L0",
        target: "REQ-010/S-1",
        step: "green",
        agent: "developer",
        attempt: 2,
        engine: "claude-code",
        engine_version: "2.1.307",
        tokens: output.tokens,
        models: output.models,
        cost_reported: 0.339456,
        cost_computed: 0.339456,
        status: "success",
        raw_ref: ".factory/state/raw/a.jsonl",
      });
      expect(lines[0]).toEqual(result.record);
      await recordRun({ root: dir, at: AT, ...input });
      const both = await records(dir);
      expect(both[0]).toEqual(lines[0]);
      expect(String(both[1]?.["run_id"]) > String(both[0]?.["run_id"])).toBe(true);
    });
  });

  it("REQ-005/S-3/AC-1 an invalid record is not appended", async () => {
    await withProject(async (dir) => {
      const output = await readRunOutput(join(FIXTURES, "success-2.1.307.jsonl"));
      const result = await recordRun({ root: dir, at: AT, target: "REQ-010/S-1", step: "green", agent: "", attempt: 1, rawRef: ".factory/state/raw/a.jsonl", output });
      expect(result.problems.map((item) => item.code)).toEqual(["RUN_RECORD_INVALID"]);
      expect(await records(dir)).toEqual([]);
    });
  });

  it("REQ-005/S-3/AC-3 an interrupted run is recorded as incomplete", async () => {
    await withProject(async (dir) => {
      await rm(join(dir, ".factory", "project.yaml"));
      const output = await readRunOutput(join(FIXTURES, "success-2.1.307-cut.jsonl"));
      await recordRun({ root: dir, at: AT, target: "REQ-010/S-1", step: "red", agent: "test-author", attempt: 1, rawRef: ".factory/state/raw/b.jsonl", output });
      const [record] = await records(dir);
      expect(record).toMatchObject({
        status: "incomplete",
        level: "unknown",
        tokens: { input: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, output: 0 },
        models: {},
        duration_ms: null,
        turns: null,
        cost_reported: null,
        cost_computed: 0,
      });
    });
  });
});
