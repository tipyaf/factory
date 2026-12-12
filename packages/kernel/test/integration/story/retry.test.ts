import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appendLine, fakeClaude, fx, jsonLines, redDone, STEPS, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const OVERRIDES = ".factory/state/overrides.jsonl";
const GATES = ".factory/state/gates.jsonl";

describe("REQ-006/S-2 fx story retry", () => {
  it("REQ-006/S-2/AC-3 the command appends both records", async () => {
    await withStoryRepo(async (repo) => {
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "defect", kind: "stuck", problems: [] });
      const gatesBefore = (await jsonLines(repo.root, GATES)).length;
      const overridesBefore = (await jsonLines(repo.root, OVERRIDES)).length;
      const retry = await fx(["story", "retry", TARGET, "--reason", "playbook fixed, try again", "--cause", "kernel"], repo.root);
      expect(retry.code, retry.stdout + retry.stderr).toBe(0);
      const gates = await jsonLines(repo.root, GATES);
      const overrides = await jsonLines(repo.root, OVERRIDES);
      expect(gates).toHaveLength(gatesBefore + 1);
      expect(overrides).toHaveLength(overridesBefore + 1);
      expect(gates.at(-1)).toMatchObject({ stage: "build", target: TARGET, result: "fail", overridden: true });
      expect(gates.at(-1)?.["at"]).toBe(overrides.at(-1)?.["at"]);
      const status = await fx(["story", "status", TARGET], repo.root);
      expect(status.stdout).not.toContain("open defect");
    });
  });
});

describe("REQ-016/S-4 fx story retry with a cause", () => {
  it("REQ-016/S-4/AC-2 records the cause", async () => {
    await withStoryRepo(async (repo) => {
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "defect", kind: "stuck", problems: [] });
      const retry = await fx(["story", "retry", TARGET, "--reason", "fixed by hotfix PR", "--cause", "kernel"], repo.root);
      expect(retry.code, retry.stdout + retry.stderr).toBe(0);
      expect((await jsonLines(repo.root, OVERRIDES)).at(-1)).toMatchObject({ target: TARGET, reason: "fixed by hotfix PR", cause: "kernel" });
    });
  });

  it("REQ-016/S-4/AC-2 a retry without a cause is a usage error", async () => {
    await withStoryRepo(async (repo) => {
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "defect", kind: "stuck", problems: [] });
      const overridesBefore = await jsonLines(repo.root, OVERRIDES);
      const retry = await fx(["story", "retry", TARGET, "--reason", "fixed by hotfix PR"], repo.root);
      expect(retry.code, retry.stdout + retry.stderr).toBe(2);
      expect(await jsonLines(repo.root, OVERRIDES)).toEqual(overridesBefore);
    });
  });

  it("REQ-016/S-4/AC-2 the open defect message tells how to retry with a cause", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "defect", kind: "stuck", problems: [] });
      const fake = await fakeClaude(join(repo.root, "..", "fake"), []);
      const blocked = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(blocked.code).toBe(1);
      const hint = blocked.stdout.split("\n").find((row) => row.includes("DEFECT_OPEN"));
      expect(hint).toMatch(/fx story retry .*--reason .*--cause /);
    });
  });
});
