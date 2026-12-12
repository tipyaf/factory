import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { exists } from "../../../src/loop/util.ts";
import { appendLine, fakeClaude, fx, git, jsonLines, MATH_FILE, MATH_GOOD, redDone, RED_TEST, RED_TEST_FILE, STEPS, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const INTEGRATION = "fx/REQ-010/integration";
const JUNK = "packages/kernel/src/junk.ts";

function line(step: string, state: string): RegExp {
  return new RegExp(`^${step} REQ-010/S-1: ${state}`, "m");
}

describe("REQ-004/S-7 fx story run, resumable", () => {
  it("REQ-004/S-7/AC-1 runs start, red, green and land end to end", async () => {
    await withStoryRepo(async (repo) => {
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [RED_TEST_FILE]: RED_TEST } }, { write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      for (const step of ["start", "red", "green", "land"]) expect(result.stdout).toMatch(line(step, "done"));
      expect(await git(["log", "-1", "--format=%s", `${INTEGRATION}^`], repo.root)).toBe("land(REQ-010/S-1)");
      expect((await fake.prompts()).length).toBe(2);
      const status = await fx(["story", "status", TARGET], repo.root);
      expect(status.stdout).toContain("landed");
    });
  });

  it("REQ-004/S-7/AC-2 resumes after a crash in green from a clean worktree", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await redDone(repo);
      await mkdir(join(worktree, "packages/kernel/src"), { recursive: true });
      await writeFile(join(worktree, JUNK), 'export const junk: number = "x";\n');
      await writeFile(join(worktree, MATH_FILE), "export function double(\n");
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(result.stdout).toMatch(line("red", "skipped"));
      expect(result.stdout).toMatch(line("green", "done"));
      expect(await fake.prompts()).toHaveLength(1);
      const steps = await jsonLines(repo.root, STEPS);
      expect(steps.find((record) => record["step"] === "discard")).toMatchObject({ target: TARGET, paths: [JUNK, MATH_FILE] });
      expect(await git(["ls-tree", "-r", "--name-only", INTEGRATION, "packages/kernel/src"], repo.root)).toBe(`packages/kernel/src/index.ts\n${MATH_FILE}`);
    });
  });

  it("REQ-004/S-7/AC-3 an already landed story runs nothing", async () => {
    await withStoryRepo(async (repo) => {
      await appendLine(repo.root, STEPS, { at: "2026-12-07T10:00:00.000Z", level: "L0", target: TARGET, step: "landed" });
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ exit: 1 }]);
      const result = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(result.code).toBe(0);
      expect(result.stdout).toContain("already landed");
      expect(await fake.calls()).toEqual([]);
      expect(await exists(join(repo.worktrees, "REQ-010-S-1"))).toBe(false);
    });
  });

  it("REQ-004/S-7/AC-4 an open defect blocks run until it is retried", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "defect", kind: "stuck", problems: [] });
      const fake = await fakeClaude(join(repo.root, "..", "fake"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const blocked = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(blocked.code).toBe(1);
      expect(blocked.stdout).toMatch(/DEFECT_OPEN .*stuck/);
      expect(await fake.prompts()).toHaveLength(0);
      expect((await fx(["story", "status", TARGET], repo.root)).stdout).toContain("stuck");
      const retry = await fx(["story", "retry", TARGET, "--reason", "playbook fixed, try again", "--cause", "kernel"], repo.root);
      expect(retry.code, retry.stdout + retry.stderr).toBe(0);
      const overrides = await jsonLines(repo.root, ".factory/state/overrides.jsonl");
      expect(overrides.at(-1)).toMatchObject({ stage: "build", target: TARGET, reason: "playbook fixed, try again", by: "Ada", previous_result: "fail" });
      const again = await fx(["story", "run", TARGET], repo.root, fake.env);
      expect(again.code, again.stdout + again.stderr).toBe(0);
      expect(again.stdout).toMatch(line("red", "skipped"));
      expect(again.stdout).toMatch(line("green", "done"));
      expect(await fake.prompts()).toHaveLength(1);
    });
  });
});
