import { chmod, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkIntegrity, protectTests } from "../../../src/loop/integrity.ts";
import { openStory, type StoryContext } from "../../../src/loop/story-context.ts";
import { redDone, RED_TEST_FILE, TARGET, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";

const HELPER = "packages/kernel/test/support/helper.ts";

async function context(repo: StoryRepo): Promise<StoryContext> {
  const story = await openStory(repo.root, TARGET);
  if (Array.isArray(story)) throw new Error("no story");
  return story;
}

function brief(problems: readonly { code: string; message: string }[]): string[] {
  return problems.map((item) => `${item.code} ${item.message}`);
}

describe("REQ-004/S-4 test protection and integrity check", () => {
  it("REQ-004/S-4/AC-1 untouched tests pass the check", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      expect(await checkIntegrity(await context(repo))).toEqual([]);
    });
  });

  it("REQ-004/S-4/AC-2 an edited test is found, even with its permissions restored", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await redDone(repo);
      const story = await context(repo);
      await protectTests(story);
      await chmod(join(worktree, RED_TEST_FILE), 0o644);
      await writeFile(join(worktree, RED_TEST_FILE), "// emptied\n");
      expect(brief(await checkIntegrity(story))).toEqual([`TEST_CHANGED ${RED_TEST_FILE} changed after the red commit`]);
    });
  });

  it("REQ-004/S-4/AC-3 added and deleted tests are found", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await redDone(repo);
      await rm(join(worktree, HELPER));
      await writeFile(join(worktree, "packages/kernel/test/unit/extra.test.ts"), "// new\n");
      expect(brief(await checkIntegrity(await context(repo)))).toEqual([
        `TEST_DELETED ${HELPER} was deleted after the red commit`,
        "TEST_ADDED packages/kernel/test/unit/extra.test.ts was added after the red commit",
      ]);
    });
  });

  it("REQ-004/S-4/AC-4 tests are read-only for the developer run", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await redDone(repo);
      const paths = await protectTests(await context(repo));
      expect(paths).toEqual({ writablePaths: ["packages/kernel/src/**"], readOnlyPaths: ["packages/kernel/test/**"] });
      for (const file of [RED_TEST_FILE, HELPER]) {
        expect((await stat(join(worktree, file))).mode & 0o222, file).toBe(0);
      }
    });
  });
});
