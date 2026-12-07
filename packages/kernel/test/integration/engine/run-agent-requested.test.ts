import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runAgent } from "../../../src/engine/claude-code.ts";
import { fakeClaude, jsonLines, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const saved = { ...process.env };

afterEach(() => {
  for (const key of ["FX_CLAUDE_BIN", "FX_FAKE_CLAUDE"]) {
    if (saved[key] === undefined) Reflect.deleteProperty(process.env, key);
    else process.env[key] = saved[key];
  }
});

describe("REQ-006/S-4 an agent run records its requested settings", () => {
  it("REQ-006/S-4/AC-3 the run record keeps the model and effort the agent ran with", async () => {
    await withStoryRepo(async ({ root }) => {
      const fake = await fakeClaude(join(root, "..", "fake"), [{}]);
      Object.assign(process.env, fake.env);
      const result = await runAgent({
        root,
        workdir: root,
        agent: "developer",
        playbook: "You write code.",
        prompt: "Write the code.",
        writablePaths: ["packages/kernel/src/**"],
        readOnlyPaths: [],
        target: TARGET,
        step: "green",
        attempt: 1,
        model: "claude-sonnet-5-5",
        effort: "medium",
      });
      expect(result.ok).toBe(true);
      const runs = await jsonLines(root, ".factory/state/runs.jsonl");
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({ agent: "developer", requested_model: "claude-sonnet-5-5", effort: "medium" });
    });
  });
});
