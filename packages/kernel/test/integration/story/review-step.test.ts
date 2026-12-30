import { access } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appendLine, CUT, fakeClaude, fx, greenDone, jsonLines, redDone, STEPS, TARGET, withStoryRepo, type FakeRun } from "../../support/story-repo.ts";

const REVIEW_FILE = ".fx/review.yaml";

const REVIEW = [
  "format: 1",
  "findings:",
  "  - title: Half of an odd number is wrong",
  "    severity: high",
  "    criterion: REQ-010/S-1/AC-1",
  "    proof:",
  "      command: \"false\"",
  "      output: it fails",
  "  - title: Double overflows",
  "    severity: high",
  "    criterion: REQ-010/S-1/AC-1",
  "    proof:",
  "      command: \"true\"",
  "      output: it passes",
  "",
].join("\n");

const INVALID: FakeRun = { write: { [REVIEW_FILE]: "format: 1\nfindings:\n  - title: No severity\n" } };

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

describe("REQ-011/S-3 fx story review", () => {
  it("REQ-011/S-3/AC-2 replays each proof and records the classified findings", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-review"), [{ write: { [REVIEW_FILE]: REVIEW } }]);
      const result = await fx(["story", "review", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await fake.prompts()).toHaveLength(1);
      const steps = await jsonLines(repo.root, STEPS);
      const review = steps.at(-1);
      expect(review).toMatchObject({ step: "review", target: TARGET });
      const findings = review?.["findings"] as Record<string, unknown>[];
      expect(findings.map((finding) => finding["class"])).toEqual(["fix", "unproven"]);
      expect(findings.map((finding) => finding["title"])).toEqual(["Half of an odd number is wrong", "Double overflows"]);
      expect(result.stdout).toContain("Half of an odd number is wrong");
      expect(result.stdout).toContain("Double overflows");
      expect(await exists(join(worktree, REVIEW_FILE))).toBe(false);
    });
  });

  it("REQ-011/S-3/AC-2 an invalid review twice is a review_failed defect", async () => {
    await withStoryRepo(async (repo) => {
      await greenDone(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-review"), [INVALID]);
      const result = await fx(["story", "review", TARGET], repo.root, fake.env);
      expect(result.code).toBe(1);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(2);
      expect(prompts[1]).toContain("REVIEW_INVALID");
      expect(prompts[0]).not.toContain("REVIEW_INVALID");
      const steps = await jsonLines(repo.root, STEPS);
      expect(steps.at(-1)).toMatchObject({ step: "defect", kind: "review_failed", target: TARGET });
      expect(steps.some((record) => record["step"] === "review")).toBe(false);
    });
  });

  it("REQ-011/S-3/AC-3 a second review does not run the reviewer", async () => {
    await withStoryRepo(async (repo) => {
      await greenDone(repo);
      await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "review", findings: [] });
      const fake = await fakeClaude(join(repo.root, "..", "fake-review"), [{ write: { [REVIEW_FILE]: REVIEW } }]);
      const result = await fx(["story", "review", TARGET], repo.root, fake.env);
      expect(result.stdout).toContain("REVIEW_DONE");
      expect(result.code).toBe(0);
      expect(await fake.prompts()).toHaveLength(0);
      const steps = await jsonLines(repo.root, STEPS);
      expect(steps.filter((record) => record["step"] === "review")).toHaveLength(1);
    });
  });

  it("REQ-011/S-3/AC-3 no review before green", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-review"), [{ write: { [REVIEW_FILE]: REVIEW } }]);
      const result = await fx(["story", "review", TARGET], repo.root, fake.env);
      expect(result.stdout + result.stderr).toContain("GREEN_MISSING");
      expect(result.code).not.toBe(0);
      expect(await fake.prompts()).toHaveLength(0);
    });
  });

  it("REQ-011/S-3/AC-2 the review of a run that did not end is not read, and the reviewer runs again", async () => {
    await withStoryRepo(async (repo) => {
      await greenDone(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-review"), [{ write: { [REVIEW_FILE]: "format: 1\nfindings: []\n" }, ...CUT }, { write: { [REVIEW_FILE]: REVIEW } }]);
      const result = await fx(["story", "review", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const prompts = await fake.prompts();
      expect(prompts).toHaveLength(2);
      expect(prompts[1]).toContain("ENGINE_FAILED");
      const reviews = (await jsonLines(repo.root, STEPS)).filter((record) => record["step"] === "review");
      expect(reviews.map((record) => (record["findings"] as unknown[]).length)).toEqual([2]);
    });
  });
});
