import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { runAgentOnce } from "../../../src/engine/claude-code-run.ts";
import { stopHookCommand } from "../../../src/story/red-check.ts";
import { shellWords } from "../../support/shell-words.ts";
import { fakeClaude } from "../../support/story-repo.ts";

/** A root that `sh` would split, expand and cut if the hook did not quote it. */
const ROOT = "/r oot/it's $(touch pwned); `id` & x";
const MAIN = fileURLToPath(new URL("../../../src/cli/main.ts", import.meta.url));

const ENV_KEYS = ["FX_CLAUDE_BIN", "FX_FAKE_CLAUDE"];
const saved = { ...process.env };
const temps: string[] = [];

afterEach(async () => {
  for (const key of ENV_KEYS) {
    if (saved[key] === undefined) Reflect.deleteProperty(process.env, key);
    else process.env[key] = saved[key];
  }
  for (const temp of temps.splice(0)) await rm(temp, { recursive: true, force: true });
});

describe("REQ-050/S-1 the kernel's own stop hook command line", () => {
  it("REQ-050/S-1/AC-4 canary: the kernel's hook line quotes a hostile root and refuses a target that is not a story", async () => {
    const line = stopHookCommand({ node: process.execPath, main: MAIN, target: "REQ-010/S-1", root: ROOT });
    expect(typeof line).toBe("string");
    expect(shellWords(String(line))).toEqual([process.execPath, MAIN, "red-check", "REQ-010/S-1", "--root", ROOT, "--stop-hook"]);

    for (const target of ["REQ-010", "REQ-010/S-1'; touch pwned; '", "REQ-010/S-1 $(id)", "REQ-010/S-1`id`", "../REQ-010/S-1", ""]) {
      expect(stopHookCommand({ node: process.execPath, main: MAIN, target, root: ROOT })).toBeUndefined();
    }

    const dir = await mkdtemp(join(tmpdir(), "fx-stop-hook-"));
    temps.push(dir);
    const claude = await fakeClaude(join(dir, "fake"), []);
    Object.assign(process.env, claude.env);
    const result = await runAgentOnce({
      root: dir,
      agent: "test-author",
      playbook: "You write tests.",
      prompt: "Write the tests.",
      workdir: dir,
      writablePaths: ["packages/kernel/test/**"],
      readOnlyPaths: [],
      target: "REQ-010/S-1",
      step: "red",
      attempt: 1,
      stopCheck: { target: "REQ-010/S-1'; touch pwned; '" },
    });
    expect(result.ok).toBe(false);
    const codes = result.ok ? [] : result.problems.map((problem) => problem.code);
    expect(codes).toEqual(["AGENT_STOP_CHECK_TARGET"]);
    expect((await claude.calls()).filter((call) => "prompt" in call)).toEqual([]);
  });
});
