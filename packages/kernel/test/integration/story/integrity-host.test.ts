import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkIntegrity } from "../../../src/loop/integrity.ts";
import { openStory, type StoryContext } from "../../../src/loop/story-context.ts";
import { fakeClaude, fx, git, jsonLines, MATH_FILE, MATH_GOOD, redDone, STEPS, TARGET, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";

const HOST_FILE = "packages/kernel/test/integration/host/person-probe.test.ts";
const HOST_TEST = ['import { expect, it } from "vitest";', 'it("REQ-010/S-1/AC-1 person probe", () => { expect(1 + 1).toBe(2); });', ""].join("\n");
const OTHER_HOST_FILE = "packages/kernel/test/integration/host/person-extra.test.ts";
/** A name git quotes in its plain output (non-ASCII). */
const QUOTED_HOST_FILE = "packages/kernel/test/integration/host/sonde-réseau.test.ts";

async function context(repo: StoryRepo): Promise<StoryContext> {
  const story = await openStory(repo.root, TARGET);
  if (Array.isArray(story)) throw new Error("no story");
  return story;
}

function brief(problems: readonly { code: string; message: string; path?: string }[]): string[] {
  return problems.map((item) => `${item.code} ${item.message} @${item.path ?? ""}`);
}

async function writeHost(worktree: string, path: string, text: string): Promise<void> {
  await mkdir(dirname(join(worktree, path)), { recursive: true });
  await writeFile(join(worktree, path), text);
}

/** Red done, then a person commits the host test with a quoted name on the story branch; returns the worktree. */
async function quotedHostCommitted(repo: StoryRepo): Promise<string> {
  const worktree = await redDone(repo);
  await writeHost(worktree, QUOTED_HOST_FILE, HOST_TEST);
  await git(["add", "--", QUOTED_HOST_FILE], worktree);
  await git(["commit", "-q", "-m", "test: person probe"], worktree);
  return worktree;
}

/** Red done, then a person commits the host test on the story branch; returns the worktree. */
async function hostCommitted(repo: StoryRepo): Promise<string> {
  const worktree = await redDone(repo);
  await writeHost(worktree, HOST_FILE, HOST_TEST);
  await git(["add", "--", HOST_FILE], worktree);
  await git(["commit", "-q", "-m", "test: person probe"], worktree);
  return worktree;
}

describe("REQ-046/S-4 a person's commit of a host test does not trip the integrity check", () => {
  it("REQ-046/S-4/AC-2 a host test committed on the story branch passes the developer step", async () => {
    await withStoryRepo(async (repo) => {
      await hostCommitted(repo);
      const fake = await fakeClaude(join(repo.root, "..", "fake-green"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "green", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const steps = await jsonLines(repo.root, STEPS);
      expect(steps.filter((row) => row["step"] === "defect" && row["kind"] === "test_tampering")).toEqual([]);
      expect(steps.at(-1)?.["step"]).toBe("green");
    });
  });

  it("REQ-046/S-4/AC-3 an uncommitted change of a committed host test is refused, and passes once committed", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await hostCommitted(repo);
      await writeHost(worktree, HOST_FILE, HOST_TEST.replace("toBe(2)", "toBe(3)"));
      expect(brief(await checkIntegrity(await context(repo)))).toEqual([
        `TEST_CHANGED ${HOST_FILE} differs from the story branch's last commit: a host test changes only by a commit @${HOST_FILE}`,
      ]);
      await git(["add", "--", HOST_FILE], worktree);
      await git(["commit", "-q", "-m", "test: person probe changed"], worktree);
      expect(brief(await checkIntegrity(await context(repo)))).toEqual([]);
    });
  });

  it("REQ-046/S-4/AC-3 an uncommitted new host test is refused", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await hostCommitted(repo);
      await writeHost(worktree, OTHER_HOST_FILE, HOST_TEST);
      expect(brief(await checkIntegrity(await context(repo)))).toEqual([
        `TEST_ADDED ${OTHER_HOST_FILE} was added and is not committed @${OTHER_HOST_FILE}`,
      ]);
    });
  });

  it("REQ-046/S-4/AC-4 an uncommitted deletion of a committed host test is refused", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await hostCommitted(repo);
      await rm(join(worktree, HOST_FILE));
      expect(brief(await checkIntegrity(await context(repo)))).toEqual([
        `TEST_DELETED ${HOST_FILE} was deleted and the deletion is not committed @${HOST_FILE}`,
      ]);
    });
  });

  it("REQ-046/S-4/AC-3 an uncommitted change of a committed host test whose name git quotes is refused", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await quotedHostCommitted(repo);
      await writeHost(worktree, QUOTED_HOST_FILE, HOST_TEST.replace("toBe(2)", "toBe(3)"));
      expect(brief(await checkIntegrity(await context(repo)))).toEqual([
        `TEST_CHANGED ${QUOTED_HOST_FILE} differs from the story branch's last commit: a host test changes only by a commit @${QUOTED_HOST_FILE}`,
      ]);
    });
  });

  it("REQ-046/S-4/AC-3 an uncommitted new host test whose name git quotes is refused", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await hostCommitted(repo);
      await writeHost(worktree, QUOTED_HOST_FILE, HOST_TEST);
      expect(brief(await checkIntegrity(await context(repo)))).toEqual([
        `TEST_ADDED ${QUOTED_HOST_FILE} was added and is not committed @${QUOTED_HOST_FILE}`,
      ]);
    });
  });

  it("REQ-046/S-4/AC-4 an uncommitted deletion of a committed host test whose name git quotes is refused", async () => {
    await withStoryRepo(async (repo) => {
      const worktree = await quotedHostCommitted(repo);
      await rm(join(worktree, QUOTED_HOST_FILE));
      expect(brief(await checkIntegrity(await context(repo)))).toEqual([
        `TEST_DELETED ${QUOTED_HOST_FILE} was deleted and the deletion is not committed @${QUOTED_HOST_FILE}`,
      ]);
    });
  });
});
