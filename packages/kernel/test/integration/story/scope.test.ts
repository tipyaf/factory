import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fakeClaude, fx, git, greenDone, jsonLines, MATH_FILE, MATH_GOOD, redDone, STEPS, TARGET, withStoryRepo, type FakeRun } from "../../support/story-repo.ts";

const STORY_BRANCH = "fx/REQ-010/S-1";
const NOTES = "docs/notes.md";
const REVIEW_FILE = ".fx/review.yaml";
const GOOD: FakeRun = { write: { [MATH_FILE]: MATH_GOOD } };

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

function discards(steps: readonly Record<string, unknown>[], agent: string): Record<string, unknown>[] {
  return steps.filter((record) => record["step"] === "discard" && record["agent"] === agent);
}

describe("REQ-015/S-4 changes outside the writable paths are restored", () => {
  it("REQ-015/S-4/AC-2 a developer run that writes outside its paths is taken back and fails", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await redDone(repo);
      const outside: FakeRun = { write: { [MATH_FILE]: MATH_GOOD, [NOTES]: "notes\n" } };
      const fake = await fakeClaude(join(repo.root, "..", "fake-green"), [outside, GOOD]);
      const result = await fx(["story", "green", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await exists(join(worktree, NOTES))).toBe(false);
      const touched = await git(["log", "--format=", "--name-only", STORY_BRANCH], repo.root);
      expect(touched.split("\n")).not.toContain(NOTES);
      const steps = await jsonLines(repo.root, STEPS);
      const developer = discards(steps, "developer");
      expect(developer).toHaveLength(1);
      expect(developer[0]).toMatchObject({ target: TARGET, reason: "outside writable paths" });
      expect(developer[0]?.["paths"]).toEqual([NOTES]);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(2);
      expect(prompts[0]).not.toContain("writable paths");
      expect(prompts[1]).toContain("writable paths");
      expect(prompts[1]).toContain(NOTES);
    });
  });

  it("REQ-015/S-4/AC-3 a reviewer run that changes code is taken back and the review goes on", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      const reviewer: FakeRun = { write: { [REVIEW_FILE]: "format: 1\nfindings: []\n", [MATH_FILE]: "export const broken = true;\n" } };
      const fake = await fakeClaude(join(repo.root, "..", "fake-review"), [reviewer]);
      const result = await fx(["story", "review", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await fake.prompts()).toHaveLength(1);
      const steps = await jsonLines(repo.root, STEPS);
      const review = steps.filter((record) => record["step"] === "review");
      expect(review).toHaveLength(1);
      expect(review[0]?.["findings"]).toEqual([]);
      expect(await readFile(join(worktree, MATH_FILE), "utf8")).toBe(MATH_GOOD);
      expect(await git(["status", "--porcelain=v1", "--", MATH_FILE], worktree)).toBe("");
      const reviewerDiscards = discards(steps, "reviewer");
      expect(reviewerDiscards).toHaveLength(1);
      expect(reviewerDiscards[0]).toMatchObject({ target: TARGET, reason: "outside writable paths" });
      expect(reviewerDiscards[0]?.["paths"]).toEqual([MATH_FILE]);
    });
  });
});
