import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { replayOnReviewedTests } from "../../../src/loop/review.ts";
import { openStory } from "../../../src/loop/story-context.ts";
import { git, greenDone, MATH_FILE, MATH_GOOD, RED_TEST_FILE, type StoryRepo, TARGET, withStoryRepo } from "../../support/story-repo.ts";

const ROUND_TEST = "packages/kernel/test/unit/math-review.test.ts";
const LIST = "scripts/macos-integration-tests.txt";

async function replayThroughLink(repo: StoryRepo, worktree: string, target: string): Promise<void> {
  await mkdir(join(worktree, "scripts"), { recursive: true });
  await symlink(target, join(worktree, LIST));
  await git(["add", LIST], worktree);
  await git(["commit", "-q", "-m", "fix(REQ-010/S-1): review round"], worktree);
  const context = await openStory(repo.root, TARGET);
  if (Array.isArray(context)) throw new Error("no story");
  await replayOnReviewedTests([{ proof: { command: "true" } }], context).catch(() => undefined);
}

describe("REQ-095/S-1 the replay of the proofs of a review leaves the macOS list as the story committed it", () => {
  it("REQ-095/S-1/AC-4 replays a proof on the committed text of the list, also when it names a test that the replayed tree does not hold", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      await mkdir(join(worktree, "scripts"), { recursive: true });
      await writeFile(join(worktree, ROUND_TEST), 'import { it } from "vitest";\nit("REQ-010/S-1/AC-1 review round", () => {});\n');
      await writeFile(join(worktree, LIST), `${ROUND_TEST}\n${RED_TEST_FILE}\n`);
      await git(["add", ROUND_TEST, LIST], worktree);
      await git(["commit", "-q", "-m", "fix(REQ-010/S-1): review round"], worktree);

      const context = await openStory(repo.root, TARGET);
      if (Array.isArray(context)) throw new Error("no story");
      const proofs = [`printf '%s\\n' ${ROUND_TEST} ${RED_TEST_FILE} | cmp - ${LIST}`, `test ! -e ${ROUND_TEST}`];
      const replays = await replayOnReviewedTests(
        proofs.map((command) => ({ proof: { command } })),
        context,
      );

      expect(replays.map((replay) => replay.exitCode)).toEqual([0, 0]);
      expect(await readFile(join(worktree, LIST), "utf8")).toBe(`${ROUND_TEST}\n${RED_TEST_FILE}\n`);
      expect(await git(["status", "--porcelain"], worktree)).toBe("");
    });
  });
});

describe("REQ-049/S-4 a proof replay drops the macOS list entries of tests the replay tree does not hold", () => {
  it("REQ-049/S-4/AC-2 a list committed as a link to a story worktree file does not rewrite that file", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      await replayThroughLink(repo, worktree, join(worktree, MATH_FILE));

      expect(await readFile(join(worktree, MATH_FILE), "utf8")).toBe(MATH_GOOD);
      expect(await git(["status", "--porcelain"], worktree)).toBe("");
    });
  });

  it("REQ-049/S-4/AC-2 a list committed as a link to a file outside both trees does not truncate that file", async () => {
    const outside = await mkdtemp(join(tmpdir(), "replay-list-victim-"));
    try {
      const victim = join(outside, "victim.txt");
      await writeFile(victim, "first line\nsecond line\n");
      await withStoryRepo(async (repo) => {
        const worktree = await greenDone(repo);
        await replayThroughLink(repo, worktree, victim);

        expect(await readFile(victim, "utf8")).toBe("first line\nsecond line\n");
        expect(await git(["status", "--porcelain"], worktree)).toBe("");
      });
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});
