import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { replayOnReviewedTests } from "../../../src/loop/review.ts";
import { openStory } from "../../../src/loop/story-context.ts";
import { git, greenDone, RED_TEST_FILE, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const ROUND_TEST = "packages/kernel/test/unit/math-review.test.ts";
const LIST = "scripts/macos-integration-tests.txt";

const PROOFS = [
  `while read f; do test -e "$f" || exit 1; done < ${LIST}`,
  `grep -q ${RED_TEST_FILE} ${LIST}`,
  `test ! -e ${ROUND_TEST}`,
];

describe("REQ-049/S-4 a proof replay drops the macOS list entries of tests the replay tree does not hold", () => {
  it("REQ-049/S-4/AC-2 replays a proof that checks the list on the reviewed tests and leaves the story worktree alone", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      await mkdir(join(worktree, "scripts"), { recursive: true });
      await writeFile(join(worktree, ROUND_TEST), 'import { it } from "vitest";\nit("REQ-010/S-1/AC-1 review round", () => {});\n');
      await writeFile(join(worktree, LIST), `# macOS only\n${ROUND_TEST}\n${RED_TEST_FILE}\n`);
      await git(["add", ROUND_TEST, LIST], worktree);
      await git(["commit", "-q", "-m", "fix(REQ-010/S-1): review round"], worktree);

      const context = await openStory(repo.root, TARGET);
      if (Array.isArray(context)) throw new Error("no story");
      const replays = await replayOnReviewedTests(
        PROOFS.map((command) => ({ proof: { command } })),
        context,
      );

      expect(replays.map((replay) => replay.exitCode)).toEqual([0, 0, 0]);
      expect(await readFile(join(worktree, LIST), "utf8")).toContain(ROUND_TEST);
      expect(await git(["status", "--porcelain"], worktree)).toBe("");
    });
  }, 300_000);
});
