import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { exists } from "../../../src/loop/util.ts";
import { appendLine, fx, git, jsonLines, STEPS, withStoryRepo, type StoryRepo } from "../../support/story-repo.ts";

const RECORDS = [{ step: "one" }, { step: "two" }, { step: "three" }];

/** Gives the main checkout an `origin` whose `main` gained one commit: the first 2 records and `docs/x.md`. */
async function originAhead(repo: StoryRepo): Promise<string> {
  const bare = join(repo.root, "..", "origin.git");
  const other = join(repo.root, "..", "other");
  await git(["clone", "-q", "--bare", repo.root, bare], repo.root);
  await git(["remote", "add", "origin", bare], repo.root);
  await git(["fetch", "-q", "origin"], repo.root);
  await git(["clone", "-q", bare, other], repo.root);
  await git(["config", "user.name", "Ada"], other);
  await git(["config", "user.email", "ada@example.com"], other);
  for (const record of RECORDS.slice(0, 2)) await appendLine(other, STEPS, record);
  await mkdir(join(other, "docs"), { recursive: true });
  await writeFile(join(other, "docs/x.md"), "# X\n");
  await git(["add", "-A"], other);
  await git(["commit", "-q", "-m", "state(REQ-010/S-1): records"], other);
  await git(["push", "-q", "origin", "main"], other);
  return git(["rev-parse", "HEAD"], other);
}

describe("REQ-006/S-7 fx state sync", () => {
  it("REQ-006/S-7/AC-2 fast-forwards to origin/main and keeps the local records", async () => {
    await withStoryRepo(async (repo) => {
      const target = await originAhead(repo);
      for (const record of RECORDS) await appendLine(repo.root, STEPS, record);
      const result = await fx(["state", "sync"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(0);
      expect(await git(["rev-parse", "HEAD"], repo.root)).toBe(target);
      expect(await git(["rev-parse", "origin/main"], repo.root)).toBe(target);
      expect(await exists(join(repo.root, "docs/x.md"))).toBe(true);
      expect(await jsonLines(repo.root, STEPS)).toEqual(RECORDS);
    });
  });

  it("REQ-006/S-7/AC-3 refuses a dirty checkout and leaves HEAD unchanged", async () => {
    await withStoryRepo(async (repo) => {
      await originAhead(repo);
      const file = "packages/kernel/src/index.ts";
      await writeFile(join(repo.root, file), (await readFile(join(repo.root, file), "utf8")) + "export const dirty = 1;\n");
      const before = await git(["rev-parse", "HEAD"], repo.root);
      const result = await fx(["state", "sync"], repo.root);
      expect(result.code, result.stdout + result.stderr).toBe(1);
      expect(result.stdout).toContain("SYNC_DIRTY");
      expect(result.stdout).toContain(file);
      expect(await git(["rev-parse", "HEAD"], repo.root)).toBe(before);
      expect(await exists(join(repo.root, "docs/x.md"))).toBe(false);
    });
  });
});
