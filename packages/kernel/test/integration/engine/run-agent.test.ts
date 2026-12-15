import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runAgent } from "../../../src/engine/claude-code.ts";
import { FIXTURES, fakeClaude, jsonLines, SUCCESS_OUTPUT, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const INPUT = {
  agent: "test-author",
  playbook: "You write tests.",
  prompt: "Write the tests.",
  writablePaths: ["packages/kernel/test/**"],
  readOnlyPaths: [],
  target: TARGET,
  step: "red",
  attempt: 1,
};

const saved = { ...process.env };

afterEach(() => {
  for (const key of ["FX_CLAUDE_BIN", "FX_FAKE_CLAUDE"]) {
    if (saved[key] === undefined) Reflect.deleteProperty(process.env, key);
    else process.env[key] = saved[key];
  }
});

describe("REQ-004/S-2 run an agent through headless Claude Code", () => {
  it("REQ-004/S-2/AC-3 saves the raw output and records the run", async () => {
    await withStoryRepo(async ({ root }) => {
      const fake = await fakeClaude(join(root, "..", "fake"), [{ write: { "packages/kernel/test/unit/a.test.ts": "// a\n" } }]);
      Object.assign(process.env, fake.env);
      const result = await runAgent({ ...INPUT, root, workdir: root });
      expect(result).toMatchObject({ ok: true, exitCode: 0, status: "success" });
      if (!result.ok) return;
      expect(result.runId).toMatch(/^run-\d{8}T\d{9}Z-\d{4}$/);
      const raw = await readFile(join(root, ".factory", "state", "raw", `${result.runId}.jsonl`), "utf8");
      expect(raw).toBe(await readFile(SUCCESS_OUTPUT, "utf8"));
      const runs = await jsonLines(root, ".factory/state/runs.jsonl");
      expect(runs).toEqual([
        expect.objectContaining({ run_id: result.runId, agent: "test-author", step: "red", attempt: 1, target: TARGET, raw_ref: `.factory/state/raw/${result.runId}.jsonl` }),
      ]);
      expect(await fake.prompts()).toEqual(["Write the tests."]);
      const [call] = (await fake.calls()).filter((item) => "prompt" in item);
      expect(call?.["cwd"]).toBe(await import("node:fs/promises").then((fs) => fs.realpath(root)));
      expect(await readFile(join(root, "packages/kernel/test/unit/a.test.ts"), "utf8")).toBe("// a\n");
    });
  });

  it("REQ-025/S-2/AC-5 a refused agent run records its reason in runs.jsonl", async () => {
    await withStoryRepo(async ({ root }) => {
      const fake = await fakeClaude(join(root, "..", "fake"), [{ output: join(FIXTURES, "usage-limit-2.1.307.jsonl") }]);
      Object.assign(process.env, fake.env);
      const result = await runAgent({ ...INPUT, root, workdir: root });
      expect(result).toMatchObject({ ok: true, status: "error" });
      const last = (await jsonLines(root, ".factory/state/runs.jsonl")).at(-1);
      expect(last?.["status"]).toBe("error");
      expect(last?.["reason"]).toEqual({ code: "usage_limit_reached", message: "You've hit your session limit · resets 12:50am (Europe/Paris)" });
    });
  });

  it("REQ-004/S-2/AC-4 another Claude Code version stops before the run", async () => {
    await withStoryRepo(async ({ root }) => {
      const fake = await fakeClaude(join(root, "..", "fake"), [{}], "9.9.9");
      Object.assign(process.env, fake.env);
      const result = await runAgent({ ...INPUT, root, workdir: root });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.problems.map((item) => item.code)).toEqual(["ENGINE_VERSION_MISMATCH"]);
      expect(result.problems[0]?.message).toContain("9.9.9");
      expect(await fake.prompts()).toEqual([]);
      expect(await jsonLines(root, ".factory/state/runs.jsonl")).toEqual([]);
    });
  });
});
