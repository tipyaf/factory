// needs-macos (fails on Linux): it expects a computer that is not a factory box
import { spawnSync } from "node:child_process";
import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MAIN } from "../../support/story-repo.ts";
import { repoRoot, run, type RunResult } from "../../support/temp-workspace.ts";

const dirs: string[] = [];

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function fresh(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

function fx(cwd: string, riskFile: string, args: readonly string[]): Promise<RunResult> {
  return run(process.execPath, [MAIN, ...args], cwd, { FX_BOX_RISK_FILE: riskFile });
}

function output(result: RunResult): string {
  return `${result.stdout}${result.stderr}`;
}

describe("REQ-051/S-4 the box guard of the real fx", () => {
  it("REQ-051/S-4/AC-4 without the record story run exits 1 with BOX_RISK_NOT_ACCEPTED and writes nothing, story status goes through", async () => {
    const cwd = await fresh("fx-guard-cwd-");
    const riskFile = join(await fresh("fx-guard-risk-"), "risk-accepted.json");
    const refused = await fx(cwd, riskFile, ["story", "run", "REQ-010/S-1"]);
    expect(output(refused)).toContain("BOX_RISK_NOT_ACCEPTED");
    expect(refused.code).toBe(1);
    expect(await readdir(cwd)).toEqual([]);
    const status = await fx(cwd, riskFile, ["story", "status", "REQ-010/S-1"]);
    expect(output(status)).not.toContain("BOX_RISK_NOT_ACCEPTED");
  });

  it("REQ-051/S-4/AC-4 with a valid record story run is not refused by the guard", async () => {
    const cwd = await fresh("fx-guard-cwd-");
    const riskFile = join(await fresh("fx-guard-risk-"), "risk-accepted.json");
    await writeFile(riskFile, `${JSON.stringify({ format: 1, accepted_at: "2026-12-22T10:00:00.000Z" })}\n`, { mode: 0o600 });
    await chmod(riskFile, 0o600);
    const ran = await fx(cwd, riskFile, ["story", "run", "REQ-010/S-1"]);
    expect(output(ran)).not.toContain("BOX_RISK_NOT_ACCEPTED");
    expect(ran.stderr).toContain("note: box guard record from FX_BOX_RISK_FILE");
  });

  it("REQ-051/S-4/AC-4 lists this macOS-only test in sort order, so the platform guard that runs before the suites passes", async () => {
    const entries = (await readFile(join(repoRoot, "scripts", "macos-integration-tests.txt"), "utf8"))
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith("#"));
    expect(entries).toContain("packages/kernel/test/integration/box/box-guard-cli.test.ts");
    expect(entries).toEqual([...entries].sort());
    const guard = spawnSync(process.execPath, [join("scripts", "check-platform-tests.ts")], { cwd: repoRoot, encoding: "utf8" });
    expect(guard.stderr).toBe("");
    expect(guard.status).toBe(0);
  });
});
