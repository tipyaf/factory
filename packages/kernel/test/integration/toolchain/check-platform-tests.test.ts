import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { integrationTestFiles } from "../../../../../scripts/test-platform.ts";
import { repoRoot } from "../../support/temp-workspace.ts";

const HOST_INTEGRITY = "packages/kernel/test/integration/story/integrity-host.test.ts";
const DROPPED = "packages/kernel/test/integration/story/retry-new-review.test.ts";
const dirs: string[] = [];

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

function guard(cwd: string): { readonly status: number | null; readonly output: string } {
  const result = spawnSync(process.execPath, ["scripts/check-platform-tests.ts"], { cwd, encoding: "utf8" });
  return { status: result.status, output: result.stdout + result.stderr };
}

/** A copy of `scripts/` and of every integration test file, with `DROPPED` removed from the macOS list. */
async function copyWithoutDropped(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "fx-platform-"));
  dirs.push(dir);
  await cp(join(repoRoot, "scripts"), join(dir, "scripts"), { recursive: true });
  for (const file of integrationTestFiles(repoRoot)) {
    await mkdir(dirname(join(dir, file)), { recursive: true });
    await cp(join(repoRoot, file), join(dir, file));
  }
  const list = join(dir, "scripts", "macos-integration-tests.txt");
  const lines = (await readFile(list, "utf8")).split("\n");
  expect(lines).toContain(DROPPED);
  await writeFile(list, lines.filter((line) => line !== DROPPED).join("\n"));
  return dir;
}

describe("check-platform-tests", () => {
  it("REQ-043/S-3/AC-2 passes on the repository and fails once a withStoryRepo file leaves the list", async () => {
    expect(guard(repoRoot)).toEqual({ status: 0, output: "" });

    const result = guard(await copyWithoutDropped());
    expect(result.status).toBe(1);
    expect(result.output).toContain(DROPPED);
    expect(result.output).toContain("withStoryRepo");
    expect(result.output).toContain("needs macOS (");
  });

  it("REQ-046/S-4/AC-2 lists the host integrity test in sort order, so the guard passes on the repository", async () => {
    const list = (await readFile(join(repoRoot, "scripts", "macos-integration-tests.txt"), "utf8")).split("\n");
    expect(list).toContain(HOST_INTEGRITY);
    expect(guard(repoRoot)).toEqual({ status: 0, output: "" });
  });
});
