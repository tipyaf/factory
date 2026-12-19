import { chmod, mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { fx, git, greenDone, jsonLines, RED_TEST, RED_TEST_FILE, STEPS, TARGET, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";

const INTEGRATION = "fx/REQ-010/integration";
const HOST_FILE = "packages/kernel/test/integration/host/person-probe.test.ts";
const HOST_TEST = ['import { expect, it } from "vitest";', 'it("REQ-010/S-1/AC-1 person probe", () => { expect(1 + 1).toBe(2); });', ""].join("\n");

async function commitAs(worktree: string, subject: string, files: Readonly<Record<string, string>>): Promise<string> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(worktree, path)), { recursive: true });
    await chmod(join(worktree, path), 0o644).catch(() => undefined);
    await writeFile(join(worktree, path), text);
  }
  await git(["add", "--", ...Object.keys(files)], worktree);
  await git(["commit", "-q", "-m", subject], worktree);
  return (await git(["rev-parse", "HEAD"], worktree)).slice(0, 7);
}

/** Green done, then a person commits a new host test on the story branch; returns the worktree and the commit's sha7. */
async function hostCommitted(repo: StoryRepo): Promise<{ worktree: string; first: string }> {
  const worktree = await greenDone(repo);
  const first = await commitAs(worktree, "test(REQ-010/S-1): person host test", { [HOST_FILE]: HOST_TEST });
  return { worktree, first };
}

describe("REQ-047/S-1 a story with a person's host-test commits and the landing", () => {
  it("REQ-047/S-1/AC-5 a story with a person's host-test commits lands", async () => {
    await withStoryRepo(async (repo) => {
      const { worktree } = await hostCommitted(repo);
      await commitAs(worktree, "test(REQ-010/S-1): person restore of the host test", { [HOST_FILE]: HOST_TEST.replace("expect(1 + 1).toBe(2)", "expect(2 + 2).toBe(4)") });
      const result = await fx(["story", "land", TARGET], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      const gates = await jsonLines(repo.root, ".factory/state/gates.jsonl");
      expect(gates.at(-1)).toMatchObject({ stage: "build", target: TARGET, result: "pass", problems: [] });
      expect((await jsonLines(repo.root, STEPS)).at(-1)).toMatchObject({ step: "landed", target: TARGET });
    });
  });

  it("REQ-047/S-1/AC-6 a person's mixed commit still stops the landing", async () => {
    await withStoryRepo(async (repo) => {
      const { worktree, first } = await hostCommitted(repo);
      const subject = "test(REQ-010/S-1): person mixed";
      const mixed = await commitAs(worktree, subject, {
        [HOST_FILE]: HOST_TEST.replace("expect(1 + 1).toBe(2)", "expect(2 + 2).toBe(4)"),
        [RED_TEST_FILE]: RED_TEST.replace("toBe(2)", "toBe(2.0)"),
      });
      const before = await git(["rev-parse", INTEGRATION], repo.root);
      const result = await fx(["story", "land", TARGET], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout).toContain(`COMMIT_ORDER ${mixed} "${subject}" changes ${HOST_FILE} after the red commit`);
      expect(result.stdout).toContain(`COMMIT_ORDER ${mixed} "${subject}" changes ${RED_TEST_FILE} after the red commit`);
      const orderLines = result.stdout.split("\n").filter((line) => line.includes("COMMIT_ORDER"));
      expect(orderLines.filter((line) => line.includes(first))).toEqual([]);
      expect(await git(["rev-parse", INTEGRATION], repo.root)).toBe(before);
      expect((await jsonLines(repo.root, STEPS)).some((record) => record["step"] === "landed")).toBe(false);
    });
  });
});
