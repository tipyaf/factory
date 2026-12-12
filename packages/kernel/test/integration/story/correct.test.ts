import { describe, expect, it } from "vitest";
import { appendLine, fx, jsonLines, PROJECT_FILES, STEPS, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const CORRECTIONS = ".factory/state/corrections.jsonl";
const L1 = { ".factory/project.yaml": (PROJECT_FILES[".factory/project.yaml"] ?? "").replace("autonomy_level: L0", "autonomy_level: L1") };
const REASON = "fixture spelled apart by hand";

describe("REQ-020/S-6 fx story correct", () => {
  it("REQ-020/S-6/AC-3 records the correction of a landed story", async () => {
    await withStoryRepo(async (repo) => {
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L1", target: TARGET, step: "landed" });
      const result = await fx(["story", "correct", TARGET, "--reason", REASON, "--cause", "kernel", "--commit", "5146475"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toContain(`corrected ${TARGET}: kernel`);
      const last = (await jsonLines(repo.root, CORRECTIONS)).at(-1);
      expect(last).toMatchObject({ level: "L1", target: TARGET, by: "Ada", reason: REASON, cause: "kernel", commit: "5146475" });
      expect(typeof last?.["at"]).toBe("string");
    }, L1);
  });

  it("REQ-020/S-6/AC-3 refuses a story that has not landed", async () => {
    await withStoryRepo(async (repo) => {
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L1", target: TARGET, step: "landed" });
      const result = await fx(["story", "correct", "REQ-010/S-2", "--reason", REASON, "--cause", "kernel"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout).toContain("CORRECT_NOT_LANDED");
      expect(await jsonLines(repo.root, CORRECTIONS)).toEqual([]);
    }, L1);
  });

  it("REQ-020/S-6/AC-3 prints one JSON document with --json, options in any order", async () => {
    await withStoryRepo(async (repo) => {
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L1", target: TARGET, step: "landed" });
      const result = await fx(["story", "correct", TARGET, "--commit", "5146475", "--cause", "kernel", "--reason", REASON, "--json"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(() => JSON.parse(result.stdout) as unknown).not.toThrow();
      expect((await jsonLines(repo.root, CORRECTIONS)).at(-1)).toMatchObject({ target: TARGET, cause: "kernel", commit: "5146475" });
    }, L1);
  });
});
