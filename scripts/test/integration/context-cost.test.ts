import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..", "..", "..");
const SCRIPT = join(ROOT, "scripts", "context-cost.mjs");
const NOW = "2026-12-20T12:00:00.000Z";
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function assistant(id: string, at: number, usage: Record<string, number>): string {
  const write1h = usage["write1h"] ?? 0;
  return JSON.stringify({
    type: "assistant",
    timestamp: new Date(at).toISOString(),
    message: { id, usage: { input_tokens: 0, cache_creation_input_tokens: write1h, cache_read_input_tokens: usage["read"] ?? 0, output_tokens: 0, cache_creation: { ephemeral_1h_input_tokens: write1h } } },
  });
}

/** Five sessions, each with one profitable compact whose optimum sits far below 35 %. */
function workspace() {
  const dir = mkdtempSync(join(tmpdir(), "context-cost-"));
  dirs.push(dir);
  const repo = join(dir, "repo");
  mkdirSync(join(repo, ".claude"), { recursive: true });
  cpSync(join(ROOT, ".claude", "context-guard.json"), join(repo, ".claude", "context-guard.json"));
  const folder = join(dir, "projects", repo.replace(/[^A-Za-z0-9]/g, "-"));
  mkdirSync(folder, { recursive: true });
  const t0 = Date.parse(NOW) - 2 * 86_400_000;
  for (let s = 0; s < 5; s++) {
    const at = t0 + s * 3_600_000;
    const lines = [
      JSON.stringify({ type: "system", subtype: "compact_boundary", uuid: `b${String(s)}`, timestamp: new Date(at).toISOString(), compactMetadata: { trigger: "manual", preTokens: 100_000 } }),
      JSON.stringify({ type: "user", isCompactSummary: true, message: { content: "x".repeat(400) } }),
      assistant(`m${String(s)}-0`, at + 60_000, { write1h: 50_000 }),
    ];
    for (let i = 1; i <= 30; i++) lines.push(assistant(`m${String(s)}-${String(i)}`, at + (i + 1) * 60_000, { read: 50_000 + (i - 1) * 100, write1h: 100 }));
    writeFileSync(join(folder, `session-${String(s)}.jsonl`), lines.join("\n") + "\n");
  }
  return { dir, repo, local: join(dir, "context", "context-guard.json"), coord: join(dir, "coord.md") };
}

function cli(w: ReturnType<typeof workspace>, ...args: string[]) {
  const result = spawnSync(process.execPath, [SCRIPT, "--projects", join(w.dir, "projects"), "--coord", w.coord, "--now", NOW, ...args], {
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: w.repo, FACTORY_CONTEXT_GUARD_CONFIG: w.local },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe("context-cost CLI (ADR-0069, cost loop)", () => {
  it("reports without writing anything", () => {
    const w = workspace();
    const out = cli(w);
    expect(out.status).toBe(0);
    expect(out.stdout).toContain("Sample: 5 compacts");
    expect(out.stdout).toContain("Recommendation: move compact to 30 %");
    expect(existsSync(w.local)).toBe(false);
    expect(existsSync(w.coord)).toBe(false);
    const json = JSON.parse(cli(w, "--json").stdout) as { result: { patch: unknown } };
    expect(json.result.patch).toEqual({ compact: 30, compactLate: 40 });
  });

  it("--apply tunes the local file inside the bounds, keeps a history, logs DECISION then ALERT once", () => {
    const w = workspace();
    expect(cli(w, "--apply").status).toBe(0);
    expect(JSON.parse(readFileSync(w.local, "utf8"))).toEqual({ compact: 30, compactLate: 40 });
    const history = readFileSync(join(w.dir, "context", "context-guard-history.jsonl"), "utf8").trim().split("\n");
    expect(history).toHaveLength(1);
    expect(JSON.parse(history[0] ?? "")).toMatchObject({ from: { compact: 35, compactLate: 45 }, to: { compact: 30, compactLate: 40 } });
    expect(readFileSync(w.coord, "utf8")).toMatch(/^2026-12-20T12:00Z \[context-cost\] DECISION compact 35→30, compactLate 45→40: optimum \d+(\.\d)? %.*\n$/);

    // Next run: already at the lower bound, the move is refused and alerted, once.
    expect(cli(w, "--apply").status).toBe(0);
    const coord = readFileSync(w.coord, "utf8").trim().split("\n");
    expect(coord).toHaveLength(2);
    expect(coord[1]).toMatch(/^2026-12-20T12:00Z \[context-cost\] ALERT compact threshold wants to move below 30 % but that is its bound/);
    expect(cli(w, "--apply").status).toBe(0);
    expect(readFileSync(w.coord, "utf8").trim().split("\n")).toHaveLength(2);
    expect(JSON.parse(readFileSync(w.local, "utf8"))).toEqual({ compact: 30, compactLate: 40 });
  });

  it("--apply rewrites a hostile local file with checked tunable values only: no window, stop not below the handoff bound", () => {
    const w = workspace();
    mkdirSync(join(w.dir, "context"), { recursive: true });
    writeFileSync(w.local, JSON.stringify({ window: 10_000_000, stop: 1, compact: 99, junk: true }));
    const report = JSON.parse(cli(w, "--json").stdout) as { config: Record<string, unknown> };
    expect(report.config).toMatchObject({ window: 400_000, stop: 50, handoff: 50, compact: 50 });
    expect(cli(w, "--apply").status).toBe(0);
    expect(JSON.parse(readFileSync(w.local, "utf8"))).toEqual({ stop: 50, compact: 45, compactLate: 45 });
  });

  it("fails with a message on an unknown argument", () => {
    const out = cli(workspace(), "--bogus");
    expect(out.status).toBe(1);
    expect(out.stderr).toContain("unknown argument: --bogus");
  });
});
