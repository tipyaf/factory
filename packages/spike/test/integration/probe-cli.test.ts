import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const CLI = join(import.meta.dirname, "..", "..", "src", "cli.ts");

let folder: string;

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "spike-probe-"));
  writeFileSync(
    join(folder, "probe.yaml"),
    "engine:\n  model: claude-sonnet-5-5\n  command: req-010-no-such-engine-command\n",
  );
});

afterEach(() => {
  rmSync(folder, { recursive: true, force: true });
});

/** Today as `YYYY-MM-DD`, in local time and in UTC (the run may straddle the two). */
function todays(): string[] {
  const now = new Date();
  const pad = (value: number): string => String(value).padStart(2, "0");
  const local = [String(now.getFullYear()), pad(now.getMonth() + 1), pad(now.getDate())].join("-");
  return [local, now.toISOString().slice(0, 10)];
}

function runProbe(extra: string[]) {
  return spawnSync(process.execPath, [CLI, "--config", "probe.yaml", "--out", ".", ...extra], {
    cwd: folder,
    encoding: "utf8",
  });
}

function engineOf(document: unknown): unknown {
  expect(document).toHaveProperty("engine");
  return (document as { engine: unknown }).engine;
}

describe("probe command", () => {
  it("REQ-013/S-4/AC-3 exits 0 and writes today's report with the engine skipped when the engine command is missing", () => {
    const result = runProbe([]);
    expect(result.status, result.stderr).toBe(0);
    const reports = readdirSync(folder).filter((name) => name.endsWith(".json"));
    expect(reports).toHaveLength(1);
    const name = reports[0] ?? "";
    expect(todays().map((day) => `${day}.json`)).toContain(name);
    const document: unknown = JSON.parse(readFileSync(join(folder, name), "utf8"));
    expect(engineOf(document)).toHaveProperty("status", "skipped");
    expect(result.stdout).toContain("skipped");
  });

  it("REQ-013/S-4/AC-3 prints only the report document on stdout with --json", () => {
    const result = runProbe(["--json"]);
    expect(result.status, result.stderr).toBe(0);
    const document: unknown = JSON.parse(result.stdout);
    expect(engineOf(document)).toHaveProperty("status", "skipped");
    expect(todays()).toContain((document as { date: string }).date);
  });
});
