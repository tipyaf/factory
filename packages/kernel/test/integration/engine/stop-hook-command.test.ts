// needs-macos (fails on Linux): it starts the sandbox of the agents
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runAgentOnce } from "../../../src/engine/claude-code-run.ts";
import { fakeClaude, PROJECT_FILES } from "../../support/story-repo.ts";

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

describe("REQ-050/S-1 the kernel refuses a stop check it cannot build", () => {
  it("REQ-050/S-1/AC-4 canary: a run with a stop check on a target that is not a story starts no agent", async () => {
    const dir = await mkdtemp(join(tmpdir(), "fx-stop-hook-"));
    temps.push(dir);
    await mkdir(join(dir, ".factory"));
    await writeFile(join(dir, ".factory", "project.yaml"), PROJECT_FILES[".factory/project.yaml"] ?? "");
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
