import { lstat, mkdir, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { replayOnReviewedTests } from "../../../src/loop/review.ts";
import { COMPONENT, LINK_TARGET, OUTSIDE_TEXT, put, textOf, TRACKED_TEST, withLinkRepo } from "../../support/link-repo.ts";
import { fakeClaude, fx, git, greenDone, jsonLines, STEPS, TARGET, withStoryRepo, type FakeRun } from "../../support/story-repo.ts";

const REVIEW_FILE = ".fx/review.yaml";
const REVIEW = "format: 1\nfindings: []\n";

describe("the review stays inside the worktrees (hotfix after checkpoint A2)", () => {
  it("takes no review through a link, on the file or on its folder", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await greenDone(repo);
      const outside = join(repo.root, "..", "outside");
      await mkdir(outside);
      await writeFile(join(outside, "review.yaml"), REVIEW);
      const folder: FakeRun = { symlinks: { ".fx": outside } };
      const file: FakeRun = { symlinks: { [REVIEW_FILE]: join(outside, "review.yaml") } };
      const fake = await fakeClaude(join(repo.root, "..", "fake-review"), [folder, file]);
      const result = await fx(["story", "review", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain("REVIEW_INVALID");
      expect(await fake.prompts()).toHaveLength(2);
      expect((await jsonLines(repo.root, STEPS)).filter((record) => record["step"] === "review")).toEqual([]);
      expect(await readdir(outside)).toEqual(["review.yaml"]);
      expect(await textOf(join(outside, "review.yaml"))).toBe(REVIEW);
      expect(await lstat(join(worktree, REVIEW_FILE)).catch(() => undefined)).toBeUndefined();
    });
  });

  it("builds the replay tree without deleting behind a component folder that is a link", async () => {
    await withLinkRepo(async (repo) => {
      await put(repo.outside, "test/keep.txt", OUTSIDE_TEXT);
      await git(["commit", "-q", "--allow-empty", "-m", `feat(${LINK_TARGET}): green`], repo.worktree);
      await rm(join(repo.worktree, COMPONENT), { recursive: true });
      await symlink(repo.outside, join(repo.worktree, COMPONENT));
      await git(["add", "-A"], repo.worktree);
      await git(["commit", "-q", "-m", `fix(${LINK_TARGET}): review round`], repo.worktree);
      const replays = await replayOnReviewedTests([{ proof: { command: `test -f ${TRACKED_TEST} && test ! -L ${COMPONENT}` } }], repo.context);
      expect(await textOf(join(repo.outside, "test/keep.txt"))).toBe(OUTSIDE_TEXT);
      expect((await readdir(repo.outside)).sort()).toEqual(["target.txt", "test"]);
      expect(replays.map((replay) => replay.exitCode)).toEqual([0]);
    });
  });
});
