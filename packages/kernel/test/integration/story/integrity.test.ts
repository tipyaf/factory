import { chmod, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { fingerprintText } from "../../../src/gate/fingerprint.ts";
import { checkIntegrity, committedTests, protectTests } from "../../../src/loop/integrity.ts";
import { openStory, type StoryContext } from "../../../src/loop/story-context.ts";
import { appendLine, fakeClaude, fx, git, MATH_FILE, MATH_GOOD, redDone, RED_TEST_FILE, REQ, STEPS, TARGET, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";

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

const EXTRA = "packages/kernel/test/unit/extra.test.ts";
/** A name git quotes in its plain output (non-ASCII). */
const QUOTED = "packages/kernel/test/unit/réseau.test.ts";
const HOST_FILE = "packages/kernel/test/integration/host/person-probe.test.ts";
/** The empty tree, which git knows without storing it. */
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

async function laterRed(repo: StoryRepo, tests: Readonly<Record<string, string>>): Promise<void> {
  await appendLine(repo.root, STEPS, { at: new Date().toISOString(), level: "L0", target: TARGET, step: "red", tests });
}

interface DigestStory {
  readonly worktree: string;
  readonly fingerprint: string;
  readonly tip: string;
}

/** Red done, then a host test and a test with a quoted name committed on the branch; gives the fingerprint without the host test. */
async function digestStory(repo: StoryRepo): Promise<DigestStory> {
  const worktree = await redDone(repo);
  await mkdir(dirname(join(worktree, HOST_FILE)), { recursive: true });
  await writeFile(join(worktree, HOST_FILE), "// host\n");
  await writeFile(join(worktree, QUOTED), "// quoted\n");
  await git(["add", "--", HOST_FILE, QUOTED], worktree);
  await git(["commit", "-q", "-m", "test: more tests"], worktree);
  const pairs: [string, string][] = [];
  for (const path of [HELPER, RED_TEST_FILE, QUOTED].sort()) pairs.push([path, fingerprintText(await readFile(join(worktree, path), "utf8"))]);
  return { worktree, fingerprint: fingerprintText(JSON.stringify(pairs)), tip: await git(["rev-parse", "HEAD"], worktree) };
}

async function changeTests(worktree: string): Promise<void> {
  await writeFile(join(worktree, QUOTED), "// emptied\n");
  await rm(join(worktree, HELPER));
  await writeFile(join(worktree, EXTRA), "// new\n");
}

describe("REQ-056/S-1 the check against a fingerprint record and its commit", () => {
  it("REQ-056/S-1/AC-4 an untouched worktree passes, and the changed, deleted and added tests are named", async () => {
    await withStoryRepo(async (repo) => {
      const { worktree, fingerprint, tip } = await digestStory(repo);
      await laterRed(repo, { fingerprint, commit: tip });
      const story = await context(repo);
      expect(await checkIntegrity(story)).toEqual([]);
      await changeTests(worktree);
      expect(brief(await checkIntegrity(story))).toEqual([
        `TEST_CHANGED ${QUOTED} changed after the red commit`,
        `TEST_DELETED ${HELPER} was deleted after the red commit`,
        `TEST_ADDED ${EXTRA} was added after the red commit`,
      ]);
    });
  });

  it("REQ-056/S-1/AC-4 a commit that cannot be read refuses a changed worktree only", async () => {
    await withStoryRepo(async (repo) => {
      const { worktree, fingerprint, tip } = await digestStory(repo);
      const zeros = "0".repeat(40);
      await laterRed(repo, { fingerprint, commit: zeros });
      const story = await context(repo);
      expect(await checkIntegrity(story)).toEqual([]);
      await changeTests(worktree);
      expect((await checkIntegrity(story)).map((item) => item.code)).toEqual(["RED_COMMIT_UNREADABLE"]);

      expect(await committedTests(story, zeros)).toBeUndefined();
      expect(await committedTests(story, await git(["commit-tree", EMPTY_TREE, "-m", "empty"], repo.root))).toEqual({});
      expect(Object.keys((await committedTests(story, tip)) ?? {}).sort()).toEqual([HELPER, RED_TEST_FILE, QUOTED].sort());
      // One listed file whose content is lost: no partial answer.
      const blob = await git(["rev-parse", `${tip}:${QUOTED}`], repo.root);
      await rm(join(repo.root, ".git", "objects", blob.slice(0, 2), blob.slice(2)));
      expect(await committedTests(story, tip)).toBeUndefined();
    });
  });

  it("REQ-056/S-1/AC-4 an uncommitted edit of the host test alone is still refused", async () => {
    await withStoryRepo(async (repo) => {
      const { worktree, fingerprint, tip } = await digestStory(repo);
      await laterRed(repo, { fingerprint, commit: tip });
      await writeFile(join(worktree, HOST_FILE), "// edited\n");
      expect((await checkIntegrity(await context(repo))).map((item) => `${item.code} @${item.path ?? ""}`)).toEqual([`TEST_CHANGED @${HOST_FILE}`]);
    });
  });
});

describe("REQ-056/S-1 green and land refuse a record that cannot be checked", () => {
  it("REQ-056/S-1/AC-5 green starts no agent run and writes no record", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      await laterRed(repo, { fingerprint: "", commit: "HEAD" });
      const before = await readFile(join(repo.root, STEPS), "utf8");
      const fake = await fakeClaude(join(repo.root, "..", "fake-green"), [{ write: { [MATH_FILE]: MATH_GOOD } }]);
      const result = await fx(["story", "green", TARGET], repo.root, fake.env);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout).toContain("RED_RECORD_INVALID");
      expect(await fake.prompts()).toEqual([]);
      expect(await readFile(join(repo.root, STEPS), "utf8")).toBe(before);
    });
  });

  it("REQ-056/S-1/AC-5 land leaves the red gate and the intact tests missing in the build checklist", async () => {
    await withStoryRepo(async (repo) => {
      await redDone(repo);
      await laterRed(repo, { fingerprint: "", commit: "HEAD" });
      const result = await fx(["story", "land", TARGET], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout).toContain("RED_RECORD_INVALID");
      const checklist = parse(await readFile(join(repo.root, REQ, "checklists", "build-S-1.yaml"), "utf8")) as { items: { id: string; state: string; reason?: string }[] };
      for (const id of ["red-gate-passed", "tests-intact"]) {
        const item = checklist.items.find((entry) => entry.id === id);
        expect(item?.state, id).toBe("missing");
        expect(item?.reason, id).toContain("RED_RECORD_INVALID");
      }
    });
  });
});
