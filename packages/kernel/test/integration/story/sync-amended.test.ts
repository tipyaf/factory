import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { appendLine, fx, git, STORY, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";

const GATES = ".factory/state/gates.jsonl";

/** Gives the main checkout an `origin` whose `main` gained one commit made by `change` in another clone. */
async function originAhead(repo: StoryRepo, change: (other: string) => Promise<void>): Promise<string> {
  const bare = join(repo.root, "..", "origin.git");
  const other = join(repo.root, "..", "other");
  await git(["clone", "-q", "--bare", repo.root, bare], repo.root);
  await git(["remote", "add", "origin", bare], repo.root);
  await git(["fetch", "-q", "origin"], repo.root);
  await git(["clone", "-q", bare, other], repo.root);
  await git(["config", "user.name", "Ada"], other);
  await git(["config", "user.email", "ada@example.com"], other);
  await change(other);
  await git(["add", "-A"], other);
  await git(["commit", "-q", "-m", "ahead"], other);
  await git(["push", "-q", "origin", "main"], other);
  return git(["rev-parse", "HEAD"], other);
}

async function amendStory(root: string, sentence: string): Promise<string> {
  const text = (await readFile(join(root, STORY), "utf8")).replace("Double and half.\n", `Double and half. ${sentence}\n`);
  await writeFile(join(root, STORY), text);
  return text;
}

describe("REQ-016/S-3 fx state sync over amendments and extended records", () => {
  it("REQ-016/S-3/AC-4 passes over an uncommitted story file that origin/main already holds", async () => {
    await withStoryRepo(async (repo) => {
      const target = await originAhead(repo, async (other) => {
        await amendStory(other, "Halving rounds down.");
      });
      const edited = await amendStory(repo.root, "Halving rounds down.");

      const result = await fx(["state", "sync"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await git(["rev-parse", "HEAD"], repo.root)).toBe(target);
      expect(await readFile(join(repo.root, STORY), "utf8")).toBe(edited);
    });
  });

  it("REQ-016/S-3/AC-4 refuses the story file while origin/main's text differs, then passes once it matches", async () => {
    await withStoryRepo(async (repo) => {
      await originAhead(repo, async (other) => {
        await amendStory(other, "Halving rounds up.");
      });
      const edited = await amendStory(repo.root, "Halving rounds down.");
      const before = await git(["rev-parse", "HEAD"], repo.root);

      const refused = await fx(["state", "sync"], repo.root);
      expect(refused.code, refused.stdout + refused.stderr).toBe(1);
      expect(refused.stdout).toContain("SYNC_DIRTY");
      expect(refused.stdout).toContain(STORY);
      expect(await git(["rev-parse", "HEAD"], repo.root)).toBe(before);

      const other = join(repo.root, "..", "other");
      await writeFile(join(other, STORY), edited);
      await git(["commit", "-q", "-am", "amend"], other);
      await git(["push", "-q", "origin", "main"], other);
      const target = await git(["rev-parse", "HEAD"], other);

      const passed = await fx(["state", "sync"], repo.root);
      expect(passed.code, passed.stdout + passed.stderr).toBe(0);
      expect(await git(["rev-parse", "HEAD"], repo.root)).toBe(target);
      expect(await readFile(join(repo.root, STORY), "utf8")).toBe(edited);
    });
  });

  it("REQ-016/S-3/AC-5 takes the records that origin/main extends", async () => {
    await withStoryRepo(async (repo) => {
      const first = (await readFile(join(repo.root, GATES), "utf8")).split("\n")[0] ?? "";
      await writeFile(join(repo.root, GATES), first + "\n");
      await git(["commit", "-q", "-am", "state: one record"], repo.root);
      const target = await originAhead(repo, async (other) => {
        await appendLine(other, GATES, { stage: "specs", target: "REQ-010/S-1", result: "pass" });
        await appendLine(other, GATES, { stage: "specs", target: "REQ-010/S-2", result: "pass" });
      });

      const result = await fx(["state", "sync"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await git(["rev-parse", "HEAD"], repo.root)).toBe(target);
      const remote = await git(["show", `origin/main:${GATES}`], repo.root);
      expect((await readFile(join(repo.root, GATES), "utf8")).trim()).toBe(remote);
    });
  });
});
