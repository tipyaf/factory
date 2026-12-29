import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runAgent } from "../../../src/engine/claude-code.ts";
import { fakeClaude, jsonLines, SUCCESS_OUTPUT, TARGET, withStoryRepo } from "../../support/story-repo.ts";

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

describe("REQ-080/S-3 an agent run keeps no engine session", () => {
  it("REQ-080/S-3/AC-2 the engine gets --no-session-persistence, and the record and raw output are written as before", async () => {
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
      });
      expect(result).toMatchObject({ ok: true, exitCode: 0, status: "success" });
      if (!result.ok) return;
      const rawRef = `.factory/state/raw/${result.runId}.jsonl`;
      expect(await readFile(join(root, rawRef), "utf8")).toBe(await readFile(SUCCESS_OUTPUT, "utf8"));
      const runs = await jsonLines(root, ".factory/state/runs.jsonl");
      expect(runs).toHaveLength(1);
      expect(runs[0]).toMatchObject({ run_id: result.runId, agent: "developer", step: "green", target: TARGET, status: "success", cost_reported: 0.339456, raw_ref: rawRef });
      expect(runs[0]?.["context"]).toMatchObject({ window: 1000000, turns: 1, peak: 42423 });

      const calls = (await fake.calls()).filter((call) => "prompt" in call);
      expect(calls).toHaveLength(1);
      expect(calls[0]?.["args"]).toContain("--no-session-persistence");
    });
  });
});
