import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appendLine, fx, git, jsonLines, STEPS, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const GATES = ".factory/state/gates.jsonl";

describe("REQ-004/S-1 story worktree and branches", () => {
  it("REQ-004/S-1/AC-1 creates the branches, the worktree and a started record", async () => {
    await withStoryRepo(async ({ root, worktrees }) => {
      const result = await fx(["story", "start", TARGET], root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const main = await git(["rev-parse", "main"], root);
      expect(await git(["rev-parse", "fx/REQ-010/integration"], root)).toBe(main);
      expect(await git(["rev-parse", "fx/REQ-010/S-1"], root)).toBe(main);
      const worktree = join(worktrees, "REQ-010-S-1");
      expect(await git(["branch", "--show-current"], worktree)).toBe("fx/REQ-010/S-1");
      const steps = await jsonLines(root, STEPS);
      expect(steps).toEqual([expect.objectContaining({ target: TARGET, step: "started", level: "L0" })]);
      expect(Number.isNaN(Date.parse(String(steps[0]?.["at"])))).toBe(false);
      expect(await git(["status", "--porcelain"], worktree)).toBe("");
    });
  });

  it("REQ-004/S-1/AC-2 a failed specs gate blocks the start", async () => {
    await withStoryRepo(async ({ root }) => {
      const [first] = await jsonLines(root, GATES);
      await appendLine(root, GATES, { ...first, at: "2099-01-01T00:00:00.000Z", result: "fail" });
      const result = await fx(["story", "start", TARGET], root);
      expect(result.code).toBe(1);
      expect(result.stdout).toContain("GATE_NOT_PASSED");
      expect(await git(["branch", "--list", "fx/*"], root)).toBe("");
      expect(await jsonLines(root, STEPS)).toEqual([]);
    });
  });

  it("REQ-004/S-1/AC-3 a dependency must have landed", async () => {
    await withStoryRepo(async ({ root }) => {
      const blocked = await fx(["story", "start", "REQ-010/S-2"], root);
      expect(blocked.code).toBe(1);
      expect(blocked.stdout).toMatch(/DEPENDENCY_NOT_LANDED .*REQ-010\/S-1/);
      expect(await git(["branch", "--list", "fx/*"], root)).toBe("");
      await appendLine(root, STEPS, { at: "2026-12-07T10:00:00.000Z", level: "L0", target: TARGET, step: "landed" });
      expect((await fx(["story", "start", "REQ-010/S-2"], root)).code).toBe(0);
      expect((await fx(["story", "start", "REQ-010/S-9"], root)).code).toBe(1);
      expect((await fx(["story", "start", "REQ-10/S-1"], root)).code).toBe(2);
    });
  });

  it("REQ-004/S-1/AC-4 starting twice reuses the branch and the worktree", async () => {
    await withStoryRepo(async ({ root, worktrees }) => {
      await fx(["story", "start", TARGET], root);
      const worktree = join(worktrees, "REQ-010-S-1");
      await writeFile(join(worktree, "note.txt"), "work\n");
      await git(["add", "note.txt"], worktree);
      await git(["commit", "-q", "-m", "work"], worktree);
      const head = await git(["rev-parse", "HEAD"], worktree);
      const again = await fx(["story", "start", TARGET], root);
      expect(again.code, again.stdout + again.stderr).toBe(0);
      expect(await git(["rev-parse", "fx/REQ-010/S-1"], root)).toBe(head);
      expect((await jsonLines(root, STEPS)).filter((record) => record["step"] === "started")).toHaveLength(1);
    });
  });
});
