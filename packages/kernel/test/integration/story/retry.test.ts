import { describe, expect, it } from "vitest";
import { appendLine, fx, jsonLines, STEPS, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const OVERRIDES = ".factory/state/overrides.jsonl";
const GATES = ".factory/state/gates.jsonl";

describe("REQ-006/S-2 fx story retry", () => {
  it("REQ-006/S-2/AC-3 the command appends both records", async () => {
    await withStoryRepo(async (repo) => {
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "defect", kind: "stuck", problems: [] });
      const gatesBefore = (await jsonLines(repo.root, GATES)).length;
      const overridesBefore = (await jsonLines(repo.root, OVERRIDES)).length;
      const retry = await fx(["story", "retry", TARGET, "--reason", "playbook fixed, try again"], repo.root);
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
