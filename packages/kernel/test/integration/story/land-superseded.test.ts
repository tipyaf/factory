import { chmod, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { filesUnder, fingerprintFiles } from "../../../src/loop/worktree.ts";
import { appendLine, fx, git, greenDone, MATH_FILE, MATH_GOOD, STEPS, TARGET, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";
import type { RunResult } from "../../support/temp-workspace.ts";

const INTEGRATION = "fx/REQ-010/integration";
const TEST_DIR = "packages/kernel/test";

function reviewTest(name: string): string {
  return [
    'import { expect, it } from "vitest";',
    'import { double } from "../../src/math.ts";',
    `it("REQ-010/S-1/AC-1 doubles again (${name})", () => { expect(double(3)).toBe(6); });`,
    "",
  ].join("\n");
}

async function commitFile(worktree: string, path: string, text: string, message: string): Promise<void> {
  await chmod(join(worktree, path), 0o644).catch(() => undefined);
  await writeFile(join(worktree, path), text);
  await git(["add", "--", path], worktree);
  await git(["commit", "-q", "--no-verify", "-m", message], worktree);
}

/** Two fix rounds on the story branch and their records; the first round is superseded when `superseded`. */
async function twoRounds(repo: StoryRepo, superseded: boolean): Promise<void> {
  const worktree = await greenDone(repo);
  await commitFile(worktree, `${TEST_DIR}/unit/math-review-1.test.ts`, reviewTest("round 1"), `test(${TARGET}): review`);
  await commitFile(worktree, `${TEST_DIR}/unit/math-review-2.test.ts`, reviewTest("round 2"), `test(${TARGET}): review`);
  await commitFile(worktree, MATH_FILE, `// reviewed\n${MATH_GOOD}`, `feat(${TARGET}): review fix`);
  const finding = {
    title: "Double is not checked",
    severity: "high",
    criterion: `${TARGET}/AC-1`,
    proof: { command: "false", output: "it fails" },
    class: "fix",
  };
  const firstAt = new Date().toISOString();
  const base = { level: "L0", target: TARGET };
  await appendLine(repo.root, STEPS, { ...base, at: firstAt, step: "review", findings: [finding] });
  await appendLine(repo.root, STEPS, { ...base, at: new Date().toISOString(), step: "review_red" });
  if (superseded) {
    await appendLine(repo.root, STEPS, {
      ...base,
      at: new Date().toISOString(),
      step: "review_superseded",
      source: "retry",
      reason: "the story was retried",
      reviewAt: firstAt,
    });
  }
  await appendLine(repo.root, STEPS, { ...base, at: new Date().toISOString(), step: "review", findings: [finding] });
  const fingerprints = await fingerprintFiles(worktree, await filesUnder(worktree, TEST_DIR));
  await appendLine(repo.root, STEPS, { ...base, at: new Date().toISOString(), step: "review_red", fingerprints });
  await appendLine(repo.root, STEPS, { ...base, at: new Date().toISOString(), step: "review_fixed" });
}

describe("REQ-040/S-3 landing a story branch with the review commit of a superseded round", () => {
  it("REQ-040/S-3/AC-2 the branch lands with a superseded round, and is refused without the review_superseded record", async () => {
    const landed: RunResult = await withStoryRepo(async (repo) => {
      await twoRounds(repo, true);
      return fx(["story", "land", TARGET], repo.root);
    });
    expect(landed.stdout + landed.stderr).not.toContain("COMMIT_ORDER");

    await withStoryRepo(async (repo) => {
      await twoRounds(repo, false);
      const before = await git(["rev-parse", INTEGRATION], repo.root);
      const result = await fx(["story", "land", TARGET], repo.root);
      expect(result.stdout).toContain("COMMIT_ORDER");
      expect(result.stdout).toContain("is a second review commit");
      expect(await git(["rev-parse", INTEGRATION], repo.root)).toBe(before);
    });
  });
});
