import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const CLI = join(import.meta.dirname, "..", "..", "src", "cli.ts");
const ROOT = join(import.meta.dirname, "..", "..", "..", "..");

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

describe("probe command, engine credentials", () => {
  it("REQ-013/S-4/AC-1 never runs the engine command with an API credential, not even to check that it exists", () => {
    const leaked = join(folder, "leaked");
    const engine = join(folder, "fake-engine");
    writeFileSync(
      engine,
      `#!/bin/sh\nenv | grep -qE "^ANTHROPIC_(API_KEY|AUTH_TOKEN)=" && echo "$*" >> "${leaked}"\nexit 1\n`,
    );
    chmodSync(engine, 0o755);
    writeFileSync(join(folder, "probe.yaml"), `engine:\n  model: claude-sonnet-5-5\n  command: ${engine}\n`);
    const result = spawnSync(process.execPath, [CLI, "--config", "probe.yaml", "--out", "."], {
      cwd: folder,
      encoding: "utf8",
      env: {
        ...process.env,
        ANTHROPIC_API_KEY: "sk-ant-REQ-010-fixture",
        ANTHROPIC_AUTH_TOKEN: "token-REQ-010-fixture",
      },
    });
    expect(result.status, result.stderr).toBe(0);
    expect(existsSync(leaked) ? readFileSync(leaked, "utf8") : "").toBe("");
  });
});

describe("probe command through pnpm", () => {
  let here: string;

  beforeEach(() => {
    here = mkdtempSync(join(tmpdir(), "spike-probe-typed-"));
    writeFileSync(
      join(here, "probe.yaml"),
      "engine:\n  model: claude-sonnet-5-5\n  command: req-010-no-such-engine-command\n",
    );
  });

  afterEach(() => {
    rmSync(here, { recursive: true, force: true });
  });

  it("REQ-013/S-4/AC-3 resolves a relative --config and --out against the folder the command is typed in", () => {
    const env: Record<string, string | undefined> = { ...process.env };
    delete env["INIT_CWD"];
    const rel = relative(ROOT, here);
    const result = spawnSync(
      "pnpm",
      ["--silent", "--filter", "spike", "probe", "--config", join(rel, "probe.yaml"), "--out", join(rel, "out")],
      { cwd: ROOT, encoding: "utf8", env },
    );
    expect(result.status, result.stderr).toBe(0);
    const reports = readdirSync(join(here, "out")).filter((name) => name.endsWith(".json"));
    expect(reports).toHaveLength(1);
    expect(todays().map((day) => `${day}.json`)).toContain(reports[0]);
  });
});
