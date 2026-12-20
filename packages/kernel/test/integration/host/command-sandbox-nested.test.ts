import { realpathSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { repoRoot, run, type RunResult } from "../../support/temp-workspace.ts";

/** Real path of the OS temp folder (symlinks resolved): the parent of every temporary folder of this test. */
function testTempRoot(): string {
  return realpathSync(tmpdir());
}

const TAG = randomUUID().replace(/-/g, "");
const CANARY = `FXCANARYSSH${TAG}`;
const MARKER = `FXMARKER${TAG}42`;
const SANDBOXED = join(repoRoot, "packages", "kernel", "src", "loop", "sandboxed.ts");

let home = "";
let work = "";

beforeEach(async () => {
  home = await realpath(await mkdtemp(join(testTempRoot(), "fx-home-")));
  await mkdir(join(home, ".ssh"), { recursive: true });
  await writeFile(join(home, ".ssh", "id_canary"), CANARY);
  work = await realpath(await mkdtemp(join(tmpdir(), "fx-nested-")));
});

afterEach(async () => {
  await rm(home, { recursive: true, force: true });
  await rm(work, { recursive: true, force: true });
});

/**
 * Runs, outside any sandbox, a Node.js process that calls `runSandboxed` twice on a worktree given as its own root: first
 * a command that prints macOS' nested-sandbox message and exits 71, then one that prints the marker. Prints both results.
 */
async function forgedNesting(): Promise<RunResult> {
  const worktree = join(work, "W");
  await mkdir(worktree, { recursive: true });
  const script = join(work, "forged.mjs");
  await writeFile(
    script,
    [
      `import { runSandboxed } from ${JSON.stringify(pathToFileURL(SANDBOXED).href)};`,
      `const worktree = ${JSON.stringify(worktree)};`,
      `const forged = await runSandboxed("sh -c", ["echo sandbox_apply: Operation not permitted >&2; exit 71"], worktree, { root: worktree });`,
      `const later = await runSandboxed("sh -c", [${JSON.stringify(`echo FXMARKER${TAG}$((40+2))`)}], worktree, { root: worktree });`,
      "process.stdout.write(JSON.stringify([forged, later]));",
      "",
    ].join("\n"),
  );
  return run(process.execPath, [script], work, { HOME: home });
}

function result(outcome: RunResult): { readonly code: number; readonly output: string } {
  return JSON.parse(outcome.stdout) as { readonly code: number; readonly output: string };
}

describe("REQ-026/S-3 a kernel that runs inside a sandbox", () => {
  it("REQ-026/S-3/AC-7 keeps the mode it detected before its first command when a command prints the nested-sandbox message", async () => {
    const outcome = await forgedNesting();
    expect(outcome.code, outcome.stdout + outcome.stderr).toBe(0);
    const [forged, later] = JSON.parse(outcome.stdout) as readonly [{ readonly code: number }, { readonly code: number; readonly output: string }];
    expect(forged.code).toBe(71);
    expect(later.code, later.output).toBe(0);
    expect(later.output).toContain(MARKER);
    expect(later.output).not.toContain("ENGINE_SANDBOX_UNAVAILABLE");
  });
});

// The outer sandbox of these tests is a Seatbelt profile.
describe.runIf(process.platform === "darwin")("REQ-026/S-3 a kernel that runs inside a Seatbelt sandbox", () => {
  /**
   * Runs, under the outer `profile`, a Node.js process that calls `runSandboxed` on a worktree given as its own root and
   * prints its result. The command prints the marker without holding it: `$((40+2))` gives its last two characters.
   */
  async function nested(profile: string): Promise<RunResult> {
    const worktree = join(work, "W");
    await mkdir(worktree, { recursive: true });
    const script = join(work, "run.mjs");
    const command = `echo FXMARKER${TAG}$((40+2)); cat "$HOME/.ssh/id_canary"`;
    await writeFile(
      script,
      [
        `import { runSandboxed } from ${JSON.stringify(pathToFileURL(SANDBOXED).href)};`,
        `const worktree = ${JSON.stringify(worktree)};`,
        `const result = await runSandboxed("sh -c", [${JSON.stringify(command)}], worktree, { root: worktree });`,
        "process.stdout.write(JSON.stringify(result));",
        "",
      ].join("\n"),
    );
    return run("/usr/bin/sandbox-exec", ["-p", profile, process.execPath, script], work, { HOME: home });
  }

  it("REQ-026/S-3/AC-7 runs its commands in the outer sandbox when that one denies the home folder", async () => {
    const outcome = await nested(`(version 1)(allow default)(deny file-read* (subpath ${JSON.stringify(home)}))`);
    expect(outcome.code, outcome.stdout + outcome.stderr).toBe(0);
    const { output } = result(outcome);
    expect(output).toContain(MARKER);
    expect(output).not.toContain(CANARY);
  });

  it("REQ-026/S-3/AC-7 runs no command when the outer sandbox can read the home folder", async () => {
    const outcome = await nested("(version 1)(allow default)");
    expect(outcome.code, outcome.stdout + outcome.stderr).toBe(0);
    const { code, output } = result(outcome);
    expect(code).toBe(126);
    expect(output).toContain("ENGINE_SANDBOX_UNAVAILABLE");
    expect(output).not.toContain(MARKER);
    expect(output).not.toContain(CANARY);
  });
});
