import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runAgentOnce } from "../../../src/engine/claude-code-run.ts";
import { problem } from "../../../src/spec/common.ts";
import type { Problem } from "../../../src/spec/read.ts";
import type { RunLimitCode } from "../../../src/story/run-limits.ts";
import { removeSessionFolders } from "../../support/locked-folders.ts";
import { fakeClaude, jsonLines, TARGET, withStoryRepo, type FakeRun } from "../../support/story-repo.ts";

const change: { limit: RunLimitCode | null; left: boolean } = { limit: null, left: false };

// No container can start here: the engine runs directly, and its result gets what a container run adds to it.
vi.mock("../../../src/engine/start.ts", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../../src/engine/start.ts")>();
  const startEngine: typeof real.startEngine = async (kind, call) => {
    const result = await real.startEngine(kind, call);
    if (!result.ok) return result;
    return { ...result, end: { ...result.end, limit: change.limit, left: change.left }, cleanup: [problem("CONTAINER_PROXY", "the proxy cannot be closed", 1)] };
  };
  return { ...real, startEngine };
});

const saved = { ...process.env };

afterEach(() => {
  for (const key of ["FX_CLAUDE_BIN", "FX_FAKE_CLAUDE"]) {
    if (saved[key] === undefined) Reflect.deleteProperty(process.env, key);
    else process.env[key] = saved[key];
  }
});

describe("REQ-061/S-3 an agent run whose clean-up fails", () => {
  it("REQ-061/S-3 canary: the run is recorded with its cost, then the clean-up is a problem of its own", async () => {
    const cases = [
      [{ limit: null, left: false }, ["CONTAINER_PROXY"]],
      [{ limit: "RUN_MEMORY_LIMIT", left: false }, ["RUN_MEMORY_LIMIT", "CONTAINER_PROXY"]],
      [{ limit: null, left: true }, ["AGENT_PROCESS_LEFT", "CONTAINER_PROXY"]],
    ] as const;
    for (const [end, expected] of cases) {
      Object.assign(change, end);
      await withStoryRepo(async ({ root }) => {
        const fake = await fakeClaude(join(root, "..", "fake"), [{}]);
        Object.assign(process.env, fake.env);
        const input = { agent: "developer", playbook: "You write code.", prompt: "Write the code.", writablePaths: ["packages/kernel/src/**"], readOnlyPaths: [], target: TARGET, step: "green", attempt: 1 };
        const result = await runAgentOnce({ ...input, root, workdir: root });
        expect(result.ok ? [] : result.problems.map((item) => item.code)).toEqual(expected);
        const runs = await jsonLines(root, ".factory/state/runs.jsonl");
        expect(runs).toHaveLength(1);
        expect(runs[0]).toMatchObject({ agent: "developer", target: TARGET });
        expect(runs[0]?.["cost_reported"]).toBeGreaterThan(0);
      });
    }
  });
});

/** The problems of a run ended at the memory limit, whose session plays `run`. */
async function limitedProblems(run: FakeRun): Promise<readonly Problem[]> {
  Object.assign(change, { limit: "RUN_MEMORY_LIMIT", left: false });
  return withStoryRepo(async ({ root }) => {
    const fake = await fakeClaude(join(root, "..", "fake"), [run]);
    Object.assign(process.env, fake.env);
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      const input = { agent: "developer", playbook: "You write code.", prompt: "Write the code.", writablePaths: ["packages/kernel/src/**"], readOnlyPaths: [], target: TARGET, step: "green", attempt: 1 };
      const result = await runAgentOnce({ ...input, root, workdir: root });
      return result.ok ? [] : result.problems;
    } finally {
      stderr.mockRestore();
      await removeSessionFolders(fake);
    }
  });
}

describe("REQ-071/S-1 a run ended at a limit whose folder cannot be removed", () => {
  it("REQ-071/S-1/AC-5 has the same problems as without the locked folder", async () => {
    const expected = await limitedProblems({});
    expect(expected.map((item) => item.code)).toEqual(["RUN_MEMORY_LIMIT", "CONTAINER_PROXY"]);
    expect(await limitedProblems({ closedFolder: "closed" })).toEqual(expected);
  });
});
