import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { readRunRecords } from "../../../src/state/runs.ts";
import { repoRoot, run } from "../../support/temp-workspace.ts";

const MAIN = join(repoRoot, "packages", "kernel", "src", "cli", "main.ts");

const OLD = {
  run_id: "run-20261207T100000000Z-0000",
  at: "2026-12-07T10:00:00.000Z",
  level: "L0",
  target: "REQ-010/S-1",
  step: "green",
  agent: "developer",
  attempt: 1,
  engine: "claude-code",
  engine_version: "2.1.307",
  models: {},
  tokens: { input: 0, cache_write_5m: 0, cache_write_1h: 0, cache_read: 0, output: 100 },
  duration_ms: 1000,
  turns: 1,
  cost_reported: 0.1,
  cost_computed: 0.1,
  status: "success",
  raw_ref: ".factory/state/raw/a.jsonl",
};

const NEW = { ...OLD, run_id: "run-20261207T100000000Z-0001", level: "L1", requested_model: "claude-sonnet-5-5", effort: "medium", tokens: { ...OLD.tokens, output: 300 } };

describe("REQ-006/S-4 older run records still report", () => {
  it("REQ-006/S-4/AC-4 records without requested_model and effort read as null and report", async () => {
    const dir = await mkdtemp(join(tmpdir(), "fx-report-"));
    try {
      await mkdir(join(dir, ".factory", "state"), { recursive: true });
      await writeFile(join(dir, ".factory", "project.yaml"), "format: 1\ncomponents:\n  kernel: {}\n");
      await writeFile(join(dir, ".factory", "state", "runs.jsonl"), `${JSON.stringify(OLD)}\n${JSON.stringify(NEW)}\n`);
      const records = await readRunRecords(dir);
      expect(records.map((record) => [record.requested_model, record.effort])).toEqual([
        [null, null],
        ["claude-sonnet-5-5", "medium"],
      ]);
      const result = await run(process.execPath, [MAIN, "runs", "report"], dir);
      expect(result.code).toBe(0);
      expect(result.stdout).toContain("developer: 2 runs,");
      expect(result.stdout).toContain("  output: total 400, median 200\n");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
